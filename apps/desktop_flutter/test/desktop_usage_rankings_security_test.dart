// ignore_for_file: depend_on_referenced_packages

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/views/desktop_usage.dart';
import 'package:rcodex_desktop/views/system/system_security_components_sections.dart';
import 'package:rcodex_desktop/views/usage/usage_analytics_models.dart';
import 'package:rcodex_desktop/views/usage/usage_tables.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

const _localEndpoint = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'test-token',
);

void main() {
  Widget wrap(Widget child) => MaterialApp(
    theme: rcodexDesktopTheme(Brightness.dark, accent: DesktopAccent.graphite),
    home: Scaffold(body: child),
  );

  test('真实 Gateway 用量契约完整解析消耗排行与上下文压力字段', () {
    final model = UsageAnalyticsModel.fromJson({
      'period': '7d',
      'rankings': {
        'models': [
          {
            'id': 'claude-sonnet-4-5',
            'label': 'claude-sonnet-4-5',
            'sublabel': 'anthropic',
            'count': 12,
            'rawTokens': 3200000,
            'effectiveTokens': 1120000,
            'inputTokens': 2500000,
            'cachedInputTokens': 1900000,
            'cacheHitRate': 76.0,
            'estimatedCostUsd': 6.42,
            'unitPricing': {
              'canonicalId': 'claude-sonnet-4-5',
              'input': 3.0,
              'output': 15.0,
              'cacheRead': 0.3,
            },
          },
        ],
      },
      'contextPressure': [
        {
          'sessionId': 'sess-real-1',
          'title': '桌面端用量对齐长对话',
          'workspacePath': '/Users/abner/projects/remote_vibecoding_app',
          'modelLabel': 'claude-sonnet-4-5',
          'totalTokens': 176000,
          'modelContextWindow': 200000,
          'usedPercent': 88.0,
          'tone': 'risk',
        },
      ],
    });

    expect(model.modelRankings, hasLength(1));
    final rank = model.modelRankings.single;
    expect(rank.count, 12);
    expect(rank.sublabel, 'anthropic');
    expect(rank.cacheHitRate, 76.0);
    expect(rank.estimatedCostUsd, 6.42);
    expect(rank.unitPricing?.input, 3.0);
    expect(rank.unitPricing?.cacheRead, 0.3);
    expect(rank.unitPricing?.output, 15.0);

    expect(model.contextPressure, hasLength(1));
    final pressure = model.contextPressure.single;
    expect(pressure.modelLabel, 'claude-sonnet-4-5');
    expect(pressure.totalTokens, 176000);
    expect(pressure.modelContextWindow, 200000);
    expect(pressure.usedPercent, 88.0);
    expect(pressure.tone, 'risk');
    expect(
      pressure.workspacePath,
      '/Users/abner/projects/remote_vibecoding_app',
    );
  });

  testWidgets('DesktopUsage 1:1 渲染消耗排行全部列、单价提示与上下文压力表', (tester) async {
    tester.view.physicalSize = const Size(1440, 960);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    final client = MockClient((request) async {
      if (request.url.path == '/console-api/usage-analytics') {
        return http.Response(
          jsonEncode({
            'period': '7d',
            'generatedAt': '2026-12-12T04:00:00.000Z',
            'lifetimeRawTotalTokens': 15000000,
            'tokenBreakdown': {
              'rawTotalTokens': 3200000,
              'effectiveTotalTokens': 1120000,
              'inputTokens': 2500000,
              'cachedInputTokens': 1900000,
              'outputTokens': 700000,
              'reasoningOutputTokens': 120000,
              'cacheHitRate': 76.0,
            },
            'rankings': {
              'models': [
                {
                  'id': 'claude-sonnet-4-5',
                  'label': 'claude-sonnet-4-5',
                  'sublabel': 'anthropic',
                  'count': 12,
                  'rawTokens': 3200000,
                  'effectiveTokens': 1120000,
                  'inputTokens': 2500000,
                  'cachedInputTokens': 1900000,
                  'cacheHitRate': 76.0,
                  'estimatedCostUsd': 6.42,
                  'unitPricing': {
                    'canonicalId': 'claude-sonnet-4-5',
                    'input': 3.0,
                    'output': 15.0,
                    'cacheRead': 0.3,
                  },
                },
              ],
              'workspaces': [
                {
                  'id': 'ws-1',
                  'label': 'remote_vibecoding_app',
                  'sublabel': '/Users/abner/projects/remote_vibecoding_app',
                  'count': 9,
                  'rawTokens': 2400000,
                  'effectiveTokens': 880000,
                  'cacheHitRate': 35.0,
                  'estimatedCostUsd': 4.10,
                },
              ],
              'providers': [
                {
                  'id': 'anthropic',
                  'label': 'Anthropic',
                  'count': 12,
                  'rawTokens': 3200000,
                  'effectiveTokens': 1120000,
                  'cacheHitRate': 76.0,
                  'estimatedCostUsd': 6.42,
                },
              ],
              'sessions': [
                {
                  'id': 'sess-1',
                  'label': '补齐用量模块与安全渲染',
                  'sublabel': 'claude-sonnet-4-5',
                  'count': 4,
                  'rawTokens': 980000,
                  'effectiveTokens': 310000,
                  'cacheHitRate': 62.5,
                  'estimatedCostUsd': 1.95,
                },
              ],
            },
            'contextPressure': [
              {
                'sessionId': 'sess-pressure-1',
                'title': '高负载长会话上下文压测',
                'workspacePath': '/Users/abner/projects/remote_vibecoding_app',
                'modelLabel': 'claude-sonnet-4-5',
                'totalTokens': 176000,
                'modelContextWindow': 200000,
                'usedPercent': 88.0,
                'tone': 'risk',
              },
              {
                'sessionId': 'sess-pressure-2',
                'title': '常规开发会话',
                'workspacePath': '/Users/abner/amperun/amperun-prototype',
                'modelLabel': 'gpt-5.4',
                'totalTokens': 142000,
                'modelContextWindow': 200000,
                'usedPercent': 71.0,
                'tone': 'attention',
              },
            ],
            'estimatedCost': {
              'amount': 6.42,
              'tokenBasis': 'tiered_model',
              'pricingSource': 'models.dev',
            },
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      return http.Response('{}', 200);
    });
    addTearDown(client.close);

    final data = DesktopData(
      _localEndpoint,
      api: GatewayApi(environment: _TestEnvironment(client)),
    );

    await tester.pumpWidget(wrap(DesktopUsage(data: data)));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    // 默认「模型」排行：验证单价提示、会话数、缓存命中、估算费用、占比表头
    expect(find.text('消耗排行与上下文压力'), findsOneWidget);
    expect(find.text('缓存命中'), findsOneWidget);
    expect(find.text('估算费用'), findsOneWidget);
    expect(find.text('占比'), findsOneWidget);
    expect(find.text(r'anthropic · 入 $3 / 缓 $0.3 / 出 $15 /1M'), findsOneWidget);
    expect(find.text('12'), findsOneWidget);
    expect(find.text('76.0%'), findsWidgets);
    expect(find.text(r'$6.42'), findsWidgets);

    // 切换至「工作区」
    final workspaceTab = find.descendant(
      of: find.byType(UsageRankingsCard),
      matching: find.text('工作区'),
    );
    await tester.ensureVisible(workspaceTab);
    await tester.tap(workspaceTab);
    await tester.pump();
    expect(find.text('remote_vibecoding_app'), findsOneWidget);
    expect(find.text('35.0%'), findsOneWidget);

    // 切换至「高耗会话」
    await tester.tap(find.text('高耗会话'));
    await tester.pump();
    expect(find.text('补齐用量模块与安全渲染'), findsOneWidget);
    expect(find.text('62.5%'), findsOneWidget);

    // 切换至「上下文压力」
    await tester.tap(find.text('上下文压力'));
    await tester.pump();
    expect(find.text('已用 / 窗口'), findsOneWidget);
    expect(find.text('水位'), findsOneWidget);
    expect(find.text('高负载长会话上下文压测'), findsOneWidget);
    expect(find.text('176.0K / 200.0K'), findsOneWidget);
    expect(find.text('88%'), findsOneWidget);
    expect(find.text('71%'), findsOneWidget);
    expect(
      find.text('/Users/abner/amperun/amperun-prototype'),
      findsOneWidget,
    );
  });

  testWidgets('SystemSecuritySection 渲染多条自动放行规则且无 Wrap+Spacer 异常', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1280, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    final client = MockClient((request) async {
      if (request.url.path == '/filesystem/roots') {
        return http.Response(
          jsonEncode({
            'roots': ['/Users/abner/projects', '/Users/abner/amperun'],
            'defaultRoot': '/Users/abner/projects',
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (request.url.path == '/approval-rules') {
        return http.Response(
          jsonEncode({
            'rules': [
              {
                'id': 'rule-1',
                'workspacePath':
                    '/Users/abner/Library/Application Support/org.rcodex.rcodexDesktop/Gateway/data',
                'requestMethod': 'item/commandExecution/requestApproval',
                'createdAt': '2026-12-12T01:00:00.000Z',
                'commandPreview': 'git status',
              },
              {
                'id': 'rule-2',
                'workspacePath': '/Users/abner/projects/remote_vibecoding_app',
                'requestMethod': 'item/fileChange/requestApproval',
                'createdAt': '2026-12-12T02:00:00.000Z',
                'commandPreview': 'apply patch',
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      return http.Response('{}', 200);
    });
    addTearDown(client.close);

    final data = DesktopData(
      _localEndpoint,
      api: GatewayApi(environment: _TestEnvironment(client)),
    );

    await tester.pumpWidget(
      wrap(
        SingleChildScrollView(
          padding: const EdgeInsets.all(20),
          child: SystemSecuritySection(data: data),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(tester.takeException(), isNull);
    expect(find.text('已保存的自动放行规则'), findsOneWidget);
    expect(find.text('总规则 2'), findsOneWidget);
    expect(find.text('涉及项目 2'), findsOneWidget);
    expect(find.text('高风险 1'), findsOneWidget);
    expect(find.text('全部折叠'), findsOneWidget);
    expect(find.text('命令执行授权'), findsOneWidget);
    expect(find.text('文件修改授权'), findsOneWidget);

    await tester.tap(find.text('全部折叠'));
    await tester.pump();
    expect(find.text('全部展开'), findsOneWidget);
    expect(find.text('命令执行授权'), findsNothing);
    expect(tester.takeException(), isNull);
  });
}

final class _TestEnvironment extends GatewayApiEnvironment {
  _TestEnvironment(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}
