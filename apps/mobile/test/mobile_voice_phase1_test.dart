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
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart' as mobile_api;
import 'package:remote_vibecoding_mobile/services/gateway_connection_resolver.dart';
import 'package:remote_vibecoding_mobile/services/voice/mobile_voice_capability_store.dart';
import 'package:remote_vibecoding_mobile/services/voice/mobile_voice_coordinator.dart';
import 'package:remote_vibecoding_mobile/services/voice/mobile_voice_recorder_service.dart';
import 'package:remote_vibecoding_mobile/shared/composer/unified_chat_composer_view.dart';
import 'package:remote_vibecoding_mobile/shared/composer/unified_composer_voice_controller.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';

class _FakeRecorderBackend implements VoiceRecorderBackend {
  bool granted = true;
  bool cancelled = false;
  bool stopped = false;
  String? currentPath;
  final ampController = StreamController<double>.broadcast();

  @override
  Future<bool> hasPermission() async => granted;

  @override
  Future<Stream<Uint8List>> startPcm16kStream() async => throw UnsupportedError('wav');

  @override
  Future<void> startWav16k(String outputPath) async {
    currentPath = outputPath;
    final f = File(outputPath);
    await f.create(recursive: true);
    // 写入 >44 字节的伪 WAV 文件
    await f.writeAsBytes(List<int>.filled(128, 1));
  }

  @override
  Future<String?> stop() async {
    stopped = true;
    return currentPath;
  }

  @override
  Future<void> cancel() async {
    cancelled = true;
  }

  @override
  Stream<double> onNormalizedAmplitude(Duration interval) => ampController.stream;

  @override
  Future<void> dispose() async {
    await ampController.close();
  }
}

class _MockEnv extends GatewayApiEnvironment {
  const _MockEnv(this._client);
  final http.Client _client;
  @override
  http.Client get httpClient => _client;
}

