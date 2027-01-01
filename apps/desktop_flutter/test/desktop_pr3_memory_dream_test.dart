// ignore_for_file: depend_on_referenced_packages

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/views/memory/memory_domain_badge.dart';
import 'package:rcodex_desktop/views/memory/memory_dream_charts.dart';
import 'package:rcodex_desktop/views/memory/memory_dream_policy_drawer.dart';
import 'package:rcodex_desktop/views/memory/memory_dream_view.dart';
import 'package:rcodex_desktop/views/memory/memory_v2_models.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

const _ep = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'test',
);

final class _Env extends GatewayApiEnvironment {
  _Env(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}

MemoryV2Client _client({required bool running, bool empty = false}) {
  final mock = MockClient((request) async {
    expect(request.url.path, '/memory/v2/dream/overview');
    return http.Response(
      jsonEncode({
        'runtime': {'running': running, 'runningStage': '聚类'},
        'config': {'autoEnabled': true, 'scheduleTime': '03:00'},
        if (!empty)
          'dailyTrend': [
            for (int i = 0; i < 14; i++)
              {'date': '2026-12-12', 'archivedSources': i, 'mergedClusters': 2},
          ],
        if (!empty)
          'similarityHistogram': [
            {'bucket': '0.84', 'count': 8},
            {'bucket': '0.96', 'count': 5},
          ],
      }),
      200,
      headers: {'content-type': 'application/json'},
    );
  });
  addTearDown(mock.close);
  return MemoryV2Client(
    DesktopData(_ep, api: GatewayApi(environment: _Env(mock))),
  );
}

Widget _page(
  MemoryV2Client client, {
  Brightness brightness = Brightness.light,
  bool tick = true,
  bool reduce = false,
}) => MaterialApp(
  theme: rcodexDesktopTheme(brightness),
  home: Scaffold(
    body: Builder(
      builder: (context) => MediaQuery(
        data: MediaQuery.of(context).copyWith(disableAnimations: reduce),
        child: TickerMode(
          enabled: tick,
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(312, 20, 24, 20),
            child: MemoryDreamView(client: client, onChanged: () {}),
          ),
        ),
      ),
    ),
  ),
);

void _compact(WidgetTester tester) {
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = const Size(1024, 680);
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
}

double _contrast(Color text, Color bg) {
  final a = text.computeLuminance() + .05;
  final b = bg.computeLuminance() + .05;
  return a > b ? a / b : b / a;
}

List<dynamic> _draw(WidgetTester tester, Finder target, Symbol operation) {
  final canvas = TestRecordingCanvas();
  tester
      .widget<CustomPaint>(target)
      .painter!
      .paint(canvas, tester.getSize(target));
  return canvas.invocations
      .singleWhere((call) => call.invocation.memberName == operation)
      .invocation
      .positionalArguments;
}

