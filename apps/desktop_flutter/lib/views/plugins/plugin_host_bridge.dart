/// Desktop 插件宿主 `rcodex-host-bridge/v1` 协议状态机与隔离薄宿主壳 HTML 生成器。
/// 1:1 对齐 Console apps/console/src/lib/plugin-host-bridge.ts。
library;

import 'dart:async';
import 'dart:collection';
import 'dart:convert';
import 'dart:math';

import 'package:rcodex_protocol/services/gateway_api_exception.dart';

const String kPluginHostProtocol = 'rcodex-host-bridge/v1';
const Duration kDefaultBridgeHandshakeTimeout = Duration(seconds: 8);
const int kMaxBridgeSeenReqIds = 500;

/// 生成 256-bit 防伪造随机会话 Nonce（64 位十六进制串）。
String generatePluginSessionNonce() {
  final rng = Random.secure();
  final buf = StringBuffer();
  for (var i = 0; i < 32; i++) {
    buf.write(rng.nextInt(256).toRadixString(16).padLeft(2, '0'));
  }
  return buf.toString();
}

final class BridgeInitContext {
  const BridgeInitContext({
    required this.pluginId,
    required this.slotId,
    required this.theme,
    this.themeTokens = const {},
    this.locale = 'zh-CN',
    this.grantedCapabilities = const [],
    this.activeWorkspaceId,
    this.initialPayload,
  });

  final String pluginId;
  final String slotId;
  final String theme;
  final Map<String, String> themeTokens;
  final String locale;
  final List<String> grantedCapabilities;
  final String? activeWorkspaceId;
  final Object? initialPayload;

  Map<String, dynamic> toJson() => {
    'pluginId': pluginId,
    'slotId': slotId,
    'theme': theme,
    if (themeTokens.isNotEmpty) 'themeTokens': themeTokens,
    'locale': locale,
    'grantedCapabilities': grantedCapabilities,
    if (activeWorkspaceId != null && activeWorkspaceId!.isNotEmpty)
      'activeWorkspaceId': activeWorkspaceId,
    if (initialPayload != null) 'initialPayload': initialPayload,
  };
}

final class BridgeUiHandlers {
  const BridgeUiHandlers({
    required this.getContext,
    required this.notify,
    required this.confirm,
    required this.openFile,
    required this.openPanel,
    required this.runCommand,
  });

  final Map<String, dynamic> Function() getContext;
  final FutureOr<void> Function(String level, String message) notify;
  final Future<bool> Function({
    required String title,
    String? description,
    String? confirmText,
  })
  confirm;
  final FutureOr<void> Function(String relPath, {String? viewerId}) openFile;
  final FutureOr<void> Function(String panelId, Object? payload) openPanel;
  final FutureOr<void> Function(String commandId, Object? args) runCommand;
}

final class BridgeRpcException implements Exception {
  const BridgeRpcException(this.code, this.message, {this.retryAfterMs});

  final String code;
  final String message;
  final int? retryAfterMs;
}

/// 将 Gateway HTTP/API 异常映射为 Bridge 标准错误码。
({String code, String message, int? retryAfterMs}) mapPluginRpcError(
  Object err,
) {
  if (err is BridgeRpcException) {
    return (code: err.code, message: err.message, retryAfterMs: err.retryAfterMs);
  }
  if (err is GatewayApiException) {
    final rawCode = (err.code ?? '').toUpperCase();
    final mapped = switch (err.statusCode) {
      403 => rawCode.contains('DISABLED') ? 'PLUGIN_DISABLED' : 'PERMISSION_DENIED',
      404 => 'NOT_FOUND',
      400 || 422 => 'INVALID_PARAMS',
      429 => 'RATE_LIMITED',
      _ => rawCode.isNotEmpty ? rawCode : 'INTERNAL_ERROR',
    };
    return (code: mapped, message: err.message, retryAfterMs: null);
  }
  return (code: 'INTERNAL_ERROR', message: '$err', retryAfterMs: null);
}

/// 宿主侧 `rcodex-host-bridge/v1` 状态机：
/// - 校验 256-bit `sessionNonce` 与 `reqId` 500 条有界去重；
/// - 本地处置 `ui.*` 方法，其余能力转发至网关 RPC；
/// - 8s 握手超时回调与事件实时推送。
final class PluginHostBridge {
  PluginHostBridge({
    required this.context,
    required this.uiHandlers,
    required this.invokeRpc,
    required this.postToSandbox,
    this.onReady,
    this.onHandshakeTimeout,
    this.onPermissionDenied,
    this.handshakeTimeout = kDefaultBridgeHandshakeTimeout,
    String? sessionNonce,
  }) : sessionNonce = sessionNonce ?? generatePluginSessionNonce() {
    if (handshakeTimeout > Duration.zero) {
      _handshakeTimer = Timer(handshakeTimeout, () {
        if (_destroyed || _ready) return;
        onHandshakeTimeout?.call();
      });
    }
  }

