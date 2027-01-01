import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_todos.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/ui/botgroup_ask_user_helpers.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/ui/botgroup_hit_targets.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/ui/botgroup_todo_sheet.dart';
import 'package:remote_vibecoding_mobile/models/approval_request.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_floating_style.dart';
import 'package:remote_vibecoding_mobile/theme/app_settings_style.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/theme/app_wallpaper_probe.dart';
import 'package:remote_vibecoding_mobile/theme/warm_charcoal_theme.dart';
import 'package:remote_vibecoding_mobile/theme/warm_paper_theme.dart';
import 'package:remote_vibecoding_mobile/widgets/app_floating_surface.dart';
import 'package:remote_vibecoding_mobile/widgets/approval_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/message_delivery_badges.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_segmented_control.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_surface.dart';

class _TestGatewayEnv extends GatewayApiEnvironment {
  _TestGatewayEnv(this.httpClient);

  @override
  final http.Client httpClient;
}

double _contrastRatio(Color fg, Color bg) {
  final blendedFg = fg.a < 1 ? Color.alphaBlend(fg, bg) : fg;
  final l1 = blendedFg.computeLuminance();
  final l2 = bg.computeLuminance();
  final lighter = l1 > l2 ? l1 : l2;
  final darker = l1 > l2 ? l2 : l1;
  return (lighter + 0.05) / (darker + 0.05);
}