void main() {
  final sweep = find.byKey(const ValueKey('dream-sweep'));
  final ring = find.byKey(const ValueKey('dream-ring'));
  void stopped() {
    expect(sweep, findsNothing);
    expect(ring, findsNothing);
  }

  for (final brightness in Brightness.values) {
    testWidgets('Dream 1024×680 图表、策略抽屉与遮罩 ${brightness.name}', (tester) async {
      _compact(tester);
      await tester.pumpWidget(
        _page(
          _client(running: false, empty: brightness == Brightness.dark),
          brightness: brightness,
        ),
      );
      await tester.pumpAndSettle();
      stopped();
      for (final type in [DreamTrendChart, DreamSimilarityChart]) {
        final plot = find.descendant(
          of: find.byType(type),
          matching: find.byWidgetPredicate(
            (w) => w is SizedBox && w.height == 196,
          ),
        );
        expect(tester.getSize(plot).height, 196);
      }
      expect(tester.takeException(), isNull);
      await tester.tap(find.text('整理设置').first);
      await tester.pumpAndSettle();
      final drawer = find.byType(DreamPolicyDrawer);
      final tokens = RcodexDesktopTokens.of(tester.element(drawer));
      final scrim = find
          .ancestor(of: drawer, matching: find.byType(ColoredBox))
          .first;
      expect(tester.widget<ColoredBox>(scrim).color, tokens.drawerScrim);
      final panel = find
          .descendant(of: drawer, matching: find.byType(Container))
          .first;
      expect(tester.getSize(panel).width, 440);
      final decoration =
          tester.widget<Container>(panel).decoration! as BoxDecoration;
      expect(decoration.border, isNull);
      expect(
        decoration.boxShadow,
        tokens.elevationShadows(DesktopElevation.l4),
      );
      expect(tester.takeException(), isNull);
    });

    testWidgets('四域徽标无描边且软底文字对比度达标 ${brightness.name}', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(brightness),
          home: const Scaffold(
            body: Wrap(
              children: [
                MemoryDomainBadge(scope: 'project'),
                MemoryDomainBadge(scope: 'group'),
                MemoryDomainBadge(scope: 'bot_project'),
                MemoryDomainBadge(scope: 'user'),
                MemoryPinnedBadge(),
              ],
            ),
          ),
        ),
      );
      final tokens = RcodexDesktopTokens.of(
        tester.element(find.byType(MemoryPinnedBadge)),
      );
      for (final text in ['项目共享', '协作群', 'Bot 工程', '用户偏好', '已置顶']) {
        final label = find.text(text);
        final box = find
            .ancestor(of: label, matching: find.byType(Container))
            .first;
        final decoration =
            tester.widget<Container>(box).decoration! as BoxDecoration;
        expect(decoration.border, isNull);
        expect(decoration.borderRadius, BorderRadius.circular(5));
        final foreground = tester.widget<Text>(label).style!.color!;
        expect(
          _contrast(
            foreground,
            Color.alphaBlend(decoration.color!, tokens.card),
          ),
          greaterThanOrEqualTo(4.5),
          reason: text,
        );
      }
      for (final tone in [
        DesktopTone.danger,
        DesktopTone.warning,
        DesktopTone.info,
        DesktopTone.success,
      ]) {
        final palette = tokens.semantic(tone);
        for (final bg in [tokens.canvas, tokens.card, tokens.surfaceL4]) {
          expect(
            _contrast(palette.foreground, Color.alphaBlend(palette.soft, bg)),
            greaterThanOrEqualTo(4.5),
            reason: tone.name,
          );
        }
      }
    });
  }

  testWidgets('整理中按环境动效开关绘制扫光与呼吸环，失活、停表或减动效时停止', (tester) async {
    _compact(tester);
    final client = _client(running: true);
    await tester.pumpWidget(_page(client));
    await tester.pump();
    await tester.pump();
    expect(find.text('整理中 · 聚类'), findsOneWidget);
    final capsule = find
        .ancestor(of: find.text('整理中 · 聚类'), matching: find.byType(Container))
        .first;
    expect(
      (tester.widget<Container>(capsule).decoration! as BoxDecoration).border,
      isNull,
    );
    if (const bool.fromEnvironment('CAPTURE_AMBIENT_MOTION')) {
      await tester.pump(const Duration(milliseconds: 900));
      final stripe = _draw(tester, sweep, #drawRect).first as Rect;
      expect(stripe.height, 2);
      expect(stripe.center.dx, closeTo(tester.getSize(sweep).width / 2, 1));
      await tester.pump(const Duration(milliseconds: 200));
      final paint = _draw(tester, ring, #drawDRRect);
      final outer = paint[0] as RRect, inner = paint[1] as RRect;
      expect(outer.outerRect, inner.outerRect.inflate(4));
      expect(inner.outerRect.size, tester.getSize(capsule));
      final primary = RcodexDesktopTokens.of(tester.element(ring)).primary;
      expect(
        (paint[2] as Paint).color.toARGB32(),
        primary.withValues(alpha: .18).toARGB32(),
      );
      expect(
        (_draw(tester, sweep, #drawRect).first as Rect).left,
        greaterThan(stripe.left),
      );
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      addTearDown(
        () => tester.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.resumed,
        ),
      );
      await tester.pumpAndSettle();
      stopped();
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pump();
      expect(sweep, findsOneWidget);
      expect(ring, findsOneWidget);
    } else {
      stopped();
    }
    await tester.pumpWidget(_page(client, tick: false));
    await tester.pumpAndSettle();
    stopped();
    await tester.pumpWidget(_page(client));
    if (const bool.fromEnvironment('CAPTURE_AMBIENT_MOTION')) {
      expect(sweep, findsOneWidget);
      expect(ring, findsOneWidget);
    }
    await tester.pumpWidget(_page(client, reduce: true));
    await tester.pumpAndSettle();
    stopped();
    expect(tester.takeException(), isNull);
  });
}
