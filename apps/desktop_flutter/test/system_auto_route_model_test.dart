import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/gateway/desktop_gateway.dart';
import 'package:rcodex_desktop/views/desktop_model_picker.dart';
import 'package:rcodex_desktop/views/system/system_gateway_extras.dart';
import 'package:rcodex_desktop/views/system/system_overview_runtime_sections.dart';
import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';
import 'package:rcodex_protocol/models/agent_provider_config.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/gateway_update_status.dart';
import 'package:rcodex_protocol/models/runtime_model_catalog.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

final class _Api extends GatewayApi {
  @override
  Future<GatewayUpdateStatus> fetchGatewayUpdateStatus(
    AuthConfig config,
  ) async => const GatewayUpdateStatus(
    phase: 'idle',
    currentVersion: '1',
    supported: false,
  );

  @override
  Future<List<AgentProviderConfigModel>> fetchProviders(
    AuthConfig config,
  ) async => [
    AgentProviderConfigModel.fromJson({
      'id': 'local',
      'type': 'codex',
      'displayName': '本地',
    }),
    AgentProviderConfigModel.fromJson({
      'id': 'remote',
      'type': 'openai-compatible',
      'displayName': '云端',
      'baseUrl': 'https://example.org',
    }),
  ];

  @override
  Future<RuntimeModelCatalogModel> fetchRuntimeModels(
    AuthConfig config,
  ) async => RuntimeModelCatalogModel.fromJson({
    'providers': [
      {
        'provider': 'codex',
        'providerConfigId': 'remote',
        'label': '云端',
        'models': [
          {
            'id': 'quick',
            'supportedReasoningEfforts': ['low', 'medium', 'high'],
          },
        ],
      },
      {
        'provider': 'claude-code',
        'providerConfigId': 'catalog-only',
        'label': '新增服务源',
        'models': [
          {'id': 'instant'},
        ],
      },
    ],
  });
}

final class _Settings extends SystemGatewayExtras {
  final writes = <Map<String, dynamic>>[];
  final pending = Completer<SystemBotGroupConcurrencySnapshot>();

  @override
  Future<SystemBotGroupConcurrencySnapshot> fetchBotGroupConcurrency(
    AuthConfig endpoint,
  ) async => const SystemBotGroupConcurrencySnapshot(
    autoRouteProviderConfigId: 'local',
    autoRouteModel: 'old',
    autoRouteReasoningEffort: 'medium',
  );

  @override
  Future<SystemBotGroupConcurrencySnapshot> updateBotGroupConcurrency(
    AuthConfig endpoint,
    Map<String, dynamic> patch,
  ) async {
    writes.add(patch);
    if (writes.length == 1) return pending.future;
    return const SystemBotGroupConcurrencySnapshot();
  }
}

