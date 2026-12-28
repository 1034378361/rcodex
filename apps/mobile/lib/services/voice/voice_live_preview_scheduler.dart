import 'dart:async';
import 'dart:convert';
import 'dart:isolate';
import 'dart:typed_data';

import 'pcm16_wav_stream_writer.dart';

String mergeLivePreviewOverlap(String committed, String tail) {
  for (var n = 8; n > 0; n--) {
    if (tail.length >= n && committed.endsWith(tail.substring(0, n))) {
      return committed + tail.substring(n);
    }
  }
  return committed + tail;
}

// 单独的顶层函数，避免 isolate 传递录音器、文件句柄和请求上下文。
Future<String> encodePreviewWav(Uint8List pcm) => Isolate.run(() {
  final wav = Uint8List(44 + pcm.length)
    ..setAll(0, wavHeader(pcm.length))
    ..setAll(44, pcm);
  return base64Encode(wav);
});

/// 每次开麦单独创建，预览不写入草稿、不触发口语整理。
class VoiceLivePreviewScheduler {
  VoiceLivePreviewScheduler({
    required this.source,
    required this.transcribe,
    required this.onText,
    this.encode = encodePreviewWav,
  });
  static const timeout = Duration(seconds: 5);
  final Pcm16WavStreamWriter source;
  final Future<String> Function(String, Future<void>) transcribe;
  final void Function(String) onText;
  final Future<String> Function(Uint8List) encode;
  Timer? _timer;
  Completer<void>? _abort;
  int _attemptSeq = 0;
  int _sent = 0, _start = 0;
  int _nextTick = 12;
  String _committed = '';
  bool _closed = false;

  void start() {
    // 只对实际提交的音频节流。静音结束、原生首块延迟或上次请求释放后，
    // 最多等下一个 100ms 检查点，不额外等待一整个 1.8s 周期。
    if (_closed || _timer != null) return;
    _timer = Timer.periodic(const Duration(milliseconds: 100), (timer) {
      if (_closed || _abort != null || timer.tick < _nextTick) return;
      final end = source.length;
      if (end < 38400 ||
          end - _sent < 16000 ||
          !source.activity.hasNewAudio(_sent, end)) {
        return;
      }
      _nextTick = timer.tick + 18;
      _sent = end;
      unawaited(_send(end));
    });
  }

  Future<void> _send(int end) async {
    final seq = ++_attemptSeq;
    final abort = _abort = Completer<void>();
    try {
      final audio = await encode(source.capturePreviewSlice(_start));
      if (_closed || seq != _attemptSeq) return;
      final tail = (await transcribe(audio, abort.future).timeout(
        timeout,
        onTimeout: () {
          if (!abort.isCompleted) abort.complete();
          return '';
        },
      )).trim();
      if (_closed || seq != _attemptSeq || tail.isEmpty) return;
      final text = mergeLivePreviewOverlap(_committed, tail);
      // 仅冻结成功识别的区间，以快照末端而非回包时刻保留一秒重叠。
      if (end - _start >= 12 * pcmBytesPerSecond) {
        _committed = text;
        _start = end - pcmBytesPerSecond;
      }
      onText(text);
    } catch (_) {
      // 预览不可用时保留上一帧，完整录音仍独立定稿。
    } finally {
      if (seq == _attemptSeq) _abort = null;
    }
  }

  void dispose() {
    _closed = true;
    _attemptSeq++;
    _timer?.cancel();
    final abort = _abort;
    if (abort != null && !abort.isCompleted) abort.complete();
  }
}
