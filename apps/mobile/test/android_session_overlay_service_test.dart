import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/services/android_session_overlay_service.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const channel = MethodChannel('rcodex/session_overlay');

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });

  test('读取并切换 Android 系统悬浮状态、提醒方式、桌宠角色与隐私开关', () async {
    final calls = <String>[];
    var displayMode = 'popup';
    var hideDetails = false;
    var character = 'classic';
    var overlaySize = 'standard';
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call.method);
          if (call.method == 'setDisplayMode') {
            displayMode = (call.arguments as Map)['displayMode'] as String;
          } else if (call.method == 'setHideDetails') {
            hideDetails = (call.arguments as Map)['hideDetails'] as bool;
          } else if (call.method == 'setCharacter') {
            character = (call.arguments as Map)['character'] as String;
          } else if (call.method == 'setOverlaySize') {
            overlaySize = (call.arguments as Map)['overlaySize'] as String;
          }
          return {
            'supported': true,
            'permissionGranted': call.method != 'getStatus',
            'enabled': call.method != 'disable' && call.method != 'getStatus',
            'running': call.method != 'disable' && call.method != 'getStatus',
            'message': '已更新',
            'displayMode': displayMode,
            'hideDetails': hideDetails,
            'character': character,
            'overlaySize': overlaySize,
          };
        });

    final service = ServiceRegistry.androidSessionOverlay;
    final initial = await service.getStatus();
    final enabled = await service.requestEnable();
    final docked = await service.setDisplayMode(
      AndroidOverlayDisplayMode.docked,
    );
    final large = await service.setOverlaySize(AndroidOverlaySize.large);
    final fox = await service.setCharacter(AndroidOverlayCharacter.fox);
    final masked = await service.setHideDetails(true);
    final disabled = await service.disable();

    expect(calls, [
      'getStatus',
      'requestEnable',
      'setDisplayMode',
      'setOverlaySize',
      'setCharacter',
      'setHideDetails',
      'disable',
    ]);
    expect(initial.permissionGranted, isFalse);
    expect(initial.displayMode, AndroidOverlayDisplayMode.popup);
    expect(initial.overlaySize, AndroidOverlaySize.standard);
    expect(initial.character, AndroidOverlayCharacter.classic);
    expect(enabled.enabled, isTrue);
    expect(docked.displayMode, AndroidOverlayDisplayMode.docked);
    expect(large.overlaySize, AndroidOverlaySize.large);
    expect(fox.character, AndroidOverlayCharacter.fox);
    expect(masked.hideDetails, isTrue);
    expect(disabled.enabled, isFalse);
    expect(
      AndroidOverlayCharacter.fromStorage('unknown-id'),
      AndroidOverlayCharacter.classic,
    );
    expect(
      AndroidOverlaySize.fromStorage('unknown-size'),
      AndroidOverlaySize.standard,
    );
  });

  test('缺少原生插件时安全降级为不支持', () async {
    final status = await ServiceRegistry.androidSessionOverlay.getStatus();

    expect(status.supported, isFalse);
    expect(status.enabled, isFalse);
    expect(status.running, isFalse);
    expect(status.displayMode, AndroidOverlayDisplayMode.popup);
    expect(status.hideDetails, isFalse);
  });
}
