import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:remote_vibecoding_mobile/shared/composer/voice_live_preview_card.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/voice/pcm16_wav_stream_writer.dart';
import 'package:remote_vibecoding_mobile/services/voice/voice_live_preview_scheduler.dart';

class _Audio extends Fake implements Pcm16WavStreamWriter {
  @override
  int length = 0;
  @override
  final activity = PreviewActivity();
  void addFrames(int n, {double rms = 0.25}) {
    for (var i = 0; i < n; i++) {
      length += 2560;
      activity.observe(rms, length);
    }
  }

  @override
  Uint8List capturePreviewSlice(int start) =>
      Uint8List((length - start).clamp(0, previewCapacity));
}

void main() {
  const tick = Duration(milliseconds: 1800);
  test('取最长重叠前后缀，保留无重叠文本', () {
    expect(mergeLivePreviewOverlap('请检查这个接口', '这个接口的耗时'), '请检查这个接口的耗时');
    expect(mergeLivePreviewOverlap('测试', '结果'), '测试结果');
    expect(mergeLivePreviewOverlap('哈哈哈', '哈哈哈！'), '哈哈哈！');
  });
  testWidgets('首包、静音、增量与滑窗冻结', (tester) async {
    final source = _Audio()..addFrames(14);
    final sent = <int>[], texts = <String>[];
    final scheduler = VoiceLivePreviewScheduler(
      source: source,
      encode: (pcm) async {
        sent.add(pcm.length);
        return 'wav';
      },
      transcribe: (_, _) async => sent.length == 1 ? '检查接口' : '接口超时',
      onText: texts.add,
    )..start();
    await tester.pump(const Duration(milliseconds: 1100));
    expect(sent, isEmpty);
    source.addFrames(1);
    await tester.pump(const Duration(milliseconds: 100));
    expect(sent, [38400]);
    source.addFrames(6);
    await tester.pump(tick);
    expect(sent, hasLength(1));
    source.addFrames(160, rms: 0);
    await tester.pump(tick);
    expect(sent, hasLength(1));
    source.addFrames(23);
    await tester.pump(tick);
    expect(sent.last, previewCapacity);
    source.addFrames(23);
    await tester.pump(tick);
    expect(sent.last, pcmBytesPerSecond + 23 * 2560);
    expect(texts.last, '接口超时');
    scheduler.dispose();
  });
  testWidgets('单飞跳帧，超时中止、断网恢复、取消丢弃迟到回包', (tester) async {
    final source = _Audio()..addFrames(150);
    final texts = <String>[];
    final lateReply = Completer<String>(), cancelled = Completer<String>();
    var calls = 0, aborts = 0;
    final scheduler = VoiceLivePreviewScheduler(
      source: source,
      encode: (_) async => 'wav',
      transcribe: (_, abort) async {
        unawaited(
          abort.then((_) {
            aborts++;
          }),
        );
        switch (++calls) {
          case 1:
            return lateReply.future;
          case 2:
            throw StateError('offline');
          case 3:
            return '你好世界';
          case 4:
            return '世界和平';
          default:
            return cancelled.future;
        }
      },
      onText: texts.add,
    )..start();
    await tester.pump(const Duration(milliseconds: 1200));
    source.addFrames(24);
    await tester.pump(tick);
    await tester.pump(tick);
    expect(calls, 1);
    await tester.pump(tick);
    expect(aborts, 1);
    expect(calls, 2);
    lateReply.complete('迟到');
    for (var i = 0; i < 3; i++) {
      source.addFrames(24);
      await tester.pump(tick);
    }
    expect(texts, ['你好世界', '你好世界和平']);
    scheduler.dispose();
    cancelled.complete('旧录音');
    await tester.pump(const Duration(seconds: 6));
    expect(aborts, 2);
    expect(texts.last, '你好世界和平');
    expect(calls, 5);
  });

  testWidgets('连续轻声首包在 1.2 秒发出，响应到达后立即更新', (tester) async {
    final source = _Audio();
    final preview = ValueNotifier('');
    addTearDown(preview.dispose);
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: ValueListenableBuilder<String>(
            valueListenable: preview,
            builder: (_, text, _) => text.isEmpty
                ? const SizedBox.shrink()
                : VoiceLivePreviewCard(text: text),
          ),
        ),
      ),
    );
    final clock = tester.binding.clock;
    final start = clock.now();
    final requests = <int>[], renders = <int>[];
    final scheduler = VoiceLivePreviewScheduler(
      source: source,
      encode: (_) async => 'wav',
      transcribe: (_, _) async {
        requests.add(clock.now().difference(start).inMilliseconds);
        await Future<void>.delayed(const Duration(milliseconds: 200));
        return '轻声';
      },
      onText: (text) {
        renders.add(clock.now().difference(start).inMilliseconds);
        preview.value = text;
      },
    )..start();
    for (var i = 0; i < 128; i++) {
      source.addFrames(1, rms: i < 110 ? 0.01 : 0.08);
      await tester.pump(const Duration(milliseconds: 80));
      if (i == 17) expect(find.byType(VoiceLivePreviewCard), findsOneWidget);
    }
    expect(requests.first, 1200);
    expect(renders.first, 1400);
    scheduler.dispose();
    await tester.pump(const Duration(milliseconds: 250));
  });

  testWidgets('静音、底噪和短脉冲不发，停顿后轻声不必再等整轮节流', (tester) async {
    final source = _Audio()..addFrames(15, rms: 0);
    final texts = <String>[];
    final scheduler = VoiceLivePreviewScheduler(
      source: source,
      encode: (_) async => 'wav',
      transcribe: (_, _) async => '你好',
      onText: texts.add,
    )..start();
    await tester.pump(const Duration(milliseconds: 1200));
    source
      ..addFrames(2)
      ..addFrames(24, rms: 0.002);
    await tester.pump(const Duration(seconds: 2));
    expect(texts, isEmpty);
    source.addFrames(3, rms: 0.008);
    await tester.pump(const Duration(milliseconds: 300));
    expect(texts, ['你好']);
    source.addFrames(30, rms: 0);
    await tester.pump(const Duration(seconds: 3));
    expect(texts, hasLength(1));
    scheduler.dispose();
  });
  testWidgets('慢回包释放后立即发送积累的新语音，不并发不排队', (tester) async {
    final source = _Audio()..addFrames(15);
    final first = Completer<String>();
    final texts = <String>[];
    var calls = 0;
    final scheduler = VoiceLivePreviewScheduler(
      source: source,
      encode: (_) async => 'wav',
      transcribe: (_, _) async => ++calls == 1 ? first.future : '更新',
      onText: texts.add,
    )..start();
    await tester.pump(const Duration(milliseconds: 1200));
    source.addFrames(25);
    await tester.pump(const Duration(seconds: 2));
    expect(calls, 1);
    first.complete('首段');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(texts, ['首段', '更新']);
    scheduler.dispose();
  });
}