void main() {
  const auth = AuthConfig(
    baseUrl: 'http://127.0.0.1:8787',
    username: 'tester',
    token: 'tok',
  );

  test('MobileVoiceRecorderService: <600ms 误触拦截删文件，正常录音保留草稿', () async {
    final tempDir = await Directory.systemTemp.createTemp('rcodex_voice_test_');
    addTearDown(() async {
      if (await tempDir.exists()) await tempDir.delete(recursive: true);
    });

    var now = DateTime(2026, 12, 27, 18, 0, 0);
    final backend = _FakeRecorderBackend();
    final recorder = MobileVoiceRecorderService(
      backend: backend,
      tempDirProvider: () async => tempDir,
      clock: () => now,
    );

    // <600ms 拦截
    expect(await recorder.start(), isTrue);
    final shortPath = backend.currentPath!;
    now = now.add(const Duration(milliseconds: 350));
    final shortRes = await recorder.stop();
    expect(shortRes.status, MobileVoiceStopStatus.tooShort);
    expect(await File(shortPath).exists(), isFalse);

    // 正常 >=600ms 产出草稿
    expect(await recorder.start(), isTrue);
    now = now.add(const Duration(milliseconds: 1200));
    final okRes = await recorder.stop();
    expect(okRes.status, MobileVoiceStopStatus.ok);
    expect(okRes.draft, isNotNull);
    expect(await File(okRes.draft!.filePath).exists(), isTrue);

    await recorder.deleteDraft(okRes.draft);
    expect(await File(okRes.draft!.filePath).exists(), isFalse);
    await recorder.dispose();
  });

  test('UnifiedComposerVoiceController: 播录互斥、失败保音与重试成功恢复', () async {
    final tempDir = await Directory.systemTemp.createTemp('rcodex_voice_ctrl_');
    addTearDown(() async {
      if (await tempDir.exists()) await tempDir.delete(recursive: true);
    });

    var now = DateTime(2026, 12, 27, 18, 5, 0);
    var pausedPlayback = 0;
    var shouldFail = true;
    String? deliveredText;

    final coordinator = MobileVoiceCoordinator()
      ..registerPausePlaybackListener(() => pausedPlayback += 1);
    final recorder = MobileVoiceRecorderService(
      backend: _FakeRecorderBackend(),
      tempDirProvider: () async => tempDir,
      clock: () => now,
    );
    final mockHttp = MockClient((req) async {
      if (shouldFail) {
        return http.Response(
          jsonEncode({'ok': false, 'errorCode': 'VOICE_PROVIDER_UNAVAILABLE'}),
          503,
        );
      }
      return http.Response(
        jsonEncode({'ok': true, 'transcript': '请帮我检查构建'}),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
    });
    final ctrl = UnifiedComposerVoiceController(
      recorder: recorder,
      coordinator: coordinator,
      gatewayApi: GatewayApi(
        environment: _MockEnv(mockHttp),
      ),
      onTranscriptReady: (text, {required autoSend}) => deliveredText = text,
    )..configure(
        authConfig: auth,
        snapshot: const OfficeVoiceConfigSnapshot(
          asrReady: true,
          autoPolish: false,
          directSendVoice: false,
        ),
        contextMode: 'chat_local',
      );

    await ctrl.beginRecording(startLocked: false);
    expect(pausedPlayback, 1);
    expect(ctrl.phase, ComposerVoicePhase.holding);

    // 左滑取消预警与滑回恢复
    ctrl.updateDragDelta(-70, 0);
    expect(ctrl.phase, ComposerVoicePhase.cancelPreview);
    ctrl.updateDragDelta(-10, 0);
    expect(ctrl.phase, ComposerVoicePhase.holding);

    // 松手完成转写（服务端失败 → 保音恢复）
    now = now.add(const Duration(seconds: 2));
    await ctrl.finishRecording();
    expect(ctrl.failedDraft, isNotNull);
    expect(deliveredText, isNull);

    // 重试成功 → 填字并删除保音草稿
    shouldFail = false;
    await ctrl.retryFailedDraft();
    expect(deliveredText, '请帮我检查构建');
    expect(ctrl.failedDraft, isNull);

    ctrl.dispose();
    await recorder.dispose();
  });

  testWidgets('UnifiedChatComposerShell 单圆钮 5 级优先级与协作群 @ 前缀保留（零超时）', (
    tester,
  ) async {
    final textCtrl = TextEditingController(text: '@pm');
    final focusNode = FocusNode();
    final hasText = ValueNotifier<bool>(true);
    final coordinator = MobileVoiceCoordinator();
    final capStore = MobileVoiceCapabilityStore()
      ..setSnapshotForTest(
        auth,
        const OfficeVoiceConfigSnapshot(asrReady: true, autoPolish: false),
      );
    final tempDir = Directory.systemTemp.createTempSync('rcodex_voice_ui_');
    addTearDown(() {
      textCtrl.dispose();
      focusNode.dispose();
      hasText.dispose();
      capStore.dispose();
      if (tempDir.existsSync()) tempDir.deleteSync(recursive: true);
    });

    final voiceCtrl = UnifiedComposerVoiceController(
      recorder: MobileVoiceRecorderService(
        backend: _FakeRecorderBackend(),
        tempDirProvider: () async => tempDir,
      ),
      coordinator: coordinator,
      onTranscriptReady: (text, {required autoSend}) {
        final cur = textCtrl.text;
        textCtrl.text = cur.trim().isNotEmpty ? '${cur.trimRight()} $text' : text;
      },
    )..configure(
        authConfig: auth,
        snapshot: const OfficeVoiceConfigSnapshot(asrReady: true),
        contextMode: 'chat_local',
      );
    addTearDown(voiceCtrl.dispose);

    Widget buildApp({required bool canInterrupt, required bool submitting}) {
      return AppScope(
        dependencies: AppDependencies(
          mobileVoiceCapabilityStore: capStore,
          mobileVoiceCoordinator: coordinator,
        ),
        child: MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: Align(
              alignment: Alignment.bottomCenter,
              child: UnifiedChatComposerShell(
                controller: textCtrl,
                focusNode: focusNode,
                hasTextListenable: hasText,
                hintText: '输入消息',
                enabled: true,
                submitting: submitting,
                canInterrupt: canInterrupt,
                onSubmit: () {},
                voiceAuthConfig: auth,
                voiceController: voiceCtrl,
                preserveVoiceDraftPrefix: true,
                actionIconKeyPrefix: 'test-act',
              ),
            ),
          ),
        ),
      );
    }

    // 1. 有输入 → 发送态（#3 优先级高于语音 #4）
    await tester.pumpWidget(buildApp(canInterrupt: true, submitting: false));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('test-act-send')), findsOneWidget);

    // 2. 空输入 + 运行中 → 停止态（#2 优先级高于语音 #4）
    textCtrl.clear();
    hasText.value = false;
    await tester.pumpWidget(buildApp(canInterrupt: true, submitting: false));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('test-act-stop')), findsOneWidget);

    // 3. 忙碌态 → 忙碌图标（#1 最高优先级）
    await tester.pumpWidget(buildApp(canInterrupt: true, submitting: true));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('test-act-busy')), findsOneWidget);

    // 4. 空输入 + 非运行 + asrReady → 语音态（#4）
    await tester.pumpWidget(buildApp(canInterrupt: false, submitting: false));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('test-act-voice')), findsOneWidget);

    // 5. 协作群 @ 前缀保留验证
    textCtrl.text = '@pm';
    voiceCtrl.onTranscriptReady?.call('帮我整理方案', autoSend: false);
    expect(textCtrl.text, '@pm 帮我整理方案');
  });

  testWidgets('按住 ≥300ms 浮现锁扣胶囊时 Listener 不重建且松手正常收口', (
    tester,
  ) async {
    final textCtrl = TextEditingController();
    final focusNode = FocusNode();
    final hasText = ValueNotifier<bool>(false);
    final coordinator = MobileVoiceCoordinator();
    final capStore = MobileVoiceCapabilityStore()
      ..setSnapshotForTest(
        auth,
        const OfficeVoiceConfigSnapshot(asrReady: true, autoPolish: false),
      );
    final tempDir = Directory.systemTemp.createTempSync('rcodex_voice_lock_');
    final backend = _FakeRecorderBackend();
    final recorder = MobileVoiceRecorderService(
      backend: backend,
      tempDirProvider: () async => tempDir,
    );
    final voiceCtrl = UnifiedComposerVoiceController(
      recorder: recorder,
      coordinator: coordinator,
    )..configure(
        authConfig: auth,
        snapshot: const OfficeVoiceConfigSnapshot(
          asrReady: true,
          autoPolish: false,
        ),
        contextMode: 'chat_local',
      );
    addTearDown(() {
      voiceCtrl.dispose();
      textCtrl.dispose();
      focusNode.dispose();
      hasText.dispose();
      capStore.dispose();
      if (tempDir.existsSync()) tempDir.deleteSync(recursive: true);
    });

    await tester.pumpWidget(
      AppScope(
        dependencies: AppDependencies(
          mobileVoiceCapabilityStore: capStore,
          mobileVoiceCoordinator: coordinator,
        ),
        child: MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: Align(
              alignment: Alignment.bottomCenter,
              child: UnifiedChatComposerShell(
                controller: textCtrl,
                focusNode: focusNode,
                hasTextListenable: hasText,
                hintText: '输入消息',
                enabled: true,
                submitting: false,
                onSubmit: () {},
                voiceAuthConfig: auth,
                voiceController: voiceCtrl,
                actionIconKeyPrefix: 'hold-act',
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final buttonFinder = find.byKey(const ValueKey('hold-act-voice'));
    expect(buttonFinder, findsOneWidget);
    final listenerFinder = find
        .ancestor(of: buttonFinder, matching: find.byType(Listener))
        .first;
    final listenerElementBefore = tester.element(listenerFinder);

    await tester.runAsync(() => recorder.cleanupStaleDrafts());
    final gesture = await tester.startGesture(tester.getCenter(buttonFinder));
    for (var i = 0; i < 15 && voiceCtrl.phase != ComposerVoicePhase.holding; i++) {
      await tester.pump();
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    }
    await tester.pump();
    expect(voiceCtrl.phase, ComposerVoicePhase.holding);
    await tester.pump(const Duration(milliseconds: 300));
    expect(voiceCtrl.showLockPill, isTrue);

    // 核心断言：锁扣浮现前后 Listener Element 必须同一实例，未被 unmount 重建。
    final listenerElementAfter = tester.element(listenerFinder);
    expect(identical(listenerElementBefore, listenerElementAfter), isTrue);

    // 左滑取消再松手应正常触发取消收口（不会卡死在录音态）
    await gesture.moveBy(const Offset(-80, 0));
    await tester.pump();
    expect(voiceCtrl.phase, ComposerVoicePhase.cancelPreview);
    await gesture.up();
    for (var i = 0; i < 10 && voiceCtrl.phase != ComposerVoicePhase.idle; i++) {
      await tester.pump();
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    }
    await tester.pump();
    expect(voiceCtrl.phase, ComposerVoicePhase.idle);
  });

  test('默认语音能力与转写控制器必须注入 Mobile 传输环境（支持 Relay E2EE 与自动选路）', () async {
    final store = MobileVoiceCapabilityStore();
    addTearDown(store.dispose);
    final storeApi = store.gatewayApiForTest;
    expect(storeApi, isA<mobile_api.GatewayApi>());
    expect(storeApi.environment, isA<mobile_api.MobileGatewayApiEnvironment>());
    expect(storeApi.resolver, isA<GatewayConnectionResolver>());

    final recorder = MobileVoiceRecorderService(backend: _FakeRecorderBackend());
    final coordinator = MobileVoiceCoordinator();
    final ctrl = UnifiedComposerVoiceController(
      recorder: recorder,
      coordinator: coordinator,
    );
    addTearDown(() async {
      ctrl.dispose();
      await recorder.dispose();
    });
    final ctrlApi = ctrl.gatewayApiForTest;
    expect(ctrlApi, isA<mobile_api.GatewayApi>());
    expect(ctrlApi.environment, isA<mobile_api.MobileGatewayApiEnvironment>());
    expect(ctrlApi.resolver, isA<GatewayConnectionResolver>());
  });
}