  final BridgeInitContext context;
  final BridgeUiHandlers uiHandlers;
  final Future<Object?> Function(String method, Map<String, dynamic> params)
  invokeRpc;
  final void Function(Map<String, dynamic> frame) postToSandbox;
  final void Function()? onReady;
  final void Function()? onHandshakeTimeout;
  final void Function(String method, String message)? onPermissionDenied;
  final Duration handshakeTimeout;
  final String sessionNonce;

  final LinkedHashSet<String> _seenReqIds = LinkedHashSet<String>();
  Timer? _handshakeTimer;
  bool _ready = false;
  bool _destroyed = false;

  bool get isReady => _ready && !_destroyed;
  bool get isDestroyed => _destroyed;

  /// 处理来自沙箱薄壳转发的协议帧。
  Future<void> handleIncomingFrame(Map<String, dynamic> frame) async {
    if (_destroyed) return;
    if (frame['protocol'] != kPluginHostProtocol) return;
    final type = frame['type']?.toString() ?? '';

    if (type == 'bridge:hello') {
      _handshakeTimer?.cancel();
      _handshakeTimer = null;
      _ready = true;
      final live = uiHandlers.getContext();
      final merged = BridgeInitContext(
        pluginId: context.pluginId,
        slotId: context.slotId,
        theme: live['theme']?.toString() ?? context.theme,
        themeTokens: live['themeTokens'] is Map
            ? (live['themeTokens'] as Map).map(
                (k, v) => MapEntry('$k', '$v'),
              )
            : context.themeTokens,
        locale: live['locale']?.toString() ?? context.locale,
        grantedCapabilities: context.grantedCapabilities,
        activeWorkspaceId: context.activeWorkspaceId,
        initialPayload: live.containsKey('initialPayload')
            ? live['initialPayload']
            : context.initialPayload,
      );
      postToSandbox({
        'protocol': kPluginHostProtocol,
        'type': 'bridge:init',
        'sessionNonce': sessionNonce,
        'context': merged.toJson(),
      });
      onReady?.call();
      return;
    }

    if (type != 'bridge:req') return;
    if (!_ready || frame['sessionNonce'] != sessionNonce) return;

    final reqId = frame['reqId']?.toString() ?? '';
    final method = frame['method']?.toString() ?? '';
    if (reqId.isEmpty || method.isEmpty || _seenReqIds.contains(reqId)) return;

    if (_seenReqIds.length >= kMaxBridgeSeenReqIds) {
      _seenReqIds.remove(_seenReqIds.first);
    }
    _seenReqIds.add(reqId);

    final params = frame['params'] is Map
        ? (frame['params'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};

    try {
      final result = method.startsWith('ui.')
          ? await _dispatchLocalUi(method, params)
          : await invokeRpc(method, params);
      if (_destroyed) return;
      postToSandbox({
        'protocol': kPluginHostProtocol,
        'sessionNonce': sessionNonce,
        'type': 'bridge:res',
        'reqId': reqId,
        'ok': true,
        'data': result,
      });
    } catch (err) {
      if (_destroyed) return;
      final mapped = mapPluginRpcError(err);
      if (mapped.code == 'PERMISSION_DENIED') {
        onPermissionDenied?.call(method, mapped.message);
      }
      postToSandbox({
        'protocol': kPluginHostProtocol,
        'sessionNonce': sessionNonce,
        'type': 'bridge:res',
        'reqId': reqId,
        'ok': false,
        'error': {
          'code': mapped.code,
          'message': mapped.message,
          if (mapped.retryAfterMs != null) 'retryAfterMs': mapped.retryAfterMs,
        },
      });
    }
  }

  Future<Object?> _dispatchLocalUi(
    String method,
    Map<String, dynamic> params,
  ) async {
    switch (method) {
      case 'ui.getContext':
        return uiHandlers.getContext();
      case 'ui.getTheme':
        final ctx = uiHandlers.getContext();
        return {'theme': ctx['theme'], 'locale': ctx['locale']};
      case 'ui.notify':
        final rawLevel = params['level']?.toString() ?? 'info';
        final level = switch (rawLevel) {
          'success' || 'warning' || 'error' => rawLevel,
          _ => 'info',
        };
        final message = params['message']?.toString() ?? '';
        if (message.trim().isEmpty) {
          throw const BridgeRpcException(
            'INVALID_PARAMS',
            'message is required',
          );
        }
        await uiHandlers.notify(level, message);
        return null;
      case 'ui.confirm':
        final title = params['title']?.toString() ?? '';
        if (title.trim().isEmpty) {
          throw const BridgeRpcException('INVALID_PARAMS', 'title is required');
        }
        return await uiHandlers.confirm(
          title: title,
          description: params['description']?.toString(),
          confirmText: params['confirmText']?.toString(),
        );
      case 'ui.openFile':
        final relPath = params['relPath']?.toString() ?? '';
        if (relPath.trim().isEmpty) {
          throw const BridgeRpcException(
            'INVALID_PARAMS',
            'relPath is required',
          );
        }
        final opts = params['opts'] is Map
            ? (params['opts'] as Map).cast<String, dynamic>()
            : null;
        await uiHandlers.openFile(
          relPath,
          viewerId: opts?['viewerId']?.toString(),
        );
        return null;
      case 'ui.openPanel':
        final panelId = params['panelId']?.toString() ?? '';
        if (panelId.trim().isEmpty) {
          throw const BridgeRpcException(
            'INVALID_PARAMS',
            'panelId is required',
          );
        }
        await uiHandlers.openPanel(panelId, params['payload']);
        return null;
      case 'ui.runCommand':
        final commandId = params['commandId']?.toString() ?? '';
        if (commandId.trim().isEmpty) {
          throw const BridgeRpcException(
            'INVALID_PARAMS',
            'commandId is required',
          );
        }
        await uiHandlers.runCommand(commandId, params['args']);
        return null;
      default:
        throw BridgeRpcException('NOT_FOUND', 'Unknown ui method: $method');
    }
  }

  void pushEvent(String eventName, Object? payload) {
    if (_destroyed || !_ready) return;
    postToSandbox({
      'protocol': kPluginHostProtocol,
      'sessionNonce': sessionNonce,
      'type': 'bridge:event',
      'event': eventName,
      'payload': payload,
    });
  }

  void destroy() {
    if (_destroyed) return;
    _destroyed = true;
    _ready = false;
    _handshakeTimer?.cancel();
    _handshakeTimer = null;
  }
}

/// 构造本地薄宿主壳 HTML：
/// - `<iframe sandbox="allow-scripts allow-forms" srcdoc="...">` 彻底隔离插件 DOM；
/// - 严格校验 `ev.source === iframe.contentWindow` 后通过 `flutter_inappwebview` 桥接 Dart。
String buildPluginHostShellHtml({
  required String themedBundleHtml,
  required String title,
}) {
  // 转义 <、> 与行分隔符，彻底防止 bundle 内 </script> 提前截断外层宿主脚本。
  final encodedBundle = jsonEncode(themedBundleHtml)
      .replaceAll('<', r'\u003c')
      .replaceAll('>', r'\u003e')
      .replaceAll('\u2028', r'\u2028')
      .replaceAll('\u2029', r'\u2029');
  final safeTitle = const HtmlEscape().convert(title);
  return '''<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>$safeTitle</title>
<style>
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }
iframe { display: block; width: 100%; height: 100%; border: 0; background: transparent; }
</style>
</head>
<body>
<iframe id="rcodex-plugin-frame" sandbox="allow-scripts allow-forms"></iframe>
<script>
(function() {
  var frame = document.getElementById('rcodex-plugin-frame');
  var pendingFrames = [];
  var pendingOutbox = [];
  var pollTimer = null;
  var pollAttempts = 0;

  function hasNativeBridge() {
    return !!(window.flutter_inappwebview && typeof window.flutter_inappwebview.callHandler === 'function');
  }

  function flushOutbox() {
    if (!hasNativeBridge()) return false;
    while (pendingOutbox.length > 0) {
      window.flutter_inappwebview.callHandler('rcodexPluginBridge', pendingOutbox.shift());
    }
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    return true;
  }

  function ensureOutboxFlushScheduled() {
    if (pollTimer !== null || pendingOutbox.length === 0) return;
    pollAttempts = 0;
    pollTimer = setInterval(function() {
      pollAttempts += 1;
      if (flushOutbox() || pollAttempts >= 200) {
        if (pollTimer !== null) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
      }
    }, 40);
  }

  window.addEventListener('flutterInAppWebViewPlatformReady', flushOutbox);

  window.__rcodexReceiveHostFrame = function(payload) {
    if (!frame || !frame.contentWindow) {
      pendingFrames.push(payload);
      return;
    }
    frame.contentWindow.postMessage(payload, '*');
  };
  frame.addEventListener('load', function() {
    while (pendingFrames.length > 0 && frame.contentWindow) {
      frame.contentWindow.postMessage(pendingFrames.shift(), '*');
    }
  });
  window.addEventListener('message', function(ev) {
    if (!frame || !frame.contentWindow || ev.source !== frame.contentWindow) return;
    var data = ev.data;
    if (!data || typeof data !== 'object' || data.protocol !== '$kPluginHostProtocol') return;
    if (hasNativeBridge()) {
      flushOutbox();
      window.flutter_inappwebview.callHandler('rcodexPluginBridge', data);
      return;
    }
    pendingOutbox.push(data);
    ensureOutboxFlushScheduled();
  });
  frame.srcdoc = $encodedBundle;
})();
</script>
</body>
</html>''';
}
