import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  testWidgets(
    '桌面等宽字体保留平台优先级与中文回退',
    (tester) async {
      final windows = defaultTargetPlatform == TargetPlatform.windows;
      final fallback = windows
          ? ['Microsoft YaHei', 'Microsoft YaHei UI', 'Noto Sans CJK SC']
          : [
              'PingFang SC',
              'Hiragino Sans GB',
              'Microsoft YaHei UI',
              'Microsoft YaHei',
              'Noto Sans CJK SC',
            ];
      for (final brightness in Brightness.values) {
        final theme = rcodexDesktopTheme(brightness);
        for (final style in [
          theme.textTheme.bodyMedium!,
          theme.textTheme.titleLarge!,
        ]) {
          expect(style.fontFamily, 'packages/rcodex_ui_kit/Geist');
          expect(style.fontFamilyFallback, fallback);
        }
      }
      expect(
        DesktopType.code.fontFamily,
        windows ? 'Consolas' : 'packages/rcodex_ui_kit/JetBrains Mono',
      );
      expect(
        DesktopType.code.fontFamilyFallback,
        windows
            ? ['Liberation Mono', 'Courier New', ...fallback]
            : [
                'SF Mono',
                'Menlo',
                'Consolas',
                'PingFang SC',
                'Microsoft YaHei UI',
                'Noto Sans CJK SC',
                'Noto Sans SC',
              ],
      );
    },
    variant: TargetPlatformVariant(const {
      TargetPlatform.windows,
      TargetPlatform.macOS,
      TargetPlatform.linux,
    }),
  );

  testWidgets('占用圆环保留百分比，切回加载状态后不再播报占用值', (tester) async {
    Widget ring(double? value) => MaterialApp(
      theme: rcodexDesktopTheme(Brightness.dark),
      home: Center(child: DesktopSpinner(size: 20, value: value)),
    );

    await tester.pumpWidget(ring(0.375));
    expect(tester.getSemantics(find.byType(DesktopSpinner)).value, '38%');
    await tester.pumpAndSettle();
    await tester.pumpWidget(ring(null));
    expect(
      find.descendant(
        of: find.byType(DesktopSpinner),
        matching: find.byType(AnimatedBuilder),
      ),
      findsOneWidget,
    );
    await tester.pumpWidget(ring(1));
    await tester.pumpAndSettle();
    expect(tester.getSemantics(find.byType(DesktopSpinner)).value, '100%');
  });

  test(
    'tokens expose Trail UI light and dark semantic palettes and lerp smoothly',
    () {
      const light = RcodexDesktopTokens(brightness: Brightness.light);
      const dark = RcodexDesktopTokens(brightness: Brightness.dark);

      expect(light.surfaceL0, const Color(0xFFF5F4F0));
      expect(light.canvas, const Color(0xFFF5F4F0));
      expect(dark.surfaceL0, const Color(0xFF111113));
      expect(dark.canvas, const Color(0xFF111113));
      expect(light.surfaceL2, const Color(0xFFFFFFFF));
      expect(dark.surfaceL2, const Color(0xFF212126));
      expect(light.inputBg, const Color(0xFFFFFFFF));
      expect(dark.inputBg, const Color(0xFF141417));
      expect(light.surfaceWell, const Color(0xFFE8E6DF));
      expect(dark.surfaceWell, const Color(0xFF141417));
      expect(light.elevationShadows(DesktopElevation.l2).length, 3);
      expect(dark.elevationShadows(DesktopElevation.l2).length, 1);
      expect(dark.topHighlightColor(DesktopElevation.l2), isNotNull);
      expect(light.topHighlightColor(DesktopElevation.l2), Colors.white);
      expect(light.surfaceDecoration(DesktopElevation.l3).gradient, isNotNull);

      final mid = light.lerp(dark, 0.5);
      expect(mid.surfaceL0, Color.lerp(light.surfaceL0, dark.surfaceL0, 0.5));
      expect(light.semantic(DesktopTone.success).base, const Color(0xFF217358));
      expect(
        light.semantic(DesktopTone.success).foreground,
        const Color(0xFF1F7A4D),
      );
      expect(
        dark.semantic(DesktopTone.danger).foreground,
        const Color(0xFFFFB3B3),
      );
      expect(
        const RcodexDesktopTokens(
          brightness: Brightness.dark,
          accent: DesktopAccent.blue,
        ).primary,
        const Color(0xFF5398FF),
      );
    },
  );

  test('DesktopMetrics and DesktopMotion align with Trail UI specs', () {
    expect(DesktopMetrics.header, 52.0);
    expect(DesktopMetrics.navigation, 200.0);
    expect(DesktopMetrics.navigationCompact, 64.0);
    expect(DesktopMotion.micro, const Duration(milliseconds: 110));
    expect(DesktopMotion.fast, const Duration(milliseconds: 160));
    expect(DesktopMotion.exit, const Duration(milliseconds: 120));
    expect(DesktopMotion.standard, const Duration(milliseconds: 220));
    expect(DesktopMotion.streamReveal, const Duration(milliseconds: 240));
    expect(DesktopMotion.spatial, const Duration(milliseconds: 260));
    expect(DesktopMotion.flipFast, const Duration(milliseconds: 340));
    expect(DesktopMotion.flipSlow, const Duration(milliseconds: 520));
    expect(DesktopMotion.longPressConfirm, const Duration(milliseconds: 1200));
    expect(DesktopMotion.drawerShift, 24.0);
    expect(DesktopMotion.pressScale, 0.975);
    expect(DesktopMotion.popoverScale, 0.96);
    expect(DesktopMotion.spring.mass, 0.8);
    expect(DesktopMotion.spring.stiffness, 460.0);
    expect(DesktopMotion.spring.damping, 36.0);
  });

  testWidgets(
    'DesktopMotion resolves zero under disableAnimations and guards ambient loops in tests',
    (tester) async {
      late Duration resolved;
      late bool allowLoop;
      await tester.pumpWidget(
        MediaQuery(
          data: const MediaQueryData(disableAnimations: true),
          child: Builder(
            builder: (context) {
              resolved = DesktopMotion.resolve(context, DesktopMotion.spatial);
              allowLoop = DesktopMotion.shouldRunAmbientLoop(context);
              return const SizedBox();
            },
          ),
        ),
      );
      expect(resolved, Duration.zero);
      expect(allowLoop, isFalse);

      await tester.pumpWidget(
        MediaQuery(
          data: const MediaQueryData(disableAnimations: false),
          child: Builder(
            builder: (context) {
              resolved = DesktopMotion.resolve(context, DesktopMotion.spatial);
              allowLoop = DesktopMotion.shouldRunAmbientLoop(context);
              return const SizedBox();
            },
          ),
        ),
      );
      expect(resolved, DesktopMotion.spatial);
      expect(allowLoop, isFalse);
    },
  );

  testWidgets(
    'DesktopSurface draws optical rim painter in dark mode and delegates DesktopCard',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.dark),
          home: const Scaffold(body: DesktopCard(child: Text('光学浮面'))),
        ),
      );
      expect(find.byType(DesktopSurface), findsOneWidget);
      expect(find.byType(CustomPaint), findsWidgets);
      expect(find.text('光学浮面'), findsOneWidget);

      final theme = Theme.of(tester.element(find.text('光学浮面')));
      expect(
        (theme.cardTheme.shape as RoundedRectangleBorder).side,
        BorderSide.none,
      );
      expect(
        (theme.dialogTheme.shape as RoundedRectangleBorder).side,
        BorderSide.none,
      );
      expect(theme.inputDecorationTheme.fillColor, const Color(0xFF141417));
    },
  );

  testWidgets('theme and controls keep compact desktop interaction defaults', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: const Row(
          children: [
            DesktopButton(onPressed: _noop, child: Text('执行')),
            DesktopBadge('正常', tone: DesktopTone.success),
            DesktopIcon(DesktopGlyph.server),
          ],
        ),
      ),
    );

    expect(find.text('执行'), findsOneWidget);
    expect(find.text('正常'), findsOneWidget);
    expect(find.byType(DesktopIcon), findsOneWidget);
    expect(
      Theme.of(tester.element(find.text('执行'))).splashFactory,
      NoSplash.splashFactory,
    );
    expect(
      Theme.of(tester.element(find.text('执行'))).visualDensity,
      VisualDensity.compact,
    );
  });

  testWidgets('shared desktop components render bounded content', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: SingleChildScrollView(
          child: Column(
            children: [
              const DesktopTabBar(
                tabs: [DesktopSessionTab(id: 'one', title: '会话一')],
                activeId: 'one',
                onSelect: _noopString,
              ),
              const DesktopTrendChart(
                points: [
                  DesktopChartPoint(label: '一', value: 1),
                  DesktopChartPoint(label: '二', value: 3),
                ],
              ),
              const DesktopCodeBlock(code: 'print("ok");'),
              const DesktopDiffBlock(diff: '- old\n+ new'),
              SizedBox(
                height: 360,
                child: DesktopFormDrawer(
                  title: '编辑',
                  child: const Text('内容'),
                  actions: [DesktopButton(onPressed: _noop, child: Text('保存'))],
                ),
              ),
              const DesktopCard(child: Text('扁平卡片')),
              DesktopSegmentedControl<String>(
                value: 'a',
                onChanged: _noopString,
                options: const [
                  (value: 'a', label: '分段一', icon: null),
                  (value: 'b', label: '分段二', icon: null),
                ],
              ),
              const DesktopSwitch(value: true, onChanged: _noopBool),
              const DesktopSpinner(),
            ],
          ),
        ),
      ),
    );
    expect(find.text('会话一'), findsOneWidget);
    expect(find.text('编辑'), findsOneWidget);
    expect(find.text('内容'), findsOneWidget);
    expect(find.text('扁平卡片'), findsOneWidget);
    expect(find.text('分段一'), findsOneWidget);
    expect(find.byType(DesktopSwitch), findsOneWidget);
    expect(find.byType(CustomPaint), findsWidgets);
  });

  testWidgets(
    'DesktopPopover anchors bottom-left to bottom-right of bottom trigger',
    (tester) async {
      tester.view.physicalSize = const Size(1200, 800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);

      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.dark),
          home: Scaffold(
            body: Align(
              alignment: Alignment.bottomLeft,
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: DesktopPopover(
                  width: 288,
                  triggerBuilder: (context, toggle, open) => SizedBox(
                    width: 160,
                    height: 30,
                    child: DesktopButton(
                      onPressed: toggle,
                      child: const Text('外观偏好'),
                    ),
                  ),
                  contentBuilder: (context, close) => const SizedBox(
                    height: 180,
                    child: Center(child: Text('弹窗内容')),
                  ),
                ),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('外观偏好'));
      await tester.pump();

      final triggerRect = tester.getRect(find.text('外观偏好').hitTestable());
      final popoverFinder = find.ancestor(
        of: find.text('弹窗内容'),
        matching: find.byType(DesktopSurface),
      );
      final popoverRect = tester.getRect(popoverFinder.first);

      expect(popoverRect.bottom, closeTo(784, 12));
      expect(popoverRect.top, greaterThan(400));
      expect(popoverRect.left, greaterThanOrEqualTo(triggerRect.right));
    },
  );

  testWidgets('Round 2/10 Trail UI controls, status meta and Zoes primitives', (
    tester,
  ) async {
    var confirmed = 0;
    var selected = 'a';
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) => SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  DesktopSegmentedControl<String>(
                    value: selected,
                    onChanged: (v) => setState(() => selected = v),
                    options: const [
                      (value: 'a', label: '列表', icon: null),
                      (value: 'b', label: '看板', icon: null),
                    ],
                  ),
                  const DesktopButton(
                    kind: DesktopButtonKind.secondary,
                    onPressed: _noop,
                    child: Text('次级'),
                  ),
                  const DesktopButton(
                    kind: DesktopButtonKind.outline,
                    onPressed: _noop,
                    child: Text('描边收口'),
                  ),
                  const DesktopButton(
                    kind: DesktopButtonKind.danger,
                    onPressed: _noop,
                    child: Text('危险'),
                  ),
                  const DesktopStatusDot(
                    '在线',
                    tone: DesktopTone.success,
                    pulse: true,
                  ),
                  const DesktopMetaText('v2.2.10 · 12'),
                  const DesktopDotMatrixPulse(active: true),
                  const DesktopStreamingRevealText(text: '流式柔焦输出示例'),
                  DesktopHoldConfirmButton(
                    label: '长按删除',
                    holdDuration: const Duration(milliseconds: 200),
                    onConfirmed: () => confirmed++,
                  ),
                  const DesktopScrollEdgeFade(
                    child: SizedBox(height: 60, child: Text('渐隐内容')),
                  ),
                  const DesktopSkeleton(width: 80, height: 12),
                ],
              ),
            ),
          ),
        ),
      ),
    );

    // 守卫生效：在默认测试环境下 pumpAndSettle 不会因无限呼吸/骨架循环挂起
    await tester.pumpAndSettle();

    expect(find.text('在线'), findsOneWidget);
    expect(find.text('v2.2.10 · 12'), findsOneWidget);
    expect(find.text('流式柔焦输出示例'), findsOneWidget);
    expect(find.text('渐隐内容'), findsOneWidget);

    // 亮色下 secondary / outline / danger 均无硬外框
    for (final label in ['次级', '描边收口', '危险']) {
      final btnBox = tester.widget<AnimatedContainer>(
        find
            .ancestor(
              of: find.text(label),
              matching: find.byType(AnimatedContainer),
            )
            .first,
      );
      expect((btnBox.decoration! as BoxDecoration).border, isNull);
    }

    // 分段器切换
    await tester.tap(find.text('看板'));
    await tester.pumpAndSettle();
    expect(selected, 'b');

    // 长按确认按钮：短按取消不触发，长按达标后触发
    final holdFinder = find.text('长按删除');
    final shortTap = await tester.startGesture(tester.getCenter(holdFinder));
    await tester.pump(const Duration(milliseconds: 80));
    await shortTap.up();
    await tester.pumpAndSettle();
    expect(confirmed, 0);

    final fullHold = await tester.startGesture(tester.getCenter(holdFinder));
    await tester.pump(const Duration(milliseconds: 120));
    await tester.pump(const Duration(milliseconds: 220));
    await fullHold.up();
    await tester.pumpAndSettle();
    expect(confirmed, 1);

    final ctx = tester.element(find.text('在线'));
    expect(DesktopMotion.shouldRunAmbientLoop(ctx), isFalse);
  });

  testWidgets(
    'DesktopContourBackdrop renders 72px non-blocking contour and dims on focus',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.light),
          home: const Scaffold(
            body: Stack(
              children: [
                DesktopContourBackdrop(dimmed: false),
                DesktopContourBackdrop(dimmed: true, height: 72),
              ],
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final opacities = tester
          .widgetList<AnimatedOpacity>(find.byType(AnimatedOpacity))
          .toList();
      expect(opacities, hasLength(2));
      expect(opacities[0].opacity, 1.0);
      expect(opacities[1].opacity, 0.45);
      expect(
        tester.getSize(find.byType(DesktopContourBackdrop).first).height,
        72.0,
      );
    },
  );
}

void _noop() {}
void _noopString(String value) {}
void _noopBool(bool value) {}
