import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  Widget scene({
    double width = 720,
    bool joined = false,
    bool busy = true,
    bool reduce = false,
    bool visible = true,
  }) => MaterialApp(
    theme: rcodexDesktopTheme(Brightness.light),
    home: MediaQuery(
      data: MediaQueryData(disableAnimations: reduce),
      child: TickerMode(
        enabled: visible,
        child: Scaffold(
          body: Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DesktopShimmerText('执行中', running: busy),
                DesktopComposerShell(
                  busy: busy,
                  dockJoined: joined,
                  child: SizedBox(width: width, height: 100),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );

  TestRecordingCanvas record(WidgetTester tester) {
    final paint = find.descendant(
      of: find.byType(DesktopComposerShell),
      matching: find.byWidgetPredicate(
        (w) => w is CustomPaint && w.painter != null,
      ),
    );
    final canvas = TestRecordingCanvas();
    tester
        .widget<CustomPaint>(paint)
        .painter!
        .paint(canvas, tester.getSize(paint));
    return canvas;
  }

  testWidgets('悬停复用空心轨道，改变宽度或拼接圆角后失效', (tester) async {
    final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
    await mouse.addPointer();
    addTearDown(mouse.removePointer);
    Future<Path> rail(double width, {bool joined = false}) async {
      await tester.pumpWidget(scene(width: width, joined: joined, busy: false));
      await mouse.moveTo(
        tester.getTopLeft(find.byType(DesktopComposerShell)) +
            const Offset(50, 2),
      );
      await tester.pump();
      return record(tester).invocations
              .singleWhere((call) => call.invocation.memberName == #clipPath)
              .invocation
              .positionalArguments
              .first
          as Path;
    }

    final original = await rail(720);
    expect(original.fillType, PathFillType.evenOdd);
    expect(original.contains(const Offset(360, .5)), isTrue);
    expect(original.contains(const Offset(360, 50)), isFalse);
    expect(await rail(720), same(original));
    final narrow = await rail(480);
    expect(narrow.getBounds().width, 480);
    expect(narrow.contains(const Offset(.5, .5)), isFalse);
    final joined = await rail(480, joined: true);
    expect(joined.contains(const Offset(.5, .5)), isTrue);
  });

  testWidgets('减弱动效或隐藏时静止，文字与输入内容保留', (tester) async {
    for (final page in [
      scene(reduce: true),
      scene(visible: false),
      scene(busy: false),
    ]) {
      await tester.pumpWidget(page);
      await tester.pumpAndSettle();
      expect(find.text('执行中'), findsOneWidget);
      expect(find.byType(ShaderMask), findsNothing);
      expect(record(tester).invocations, isEmpty);
    }
  });

  testWidgets('分段提示与等宽布局、点击切换共存', (tester) async {
    var selected = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: DesktopSegmentedControl<int>(
            value: selected,
            expand: true,
            options: const [
              (value: 0, label: '对话', icon: null),
              (value: 1, label: '交互流', icon: null),
            ],
            tooltips: const {0: '', 1: '成员交互流看板'},
            onChanged: (v) => selected = v,
          ),
        ),
      ),
    );
    expect(find.byType(Tooltip), findsOneWidget);
    await tester.tap(find.byTooltip('成员交互流看板'));
    expect(selected, 1);
  });

  // 常规测试绑定关闭循环。固定帧采样使用 --dart-define=CAPTURE_AMBIENT_MOTION=true。
  if (const bool.fromEnvironment('CAPTURE_AMBIENT_MOTION')) {
    testWidgets('群头像连续忙碌、排队、再忙碌时复用脉冲时钟', (tester) async {
      for (final busy in [true, false, true, false]) {
        await tester.pumpWidget(
          MaterialApp(
            home: Scaffold(
              body: DesktopBotGroupAvatarStack(
                members: const [],
                busy: busy,
                queued: !busy,
              ),
            ),
          ),
        );
        await tester.pump(const Duration(milliseconds: 400));
        expect(tester.takeException(), isNull);
        if (!busy) await tester.pumpAndSettle();
      }
    });

    testWidgets('单光带按弧长匀速运行 3600ms，文字单波 2200ms，淡出 320ms 后停表', (tester) async {
      await tester.pumpWidget(scene());
      expect(record(tester).invocations, isEmpty);
      await tester.pump(const Duration(milliseconds: 320));
      final canvas = record(tester);
      final path =
          canvas.invocations
                  .singleWhere((c) => c.invocation.memberName == #clipPath)
                  .invocation
                  .positionalArguments
                  .first
              as Path;
      final metric = path.computeMetrics().first;
      final phase =
          tester
                  .widget<AnimatedBuilder>(
                    find
                        .ancestor(
                          of: find.byType(ShaderMask),
                          matching: find.byType(AnimatedBuilder),
                        )
                        .first,
                  )
                  .listenable
              as Animation<double>;
      var previous = 320;
      for (final ms in [320, 900, 1800, 2200, 2700, 3600, 3920]) {
        await tester.pump(Duration(milliseconds: ms - previous));
        previous = ms;
        final frame = record(tester);
        final point =
            frame.invocations
                    .singleWhere((c) => c.invocation.memberName == #drawCircle)
                    .invocation
                    .positionalArguments
                    .first
                as Offset;
        final expected = metric
            .getTangentForOffset(metric.length * (ms % 3600) / 3600)!
            .position;
        expect((point - expected).distance, lessThan(.01));
        expect(phase.value, closeTo(ms % 2200 / 2200, .0001));
      }
      await tester.pumpWidget(scene(busy: false));
      await tester.pump(const Duration(milliseconds: 319));
      expect(record(tester).invocations, isNotEmpty);
      await tester.pump(const Duration(milliseconds: 2));
      expect(record(tester).invocations, isEmpty);
      await tester.pumpAndSettle();
    });

    testWidgets('失活、隐藏及减弱动效均中止循环，恢复后只有一条光带', (tester) async {
      await tester.pumpWidget(scene());
      await tester.pump(const Duration(milliseconds: 400));
      for (final reason in ['inactive', 'hidden', 'reduce']) {
        if (reason == 'inactive') {
          tester.binding.handleAppLifecycleStateChanged(
            AppLifecycleState.inactive,
          );
        } else {
          await tester.pumpWidget(
            scene(visible: reason != 'hidden', reduce: reason == 'reduce'),
          );
        }
        await tester.pumpAndSettle(
          const Duration(milliseconds: 100),
          EnginePhase.sendSemanticsUpdate,
          const Duration(seconds: 2),
        );
        expect(record(tester).invocations, isEmpty);
        expect(find.byType(ShaderMask), findsNothing);
        if (reason == 'inactive')
          tester.binding.handleAppLifecycleStateChanged(
            AppLifecycleState.resumed,
          );
        await tester.pumpWidget(scene());
        await tester.pump(const Duration(milliseconds: 400));
        expect(find.byType(ShaderMask), findsOneWidget);
        expect(
          record(
            tester,
          ).invocations.where((c) => c.invocation.memberName == #drawCircle),
          hasLength(1),
        );
      }
    });
  }
}
