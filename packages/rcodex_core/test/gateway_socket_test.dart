import 'dart:convert';
import 'dart:io';

import 'package:rcodex_core/rcodex_core.dart';
import 'package:test/test.dart';

void main() {
  for (final scenario in ['复用并发探活', '错误回包超时', '退避中恢复', '切换期间旧探活失效']) {
    test('前台恢复 $scenario', () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));
      final peers = <WebSocket>[];
      var pings = 0;
      var closed = 0;
      server.listen((request) async {
        final peer = await WebSocketTransformer.upgrade(request);
        peers.add(peer);
        peer.listen((data) {
          final ping = jsonDecode(data as String);
          expect(ping['type'], 'ping');
          expect(ping['requestId'], startsWith('resume-'));
          expect(ping['payload'], isEmpty);
          pings++;
          peer.add(jsonEncode({'type': 'pong', 'requestId': 'other'}));
          if (scenario == '复用并发探活') {
            peer.add(
              jsonEncode({'type': 'pong', 'requestId': ping['requestId']}),
            );
          }
        }, onDone: () => closed++);
      });
      final socket = GatewaySocket(
        loadClientInstanceId: () async => 'local',
        reconnectDelay: (_) => const Duration(minutes: 1),
      );
      addTearDown(socket.dispose);
      final states = <bool>[];
      final sub = socket.connectionState.listen(states.add);
      addTearDown(sub.cancel);
      final online = socket.connectionState.firstWhere((v) => v);
      final url = 'http://127.0.0.1:${server.port}';
      socket
          .connect(AuthConfig(baseUrl: url, username: '', token: 't'))
          .listen((_) {});
      await online;
      expect(socket.activeEffectiveBaseUrl, url);
      if (scenario == '退避中恢复') {
        final offline = socket.connectionState.firstWhere((v) => !v);
        await peers.single.close();
        await offline;
      }
      final first = socket.ensureAliveOrReconnect(
        probeTimeout: const Duration(milliseconds: 150),
      );
      final second = socket.ensureAliveOrReconnect();
      if (scenario == '切换期间旧探活失效') await socket.reconnect();
      final reused = scenario == '复用并发探活';
      expect(await Future.wait([first, second]), [reused, reused]);
      await Future<void>.delayed(Duration.zero);
      expect(peers.length, reused ? 1 : 2);
      expect(states, reused ? [true] : [true, false, true]);
      if (reused) expect(closed, 0);
      if (scenario != '切换期间旧探活失效') {
        expect(pings, scenario == '退避中恢复' ? 0 : 1);
      }
    });
  }

  test('纯 Dart 客户端沿用会话订阅和客户端身份协议', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    late Uri requestUri;
    String? authorization;
    server.listen((request) async {
      requestUri = request.uri;
      authorization = request.headers.value(HttpHeaders.authorizationHeader);
      final socket = await WebSocketTransformer.upgrade(request);
      socket.add('invalid event');
      socket.add(
        jsonEncode({
          'type': 'session-output',
          'sessionId': 'desktop-session',
          'timestamp': '2026-12-10T00:00:00Z',
          'payload': {'chunk': 'content'},
        }),
      );
    });

    final socket = GatewaySocket(
      loadClientInstanceId: () async => 'desktop-id',
    );
    addTearDown(socket.dispose);
    final event = await socket
        .connect(
          AuthConfig(
            baseUrl: 'http://127.0.0.1:${server.port}',
            username: '',
            token: 'test-token',
          ),
          sessionId: 'desktop-session',
          clientType: 'desktop',
        )
        .first
        .timeout(const Duration(seconds: 2));

    expect(event.payload?['chunk'], 'content');
    expect(requestUri.path, '/ws');
    expect(requestUri.queryParameters['sessionId'], 'desktop-session');
    expect(requestUri.queryParameters['clientInstanceId'], 'desktop-id');
    expect(requestUri.queryParameters['clientType'], 'desktop');
    expect(requestUri.queryParameters['viewId'], startsWith('desktop-'));
    expect(authorization, 'Bearer test-token');
  });
}
