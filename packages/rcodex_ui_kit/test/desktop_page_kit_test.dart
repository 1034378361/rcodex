import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

Widget window(Widget body) => MaterialApp(
  theme: rcodexDesktopTheme(Brightness.light),
  home: Scaffold(body: body),
);

void main() {
  testWidgets('窄卡片长群名保持单行且可读取全称', (tester) async {
    const name = '工程工作区长名称协作群 · 任务跟踪';
    await tester.pumpWidget(
      window(
        const Center(child: SizedBox(width: 140, child: DesktopBadge(name))),
      ),
    );
    expect(tester.takeException(), isNull);
    expect(tester.getSize(find.text(name)).width, lessThanOrEqualTo(124));
    expect(
      tester.widget<Text>(find.text(name)).overflow,
      TextOverflow.ellipsis,
    );
  });
  test('浅色悬停柔影和暗色输入舱海拔', () {
    const light = RcodexDesktopTokens(brightness: Brightness.light);
    const dark = RcodexDesktopTokens(brightness: Brightness.dark);
    expect(
      light.elevationShadows(DesktopElevation.l2Hover).last,
      const BoxShadow(
        color: Color(0x14141311),
        blurRadius: 22,
        spreadRadius: -6,
        offset: Offset(0, 10),
      ),
    );
    expect(dark.composerBg, const Color(0xff27272d));
  });
  testWidgets('目录选中使用 L2，切换保留编辑和焦点', (tester) async {
    Widget row(bool selected) => window(
      DesktopDirectoryRow(
        selected: selected,
        onTap: () {},
        child: const TextField(autofocus: true),
      ),
    );
    await tester.pumpWidget(row(false));
    await tester.enterText(find.byType(TextField), '保留');
    await tester.pumpWidget(row(true));
    expect(
      tester.widget<DesktopSurface>(find.byType(DesktopSurface)).elevation,
      DesktopElevation.l2,
    );
    expect(find.text('保留'), findsOneWidget);
    expect(
      tester.widget<EditableText>(find.byType(EditableText)).focusNode.hasFocus,
      isTrue,
    );
  });

  testWidgets('分段轨道 34，滑块 28，方向键循环并支持首尾跳转', (tester) async {
    var selected = 1;
    await tester.pumpWidget(
      window(
        StatefulBuilder(
          builder: (context, update) => DesktopSegmentedControl<int>(
            value: selected,
            onChanged: (v) => update(() => selected = v),
            dots: const {2: Colors.orange},
            options: const [
              (value: 1, label: '列表', icon: null),
              (value: 2, label: '任务看板', icon: null),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final thumb = find.byKey(const ValueKey('active-pill'));
    expect(
      tester.getSize(find.byType(DesktopSegmentedControl<int>)).height,
      34,
    );
    expect(tester.getSize(thumb).height, 28);
    expect(find.byType(CircleAvatar), findsOneWidget);
    final start = tester.getTopLeft(thumb).dx;
    await tester.tap(find.text('列表'));
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowRight);
    await tester.pump();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 65));
    final moving = tester.getTopLeft(thumb).dx;
    await tester.pumpAndSettle();
    expect(moving, greaterThan(start));
    expect(moving, lessThan(tester.getTopLeft(thumb).dx));
    expect(selected, 2);
    for (final (key, index) in [
      (LogicalKeyboardKey.arrowRight, 1),
      (LogicalKeyboardKey.end, 2),
      (LogicalKeyboardKey.home, 1),
    ]) {
      await tester.sendKeyEvent(key);
      await tester.pumpAndSettle();
      expect(selected, index);
    }
  });

  test('Console 双主题语义色与焦点晕圈', () {
    const light = RcodexDesktopTokens(brightness: Brightness.light);
    const dark = RcodexDesktopTokens(brightness: Brightness.dark);
    expect(
      light.semantic(DesktopTone.warning).foreground,
      const Color(0xFF974508),
    );
    expect(
      dark.semantic(DesktopTone.warning).foreground,
      const Color(0xFFFCD34D),
    );
    expect(light.userBubble, const Color(0xFFE8E4DB));
    expect(dark.userBubble, const Color(0xFF262420));
    for (final t in [light, dark]) {
      final focus = t.elevationShadows(DesktopElevation.inputFocus);
      expect(focus.last.spreadRadius, 3.5);
      expect(focus.last.color.withValues(alpha: 1), t.brandDot);
    }
  });
  testWidgets('抽屉由双栏收窄为同级推入，返回保留列表输入', (tester) async {
    Widget panes(double width, bool show) => window(
      SizedBox(
        width: width,
        child: DesktopSheetPanes(
          list: const TextField(),
          detail: show ? const Text('详情') : null,
        ),
      ),
    );
    await tester.pumpWidget(panes(800, true));
    await tester.enterText(find.byType(TextField), '筛选');
    await tester.pumpWidget(panes(480, true));
    expect(find.byType(TextField), findsNothing);
    expect(find.text('详情'), findsOneWidget);
    await tester.pumpWidget(panes(480, false));
    expect(find.text('筛选'), findsOneWidget);
  });

  testWidgets('窄顶栏合并徽点，菜单可触达原操作', (tester) async {
    var calls = 0;
    await tester.pumpWidget(
      window(
        SizedBox(
          width: 400,
          child: DesktopPageHeader(
            title: const Text('会话'),
            secondary: [
              (
                label: '文件',
                icon: DesktopGlyph.folderOpen,
                onPressed: () {
                  calls++;
                },
                notice: true,
              ),
            ],
          ),
        ),
      ),
    );
    expect(tester.getSize(find.byType(DesktopPageHeader)).height, 52);
    expect(tester.getSize(find.byType(CircleAvatar)), const Size.square(6));
    expect(tester.getSize(find.byTooltip('更多操作')), const Size.square(32));
    await tester.tap(find.byTooltip('更多操作'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('文件'));
    await tester.pumpAndSettle();
    expect(calls, 1);
  });
  testWidgets('表单抽屉支持底部弹性占位，Esc 只关一层并还焦', (tester) async {
    final node = FocusNode();
    addTearDown(node.dispose);
    var open = false;
    await tester.pumpWidget(
      window(
        StatefulBuilder(
          builder: (context, update) => Stack(
            children: [
              TextButton(
                focusNode: node,
                autofocus: true,
                onPressed: () => update(() => open = true),
                child: const Text('打开'),
              ),
              if (open)
                DesktopSheetOverlay(
                  onClose: () => update(() => open = false),
                  child: DesktopFormDrawer(
                    title: '资料',
                    onClose: () => update(() => open = false),
                    actions: const [Spacer(), Text('保存')],
                    child: const TextField(autofocus: true),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(node.hasFocus, isTrue);
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await tester.pumpAndSettle();
    expect(find.text('保存'), findsOneWidget);
    expect(node.hasFocus, isFalse);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(find.text('保存'), findsNothing);
    expect(node.hasFocus, isTrue);
  });
  testWidgets('可操作通知只执行一次，搜索白底，消息元数据常驻', (tester) async {
    var calls = 0;
    await tester.pumpWidget(
      window(
        Column(
          children: [
            const DesktopSearchInput(),
            DesktopMessageKit(
              sender: '林晓',
              user: true,
              model: 'gpt-5.4',
              metrics: '18 tok/s',
              time: '12:45',
              actions: [
                (icon: DesktopGlyph.copy, label: '复制', onPressed: () {}),
              ],
              child: const Text('正文'),
            ),
            Builder(
              builder: (context) => TextButton(
                onPressed: () => DesktopToastHost.show(
                  context,
                  '暂时无法加载',
                  action: (
                    label: '重试',
                    onPressed: () {
                      calls++;
                    },
                  ),
                ),
                child: const Text('提示'),
              ),
            ),
          ],
        ),
      ),
    );
    expect(
      tester.widget<TextField>(find.byType(TextField)).decoration!.fillColor,
      Colors.white,
    );
    expect(find.text('18 tok/s'), findsOneWidget);
    expect(tester.getSize(find.byType(IconButton)), const Size.square(28));
    await tester.tap(find.text('提示'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('重试'));
    await tester.pumpAndSettle();
    expect(calls, 1);
    expect(find.text('重试'), findsNothing);
  });
  testWidgets('输入舱忙碌、拖拽和减弱动效均可停止', (tester) async {
    for (final reduced in [false, true]) {
      await tester.pumpWidget(
        window(
          MediaQuery(
            data: MediaQueryData(disableAnimations: reduced),
            child: DesktopComposerShell(
              busy: true,
              recoil: reduced,
              dragging: true,
              dragLabel: '松开添加附件',
              dockJoined: true,
              child: const SizedBox(width: 320, height: 90),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('松开添加附件'), findsOneWidget);
      expect(tester.takeException(), isNull);
    }
  });
}
