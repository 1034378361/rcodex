import 'package:flutter/foundation.dart' show ValueNotifier;
import 'package:flutter/services.dart';

import '../l10n/app_text.dart';

enum AndroidOverlayDisplayMode {
  popup('popup'),
  docked('docked');

  const AndroidOverlayDisplayMode(this.storageValue);

  final String storageValue;

  static AndroidOverlayDisplayMode fromStorage(String? raw) {
    return switch (raw?.trim().toLowerCase()) {
      'docked' => AndroidOverlayDisplayMode.docked,
      _ => AndroidOverlayDisplayMode.popup,
    };
  }
}

/// 悬浮窗三档离散大小（小 / 标准 / 大，缺失或非法值默认兜底标准档）。
enum AndroidOverlaySize {
  small('small', '小'),
  standard('standard', '标准'),
  large('large', '大');

  const AndroidOverlaySize(this.storageValue, this.label);

  final String storageValue;
  final String label;

  static AndroidOverlaySize fromStorage(String? raw) {
    return switch (raw?.trim().toLowerCase()) {
      'small' => AndroidOverlaySize.small,
      'large' => AndroidOverlaySize.large,
      _ => AndroidOverlaySize.standard,
    };
  }
}

/// 7 位桌宠角色（与插件 rcodex.cowgirl-pet 权威清单一致）。
enum AndroidOverlayCharacter {
  classic('classic', '经典小牛娘', isPortrait: false),
  foxQ('fox-q', '橘焰狐娘', isPortrait: false),
  deerQ('deer-q', '霜枝鹿娘', isPortrait: false),
  cowMaidQ('cow-maid-q', '暖乳牛娘', isPortrait: false),
  fox('fox', '橘焰狐娘', isPortrait: true),
  deer('deer', '霜枝鹿娘', isPortrait: true),
  cowMaid('cow-maid', '暖乳牛娘', isPortrait: true);

  const AndroidOverlayCharacter(
    this.storageValue,
    this.label, {
    required this.isPortrait,
  });

  final String storageValue;
  final String label;
  final bool isPortrait;

  String get groupLabel => isPortrait ? '立绘' : 'Q版';

  static const List<AndroidOverlayCharacter> qCharacters = [
    classic,
    foxQ,
    deerQ,
    cowMaidQ,
  ];

  static const List<AndroidOverlayCharacter> portraitCharacters = [
    fox,
    deer,
    cowMaid,
  ];

  static AndroidOverlayCharacter fromStorage(String? raw) {
    final normalized = raw?.trim().toLowerCase() ?? '';
    for (final item in values) {
      if (item.storageValue == normalized) {
        return item;
      }
    }
    return classic;
  }
}

class AndroidSessionOverlayStatus {
  const AndroidSessionOverlayStatus({
    required this.supported,
    required this.permissionGranted,
    required this.enabled,
    required this.running,
    required this.message,
    this.displayMode = AndroidOverlayDisplayMode.popup,
    this.hideDetails = false,
    this.character = AndroidOverlayCharacter.classic,
    this.overlaySize = AndroidOverlaySize.standard,
  });

  final bool supported;
  final bool permissionGranted;
  final bool enabled;
  final bool running;
  final String message;
  final AndroidOverlayDisplayMode displayMode;
  final bool hideDetails;
  final AndroidOverlayCharacter character;
  final AndroidOverlaySize overlaySize;

  AndroidSessionOverlayStatus copyWith({
    bool? supported,
    bool? permissionGranted,
    bool? enabled,
    bool? running,
    String? message,
    AndroidOverlayDisplayMode? displayMode,
    bool? hideDetails,
    AndroidOverlayCharacter? character,
    AndroidOverlaySize? overlaySize,
  }) {
    return AndroidSessionOverlayStatus(
      supported: supported ?? this.supported,
      permissionGranted: permissionGranted ?? this.permissionGranted,
      enabled: enabled ?? this.enabled,
      running: running ?? this.running,
      message: message ?? this.message,
      displayMode: displayMode ?? this.displayMode,
      hideDetails: hideDetails ?? this.hideDetails,
      character: character ?? this.character,
      overlaySize: overlaySize ?? this.overlaySize,
    );
  }

  factory AndroidSessionOverlayStatus.fromJson(Map<dynamic, dynamic>? json) {
    return AndroidSessionOverlayStatus(
      supported: json?['supported'] == true,
      permissionGranted: json?['permissionGranted'] == true,
      enabled: json?['enabled'] == true,
      running: json?['running'] == true,
      message: json?['message']?.toString() ?? AppText.current('系统悬浮状态未知。'),
      displayMode: AndroidOverlayDisplayMode.fromStorage(
        json?['displayMode']?.toString(),
      ),
      hideDetails: json?['hideDetails'] == true,
      character: AndroidOverlayCharacter.fromStorage(
        json?['character']?.toString(),
      ),
      overlaySize: AndroidOverlaySize.fromStorage(
        json?['overlaySize']?.toString(),
      ),
    );
  }
}

class AndroidSessionOverlayService {
  AndroidSessionOverlayService();

