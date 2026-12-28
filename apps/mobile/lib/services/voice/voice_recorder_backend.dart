import 'dart:typed_data';
import 'package:record/record.dart';

/// 抽象录音后端，便于单元测试注入 Fake 而无需平台原生插件。
abstract class VoiceRecorderBackend {
  Future<bool> hasPermission();
  Future<Stream<Uint8List>> startPcm16kStream();
  Future<void> startWav16k(String outputPath);
  Future<String?> stop();
  Future<void> cancel();
  Stream<double> onNormalizedAmplitude(Duration interval);
  Future<void> dispose();
}

/// 默认基于 `record` 插件的原生 16kHz 单声道 16-bit PCM WAV 录音实现。
class RecordPluginBackend implements VoiceRecorderBackend {
  final AudioRecorder _recorder = AudioRecorder();

  @override
  Future<bool> hasPermission() => _recorder.hasPermission();

  @override
  Future<Stream<Uint8List>> startPcm16kStream() => _recorder.startStream(
    const RecordConfig(
      encoder: AudioEncoder.pcm16bits,
      sampleRate: 16000,
      numChannels: 1,
      autoGain: true,
      echoCancel: true,
      noiseSuppress: true,
    ),
  );

  @override
  Future<void> startWav16k(String outputPath) {
    return _recorder.start(
      const RecordConfig(
        encoder: AudioEncoder.wav,
        sampleRate: 16000,
        numChannels: 1,
        autoGain: true,
        echoCancel: true,
        noiseSuppress: true,
      ),
      path: outputPath,
    );
  }

  @override
  Future<String?> stop() => _recorder.stop();

  @override
  Future<void> cancel() => _recorder.cancel();

  @override
  Stream<double> onNormalizedAmplitude(Duration interval) {
    return _recorder.onAmplitudeChanged(interval).map((amp) {
      // dBFS 通常落在 [-60, 0]；映射到 [0, 1] 并适度增强语音段动态
      final db = amp.current.isFinite ? amp.current : -60.0;
      final normalized = ((db + 52.0) / 48.0).clamp(0.0, 1.0);
      return normalized;
    });
  }

  @override
  Future<void> dispose() => _recorder.dispose();
}
