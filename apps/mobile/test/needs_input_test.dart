import 'package:remote_vibecoding_mobile/widgets/needs_badge.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/needs_input.dart';
import 'package:remote_vibecoding_mobile/features/sessions/ui/needs_button.dart';
import 'package:remote_vibecoding_mobile/features/sessions/ui/needs_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/drawer_category_tabs.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';

NeedsInput inbox() => NeedsInput(
  const GatewayApi(),
  const AuthConfig(baseUrl: 'https://example.invalid', username: '', token: ''),
  (_) => false,
);
Need item(String id, String kind) => {
  'id': id,
  'kind': kind,
  'actionMode': 'inline_action',
  'sourceTitle': '会话 $id',
  'title': '卡片 $id',
  'target': <String, dynamic>{'sessionId': 's', 'approvalId': 'a'},
};
void main() {
  testWidgets('持久授权需二次确认，取消不会提交', (t) async {
    final s = inbox()
      ..loaded = true
      ..total = 1
      ..items = [
        {
          ...item('a', 'approval'),
          'inlinePayload': <String, dynamic>{'allowAlways': true},
        },
      ];
    addTearDown(s.dispose);
    await t.pumpWidget(
      MaterialApp(
        home: Scaffold(body: NeedsSheet(state: s)),
      ),
    );
    await t.tap(find.byIcon(Icons.more_horiz));
    await t.pumpAndSettle();
    await t.tap(find.text('同类始终允许'));
    await t.pumpAndSettle();
    expect(find.byType(AlertDialog), findsNothing);
    expect(find.text('确认始终允许'), findsOneWidget);
    await t.tap(find.text('取消'));
    await t.pumpAndSettle();
    expect(s.busy, isEmpty);
    expect(s.items, hasLength(1));
  });

  for (final floating in [false, true]) {
    testWidgets('待办图标随数量显隐，运行中不占位 floating=$floating', (tester) async {
      final state = inbox()..running = 4;

      var taps = 0;
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData(
            extensions: [
              floating
                  ? AppThemeTokens.professionalLight
                  : AppThemeTokens.warmCharcoal,
            ],
          ),
          home: Scaffold(
            body: Center(
              child: SizedBox(
                width: 240,
                child: Row(
                  children: [
                    Expanded(
                      child: DrawerCategoryTabs(
                        activeTab: DrawerCategoryTab.sessions,
                        sessionsTone: DrawerTabAlertTone.none,
                        taskBotsTone: DrawerTabAlertTone.none,
                        botGroupsTone: DrawerTabAlertTone.none,
                        onSelectTab: (_) {},
                      ),
                    ),
                    NeedsButton(
                      state: state,
                      floating: floating,
                      onOpen: (_) => taps++,
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
      final tabs = find.byType(DrawerCategoryTabs);
      final icon = find.byIcon(
        floating ? Icons.inbox_rounded : Icons.inbox_outlined,
      );
      expect(icon, findsNothing);
      expect(tester.getSize(tabs).width, 240);
      state
        ..total = 3
        ..items = [item("a", "approval")]
        ..emit();
      await tester.pumpAndSettle();
      expect(find.text('待我处理'), findsNothing);
      expect(find.text('3'), findsOneWidget);
      expect(tester.getSize(tabs).width, floating ? lessThan(196) : 192);
      await tester.tap(icon);
      expect(taps, 1);
      state
        ..total = 123
        ..emit();
      await tester.pump();
      expect(find.text('99+'), findsOneWidget);
      expect(find.bySemanticsLabel('待我处理 123'), findsOneWidget);
      state
        ..total = 0
        ..emit();
      await tester.pump();
      expect(icon, findsNothing);
      expect(tester.getSize(tabs).width, 240);
      expect(tester.takeException(), isNull);
      state.dispose();
    });
  }

  test('接管、高危和不完整拍板不能原地提交', () {
    final s = inbox();
    expect(s.canSubmit(item('1', 'computer_use_takeover')), isFalse);
    expect(s.canSubmit({...item('2', 'approval'), 'riskLevel': 'L3'}), isFalse);
    expect(
      s.canSubmit({...item('3', 'approval'), 'actionMode': 'jump_only'}),
      isFalse,
    );
    expect(s.canSubmit(item('4', 'botgroup_ask')), isFalse);
    s.dispose();
  });
  for (final width in [320, 375]) {
    testWidgets('窄屏 $width 新卡到达保留当前卡，跨端移除后顺位展开', (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = Size(width.toDouble(), 720);
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final s = inbox()
        ..loaded = true
        ..total = 3
        ..items = [
          item('a', 'approval'),
          item('b', 'computer_use_takeover'),
          item('c', 'approval'),
        ];
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData(
            extensions: [
              width == 320
                  ? AppThemeTokens.warmCharcoal
                  : AppThemeTokens.professionalLight,
            ],
          ),
          home: Scaffold(
            body: Padding(
              padding: const EdgeInsets.all(16),
              child: NeedsSheet(state: s),
            ),
          ),
        ),
      );
      expect(find.text('允许一次'), findsOneWidget);
      expect(find.text('全部 3'), findsNothing);
      await tester.tap(find.text('卡片 b'));
      await tester.pumpAndSettle();
      expect(find.text('前往接管'), findsOneWidget);
      s.items.insert(0, item('d', 'approval'));
      s.total++;
      s.emit();
      await tester.pumpAndSettle();
      expect(find.text('全部 4'), findsOneWidget);
      expect(find.text('前往接管'), findsOneWidget);
      s.items.removeWhere((n) => n['id'] == 'b');
      s.total--;
      s.emit();
      await tester.pumpAndSettle();
      expect(find.text('允许一次'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      s.dispose();
    });
  }
  testWidgets('前台校准保留失败快照，后台停止，恢复重显，重连清零停轮询', (tester) async {
    var calls = 0;
    final s = NeedsInput(
      const GatewayApi(),
      const AuthConfig(
        baseUrl: 'https://example.invalid',
        username: '',
        token: '',
      ),
      (_) => false,
      load: () async {
        calls++;
        if (calls == 2) throw Exception();
        final pending = calls < 4;
        return {
          'revision': calls,
          'items': [if (pending) item('a', 'approval')],
          'totalPendingCount': pending ? 1 : 0,
          'runningSummary': <String, dynamic>{'total': 0},
        };
      },
    );
    await s.refresh();
    s.dock();
    await tester.pump(const Duration(seconds: 35));
    expect(calls, 2);
    expect(s.failed, false);
    expect(s.total, 1);
    expect(s.floating, false);
    s.setForeground(false);
    await tester.pump(const Duration(seconds: 70));
    expect(calls, 2);
    s.setForeground(true);
    await tester.pump();
    expect(s.floating, true);
    s.connection(true);
    await tester.pump();
    expect(s.total, 0);
    await tester.pump(const Duration(seconds: 70));
    expect(calls, 4);
    s.dispose();
  });
  for (final dark in [true, false]) {
    testWidgets('320dp 自动收起、同批去重、读屏与按住暂停、上滑收起 dark=$dark', (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(320, 640);
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      var current = 'a';
      final s =
          NeedsInput(
              const GatewayApi(),
              const AuthConfig(
                baseUrl: 'https://example.invalid',
                username: '',
                token: '',
              ),
              (n) => n['id'] == current,
            )
            ..total = 1
            ..items = [item('a', 'approval')]
            ..emit();
      var taps = 0;
      final icon = find.byIcon(Icons.inbox_rounded);
      final dot = find.byKey(const ValueKey('needs-menu-dot'));
      Widget screen() => MaterialApp(
        theme: ThemeData(
          extensions: [
            dark
                ? AppThemeTokens.warmCharcoal
                : AppThemeTokens.professionalLight,
          ],
        ),
        home: NeedsBadgeScope(
          notifier: s,
          child: Scaffold(
            // 与 SessionWindowShell 一致，保留键盘高度供浮囊判断。
            resizeToAvoidBottomInset: false,
            body: Column(
              children: [
                Builder(
                  builder: (context) => NeedsBadgeScope.wrap(
                    context,
                    const Icon(Icons.menu, size: 20),
                  ),
                ),
                NeedsButton(state: s, onOpen: (_) {}),
                NeedsButton(
                  state: s,
                  page: current,
                  floating: true,
                  onOpen: (_) => taps++,
                ),
              ],
            ),
          ),
        ),
      );
      await tester.pumpWidget(screen());
      expect(icon, findsNothing);
      expect(dot, findsOneWidget);
      current = 'b';
      await tester.pumpWidget(screen());
      await tester.pumpAndSettle();
      expect(icon, findsOneWidget);
      const wait = Duration(seconds: 6);
      final focus = tester
          .widget<Semantics>(
            find.ancestor(
              of: icon,
              matching: find.byWidgetPredicate(
                (w) =>
                    w is Semantics &&
                    w.properties.onDidGainAccessibilityFocus != null,
              ),
            ),
          )
          .properties;
      focus.onDidGainAccessibilityFocus!();
      await tester.pump(wait);
      expect(s.floating, true);
      focus.onDidLoseAccessibilityFocus!();
      final finger = await tester.startGesture(tester.getCenter(icon));
      await tester.pump(wait);
      expect(s.floating, true);
      await finger.moveBy(const Offset(0, -22));
      await finger.up();
      await tester.pumpAndSettle();
      expect(taps, 0);
      expect(icon, findsNothing);
      s
        ..items = [item('a', 'approval')]
        ..emit();
      await tester.pumpAndSettle();
      expect(icon, findsNothing);
      s
        ..items = [item('c', 'approval')]
        ..emit();
      await tester.pumpAndSettle();
      expect(icon, findsOneWidget);
      s
        ..opened = true
        ..emit();
      await tester.pump(wait);
      expect(s.floating, true);
      s
        ..opened = false
        ..emit();
      await tester.pump(const Duration(seconds: 4));
      s
        ..items = [item('c', 'approval')]
        ..emit();
      expect(s.floating, true);
      await tester.pump(const Duration(seconds: 1));
      expect(s.floating, false);
      await tester.pumpAndSettle();
      expect(icon, findsNothing);
      expect(find.byIcon(Icons.inbox_outlined), findsOneWidget);
      s.pageChanged();
      await tester.pumpAndSettle();
      expect(icon, findsOneWidget);
      addTearDown(tester.view.resetViewInsets);
      tester.view.viewInsets = const FakeViewPadding(bottom: 280);
      await tester.pumpAndSettle();
      expect(s.floating, false);
      tester.view.resetViewInsets();
      await tester.pumpAndSettle();
      expect(icon, findsNothing);
      s
        ..total = 0
        ..emit();
      await tester.pump();
      expect(dot, findsNothing);
      expect(find.byIcon(Icons.inbox_outlined), findsNothing);
      s.dispose();
    });
  }
}
