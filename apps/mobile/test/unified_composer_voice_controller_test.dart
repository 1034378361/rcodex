import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import "package:remote_vibecoding_mobile/di/app_scope.dart";
import "package:remote_vibecoding_mobile/models/session_attachment.dart";
import "package:remote_vibecoding_mobile/models/workspace_file_reference.dart";
import "package:remote_vibecoding_mobile/services/voice/mobile_voice_capability_store.dart";
import "package:remote_vibecoding_mobile/shared/composer/unified_chat_composer_view.dart";
import 'package:remote_vibecoding_mobile/services/voice/mobile_voice_coordinator.dart';
import 'package:remote_vibecoding_mobile/services/voice/mobile_voice_recorder_service.dart';
import 'package:remote_vibecoding_mobile/services/voice/pcm16_wav_stream_writer.dart';
import 'package:remote_vibecoding_mobile/shared/composer/unified_composer_voice_controller.dart';
import 'package:remote_vibecoding_mobile/shared/composer/unified_composer_voice_widgets.dart';
import 'package:remote_vibecoding_mobile/shared/composer/voice_live_preview_card.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';

class _Backend extends Fake implements VoiceRecorderBackend {
  final chunks = StreamController<Uint8List>();
  @override
  Future<bool> hasPermission() async => true;
  @override
  Future<Stream<Uint8List>> startPcm16kStream() async => chunks.stream;
  @override
  Future<String?> stop() async {
    await chunks.close();
    return null;
  }

  @override
  Future<void> cancel() => chunks.close();
}

class _Recorder extends Fake implements MobileVoiceRecorderService {
  @override
  bool isRecording = false;
  int stops = 0;
  bool tooShort = false;
  Completer<void>? pendingStop;
  @override
  Pcm16WavStreamWriter? get previewSource => null;
  @override
  Future<bool> hasPermission() async => true;
  @override
  Future<bool> start({
    void Function(double)? onLevel,
    bool checkPermission = true,
  }) async => isRecording = true;
  @override
  Future<void> cancel() async {
    isRecording = false;
  }

  @override
  Future<MobileVoiceStopResult> stop() async {
    stops++;
    await pendingStop?.future;
    if (tooShort) {
      isRecording = false;
      return const MobileVoiceStopResult(
        status: MobileVoiceStopStatus.tooShort,
      );
    }
    isRecording = false;
    return const MobileVoiceStopResult(
      status: MobileVoiceStopStatus.ok,
      draft: MobileVoiceDraft(filePath: 'voice.wav', durationMs: 60000),
    );
  }

  @override
  Future<String> encodeDraftToBase64(MobileVoiceDraft draft) async => 'AAAA';
  @override
  Future<void> deleteDraft(MobileVoiceDraft? draft) async {}
}

class _Env extends GatewayApiEnvironment {
  const _Env(this.httpClient);
  @override
  final http.Client httpClient;
}

http.Response _reply(String text) => http.Response.bytes(
  utf8.encode(jsonEncode({'ok': true, 'transcript': text})),
  200,
);

UnifiedComposerVoiceController _controller(
  MobileVoiceRecorderService recorder,
  DateTime Function() clock,
  List<ComposerVoiceNotice> notices,
  List<String> transcript, {
  MockClient? client,
}) =>
    UnifiedComposerVoiceController(
      recorder: recorder,
      coordinator: MobileVoiceCoordinator(),
      clock: clock,
      gatewayApi: GatewayApi(
        environment: _Env(client ?? MockClient((_) async => _reply('终稿'))),
      ),
      onNotice: notices.add,
      onTranscriptReady: (text, {required autoSend}) =>
          transcript.add(appendVoiceTranscript('@研发 ', text)),
    )..configure(
      authConfig: const AuthConfig(
        baseUrl: 'http://localhost:8787',
        username: 'tester',
        token: 'token',
      ),
      snapshot: const OfficeVoiceConfigSnapshot(
        asrReady: true,
        autoPolish: false,
      ),
      contextMode: 'chat_local',
    );

