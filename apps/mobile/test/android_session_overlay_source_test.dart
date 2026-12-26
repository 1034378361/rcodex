import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('Android 桌面悬浮窗 2.0 使用小牛娘三态轻量提醒与熄屏守卫', () {
    final manifest = File(
      'android/app/src/main/AndroidManifest.xml',
    ).readAsStringSync();
    final controller = File(
      'android/app/src/main/kotlin/com/liuwei/'
      'remote_vibecoding_mobile/overlay/SessionOverlayController.kt',
    ).readAsStringSync();
    final visuals = File(
      'android/app/src/main/kotlin/com/liuwei/'
      'remote_vibecoding_mobile/overlay/MascotOverlayViewFactory.kt',
    ).readAsStringSync();
    final policy = File(
      'android/app/src/main/kotlin/com/liuwei/'
      'remote_vibecoding_mobile/overlay/MascotReminderPolicy.kt',
    ).readAsStringSync();
    final loader = File(
      'android/app/src/main/kotlin/com/liuwei/'
      'remote_vibecoding_mobile/overlay/MascotAssetLoader.kt',
    ).readAsStringSync();
    final gesture = File(
      'android/app/src/main/kotlin/com/liuwei/'
      'remote_vibecoding_mobile/overlay/SessionOverlayLongPressLayout.kt',
    ).readAsStringSync();
    final guard = File(
      'android/app/src/main/kotlin/com/liuwei/'
      'remote_vibecoding_mobile/background/BackgroundGuardService.kt',
    ).readAsStringSync();

    // 旧版大面板与像素头像文件已彻底清理
    expect(
      File(
        'android/app/src/main/kotlin/com/liuwei/'
        'remote_vibecoding_mobile/overlay/SessionOverlayViewFactory.kt',
      ).existsSync(),
      isFalse,
    );
    expect(
      File(
        'android/app/src/main/kotlin/com/liuwei/'
        'remote_vibecoding_mobile/overlay/SessionOverlayPixelAvatarView.kt',
      ).existsSync(),
      isFalse,
    );

    expect(manifest, contains('android.permission.SYSTEM_ALERT_WINDOW'));
    expect(controller, contains('TYPE_APPLICATION_OVERLAY'));
    expect(controller, contains('FLAG_NOT_FOCUSABLE'));
    expect(controller, contains('FLAG_LAYOUT_NO_LIMITS'));
    expect(controller, isNot(contains('MATCH_PARENT')));
    expect(controller, contains('WindowState.HIDDEN'));
    expect(controller, contains('WindowState.DOCKED'));
    expect(controller, contains('WindowState.BUBBLE'));
    expect(controller, isNot(contains('WindowMode.PANEL')));

    expect(visuals, contains('const val MAX_BUBBLE_WINDOW_WIDTH_DP = 292'));
    expect(visuals, contains('const val BUBBLE_MASCOT_SIZE_DP = 80'));
    expect(visuals, contains('const val DOCKED_MASCOT_SIZE_DP = 80'));
    expect(visuals, contains('const val PORTRAIT_BUBBLE_TOP_MARGIN_DP = 10'));
    expect(visuals, contains('systemGestureExclusionRects'));
    expect(visuals, contains('background = null'));
    expect(controller, contains('renderedCharacter'));
    expect(controller, contains('renderedSize'));
    // v2.1 彻底去数字角标与多余留白
    expect(visuals, isNot(contains('createUnreadBadgeView')));
    expect(visuals, isNot(contains('DOCKED_BADGE_OVERHANG_DP')));
    expect(visuals, isNot(contains('BADGE_HEIGHT_DP')));

    expect(policy, contains('GLOBAL_BUBBLE_GAP_MS = 8_000L'));
    expect(policy, contains('SAME_SOURCE_COOLDOWN_MS = 45_000L'));
    expect(policy, contains('MESSAGE_AUTO_DISMISS_MS = 4_500L'));
    expect(policy, contains('URGENT_AUTO_DISMISS_MS = 6_000L'));
    expect(policy, contains('SLEEP_IDLE_THRESHOLD_MS = 300_000L'));

    expect(loader, contains('AnimatedImageDrawable'));
    expect(loader, contains('ANIMATOR_DURATION_SCALE'));
    expect(loader, contains('as? AnimatedImageDrawable)?.stop()'));

    expect(gesture, contains('LONG_PRESS_DRAG_TIMEOUT_MS = 260L'));
    expect(gesture, contains('HapticFeedbackConstants.LONG_PRESS'));
    expect(gesture, contains('shouldSwipeDismiss'));

    expect(guard, contains('ACTION_SCREEN_OFF'));
    expect(guard, contains('ACTION_SCREEN_ON'));
    expect(guard, contains('ACTION_USER_PRESENT'));
    expect(guard, contains('SCREEN_OFF_GUARD_DELAY_MS = 90_000L'));
    expect(guard, contains('sessionOverlayController.setScreenInteractive'));
    expect(guard, contains('summary.primaryFocus'));
    expect(guard, contains('桌宠消息提醒运行中'));
    expect(guard, contains('离开 rCodex 后有新消息轻巧提醒'));
    expect(guard, isNot(contains('rCodex 会话悬浮运行中')));
    expect(guard, isNot(contains('小牛娘消息提醒运行中')));
    expect(guard, isNot(contains('离开 rCodex 后显示会话切换浮窗')));

    // 仅内置 1 套 classic 经典小牛娘（6 枚 WebP，<= 0.4 MB）作缺省兜底，其余 6 位新角色继续走远程鉴权下载与离线缓存
    final bundledFiles = Directory('android/app/src/main/assets/cowgirl')
        .listSync(recursive: true)
        .whereType<File>()
        .toList();
    expect(bundledFiles.length, 6);
    var bundledBytes = 0;
    for (final mood in [
      'completed',
      'approval',
      'failed',
      'idle',
      'running',
      'sleep',
    ]) {
      final f = File('android/app/src/main/assets/cowgirl/classic/$mood.webp');
      expect(f.existsSync(), isTrue, reason: '缺少内置 classic/$mood.webp');
      bundledBytes += f.lengthSync();
    }
    expect(bundledBytes, lessThanOrEqualTo((0.4 * 1024 * 1024).round()));
    expect(loader, contains('bundledAssetPath'));
    const root = '../../plugins/rcodex.cowgirl-pet';
    final plugin =
        jsonDecode(File('$root/rcodex-plugin.json').readAsStringSync()) as Map;
    final widgets = (plugin['contributes'] as Map)['widgets'] as List;
    final characters = (widgets.first as Map)['characters'] as Map;
    for (final id in [
      'classic',
      'fox-q',
      'deer-q',
      'cow-maid-q',
      'fox',
      'deer',
      'cow-maid',
    ]) {
      for (final mood in [
        'completed',
        'approval',
        'failed',
        'idle',
        'running',
        'sleep',
      ]) {
        final path = id == 'classic'
            ? './assets/$mood.webp'
            : './assets/$id/$mood.gif';
        final states = (characters[id] as Map)['states'] as Map;
        expect((states[mood] as Map)['asset'], path);
        expect(
          File('$root/$path').lengthSync(),
          inInclusiveRange(1, 2 * 1024 * 1024),
        );
      }
    }
  });

  test('MainActivity 与桥接提供悬浮权限、展示模式与会话直达', () {
    final activity = File(
      'android/app/src/main/kotlin/com/liuwei/'
      'remote_vibecoding_mobile/MainActivity.kt',
    ).readAsStringSync();
    final bridge = File(
      'android/app/src/main/kotlin/com/liuwei/'
      'remote_vibecoding_mobile/overlay/SessionOverlayActivityBridge.kt',
    ).readAsStringSync();
    final nativeSource = '$activity\n$bridge';

    expect(nativeSource, contains('rcodex/session_overlay'));
    expect(nativeSource, contains('ACTION_MANAGE_OVERLAY_PERMISSION'));
    expect(nativeSource, contains('setDisplayMode'));
    expect(nativeSource, contains('setHideDetails'));
    expect(nativeSource, contains('setCharacter'));
    expect(nativeSource, contains('setOverlaySize'));
    expect(nativeSource, contains('loadCharacterPreview'));
    expect(nativeSource, contains('markTargetSeen'));
    expect(nativeSource, contains('consumePendingOpenRequest'));
    expect(activity, contains('override fun onNewIntent'));
    expect(nativeSource, contains('invokeMethod("openSession"'));
    expect(nativeSource, contains('EXTRA_OPEN_REQUEST_ID'));
    expect(activity, contains('FLAG_ACTIVITY_SINGLE_TOP'));
  });
}
