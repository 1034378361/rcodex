import 'dart:async';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

const pcmBytesPerSecond = 32000;
const previewCapacity = 15 * pcmBytesPerSecond;

Uint8List wavHeader(int length) {
  final header = ByteData(44)
    ..setUint32(0, 0x52494646) // RIFF
    ..setUint32(4, 36 + length, Endian.little)
    ..setUint32(8, 0x57415645) // WAVE
    ..setUint32(12, 0x666d7420) // fmt
    ..setUint32(16, 16, Endian.little)
    ..setUint16(20, 1, Endian.little)
    ..setUint16(22, 1, Endian.little)
    ..setUint32(24, 16000, Endian.little)
    ..setUint32(28, pcmBytesPerSecond, Endian.little)
    ..setUint16(32, 2, Endian.little)
    ..setUint16(34, 16, Endian.little)
    ..setUint32(36, 0x64617461) // data
    ..setUint32(40, length, Endian.little);
  return header.buffer.asUint8List();
}

/// 以 80ms 为单位判断连续活动，短暂停顿不会拉低整段语音的平均值。
/// 轻声要求连续三帧，过滤静音底噪与跨帧的单次碰触。
class PreviewActivity {
  int _consecutive = 0;
  int _lastActiveEnd = 0;

  void observe(double rms, int end) {
    _consecutive = rms >= 0.006 ? _consecutive + 1 : 0;
    if (_consecutive >= 3) _lastActiveEnd = end;
  }

  bool hasNewAudio(int sent, int end) =>
      _lastActiveEnd > sent && end - _lastActiveEnd < 5 * pcmBytesPerSecond;
}

/// 文件连续写入。预览只持有固定大小的环形缓冲，绝对偏移从录音起点计算。
class Pcm16WavStreamWriter {
  Pcm16WavStreamWriter(this.file, {this.onLevel}) : _sink = file.openWrite() {
    _sink.done.catchError((Object error) {
      _failed = true;
    });
    _sink.add(wavHeader(0));
  }
  final File file;
  final void Function(double)? onLevel;
  final IOSink _sink;
  final _ring = Uint8List(previewCapacity);
  int _length = 0;
  int? _odd;
  int _samples = 0;
  double _energy = 0, _level = 0;
  bool _failed = false;
  StreamSubscription<Uint8List>? _subscription;

  int get length => _length;
  final activity = PreviewActivity();

  void listen(Stream<Uint8List> stream) {
    _subscription = stream.listen(
      add,
      onError: (Object _) {
        _failed = true;
      },
    );
  }

  void add(Uint8List chunk) {
    if (chunk.isEmpty || _failed) return;
    final carry = _odd;
    final size = chunk.length + (carry == null ? 0 : 1);
    final bytes = Uint8List(size & ~1);
    _odd = size.isOdd ? chunk.last : null;
    if (bytes.isEmpty) return;
    if (carry != null) bytes[0] = carry;
    bytes.setRange(carry == null ? 0 : 1, bytes.length, chunk);
    _sink.add(bytes);
    final data = ByteData.sublistView(bytes);
    for (var i = 0; i < bytes.length; i += 2) {
      final sample = data.getInt16(i, Endian.little) / 32768;
      _energy += sample * sample;
      final pos = _length % previewCapacity;
      _ring[pos] = bytes[i];
      _ring[pos + 1] = bytes[i + 1];
      _length += 2;
      if (++_samples == 1280) {
        final rms = math.sqrt(_energy / _samples);
        activity.observe(rms, _length);
        _samples = 0;
        _energy = 0;
        _level += 0.35 * (rms - _level);
        onLevel?.call(_level);
      }
    }
  }

  Uint8List capturePreviewSlice(int start) {
    final from =
        start.clamp(math.max(0, _length - previewCapacity), _length).toInt() &
        ~1;
    final result = Uint8List(_length - from);
    final offset = from % previewCapacity;
    final first = math.min(result.length, previewCapacity - offset);
    result.setRange(0, first, _ring, offset);
    result.setRange(first, result.length, _ring);
    return result;
  }

  Future<void> close({bool discard = false}) async {
    try {
      await _subscription?.cancel();
      await _sink.flush();
    } finally {
      await _sink.close();
    }
    if (discard) return;
    if (_failed) throw const FileSystemException('Incomplete recording');
    // writeOnlyAppend 保留文件内容，回到开头只覆盖占位头。
    final handle = await file.open(mode: FileMode.writeOnlyAppend);
    try {
      await handle.setPosition(0);
      await handle.writeFrom(wavHeader(_length));
      await handle.flush();
    } finally {
      await handle.close();
    }
  }
}
