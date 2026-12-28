import 'package:flutter/foundation.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart' as protocol;

import '../gateway_api.dart';

/// 按 Gateway 维度异步同步与缓存语音就绪能力（未返回/异常一律默认 false，防假图标闪烁）。
class MobileVoiceCapabilityStore extends ChangeNotifier {
  MobileVoiceCapabilityStore({protocol.GatewayApi? gatewayApi})
    : _gatewayApi = gatewayApi ?? const GatewayApi();

  final protocol.GatewayApi _gatewayApi;

  @visibleForTesting
  protocol.GatewayApi get gatewayApiForTest => _gatewayApi;
  final Map<String, OfficeVoiceConfigSnapshot> _cache = {};
  final Set<String> _inflight = {};
  final Map<String, DateTime> _lastFetchedAt = {};

  static const Duration _refreshTtl = Duration(minutes: 2);

  static String keyFor(AuthConfig config) {
    final base = config.baseUrl.trim().toLowerCase();
    final node = config.activeRemoteNodeId?.trim().toLowerCase() ?? '';
    return '$base|$node';
  }

  OfficeVoiceConfigSnapshot snapshotFor(AuthConfig? config) {
    if (config == null) return const OfficeVoiceConfigSnapshot();
    return _cache[keyFor(config)] ?? const OfficeVoiceConfigSnapshot();
  }

  bool isAsrReady(AuthConfig? config) => snapshotFor(config).asrReady;
  bool isTtsReady(AuthConfig? config) => snapshotFor(config).ttsReady;

  /// 后台静默拉取并缓存；失败静默降级保持上一有效值（默认未开启）。
  Future<OfficeVoiceConfigSnapshot> ensureLoaded(
    AuthConfig config, {
    bool force = false,
  }) async {
    final key = keyFor(config);
    final cached = _cache[key];
    final last = _lastFetchedAt[key];
    if (!force &&
        cached != null &&
        last != null &&
        DateTime.now().difference(last) < _refreshTtl) {
      return cached;
    }
    if (_inflight.contains(key)) {
      return cached ?? const OfficeVoiceConfigSnapshot();
    }
    _inflight.add(key);
    try {
      final fetched = await _gatewayApi.fetchOfficeVoiceConfig(config);
      _cache[key] = fetched;
      _lastFetchedAt[key] = DateTime.now();
      notifyListeners();
      return fetched;
    } catch (error) {
      if (kDebugMode) {
        debugPrint('[MobileVoiceCapabilityStore] fetch config failed: $error');
      }
      return cached ?? const OfficeVoiceConfigSnapshot();
    } finally {
      _inflight.remove(key);
    }
  }

  /// 仅用于测试或显式注入状态。
  @visibleForTesting
  void setSnapshotForTest(AuthConfig config, OfficeVoiceConfigSnapshot value) {
    _cache[keyFor(config)] = value;
    _lastFetchedAt[keyFor(config)] = DateTime.now();
    notifyListeners();
  }

  void clearFor(AuthConfig config) {
    final key = keyFor(config);
    _cache.remove(key);
    _lastFetchedAt.remove(key);
    notifyListeners();
  }
}
