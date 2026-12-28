import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:isolate';

import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'pcm16_wav_stream_writer.dart';
import 'voice_recorder_backend.dart';

export 'voice_recorder_backend.dart';

/// 录音草稿元数据（仅保留最新 1 份，转写成功/主动丢弃即删，启动清理 >24h 残留）。
class MobileVoiceDraft {
  const MobileVoiceDraft({
    required this.filePath,
    required this.durationMs,
    this.mimeType = 'audio/wav',
  });

  final String filePath;
  final int durationMs;
  final String mimeType;

  int get durationSec => (durationMs / 1000).round().clamp(1, 60);
}

enum MobileVoiceStopStatus { ok, tooShort, empty, failed }

class MobileVoiceStopResult {
  const MobileVoiceStopResult({required this.status, this.draft});

  final MobileVoiceStopStatus status;
  final MobileVoiceDraft? draft;
}

/// 移动端语音录制服务（16kHz PCM WAV、80ms 一阶低通平滑音量、600ms 防误触、60s 自动收口、单份失败保音）。
class MobileVoiceRecorderService {
  MobileVoiceRecorderService({
    VoiceRecorderBackend? backend,
    Future<Directory> Function()? tempDirProvider,
    DateTime Function()? clock,
  }) : _backend = backend ?? RecordPluginBackend(),
       _tempDirProvider = tempDirProvider ?? getTemporaryDirectory,
       _clock = clock ?? DateTime.now;

  static const int minDurationMs = 600;
  static const int warnDurationSec = 50;
  static const int maxDurationSec = 60;
  static const Duration amplitudeInterval = Duration(milliseconds: 80);
  static const double amplitudeSmoothingAlpha = 0.35;
  static const String _draftDirName = 'rcodex_voice_drafts';
  static const Duration _staleDraftTtl = Duration(hours: 24);

  final VoiceRecorderBackend _backend;
  final Future<Directory> Function() _tempDirProvider;
  final DateTime Function() _clock;

  DateTime? _startedAt;
  String? _activePath;
  StreamSubscription<double>? _ampSub;
  double _smoothedLevel = 0.0;
  bool _recording = false;
  bool _cleanedUpStale = false;

  Pcm16WavStreamWriter? _writer;
  Pcm16WavStreamWriter? get previewSource => _recording ? _writer : null;
  bool _busy = false;

  bool get isRecording => _recording;

  Future<bool> hasPermission() async {
    try {
      return await _backend.hasPermission();
    } catch (_) {
      return false;
    }
  }

  Future<Directory> _ensureDraftDir() async {
    final base = await _tempDirProvider();
    final dir = Directory(p.join(base.path, _draftDirName));
    if (!await dir.exists()) {
      await dir.create(recursive: true);
    }
    return dir;
  }

  /// 启动期静默清理超过 24 小时的过期临时录音。
  Future<void> cleanupStaleDrafts() async {
    if (_cleanedUpStale) return;
    _cleanedUpStale = true;
    try {
      final dir = await _ensureDraftDir();
      final cutoff = _clock().subtract(_staleDraftTtl);
      await for (final entity in dir.list()) {
        if (entity is File) {
          final stat = await entity.stat();
          if (stat.modified.isBefore(cutoff)) {
            await entity.delete();
          }
        }
      }
    } catch (_) {
      // 忽略清理异常
    }
  }

  /// 启动录音：返回 false 表示无权限或启动失败（调用方已校验权限时可传 checkPermission: false 省冗余 IPC）。
  Future<bool> start({
    void Function(double smoothedLevel)? onLevel,
    bool checkPermission = true,
  }) async {
    if (_recording || _busy) return false;
    _busy = true;
    try {
      await cleanupStaleDrafts();
      if (checkPermission && !await hasPermission()) return false;
      final dir = await _ensureDraftDir();
      final path = p.join(
        dir.path,
        'voice_${_clock().microsecondsSinceEpoch}.wav',
      );
      _activePath = path;
      try {
        final stream = await _backend.startPcm16kStream();
        _writer = Pcm16WavStreamWriter(File(path), onLevel: onLevel);
        _writer!.listen(stream);
      } catch (_) {
        await _discardCapture();
        await _backend.startWav16k(path);
        _smoothedLevel = 0;
        _ampSub = _backend.onNormalizedAmplitude(amplitudeInterval).listen((
          raw,
        ) {
          _smoothedLevel += amplitudeSmoothingAlpha * (raw - _smoothedLevel);
          onLevel?.call(_smoothedLevel);
        }, onError: (_) {});
      }
      _startedAt = _clock();
      _recording = true;
      return true;
    } catch (_) {
      await _discardCapture();
      await _safeDeletePath(_activePath);
      _activePath = null;
      return false;
    } finally {
      _busy = false;
    }
  }

