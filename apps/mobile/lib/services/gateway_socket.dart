import 'dart:async';
import '../models/auth_config.dart';
import 'p2p_tunnel_service.dart';
import '../di/service_registry.dart';
import 'package:rcodex_core/services/gateway_socket.dart' as core;

import 'demo/demo_gateway_engine.dart';
import 'gateway_connection_path_tracker.dart';
import 'gateway_connection_quality.dart';
import 'gateway_connection_resolver.dart';
import 'local_storage_service.dart';
import 'relay_e2ee_websocket.dart';

export 'package:rcodex_core/services/gateway_socket.dart'
    show GatewaySocketConnector, GatewayReconnectDelay;

class GatewaySocket extends core.GatewaySocket {
  GatewaySocket({
    GatewayConnectionResolver resolver = const GatewayConnectionResolver(),
    LocalStorageService? localStorageService,
    GatewayConnectionPathTracker? connectionPathTracker,
    GatewayConnectionQuality? connectionQuality,
    DemoGatewayEngine? demoGateway,
    core.GatewaySocketConnector connector = connectRelayE2eeWebSocket,
    core.GatewayReconnectDelay reconnectDelay =
        core.defaultGatewayReconnectDelay,
  }) : this._(
         resolver: resolver,
         demoGateway: demoGateway,
         localStorageService: localStorageService ?? LocalStorageService(),
         connectionPathTracker: connectionPathTracker,
         connectionQuality: connectionQuality,
         connector: connector,
         reconnectDelay: reconnectDelay,
       );

  GatewaySocket._({
    required DemoGatewayEngine? demoGateway,
    required this.resolver,
    required this.localStorageService,
    required this.connectionPathTracker,
    required this.connectionQuality,
    required super.connector,
    required super.reconnectDelay,
  }) : super(
         resolver: resolver,
         openDemoStream: ({sessionId, required summaryOnly}) =>
             (demoGateway ?? ServiceRegistry.demoGatewayEngine).openEventStream(
               sessionId: sessionId,
               summaryOnly: summaryOnly,
             ),
         loadClientInstanceId: localStorageService.loadClientInstanceId,
         connectionPathTracker:
             connectionPathTracker ?? ServiceRegistry.connectionPathTracker,
         recordSocketQuality:
             (connectionQuality ?? ServiceRegistry.connectionQuality)
                 .recordSocket,
       );

  final GatewayConnectionResolver resolver;
  final LocalStorageService localStorageService;
  final GatewayConnectionPathTracker? connectionPathTracker;
  final GatewayConnectionQuality? connectionQuality;

  /// 主控启动探活，详情复用同一轮结果。等待期间已切换的连接无需再拆。
  Future<void> resumeAfterTunnel(
    P2pTunnelService tunnel,
    AuthConfig config, {
    bool lead = false,
  }) async {
    final generation = connectionGeneration;
    if (lead) {
      if (tunnel.activeLocalBaseUrlFor(config) != null) {
        await tunnel.handleAppResumed(config);
      } else {
        unawaited(tunnel.handleAppResumed(config));
      }
    } else {
      // 允许同一轮生命周期分发中较晚的主控先登记探活。
      await Future<void>.value();
      await tunnel.waitForPendingResumeProbe();
    }
    if (generation != connectionGeneration || !hasActiveTarget) return;
    final url = activeEffectiveBaseUrl;
    if (url != null &&
        tunnel.isIssuedProxyBaseUrl(url) &&
        url != tunnel.activeLocalBaseUrlFor(config)) {
      await reconnect();
      return;
    }
    await ensureAliveOrReconnect();
  }

  Future<void> switchTunnelEndpoint(String? proxyUrl) async {
    if (!hasActiveTarget) return;
    if (isConnected && proxyUrl != null && activeEffectiveBaseUrl == proxyUrl) {
      return;
    }
    await reconnect();
  }
}
