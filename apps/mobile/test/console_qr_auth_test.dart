import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/models/demo_identity.dart';
import 'package:rcodex_protocol/services/gateway_endpoint.dart';
import 'package:remote_vibecoding_mobile/features/auth/state/gateway_qr_scan_controller.dart';
import 'package:remote_vibecoding_mobile/features/auth/state/platform_qr_scanner_tools.dart';
import 'package:remote_vibecoding_mobile/features/auth/ui/console_qr_auth_sheet.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/console_qr_auth.dart';
import 'package:remote_vibecoding_mobile/models/gateway_connection_qr.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_namespace_add_screen.dart';
import 'package:remote_vibecoding_mobile/services/console_qr_auth_service.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_resolver.dart';
import 'package:remote_vibecoding_mobile/services/gateway_namespace_repository.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';

GatewayNamespace _ns({
  required String id,
  required String name,
  required String baseUrl,
  String? lanBaseUrl,
  String token = 'tok-123',
}) {
  return GatewayNamespace(
    id: id,
    name: name,
    config: AuthConfig(
      baseUrl: baseUrl,
      lanBaseUrl: lanBaseUrl,
      username: 'admin',
      token: token,
      connectionMode: GatewayConnectionMode.primaryOnly,
    ),
  );
}

void main() {
  const sampleQrUri =
      'rcodex-gateway://console-auth?v=1&cid=chal-1&gid=gid-abc&lan=http%3A%2F%2F192.168.1.99%3A8787&rid=gw-1234567890abcdef&name=MacStudio';

  group('ConsoleQrAuthPayload', () {
    test('解析合法 Console 扫码授权 URI', () {
      final payload = ConsoleQrAuthPayload.parse(sampleQrUri);
      expect(payload.version, '1');
      expect(payload.challengeId, 'chal-1');
      expect(payload.gatewayInstanceId, 'gid-abc');
      expect(payload.lanBaseUrl, 'http://192.168.1.99:8787');
      expect(payload.relayGatewayId, 'gw-1234567890abcdef');
      expect(payload.gatewayName, 'MacStudio');
      expect(payload.displayTargetName, 'MacStudio');
    });

    test('与现网配网码及非法 URI 彻底隔离', () {
      expect(
        () => ConsoleQrAuthPayload.parse(
          'rcodex-gateway://login?baseUrl=https%3A%2F%2Fexample.org&pairingToken=t',
        ),
        throwsA(isA<FormatException>()),
      );
      expect(
        () => ConsoleQrAuthPayload.parse(
          'rcodex-gateway://console-auth?v=2&cid=c&gid=g&lan=http%3A%2F%2F192.168.1.1%3A8787',
        ),
        throwsA(isA<FormatException>()),
      );
      expect(
        () => ConsoleQrAuthPayload.parse(
          'rcodex-gateway://console-auth?v=1&cid=c&lan=http%3A%2F%2F192.168.1.1%3A8787',
        ),
        throwsA(isA<FormatException>()),
      );
      expect(
        () => ConsoleQrAuthPayload.parse('https://evil.example/console-auth'),
        throwsA(isA<FormatException>()),
      );
      expect(
        () => ConsoleQrAuthPayload.parse(
          'rcodex-gateway://console-auth?v=1&cid=c&gid=g',
        ),
        throwsA(isA<FormatException>()),
      );
    });

    test('有 rid 时允许缺省 lan 字段', () {
      final payload = ConsoleQrAuthPayload.parse(
        'rcodex-gateway://console-auth?v=1&cid=chal-2&gid=gid-xyz&rid=gw-abcdef1234567890&name=Office',
      );
      expect(payload.lanBaseUrl, isEmpty);
      expect(payload.relayGatewayId, 'gw-abcdef1234567890');
      expect(payload.displayTargetName, 'Office');
    });
  });

  group('GatewayEndpoint 远程节点控制面豁免', () {
    test('activeRemoteNodeId 非空时 /api/console-qr 不拼 /nodes/<id>/api 前缀', () {
      const cfg = AuthConfig(
        baseUrl: 'http://192.168.1.10:8787',
        username: 'admin',
        token: 'tok-1',
        activeRemoteNodeId: 'node-remote-1',
      );
      expect(
        GatewayEndpoint.buildHttpUriFromSegments(
          cfg,
          const ['api', 'console-qr', 'challenges', 'chal-1'],
        ).path,
        '/api/console-qr/challenges/chal-1',
      );
      expect(
        GatewayEndpoint.buildHttpUri(
          cfg,
          '/api/console-qr/challenges/chal-1/decision',
        ).path,
        '/api/console-qr/challenges/chal-1/decision',
      );
      // 非控制面业务路由仍正常透传远程节点前缀。
      expect(
        GatewayEndpoint.buildHttpUriFromSegments(cfg, const ['sessions']).path,
        '/nodes/node-remote-1/api/sessions',
      );
    });
  });

  group('ConsoleQrAuthService 安全边界与 3 梯队匹配', () {
    test('严禁向二维码 lan URL 发请求且 healthz 不带 Authorization 头', () async {
      final healthRequests = <http.Request>[];
      final authRequests = <http.Request>[];

      final healthClient = MockClient((req) async {
        healthRequests.add(req);
        if (req.url.host == '192.168.1.10') {
          return http.Response(
            jsonEncode({'ok': true, 'gatewayInstanceId': 'gid-abc'}),
            200,
          );
        }
        return http.Response(
          jsonEncode({'ok': true, 'gatewayInstanceId': 'gid-other'}),
          200,
        );
      });

      final authClient = MockClient((req) async {
        authRequests.add(req);
        if (req.method == 'GET') {
          return http.Response(
            jsonEncode({
              'challengeId': 'chal-1',
              'status': 'scanned',
              'gatewayName': 'Home Mac',
              'requesterIp': '192.168.1.48',
              'requesterDevice': 'Chrome · macOS',
            }),
            200,
          );
        }
        return http.Response(
          jsonEncode({'challengeId': 'chal-1', 'status': 'approved'}),
          200,
        );
      });

      final service = ConsoleQrAuthService(
        resolver: const GatewayConnectionResolver(),
        healthClient: healthClient,
        authClient: authClient,
      );

      final qr = ConsoleQrAuthPayload.parse(sampleQrUri);
      final spaces = <GatewayNamespace>[
        _ns(
          id: 'demo',
          name: 'Demo',
          baseUrl: DemoIdentity.demoBaseUrl,
          token: 'demo-token',
        ),
        _ns(
          id: 'empty-tok',
          name: 'NoToken',
          baseUrl: 'http://192.168.1.99:8787',
          token: '',
        ),
        _ns(
          id: 'tier3-match',
          name: 'Home Alias',
          baseUrl: 'http://192.168.1.10:8787',
          token: 'secret-home-token',
        ),
        _ns(
          id: 'tier1-miss',
          name: 'Wrong Relay',
          baseUrl: 'https://relay.rcodex.org/gw-1234567890abcdef',
          token: 'secret-relay-token',
        ),
      ];

      final matched = await service.matchNamespaces(
        qr,
        namespaces: spaces,
        activeNamespaceId: 'tier1-miss',
      );
      expect(matched.hasMatch, isTrue);
      expect(matched.primary.id, 'tier3-match');

      // 绝对禁止向二维码 lan URL (192.168.1.99) 发起任何请求。
      expect(healthRequests.any((r) => r.url.host == '192.168.1.99'), isFalse);
      // 全部 healthz 必须无 Authorization 头。
      for (final req in healthRequests) {
        expect(req.headers['Authorization'], isNull);
        expect(req.headers['authorization'], isNull);
      }

      final details = await service.inspectChallenge(
        matched.primary.config,
        qr.challengeId,
      );
      expect(details.requesterSummary, '192.168.1.48 · Chrome · macOS');

      final decision = await service.submitDecision(
        matched.primary.config,
        qr.challengeId,
        approve: true,
      );
      expect(decision.status, 'approved');
      expect(authRequests.length, 2);
      for (final req in authRequests) {
        expect(req.url.host, '192.168.1.10');
        expect(req.headers['Authorization'], 'Bearer secret-home-token');
      }
    });

    test('同实例多别名空间时优先排当前活跃空间', () async {
      final service = ConsoleQrAuthService(
        resolver: const GatewayConnectionResolver(),
        healthClient: MockClient(
          (_) async => http.Response(
            jsonEncode({'ok': true, 'gatewayInstanceId': 'gid-abc'}),
            200,
          ),
        ),
      );
      final qr = ConsoleQrAuthPayload.parse(sampleQrUri);
      final result = await service.matchNamespaces(
        qr,
        namespaces: [
          _ns(id: 'a', name: 'Alias A', baseUrl: 'http://192.168.1.99:8787'),
          _ns(id: 'b', name: 'Alias B', baseUrl: 'http://192.168.1.99:8787'),
        ],
        activeNamespaceId: 'b',
      );
      expect(result.matches.map((e) => e.id).toList(), ['b', 'a']);
    });

    test('429 限流正确解析 Retry-After', () async {
      final service = ConsoleQrAuthService(
        resolver: const GatewayConnectionResolver(),
        authClient: MockClient(
          (_) async => http.Response(
            jsonEncode({'error': 'rate_limited'}),
            429,
            headers: const {'retry-after': '42'},
          ),
        ),
      );
      await expectLater(
        () => service.inspectChallenge(
          _ns(id: 'a', name: 'A', baseUrl: 'http://192.168.1.10:8787').config,
          'chal-1',
        ),
        throwsA(
          isA<ConsoleQrAuthApiException>()
              .having((e) => e.isRateLimited, 'isRateLimited', isTrue)
              .having((e) => e.retryAfterSec, 'retryAfterSec', 42),
        ),
      );
    });
  });

  group('GatewayQrScanController universalMode', () {
    testWidgets('自动分流 Console 登录码、配网码与无效码并支持 3 秒冷却防重弹', (tester) async {
      var clock = DateTime(2026, 12, 27, 15, 0, 0);
      final consoleHits = <String>[];
      var pairingHits = 0;

      final c = GatewayQrScanController(
        tools: const PlatformQrScannerTools(),
        now: () => clock,
        universalMode: true,
        complete: (_) => pairingHits++,
        onConsoleAuth: (p) => consoleHits.add(p.challengeId),
        binding: tester.binding,
      )..start();
      addTearDown(c.dispose);

      await c.handleRawCode('https://not-rcodex.example');
      expect(c.notice, AppText.current('无法识别的二维码'));

      await c.handleRawCode(sampleQrUri);
      expect(consoleHits, ['chal-1']);
      expect(pairingHits, 0);

      c.ignoreChallengeTemporarily('chal-1');
      c.resumeAfterModal();
      await c.handleRawCode(sampleQrUri);
      expect(consoleHits, ['chal-1']);

      clock = clock.add(const Duration(seconds: 4));
      await c.handleRawCode(sampleQrUri);
      expect(consoleHits, ['chal-1', 'chal-1']);

      c.resumeAfterModal();
      await c.handleRawCode(
        'rcodex-gateway://login?baseUrl=https%3A%2F%2Fexample.org&pairingToken=pt',
      );
      expect(pairingHits, 1);
    });
  });

  test('Mobile 局域网扫码英文翻译零中文残留', () {
    const en = Locale('en');
    final keys = [
      '扫一扫',
      '对准控制台登录码或连接码',
      '无法识别的二维码',
      '确认登录控制台',
      '目标空间',
      '请求来源',
      '已匹配空间',
      '有效剩余',
      '同意登录',
      '拒绝',
      '正在授权…',
      '正在处理…',
      '未登录该网关',
      '二维码已失效',
      '二维码已失效，请在电脑端刷新后重试',
      '重新扫码',
      '去空间设置',
      '该空间已添加',
      '已授权登录控制台',
      '已拒绝登录请求',
      '操作过于频繁，请 30 秒后重试',
      '本机未登录「Mac」，无法授权。',
      '「Mac」登录已失效，请重新连接后重试',
      '无法连接「Mac」，请检查网络后重试',
    ];
    for (final k in keys) {
      final t = AppText.translate(k, en);
      expect(t, isNot(k), reason: 'Missing EN translation for $k');
      expect(RegExp(r'[\u4e00-\u9fff]').hasMatch(t), isFalse, reason: t);
    }
  });

  testWidgets('401 失效态「去空间设置」回调实际失效的匹配空间而非当前活跃空间', (tester) async {
    final currentSpace = _ns(
      id: 'space-current',
      name: 'Current',
      baseUrl: 'http://192.168.1.10:8787',
    );
    final failedSpace = _ns(
      id: 'space-failed',
      name: 'Failed Mac',
      baseUrl: 'http://192.168.1.99:8787',
    );
    final service = ConsoleQrAuthService(
      resolver: const GatewayConnectionResolver(),
      healthClient: MockClient((req) async {
        final gid = req.url.host == '192.168.1.99' ? 'gid-abc' : 'gid-other';
        return http.Response(
          jsonEncode({'ok': true, 'gatewayInstanceId': gid}),
          200,
        );
      }),
      authClient: MockClient(
        (_) async => http.Response(jsonEncode({'error': 'unauthorized'}), 401),
      ),
    );
    final repo = _FakeNamespaceRepo([currentSpace, failedSpace], currentSpace.id);
    GatewayNamespace? openedTarget;

    await tester.pumpWidget(
      MaterialApp(
        theme: ThemeData.light().copyWith(
          extensions: const [AppThemeTokens.professionalLight],
        ),
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () {
                showConsoleQrAuthSheet(
                  context,
                  payload: ConsoleQrAuthPayload.parse(sampleQrUri),
                  currentNamespace: currentSpace,
                  namespaceRepository: repo,
                  storageService: LocalStorageService(),
                  onNamespaceChanged: (_) {},
                  service: service,
                  onOpenWorkspaceSettings: (target) {
                    openedTarget = target;
                  },
                );
              },
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('console-qr-unauthorized')), findsOneWidget);
    await tester.tap(find.text('去空间设置'));
    await tester.pumpAndSettle();
    expect(openedTarget?.id, 'space-failed');
  });

  test('GatewayNamespaceAddScreen 支持传入 initialPayload 直接衔接配网码', () {
    const pairing = GatewayConnectionQrPayload(
      baseUrl: 'https://code.rcodex.org',
      pairingToken: 'pt-1',
      name: 'Studio',
    );
    final screen = GatewayNamespaceAddScreen(
      namespaceRepository: _FakeNamespaceRepo(const [], null),
      storageService: LocalStorageService(),
      initialPayload: pairing,
    );
    expect(screen.initialPayload, same(pairing));
  });
}

class _FakeNamespaceRepo extends GatewayNamespaceRepository {
  _FakeNamespaceRepo(this.items, this.activeId);

  final List<GatewayNamespace> items;
  final String? activeId;

  @override
  Future<GatewayNamespaceState> load() async {
    return GatewayNamespaceState(namespaces: items, activeId: activeId);
  }
}
