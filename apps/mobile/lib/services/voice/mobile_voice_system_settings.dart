import 'package:flutter/services.dart';

/// 打开当前 App 的系统权限设置页（复用既有 `rcodex/sound_cue` 原生通道，零新增权限插件）。
Future<bool> openMobileAppSettings({
  MethodChannel channel = const MethodChannel('rcodex/sound_cue'),
}) async {
  try {
    final opened = await channel.invokeMethod<bool>('openAppSettings');
    return opened == true;
  } catch (_) {
    return false;
  }
}