void main() {
  testWidgets('免手计时逐秒递增，50 秒预警，60 秒只收口一次，取消后停止计时', (tester) async {
    final recorder = _Recorder();
    final notices = <ComposerVoiceNotice>[], text = <String>[];
    final c = _controller(recorder, tester.binding.clock.now, notices, text);
    addTearDown(c.dispose);
    await c.beginRecording(startLocked: true);
    expect(c.elapsedSec, 0);
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: SizedBox(
            width: 320,
            child: ListenableBuilder(
              listenable: c,
              builder: (_, _) => Column(
                children: [
                  VoicePreviewOverlay(controller: c),
                  VoiceRecordingCapsuleContent(
                    controller: c,
                    height: 48,
                    onCancelLocked: () {},
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(seconds: 1));
    expect(c.elapsedSec, 1);
    expect(find.text('00:01'), findsOneWidget);
    expect(find.byType(VoiceLivePreviewCard), findsNothing);
    await tester.pump(const Duration(milliseconds: 500));
    expect(c.showListening, isTrue);
    await tester.pump(const Duration(milliseconds: 500));
    expect(c.elapsedSec, 2);
    await tester.pump(const Duration(seconds: 48));
    expect(c.elapsedSec, 50);
    expect(find.text('00:50 / 01:00'), findsOneWidget);
    await tester.pump(const Duration(seconds: 10));
    await tester.pumpAndSettle();
    expect(recorder.stops, 1);
    expect(notices, [ComposerVoiceNotice.reachedMaxDuration]);
    expect(text, ['@研发 终稿']);
    await c.beginRecording(startLocked: false);
    await tester.pump(const Duration(seconds: 1));
    c.updateDragDelta(-70, 0);
    await c.releasePointer();
    await tester.pump(const Duration(seconds: 65));
    expect(c.elapsedSec, 0);
    expect(c.livePreviewText, isEmpty);
    expect(recorder.stops, 1);
    expect(text, hasLength(1));
  });

  for (final cancel in [true, false]) {
    test('真实 PCM 预览不回填，${cancel ? "取消无残留" : "仅完整 WAV 定稿保留 @ 前缀"}', () async {
      final dir = await Directory.systemTemp.createTemp('live-');
      addTearDown(() => dir.delete(recursive: true));
      final backend = _Backend();
      final recorder = MobileVoiceRecorderService(
        backend: backend,
        tempDirProvider: () async => dir,
      );
      final text = <String>[], sizes = <int>[];
      final ready = Completer<void>();
      final c = _controller(
        recorder,
        DateTime.now,
        [],
        text,
        client: MockClient((request) async {
          expect(request.url.path, '/office/voice/transcribe');
          final wav = base64Decode(
            (jsonDecode(request.body) as Map<String, dynamic>)['audioBase64']
                as String,
          );
          sizes.add(wav.length);
          return _reply(sizes.length == 1 ? '预览' : '终稿');
        }),
      );
      addTearDown(c.dispose);
      c.addListener(() {
        if (c.livePreviewText == '预览' && !ready.isCompleted) ready.complete();
      });
      await c.beginRecording(startLocked: false);
      // 模拟轻声（RMS ≈ 0.009）和正常音量的 PCM，覆盖真实编码、请求及回填管线。
      final pcm = ByteData(38400);
      final amplitude = cancel ? 300 : 3200;
      for (var i = 0; i < pcm.lengthInBytes; i += 2) {
        pcm.setInt16(i, i % 160 < 80 ? amplitude : -amplitude, Endian.little);
      }
      backend.chunks.add(pcm.buffer.asUint8List());
      await ready.future.timeout(const Duration(seconds: 6));
      expect(text, isEmpty);
      backend.chunks.add(Uint8List(3200));
      if (cancel) c.updateDragDelta(-65, 0);
      final finish = c.releasePointer();
      if (!cancel) {
        expect(c.phase, ComposerVoicePhase.transcribing);
        expect(c.livePreviewText, '预览');
      }
      await finish;
      expect(sizes, cancel ? [38444] : [38444, 41644]);
      expect(c.livePreviewText, isEmpty);
      expect(text, cancel ? [] : ['@研发 终稿']);
      expect(dir.listSync(recursive: true).whereType<File>(), isEmpty);
    });
  }

  testWidgets('短屏两行与普通屏三行，溢出才渐隐，测试绑定无循环动画', (tester) async {
    Future<void> render(String text, double height) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmCharcoal(),
          home: MediaQuery(
            data: MediaQueryData(size: Size(360, height)),
            child: Material(
              child: Center(
                child: SizedBox(
                  width: 260,
                  child: VoiceLivePreviewCard(text: text),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
    }

    await render('短句', 800);
    expect(find.byType(ShaderMask), findsNothing);
    await render('长句重复测试' * 60, 800);
    expect(find.byType(ShaderMask), findsOneWidget);
    expect(tester.getSize(find.byType(VoiceLivePreviewCard)).height, 82);
    await render('长句重复测试' * 60, 380);
    expect(tester.getSize(find.byType(VoiceLivePreviewCard)).height, 62);
    expect(tester.takeException(), isNull);
  });

  for (final width in [320.0, 360.0]) {
    testWidgets('共存麦克风：${width}dp 聚焦、运行结束不断指、滑动与直发隔离', (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = Size(width, 700);
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      const auth = AuthConfig(
        baseUrl: 'http://localhost:8787',
        username: 'tester',
        token: 'token',
      );
      final caps = MobileVoiceCapabilityStore()
        ..setSnapshotForTest(
          auth,
          const OfficeVoiceConfigSnapshot(
            asrReady: true,
            autoPolish: false,
            directSendVoice: true,
          ),
        );
      final input = TextEditingController();
      final focus = FocusNode();
      final hasText = ValueNotifier(false);
      input.addListener(() => hasText.value = input.text.isNotEmpty);
      final recorder = _Recorder();
      final c = _controller(recorder, tester.binding.clock.now, [], []);
      final deps = AppDependencies(
        mobileVoiceCapabilityStore: caps,
        mobileVoiceRecorder: recorder,
        mobileVoiceCoordinator: MobileVoiceCoordinator(),
      );
      final sent = <String>[];
      var interrupts = 0;
      final files = <PendingSessionAttachmentModel>[];
      final refs = <WorkspaceFileReferenceModel>[];
      addTearDown(() {
        c.dispose();
        input.dispose();
        focus.dispose();
        hasText.dispose();
        caps.dispose();
      });

      Future<void> render({
        bool running = false,
        bool owned = false,
        bool busy = false,
      }) async {
        await tester.pumpWidget(
          AppScope(
            dependencies: deps,
            child: MaterialApp(
              theme: width == 320
                  ? AppThemeFactory.warmCharcoal()
                  : AppThemeFactory.warmPaper(),
              home: Scaffold(
                body: Align(
                  alignment: Alignment.bottomCenter,
                  child: UnifiedChatComposerShell(
                    key: ValueKey(owned),
                    controller: input,
                    focusNode: focus,
                    hasTextListenable: hasText,
                    hintText: '输入消息',
                    enabled: true,
                    submitting: busy,
                    canInterrupt: running,
                    onSubmit: () => sent.add(input.text),
                    onInterrupt: () => interrupts++,
                    pendingAttachments: files,
                    pendingWorkspaceFileRefs: refs,
                    voiceController: owned ? null : c,
                    voiceAuthConfig: auth,
                    actionIconKeyPrefix: 'case',
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.pump();
      }

      Finder action(String name) => find.byKey(ValueKey('case-$name'));
      final slot = action('voice-slot');
      final inline = action('inline-voice');
      await render();
      expect(action('voice'), findsOneWidget);
      expect(inline, findsNothing);
      await render(running: true, busy: true);
      expect(inline, findsNothing);
      await render(running: true);
      await tester.pump(const Duration(milliseconds: 350));
      expect(action('stop'), findsOneWidget);
      expect(tester.getSize(slot), const Size(44, 48));
      expect(
        tester.getCenter(action('stop')).dx - tester.getCenter(slot).dx,
        closeTo(50, 0.1),
      );
      final listener = tester.element(slot);
      final hold = await tester.startGesture(tester.getCenter(inline));
      await tester.pump();
      expect(action('stop'), findsNothing);
      expect(tester.element(slot), same(listener));
      await tester.pump(const Duration(seconds: 1));
      expect(c.elapsedSec, 1);
      await render();
      await tester.pump(const Duration(seconds: 1));
      expect(c.elapsedSec, 2);
      expect(tester.element(slot), same(listener));
      await hold.moveBy(const Offset(0, -52));
      await tester.pump();
      expect(c.phase, ComposerVoicePhase.lockHover);
      await hold.up();
      await tester.pump();
      expect(c.phase, ComposerVoicePhase.locked);
      await c.cancelActive();
      await tester.pump();
      expect(interrupts, 0);

      files.add(
        const PendingSessionAttachmentModel(
          name: 'a.txt',
          path: '/a.txt',
          size: 30,
        ),
      );
      await render();
      expect(inline, findsOneWidget);
      expect(action('send'), findsOneWidget);
      refs.add(
        const WorkspaceFileReferenceModel(
          name: 'b',
          path: '/b',
          size: 1,
          modifiedAt: null,
        ),
      );
      input.text = '@pm 草稿';
      await render(running: true);
      focus.requestFocus();
      await tester.pump();
      expect(find.byIcon(Icons.keyboard_hide_rounded), findsOneWidget);
      expect(tester.getSize(slot), const Size(44, 48));
      expect(
        tester.getSize(find.byType(TextField)).width,
        greaterThanOrEqualTo(110),
      );
      expect(tester.takeException(), isNull);
      final cancel = await tester.startGesture(tester.getCenter(inline));
      await tester.pump();
      await cancel.moveBy(const Offset(-56, 0));
      await tester.pump();
      expect(c.phase, ComposerVoicePhase.cancelPreview);
      await cancel.up();
      await tester.pump();
      expect(c.phase, ComposerVoicePhase.idle);
      recorder.tooShort = true;
      final short = await tester.startGesture(tester.getCenter(slot));
      await tester.pump(const Duration(milliseconds: 100));
      await short.up();
      await tester.pump();
      expect(recorder.stops, 1);
      recorder.tooShort = false;
      recorder.pendingStop = Completer<void>();
      final finish = await tester.startGesture(tester.getCenter(slot));
      await tester.pump();
      await tester.pump(const Duration(seconds: 1));
      await finish.up();
      await tester.pump();
      expect(c.phase, ComposerVoicePhase.transcribing);
      await tester.tap(find.byTooltip('取消识别'));
      await tester.pump();
      recorder.pendingStop!.complete();
      await tester.pump();
      expect(c.phase, ComposerVoicePhase.idle);
      expect(c.failedDraft, isNull);

      final background = await tester.startGesture(tester.getCenter(slot));
      await tester.pump();
      expect(c.isRecordingUi, isTrue);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      await tester.pump();
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await background.up();
      await tester.pump();
      expect(c.phase, ComposerVoicePhase.idle);
      expect(recorder.isRecording, isFalse);
      expect(input.text, '@pm 草稿');
      expect(sent, isEmpty);
      expect(interrupts, 0);
      expect(files.single.path, '/a.txt');
      expect(refs.single.path, '/b');

      // 使用输入栏自建控制器的真实回填入口，避免测试替身自行拼接或直接调用提交。
      await render(owned: true, running: true);
      final owned = tester
          .widget<VoicePreviewOverlay>(find.byType(VoicePreviewOverlay))
          .controller;
      owned.onTranscriptReady!(' 继续 ', autoSend: false);
      expect(input.text, '@pm 草稿 继续');
      expect(sent, isEmpty);
      owned.onTranscriptReady!('完成', autoSend: true);
      expect(sent, ['@pm 草稿 继续 完成']);
      expect(interrupts, 0);
      expect(files.single.path, '/a.txt');
      expect(refs.single.path, '/b');
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }
}