void main() {
  test('Phase 1 P0: 暖纸与暖炭双主题光学海拔阶梯递增且零倒置', () {
    final paper = WarmPaperTheme.tokens;
    expect(paper.pageBackground, const Color(0xFFEFECE5));
    expect(paper.surface, const Color(0xFFFFFFFF));
    expect(paper.surfaceWell, const Color(0xFFE2DED5));
    expect(paper.surfaceRaised, const Color(0xFFFFFFFF));
    expect(
      paper.surfaceWell.computeLuminance(),
      lessThan(paper.pageBackground.computeLuminance()),
    );
    expect(
      paper.pageBackground.computeLuminance(),
      lessThan(paper.surface.computeLuminance()),
    );

    final charcoal = WarmCharcoalTheme.tokens;
    expect(charcoal.pageBackground, const Color(0xFF10100F));
    expect(charcoal.surfaceWell, const Color(0xFF171715));
    expect(charcoal.surface, const Color(0xFF1F1F1D));
    expect(charcoal.surfaceSoft, const Color(0xFF2B2B28));
    expect(charcoal.surfaceRaised, const Color(0xFF2A2A27));
    expect(
      charcoal.pageBackground.computeLuminance(),
      lessThan(charcoal.surfaceWell.computeLuminance()),
    );
    expect(
      charcoal.surfaceWell.computeLuminance(),
      lessThan(charcoal.surface.computeLuminance()),
    );
    expect(
      charcoal.surface.computeLuminance(),
      lessThan(charcoal.surfaceSoft.computeLuminance()),
    );
    expect(
      charcoal.surfaceRaised.computeLuminance(),
      lessThan(charcoal.surfaceSoft.computeLuminance()),
    );

    // 顶栏/底栏渐隐带改从 pageBackground 渐隐，告别脏灰雾带
    final fade = AppFloatingStyle.edgeFade(paper);
    final gradient = fade.gradient! as LinearGradient;
    expect(gradient.colors.first.toARGB32() & 0x00FFFFFF,
        paper.pageBackground.toARGB32() & 0x00FFFFFF);
  });

  test('Phase 1 P0: 四套主题审批/待办/回执对比度 >= 4.5:1 且操作图标 >= 3:1', () {
    final themes = <String, AppThemeTokens>{
      'warmPaper': WarmPaperTheme.tokens,
      'warmCharcoal': WarmCharcoalTheme.tokens,
      'professionalLight': AppThemeTokens.professionalLight,
      'developerDark': AppThemeTokens.developerDark,
    };

    for (final entry in themes.entries) {
      final name = entry.key;
      final t = entry.value;
      final warningBg = Color.alphaBlend(t.warningSoft, t.surface);
      final dangerBg = Color.alphaBlend(t.dangerSoft, t.surface);
      final successBg = Color.alphaBlend(t.successSoft, t.surface);

      for (final (surfaceName, bg) in [
        ('pageBackground', t.pageBackground),
        ('surface', t.surface),
        ('surfaceSoft', t.surfaceSoft),
        ('surfaceWell', t.surfaceWell),
      ]) {
        expect(
          _contrastRatio(t.textMuted, bg),
          greaterThanOrEqualTo(4.5),
          reason: '$name textMuted 在 $surfaceName 上对比度不足 4.5:1',
        );
      }
      expect(
        _contrastRatio(t.success, successBg),
        greaterThanOrEqualTo(4.5),
        reason: '$name success 在 successSoft 上对比度不足 4.5:1',
      );
      expect(
        _contrastRatio(t.textSecondary, t.surfaceSoft),
        greaterThanOrEqualTo(4.5),
        reason: '$name 审批路径/排队回执对比度不足',
      );
      expect(
        _contrastRatio(t.warningText, warningBg),
        greaterThanOrEqualTo(4.5),
        reason: '$name 审批类型/待办中断文字对比度不足',
      );
      expect(
        _contrastRatio(t.dangerText, dangerBg),
        greaterThanOrEqualTo(4.5),
        reason: '$name 拒绝按钮文字对比度不足',
      );
      expect(
        _contrastRatio(t.textPrimary, t.surfaceSoft),
        greaterThanOrEqualTo(4.5),
        reason: '$name 群待办进行中文字对比度不足',
      );
      expect(
        _contrastRatio(t.textMuted, t.pageBackground),
        greaterThanOrEqualTo(3.0),
        reason: '$name 聊天操作图标对比度不足',
      );
    }
  });

  testWidgets('Phase 1 P0: MessageDeliveryBadges 热区 >= 44x44 且 SettingsSurface 具 L2 光学海拔', (
    tester,
  ) async {
    final darkTheme = WarmCharcoalTheme.apply(ThemeData.dark());
    await tester.pumpWidget(
      MaterialApp(
        theme: darkTheme,
        home: const Scaffold(
          body: Column(
            children: [
              SettingsSurface(child: Text('L2 卡片')),
              MessageDeliveryBadges(
                compact: true,
                keyPrefix: 'p0',
                chips: [
                  DeliveryChipItem(
                    kind: DeliveryChipKind.queued,
                    shortText: '排队',
                    fullText: '已排队等待处理',
                    explanation: '前序任务执行完成后将自动处理',
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );

    final badgeBox = tester.getSize(
      find.byKey(const ValueKey('p0-delivery-badges')),
    );
    expect(badgeBox.width, greaterThanOrEqualTo(44));
    expect(badgeBox.height, lessThanOrEqualTo(22));
    final hitBox = tester.getSize(
      find.byKey(const ValueKey('p0-delivery-badges-hit')),
    );
    expect(hitBox.width, greaterThanOrEqualTo(44));
    expect(hitBox.height, greaterThanOrEqualTo(44));

    final surfaceDecorated = tester.widgetList<DecoratedBox>(
      find.descendant(
        of: find.byType(SettingsSurface),
        matching: find.byType(DecoratedBox),
      ),
    );
    expect(
      surfaceDecorated.any((box) {
        final d = box.decoration;
        return d is BoxDecoration && d.boxShadow != null && d.boxShadow!.isNotEmpty;
      }),
      isTrue,
    );
  });

  testWidgets('Phase 1 返修: 暖纸浅色 SettingsSurface 微影、AppSettingsStyle 明暗输入底与 SegmentedControl surfaceWell 轨道', (
    tester,
  ) async {
    final lightTokens = WarmPaperTheme.tokens;
    final lightSettingsTheme = AppSettingsStyle.theme(
      WarmPaperTheme.apply(ThemeData.light()),
      lightTokens,
    );
    expect(lightSettingsTheme.inputDecorationTheme.fillColor, lightTokens.surface);
    for (final b in [
      lightSettingsTheme.inputDecorationTheme.border,
      lightSettingsTheme.inputDecorationTheme.enabledBorder,
      lightSettingsTheme.inputDecorationTheme.disabledBorder,
    ]) {
      final ob = b! as OutlineInputBorder;
      expect(ob.borderSide.width, 0.5);
      expect(ob.borderSide.color, lightTokens.border.withValues(alpha: 0.78));
    }

    final darkTokens = WarmCharcoalTheme.tokens;
    final darkSettingsTheme = AppSettingsStyle.theme(
      WarmCharcoalTheme.apply(ThemeData.dark()),
      darkTokens,
    );
    expect(darkSettingsTheme.inputDecorationTheme.fillColor, darkTokens.surfaceWell);
    for (final b in [
      darkSettingsTheme.inputDecorationTheme.border,
      darkSettingsTheme.inputDecorationTheme.enabledBorder,
      darkSettingsTheme.inputDecorationTheme.disabledBorder,
    ]) {
      final ob = b! as OutlineInputBorder;
      expect(ob.borderSide.width, 0.5);
      expect(ob.borderSide.color, Colors.white.withValues(alpha: 0.08));
    }

    for (final (theme, expectedWell) in [
      (WarmPaperTheme.apply(ThemeData.light()), lightTokens.surfaceWell),
      (WarmCharcoalTheme.apply(ThemeData.dark()), darkTokens.surfaceWell),
    ]) {
      await tester.pumpWidget(
        MaterialApp(
          theme: theme,
          themeAnimationDuration: Duration.zero,
          home: Scaffold(
            body: Column(
              children: [
                const SettingsSurface(child: Text('浅色微影卡')),
                SettingsSegmentedControl<String>(
                  segments: const [
                    ButtonSegment(value: 'a', label: Text('甲')),
                    ButtonSegment(value: 'b', label: Text('乙')),
                  ],
                  selected: const {'a'},
                  onSelectionChanged: (_) {},
                ),
              ],
            ),
          ),
        ),
      );

      final surfaceDecorated = tester.widgetList<DecoratedBox>(
        find.descendant(
          of: find.byType(SettingsSurface),
          matching: find.byType(DecoratedBox),
        ),
      );
      expect(
        surfaceDecorated.any((box) {
          final d = box.decoration;
          return d is BoxDecoration &&
              d.boxShadow != null &&
              d.boxShadow!.isNotEmpty;
        }),
        isTrue,
      );

      final trackMaterial = tester.widget<Material>(
        find.descendant(
          of: find.byType(SettingsSegmentedControl<String>),
          matching: find.byType(Material),
        ).first,
      );
      expect(trackMaterial.color, expectedWell);
    }
  });

  testWidgets('Phase 1 第3轮: 嵌套横向滚动下 MessageDeliveryBadges 向下借位 44dp 可真实命中且不侵占正文', (
    tester,
  ) async {
    var bodyTaps = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: WarmPaperTheme.apply(ThemeData.light()),
        home: Scaffold(
          body: MessageHitScope(
            child: ListView(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    GestureDetector(
                      key: const ValueKey('p0-msg-body'),
                      onTap: () => bodyTaps += 1,
                      child: const SizedBox(
                        width: 240,
                        height: 36,
                        child: Text('上方消息正文'),
                      ),
                    ),
                    const SizedBox(height: 2),
                    const Row(
                      mainAxisAlignment: MainAxisAlignment.end,
                      children: [
                        Flexible(
                          child: SingleChildScrollView(
                            scrollDirection: Axis.horizontal,
                            reverse: true,
                            child: MessageDeliveryBadges(
                              compact: true,
                              keyPrefix: 'p0-nested',
                              chips: [
                                DeliveryChipItem(
                                  kind: DeliveryChipKind.queued,
                                  shortText: '排队',
                                  fullText: '已排队',
                                  explanation: '前序任务完成后处理',
                                ),
                              ],
                            ),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
                const SizedBox(height: 24),
                const Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    Flexible(
                      child: SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        reverse: true,
                        child: MessageDeliveryBadges(
                          compact: true,
                          keyPrefix: 'p0-wide',
                          chips: [
                            DeliveryChipItem(
                              kind: DeliveryChipKind.steered,
                              shortText: '插话',
                              fullText: '这是一段非常长的投递回执说明文案用于验证动态宽度',
                              explanation: '宽芯片验证说明',
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final badgeRect = tester.getRect(
      find.byKey(const ValueKey('p0-nested-delivery-badges')),
    );
    expect(badgeRect.height, lessThanOrEqualTo(22));

    // 1. 点击上方正文区不应误触投递详情底单
    await tester.tapAt(
      tester.getCenter(find.byKey(const ValueKey('p0-msg-body'))),
    );
    await tester.pumpAndSettle();
    expect(bodyTaps, 1);
    expect(
      find.byKey(const ValueKey('p0-nested-delivery-details-sheet')),
      findsNothing,
    );

    // 2. 点击芯片下方 22~44dp 借位扩展区（y = top + 30）应真实弹出详情底单
    await tester.tapAt(Offset(badgeRect.center.dx, badgeRect.top + 30));
    await tester.pumpAndSettle();
    final sheet = find.byKey(
      const ValueKey('p0-nested-delivery-details-sheet'),
    );
    expect(sheet, findsOneWidget);
    Navigator.of(tester.element(sheet)).pop();
    await tester.pumpAndSettle();

    // 3. 宽芯片左侧可见区域下方借位（超出原写死 44px 宽度）同样可真实命中
    final wideRect = tester.getRect(
      find.byKey(const ValueKey('p0-wide-delivery-badges')),
    );
    expect(wideRect.width, greaterThan(100));
    await tester.tapAt(Offset(wideRect.left + 16, wideRect.top + 30));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('p0-wide-delivery-details-sheet')),
      findsOneWidget,
    );
  });

  testWidgets('Phase 1 第4轮: 暖纸/暖炭 x 有壁纸/无壁纸 edgeFade 与拍板卡不透明度/推荐徽标达标', (
    tester,
  ) async {
    addTearDown(resetAppWallpaperProbe);

    for (final (name, theme, tokens, isDark) in [
      ('warmPaper', WarmPaperTheme.apply(ThemeData.light()), WarmPaperTheme.tokens, false),
      ('warmCharcoal', WarmCharcoalTheme.apply(ThemeData.dark()), WarmCharcoalTheme.tokens, true),
    ]) {
      for (final hasWallpaper in [false, true]) {
        configureAppWallpaperProbe((b) => hasWallpaper && (b == Brightness.dark) == isDark);

        final fade = AppFloatingStyle.edgeFade(tokens);
        final grad = fade.gradient! as LinearGradient;
        expect(
          grad.colors.first.a,
          closeTo(hasWallpaper ? 0.36 : 0.82, 0.001),
          reason: '$name hasWallpaper=$hasWallpaper 顶/底 edgeFade 起始透明度不符',
        );
        expect(
          grad.colors[1].a,
          closeTo(hasWallpaper ? 0.16 : 0.62, 0.001),
          reason: '$name hasWallpaper=$hasWallpaper 顶/底 edgeFade 中段透明度不符',
        );

        late AskCardSurfaceTokens askSurface;
        await tester.pumpWidget(
          MaterialApp(
            key: ValueKey('p0-app-$name-$hasWallpaper'),
            theme: theme,
            home: Scaffold(
              body: Column(
                children: [
                  AppFloatingEdgeFade(
                    key: ValueKey('p0-fade-host-$name-$hasWallpaper'),
                    decorationKey: const ValueKey('p0-isolated-edge-fade'),
                  ),
                  Builder(
                    builder: (context) {
                      askSurface = AskCardSurfaceTokens.resolve(context, tokens);
                      return const SizedBox.shrink();
                    },
                  ),
                ],
              ),
            ),
          ),
        );

        // 无 AppScope 的隔离测试环境下 AppFloatingEdgeFade 不崩溃且透明度随探针生效
        final fadeBox = tester.widget<DecoratedBox>(
          find.byKey(const ValueKey('p0-isolated-edge-fade')),
        );
        final boxGrad = (fadeBox.decoration as BoxDecoration).gradient! as LinearGradient;
        expect(
          boxGrad.colors.first.a,
          closeTo(hasWallpaper ? 0.36 : 0.82, 0.001),
        );

        expect(askSurface.recommendFg, tokens.warningText);
        if (hasWallpaper) {
          expect(askSurface.pendingBg.a, closeTo(isDark ? 0.86 : 0.92, 0.001));
          expect(askSurface.resolvedExpandedBg.a, closeTo(isDark ? 0.82 : 0.88, 0.001));
          expect(askSurface.optionBg.a, closeTo(isDark ? 0.075 : 0.82, 0.001));
        }
      }
    }
  });

  testWidgets('Phase 1 第5轮: 320px x 1.15x 窄屏大字号零溢出、无孤立分隔点、完整路径语义与 44dp 热区达标', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    Widget wrapNarrow(Widget child) => MaterialApp(
      theme: WarmPaperTheme.apply(ThemeData.light()),
      home: MediaQuery(
        data: const MediaQueryData(
          size: Size(320, 640),
          textScaler: TextScaler.linear(1.15),
        ),
        child: Scaffold(body: child),
      ),
    );

    // 1. MessageDeliveryBadges(compact: true) 双芯片 + 隐藏计数（高度自适应放宽至 <=24dp，热区 >=44dp）
    await tester.pumpWidget(
      wrapNarrow(
        const Align(
          alignment: Alignment.topRight,
          child: MessageDeliveryBadges(
            compact: true,
            keyPrefix: 'p0-r5',
            chips: [
              DeliveryChipItem(
                kind: DeliveryChipKind.steered,
                shortText: '插话',
                fullText: '插话发送',
                explanation: '插话说明',
              ),
              DeliveryChipItem(
                kind: DeliveryChipKind.queued,
                shortText: '排队',
                fullText: '排队中',
                explanation: '排队说明',
              ),
              DeliveryChipItem(
                kind: DeliveryChipKind.fallback,
                shortText: '回退',
                fullText: '已回退',
                explanation: '回退说明',
              ),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final r5BadgeSize = tester.getSize(
      find.byKey(const ValueKey('p0-r5-delivery-badges')),
    );
    expect(r5BadgeSize.height, lessThanOrEqualTo(24));
    expect(
      tester.getSize(find.byKey(const ValueKey('p0-r5-delivery-badges-hit'))).height,
      greaterThanOrEqualTo(44),
    );
    expect(find.text('+1'), findsOneWidget);
    expect(tester.takeException(), isNull);

    // 2. SettingsSegmentedControl 3 选项在 320px 窄屏（272px 内宽 < 3 * 80 * 1.15）自动纵排且零溢出
    await tester.pumpWidget(
      wrapNarrow(
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24),
          child: SettingsSegmentedControl<String>(
            segments: const [
              ButtonSegment(value: 'a', label: Text('浅色纸面')),
              ButtonSegment(value: 'b', label: Text('深色暖炭')),
              ButtonSegment(value: 'c', label: Text('跟随系统')),
            ],
            selected: const {'a'},
            onSelectionChanged: (_) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final segA = tester.getTopLeft(find.text('浅色纸面'));
    final segB = tester.getTopLeft(find.text('深色暖炭'));
    expect(segB.dy, greaterThan(segA.dy));
    expect(tester.takeException(), isNull);

    // 3. 群待办列表：筛选芯片 >= 44x44dp 且窄屏折行无孤立分隔点 '·'
    final todoStore = GroupTodos(
      GatewayApi(
        environment: _TestGatewayEnv(
          MockClient((_) async {
            return http.Response(
              jsonEncode({
                'groupId': 'g',
                'revision': 1,
                'autoSchedule': {'state': 'disabled'},
                'counts': {'ready': 1, 'interrupted': 0},
                'autoConfig': {
                  'enabled': false,
                  'dailyLimit': 3,
                  'idleThresholdMinutes': 10,
                  'mode': 'plan_only',
                },
                'dailyQuota': {'usedCount': 0},
                'hasValidLead': true,
                'items': [
                  {
                    'id': 't1',
                    'title': '窄屏大字号下校验群待办元信息词组折行不出现孤立分隔点',
                    'priority': 'P0',
                    'createdAt': '2026',
                    'status': 'ready',
                    'category': 'bug',
                  },
                ],
              }),
              200,
              headers: {'content-type': 'application/json; charset=utf-8'},
            );
          }),
        ),
      ),
      const AuthConfig(
        baseUrl: 'http://127.0.0.1:8787',
        username: 'test',
        token: 'test',
      ),
      'g',
    );
    addTearDown(todoStore.dispose);
    await tester.pumpWidget(wrapNarrow(TodoSheet(todoStore)));
    await tester.pumpAndSettle();

    final categoryChipSize = tester.getSize(
      find.byKey(const ValueKey('todo-filter-category')),
    );
    expect(categoryChipSize.width, greaterThanOrEqualTo(44));
    expect(categoryChipSize.height, greaterThanOrEqualTo(44));
    final firstFilterSize = tester.getSize(
      find.byKey(const ValueKey('todo-filter-all')),
    );
    expect(firstFilterSize.width, greaterThanOrEqualTo(44));
    expect(firstFilterSize.height, greaterThanOrEqualTo(44));
    // 所有分隔点 '·' 必须被绑定在 Row 内而非直接作为 Wrap 的孤立子项
    final dots = find.text('·');
    expect(dots, findsWidgets);
    for (var i = 0; i < dots.evaluate().length; i += 1) {
      expect(
        find.ancestor(of: dots.at(i), matching: find.byType(Row)),
        findsWidgets,
      );
    }
    expect(tester.takeException(), isNull);

    // 4. 审批弹层卡片：长英文类型 + 超长路径 + 完整路径 Semantics + 按钮区可达
    const fullCwd =
        '/data/remote_vibecoding_app/services/gateway/data/botgroups/_worktrees/product-design-studio';
    await tester.pumpWidget(
      wrapNarrow(
        ApprovalBottomSheet(
          approvals: const [
            ApprovalRequestModel(
              id: 'appr-r5',
              sessionId: 's',
              status: 'pending',
              summary: '确认执行外部命令检查',
              reason: '窄屏大字号回归验证',
              createdAt: '2026-12-30T00:00:00Z',
              command: 'git status --short',
              cwd: fullCwd,
              requestMethod:
                  'external_network_command_execution_permission_request',
            ),
          ],
          submitting: false,
          onResolve: (_, _) async {},
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      find.byWidgetPredicate(
        (w) => w is Semantics && w.properties.label == fullCwd,
      ),
      findsOneWidget,
    );
    final approveBtn = find.text('批准一次');
    await tester.ensureVisible(approveBtn);
    await tester.pumpAndSettle();
    expect(approveBtn, findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('顶部标题 AppFloatingSurface 可显式关闭阴影，主输入框 surface 保留层级阴影', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: WarmPaperTheme.apply(ThemeData.light()),
        home: const Scaffold(
          body: AppFloatingSurface(
            key: ValueKey('top-title-pill-no-shadow'),
            showShadow: false,
            child: Text('会话标题'),
          ),
        ),
      ),
    );
    final box = tester.widget<DecoratedBox>(
      find.descendant(
        of: find.byKey(const ValueKey('top-title-pill-no-shadow')),
        matching: find.byType(DecoratedBox),
      ),
    );
    final topDecoration = box.decoration as BoxDecoration;
    expect(topDecoration.boxShadow, isNull);

    final composerDecoration = AppFloatingStyle.surface(WarmPaperTheme.tokens);
    expect(composerDecoration.boxShadow, isNotNull);
    expect(composerDecoration.boxShadow, isNotEmpty);
  });
}