  static final _revision = ValueNotifier<int>(0);
  static final _issue = ValueNotifier<String?>(null);
  static bool _observing = false;

  static void _observeCache() {
    if (_observing) return;
    _observing = true;
    const channel = MethodChannel('rcodex/mascot_cache');
    channel.setMethodCallHandler((call) async {
      if (call.method == 'updated') {
        _issue.value = null;
        _revision.value++;
      } else if (call.method == 'unavailable') {
        _issue.value = call.arguments as String?;
      }
    });
  }

  ValueNotifier<int> get previewRevision => _revision;
  ValueNotifier<String?> get assetIssue => _issue;

  static const MethodChannel _channel = MethodChannel('rcodex/session_overlay');

  Future<AndroidSessionOverlayStatus> getStatus() {
    return _invokeStatus('getStatus');
  }

  Future<AndroidSessionOverlayStatus> requestEnable() {
    return _invokeStatus('requestEnable');
  }

  Future<AndroidSessionOverlayStatus> disable() {
    return _invokeStatus('disable');
  }

  Future<AndroidSessionOverlayStatus> setDisplayMode(
    AndroidOverlayDisplayMode mode,
  ) {
    return _invokeStatus(
      'setDisplayMode',
      arguments: {'displayMode': mode.storageValue},
    );
  }

  Future<AndroidSessionOverlayStatus> setHideDetails(bool hideDetails) {
    return _invokeStatus(
      'setHideDetails',
      arguments: {'hideDetails': hideDetails},
    );
  }

  Future<AndroidSessionOverlayStatus> setCharacter(
    AndroidOverlayCharacter character,
  ) async {
    final result = await _channel.invokeMapMethod<String, dynamic>(
      'setCharacter',
      {'character': character.storageValue},
    );
    if (result?['assetResult'] != 'CANCELLED') _readIssue(result);
    return AndroidSessionOverlayStatus.fromJson(result);
  }

  Future<AndroidSessionOverlayStatus> setOverlaySize(
    AndroidOverlaySize size,
  ) {
    return _invokeStatus(
      'setOverlaySize',
      arguments: {'overlaySize': size.storageValue},
      rethrowOnPlatformError: true,
    );
  }

  /// 设置页只读取已缓存的预览。
  Future<Uint8List?> loadCharacterPreview(
    AndroidOverlayCharacter character, {
    required bool animated,
  }) async {
    try {
      final bytes = await _channel.invokeMethod<Uint8List>(
        'loadCharacterPreview',
        {'character': character.storageValue, 'animated': animated},
      );
      if (bytes != null && bytes.isNotEmpty) {
        return bytes;
      }
      return null;
    } on MissingPluginException {
      return null;
    } on PlatformException {
      return null;
    }
  }

  /// 主 App 内打开/浏览协作群、智能体或会话时同步通知原生端标记已读，避免退回桌面出现假未读。
  Future<void> markTargetSeen({
    required String namespaceId,
    required String targetKind,
    required String targetId,
    String? resultMarker,
    String? urgentMarker,
  }) async {
    final normalizedId = targetId.trim();
    if (normalizedId.isEmpty) return;
    try {
      await _channel.invokeMethod<bool>('markTargetSeen', {
        'namespaceId': namespaceId.trim().isEmpty
            ? 'default'
            : namespaceId.trim(),
        'targetKind': targetKind.trim().isEmpty ? 'session' : targetKind.trim(),
        'targetId': normalizedId,
        if (resultMarker != null && resultMarker.trim().isNotEmpty)
          'resultMarker': resultMarker.trim(),
        if (urgentMarker != null && urgentMarker.trim().isNotEmpty)
          'urgentMarker': urgentMarker.trim(),
      });
    } on MissingPluginException {
      // 非 Android 平台或测试未挂载通道时静默忽略。
    } on PlatformException {
      // 同步标已读不阻断主界面跳转。
    }
  }

  // 自动下载可能早于 Flutter 设置页初始化，首次查询需补读原生结果。
  void _readIssue(Map<String, dynamic>? result) {
    final issue = result?['assetIssue'] as String?;
    _issue.value = issue == null || issue.isEmpty ? null : issue;
  }

  Future<AndroidSessionOverlayStatus> _invokeStatus(
    String method, {
    Map<String, dynamic>? arguments,
    bool rethrowOnPlatformError = false,
  }) async {
    try {
      _observeCache();
      final result = await _channel.invokeMapMethod<String, dynamic>(
        method,
        arguments,
      );
      _readIssue(result);
      return AndroidSessionOverlayStatus.fromJson(result);
    } on MissingPluginException {
      return AndroidSessionOverlayStatus(
        supported: false,
        permissionGranted: false,
        enabled: false,
        running: false,
        message: AppText.current('当前平台暂不支持系统悬浮。'),
      );
    } on PlatformException catch (error) {
      if (rethrowOnPlatformError) rethrow;
      return AndroidSessionOverlayStatus(
        supported: true,
        permissionGranted: false,
        enabled: false,
        running: false,
        message: error.message ?? AppText.current('系统悬浮切换失败，请稍后重试。'),
      );
    }
  }
}
