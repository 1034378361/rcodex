import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/voice/pcm16_wav_stream_writer.dart';
import 'package:remote_vibecoding_mobile/services/voice/voice_live_preview_scheduler.dart';

void main() {
  late File file;
  setUp(() async {
    final dir = await Directory.systemTemp.createTemp('pcm-test-');
    addTearDown(() => dir.delete(recursive: true));
    file = File('${dir.path}/test.wav');
  });
  test('奇数分片只丢弃录音末尾的半个样本，正确回填 WAV 长度', () async {
    final writer = Pcm16WavStreamWriter(file);
    for (final chunk in [
      [1],
      [2, 3],
      <int>[],
      [4, 5, 6],
      [7],
    ]) {
      writer.add(Uint8List.fromList(chunk));
    }
    final preview = base64Decode(
      await encodePreviewWav(writer.capturePreviewSlice(0)),
    );
    await writer.close();
    final bytes = await file.readAsBytes();
    final header = ByteData.sublistView(bytes);
    expect(bytes, preview);
    expect(bytes.length, 50);
    expect(bytes.sublist(44), [1, 2, 3, 4, 5, 6]);
    expect(ascii.decode(bytes.sublist(0, 4)), 'RIFF');
    expect(header.getUint32(4, Endian.little), 42);
    expect(header.getUint32(24, Endian.little), 16000);
    expect(header.getUint32(40, Endian.little), 6);
  });
  test('80ms 平滑 RMS，滑窗跨环仍只取最新 15 秒，完整文件不截断', () async {
    final levels = <double>[];
    final writer = Pcm16WavStreamWriter(file, onLevel: levels.add);
    writer.add(Uint8List(2559));
    expect(levels, isEmpty);
    writer.add(Uint8List(1));
    expect(levels, [0.0]);
    final samples = Uint8List(2560);
    for (var i = 1; i < samples.length; i += 2) {
      samples[i] = 64;
    }
    writer.add(samples);
    expect(levels.last, closeTo(0.175, 0.00001));
    final data = Uint8List.fromList(
      List.generate(previewCapacity + 2560, (i) => i % 251),
    );
    writer.add(data);
    expect(writer.capturePreviewSlice(0), data.sublist(2560));
    expect(
      writer.capturePreviewSlice(writer.length - 10),
      data.sublist(data.length - 10),
    );
    await writer.close();
    expect(await file.length(), 44 + 5120 + data.length);
  });
}