  Future<void> _discardCapture() async {
    final writer = _writer;
    _writer = null;
    try {
      await _backend.cancel();
    } catch (_) {}
    try {
      await _ampSub?.cancel();
    } catch (_) {}
    _ampSub = null;
    try {
      await writer?.close(discard: true);
    } catch (_) {}
  }

  /// 停止录音并返回结果（<600ms 或空文件自动删除不落草稿）。
  Future<MobileVoiceStopResult> stop() async {
    if (!_recording) {
      return const MobileVoiceStopResult(status: MobileVoiceStopStatus.empty);
    }
    _busy = true;
    try {
      return await _finish();
    } finally {
      _busy = false;
    }
  }

  Future<MobileVoiceStopResult> _finish() async {
    final stoppedAt = _clock();
    final startedAt = _startedAt;
    final fallbackPath = _activePath;
    _recording = false;
    _startedAt = null;
    String? recordedPath;
    try {
      await _ampSub?.cancel();
      _ampSub = null;
      recordedPath = await _backend.stop();
      final writer = _writer;
      _writer = null;
      if (writer != null) {
        await writer.close();
        recordedPath = fallbackPath;
      }
    } catch (_) {
      await _discardCapture();
      await _safeDeletePath(fallbackPath);
      _activePath = null;
      return const MobileVoiceStopResult(status: MobileVoiceStopStatus.failed);
    }

    final finalPath = (recordedPath != null && recordedPath.isNotEmpty)
        ? recordedPath
        : fallbackPath;
    _activePath = null;
    final durationMs = startedAt == null
        ? 0
        : stoppedAt.difference(startedAt).inMilliseconds.clamp(0, 60000);

    if (finalPath == null || finalPath.isEmpty) {
      return const MobileVoiceStopResult(status: MobileVoiceStopStatus.empty);
    }
    if (durationMs < minDurationMs) {
      await _safeDeletePath(finalPath);
      return const MobileVoiceStopResult(
        status: MobileVoiceStopStatus.tooShort,
      );
    }
    try {
      final file = File(finalPath);
      if (!await file.exists() || await file.length() <= 44) {
        await _safeDeletePath(finalPath);
        return const MobileVoiceStopResult(status: MobileVoiceStopStatus.empty);
      }
      // 仅保留最新 1 份临时草稿：成功产出新文件后清理同目录其他旧 WAV
      await _trimOtherDrafts(keepPath: finalPath);
      return MobileVoiceStopResult(
        status: MobileVoiceStopStatus.ok,
        draft: MobileVoiceDraft(filePath: finalPath, durationMs: durationMs),
      );
    } catch (_) {
      await _safeDeletePath(finalPath);
      return const MobileVoiceStopResult(status: MobileVoiceStopStatus.failed);
    }
  }

  /// 立即取消录音并删除当前未提交音频文件。
  Future<void> cancel() async {
    if (!_recording) return;
    _busy = true;
    _recording = false;
    _startedAt = null;
    await _discardCapture();
    await _safeDeletePath(_activePath);
    _activePath = null;
    _busy = false;
  }

  /// 删除指定临时草稿（转写成功或用户点击丢弃时调用）。
  Future<void> deleteDraft(MobileVoiceDraft? draft) async {
    if (draft == null) return;
    await _safeDeletePath(draft.filePath);
  }

  /// 在后台 Isolate 读取 WAV 并编码 Base64，避免 60s 音频阻塞 UI 主线程掉帧。
  Future<String> encodeDraftToBase64(MobileVoiceDraft draft) {
    final path = draft.filePath;
    return Isolate.run(() async {
      final bytes = await File(path).readAsBytes();
      return base64Encode(bytes);
    });
  }

  Future<void> _trimOtherDrafts({required String keepPath}) async {
    try {
      final dir = await _ensureDraftDir();
      final keepNorm = p.normalize(keepPath);
      await for (final entity in dir.list()) {
        if (entity is File && p.normalize(entity.path) != keepNorm) {
          await entity.delete();
        }
      }
    } catch (_) {
      // 忽略清理异常
    }
  }

  Future<void> _safeDeletePath(String? filePath) async {
    if (filePath == null || filePath.isEmpty) return;
    try {
      final f = File(filePath);
      if (await f.exists()) await f.delete();
    } catch (_) {
      // 忽略删除异常
    }
  }

  Future<void> dispose() async {
    await cancel();
    try {
      await _backend.dispose();
    } catch (_) {
      // 忽略销毁异常
    }
  }
}
