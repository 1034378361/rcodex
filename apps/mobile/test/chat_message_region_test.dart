import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/services/app_appearance_settings_service.dart';
import 'package:remote_vibecoding_mobile/services/chat_background_settings_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_message_region.dart';
import 'package:remote_vibecoding_mobile/widgets/session_window_shell.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  Widget page({Widget? child, int target = 1, bool reduced = false}) =>
      MaterialApp(
        theme: ThemeData.dark(),
        home: MediaQuery(
          data: MediaQueryData(disableAnimations: reduced),
          child: Center(
            child: SizedBox(
              width: 300,
              height: 165,
              child: ChatMessageRegion(
                key: ValueKey(target),
                topPadding: 24,
                child: child,
              ),
            ),
          ),
        ),
      );

  double opacity(WidgetTester tester) => tester
      .widget<FadeTransition>(
        find
            .descendant(
              of: find.byType(ChatMessageRegion),
              matching: find.byType(FadeTransition),
            )
            .last,
      )
      .opacity
      .value;

  testWidgets('快速返回与缓存命中直接展示，旧计时器不再触发', (tester) async {
    await tester.pumpWidget(page());
    await tester.pump(const Duration(milliseconds: 199));
    expect(find.byType(ChatSkeleton), findsNothing);
    await tester.pumpWidget(page(child: const Text('正文')));
    expect(opacity(tester), 1);
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('正文'), findsOneWidget);
    await tester.pumpWidget(page(target: 2, child: const Text('缓存')));
    expect(opacity(tester), 1);
  });

  testWidgets('切换对象重新计时，慢加载左右交错，正文仅淡入一次', (tester) async {
    await tester.pumpWidget(page());
    await tester.pump(const Duration(milliseconds: 170));
    await tester.pumpWidget(page(target: 2));
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.byType(ChatSkeleton), findsNothing);
    await tester.pump(const Duration(milliseconds: 101));
    final bars = find.byType(SkeletonBar);
    expect(bars, findsNWidgets(9));
    expect(
      tester.getTopLeft(bars.at(3)).dx,
      greaterThan(tester.getTopLeft(bars.first).dx),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 1200));
    expect(opacity(tester), closeTo(0.92, 0.01));
    await tester.pumpWidget(page(target: 2, child: const Text('正文')));
    expect(opacity(tester), 0);
    await tester.pump(const Duration(milliseconds: 100));
    expect(opacity(tester), inExclusiveRange(0, 1));
    await tester.pump(const Duration(milliseconds: 100));
    expect(opacity(tester), 1);
    await tester.pumpWidget(page(target: 2, child: const Text('新消息')));
    expect(opacity(tester), 1);
  });

  testWidgets('减弱动效时骨架静止，重试后直接切换正文', (tester) async {
    await tester.pumpWidget(page(reduced: true, child: const Text('重试')));
    await tester.pumpWidget(page(reduced: true));
    await tester.pump(const Duration(milliseconds: 201));
    final initial = opacity(tester);
    await tester.pump(const Duration(milliseconds: 600));
    expect(opacity(tester), initial);
    expect(tester.binding.hasScheduledFrame, isFalse);
    await tester.pumpWidget(page(reduced: true, child: const Text('正文')));
    expect(opacity(tester), 1);
  });

  testWidgets('无壁纸时底部渐隐降级为轻量渐变层不启用 ShaderMask，有壁纸时启用 ShaderMask', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues({});
    final bgService = ChatBackgroundSettingsService();
    final dock = ValueNotifier<double>(72);
    addTearDown(dock.dispose);
    addTearDown(bgService.dispose);

    await tester.pumpWidget(
      AppScope(
        dependencies: AppDependencies(chatBackgroundSettings: bgService),
        child: MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: SizedBox(
            width: 320,
            height: 200,
            child: ChatMessageRegion(
              topPadding: 0,
              dockHeight: dock,
              child: const Text('消息列表'),
            ),
          ),
        ),
      ),
    );
    expect(find.byType(ShaderMask), findsNothing);

    await bgService.applyConfig(
      ChatBackgroundConfig(
        kind: ChatBackgroundKind.builtinPreset,
        presetId: builtinWallpapersForSlot(Brightness.light).first.id,
      ),
      slot: Brightness.light,
    );
    await tester.pump();
    expect(find.byType(ShaderMask), findsOneWidget);
  });

  testWidgets('SessionWindowShell 外层 Scaffold 不消费键盘高度，保持子页面全屏尺寸恒定', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues({});
    final appearance = AppAppearanceSettingsService();
    final scaffoldKey = GlobalKey<ScaffoldState>();
    final childKey = GlobalKey();
    addTearDown(appearance.dispose);

    Widget buildShell(double keyboardHeight) => AppScope(
      dependencies: AppDependencies(appearanceSettings: appearance),
      child: MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: MediaQuery(
          data: MediaQueryData(
            size: const Size(390, 844),
            viewInsets: EdgeInsets.only(bottom: keyboardHeight),
          ),
          child: SessionWindowShell(
            scaffoldKey: scaffoldKey,
            sidebar: (_) => const SizedBox.shrink(),
            onRailShown: () {},
            onDrawerChanged: (_) {},
            child: SizedBox.expand(key: childKey),
          ),
        ),
      ),
    );

    await tester.pumpWidget(buildShell(0));
    final heightClosed = tester.getSize(find.byKey(childKey)).height;
    await tester.pumpWidget(buildShell(300));
    final heightOpen = tester.getSize(find.byKey(childKey)).height;
    expect(heightOpen, heightClosed);
  });
}