void main() {
  late _Settings settings;
  final picker = find.byType(DesktopModelPickerPopover);
  final save = find.text('保存设置');
  final clear = find.text('清除设置');
  final warning = find.textContaining('为本地 CLI 模型源');

  Future<void> mount(WidgetTester tester) async {
    settings = _Settings();
    addTearDown(DesktopModelCatalogCache.clear);
    await tester.binding.setSurfaceSize(const Size(1100, 1200));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: Scaffold(
          body: SingleChildScrollView(
            child: SystemRuntimeSection(
              worker: DesktopWorkerState(
                const GatewayWorkerSnapshot(GatewayWorkerStatus.stopped),
              ),
              data: DesktopData(
                const AuthConfig(
                  baseUrl: 'http://localhost',
                  username: 'test',
                  token: '',
                ),
                api: _Api(),
              ),
              extras: settings,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  testWidgets('表单选择器自适应宽度且短模型名不挤走右侧箭头', (tester) async {
    for (final width in [640.0, 300.0]) {
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.light),
          home: Scaffold(
            body: Center(
              child: SizedBox(
                width: width,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    DesktopModelPickerPopover(
                      data: null,
                      triggerVariant: DesktopModelPickerTriggerVariant.field,
                      inlineRuntimeControls: true,
                      value: const DesktopModelPickerValue(
                        provider: 'codex',
                        model: 'mini',
                      ),
                      onChanged: (_) {},
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
      final button = tester.getRect(
        find.descendant(of: picker, matching: find.byType(DesktopButton)).first,
      );
      final arrow = tester.getRect(
        find.byWidgetPredicate(
          (widget) =>
              widget is DesktopIcon && widget.glyph == DesktopGlyph.chevron,
        ),
      );
      expect(button.width, width);
      expect(button.right - arrow.right, closeTo(8, 1));
    }
  });

  testWidgets('服务源列表滞后时选模和保存保留目录服务源，清除后不残留', (tester) async {
    await mount(tester);
    String provider() =>
        tester.widget<DesktopModelPickerPopover>(picker).value.provider;
    expect(provider(), 'codex');
    await tester.tap(picker);
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, '搜索模型或服务商…'), 'inst');
    await tester.pumpAndSettle();
    await tester.tap(find.text('instant'));
    await tester.pumpAndSettle();
    expect(provider(), 'claude-code');
    await tester.tap(save);
    await tester.pump();
    settings.pending.complete(
      const SystemBotGroupConcurrencySnapshot(
        autoRouteProviderConfigId: 'catalog-only',
        autoRouteModel: 'instant',
      ),
    );
    await tester.pumpAndSettle();
    expect(provider(), 'claude-code');
    await tester.tap(clear);
    await tester.pumpAndSettle();
    expect(provider(), isEmpty);
    await tester.pump(const Duration(seconds: 5));
  });

  testWidgets('搜索选模可配置推理强度并随认领设置保存', (tester) async {
    await mount(tester);
    expect(warning, findsOneWidget);
    expect(
      tester.widget<DesktopModelPickerPopover>(picker).triggerVariant,
      DesktopModelPickerTriggerVariant.outline,
    );
    await tester.tap(picker);
    await tester.pumpAndSettle();
    expect(find.text('推理强度'), findsNothing);
    await tester.enterText(find.widgetWithText(TextField, '搜索模型或服务商…'), 'qui');
    await tester.pumpAndSettle();
    await tester.tap(find.text('quick'));
    await tester.pumpAndSettle();
    expect(warning, findsNothing);
    await tester.tap(picker);
    await tester.pump();
    expect(find.text('推理强度'), findsOneWidget);
    final slider = tester.getRect(find.byType(DesktopReasoningEffortSlider));
    await tester.tapAt(Offset(slider.right - 2, slider.center.dy));
    await tester.pump();
    await tester.tap(picker);
    await tester.pump();
    expect(settings.writes, isEmpty);
    await tester.tap(save);
    await tester.pump();
    expect(settings.writes.single, {
      'autoRouteProviderConfigId': 'remote',
      'autoRouteModel': 'quick',
      'autoRouteReasoningEffort': 'high',
    });
    expect(tester.widget<DesktopModelPickerPopover>(picker).disabled, isTrue);
    settings.pending.complete(
      const SystemBotGroupConcurrencySnapshot(
        autoRouteProviderConfigId: 'remote',
        autoRouteModel: 'canonical',
        autoRouteReasoningEffort: 'low',
        maxPerBotConcurrency: 7,
        maxGlobalConcurrency: 12,
      ),
    );
    await tester.pumpAndSettle();
    expect(
      tester.widget<DesktopModelPickerPopover>(picker).value.model,
      'canonical',
    );
    expect(find.text('7'), findsOneWidget);
    expect(find.text('12'), findsOneWidget);
    await tester.pump(const Duration(seconds: 5));
  });

  testWidgets('清除只修改草稿，显式保存双 null，失败后可重试', (tester) async {
    await mount(tester);
    await tester.tap(clear);
    await tester.pumpAndSettle();
    expect(settings.writes, isEmpty);
    expect(clear, findsNothing);
    expect(warning, findsNothing);
    expect(find.text('不启用轻量模型（默认由群 Lead 接手）'), findsOneWidget);
    await tester.tap(save);
    await tester.pump();
    expect(settings.writes.single, {
      'autoRouteProviderConfigId': null,
      'autoRouteModel': null,
      'autoRouteReasoningEffort': null,
    });
    settings.pending.completeError(StateError('offline'));
    await tester.pumpAndSettle();
    expect(clear, findsNothing);
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(settings.writes, hasLength(2));
    await tester.pump(const Duration(seconds: 5));
  });
}
