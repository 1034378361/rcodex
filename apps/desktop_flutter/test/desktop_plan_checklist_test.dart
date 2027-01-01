import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_feed.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_live_dock.dart';
import 'package:rcodex_desktop/views/desktop_media_preview.dart';
import 'package:rcodex_desktop/views/desktop_plan_checklist.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/models/session_plan_snapshot.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

const endpoint = AuthConfig(
  baseUrl: 'http://localhost',
  username: 'test',
  token: '',
);
const first = SessionPlanStepModel(step: '完成调研', status: 'completed');
const plan = SessionPlanSnapshotModel(
  sessionId: 's',
  threadId: 't',
  turnId: '1',
  updatedAt: '',
  steps: [
    first,
    SessionPlanStepModel(step: '等待发布', status: 'pending'),
    SessionPlanStepModel(step: '核对样式', status: 'inProgress'),
  ],
);
const completed = SessionPlanSnapshotModel(
  sessionId: 's2',
  threadId: 't2',
  turnId: '2',
  updatedAt: '2026-12-15T10:00:00Z',
  steps: [first],
);

Widget wrap(Widget child) => MaterialApp(
  theme: rcodexDesktopTheme(Brightness.light),
  home: Scaffold(body: child),
);

Widget dock({
  bool expanded = false,
  bool multiple = false,
  bool approval = false,
  bool hideFirst = false,
}) => DesktopBotGroupLiveWorkDock(
  liveActivities: [
    if (!hideFirst)
      const BotGroupLiveActivityModel(
        botId: 'one',
        botName: '成员甲',
        status: 'running',
        label: '处理中',
        plan: plan,
      ),
    if (multiple)
      const BotGroupLiveActivityModel(
        botId: 'two',
        botName: '成员乙',
        status: 'running',
        label: '处理中',
        plan: completed,
      ),
    if (approval)
      const BotGroupLiveActivityModel(
        botId: 'approval',
        botName: '审批成员',
        status: 'waiting_approval',
        label: '审批',
      ),
  ],
  endpoint: endpoint,
  expanded: expanded,
  focusedBotId: 'one',
  onToggleExpanded: () {},
  onSelectBot: (_) {},
  onInterruptBot: (_) {},
  onInterruptAll: () {},
);

void main() {
  final bar = find.byType(LinearProgressIndicator);
  testWidgets('无计划成员进入审批时自动收起且后续刷新允许重新展开', (tester) async {
    await tester.pumpWidget(wrap(dock()));
    await tester.tap(find.text('任务清单'));
    await tester.pump();
    expect(find.text('等待发布'), findsOneWidget);
    await tester.pumpWidget(wrap(dock(approval: true)));
    expect(find.text('等待发布'), findsNothing);
    await tester.tap(find.text('任务清单'));
    await tester.pumpWidget(wrap(dock(approval: true)));
    expect(find.text('等待发布'), findsOneWidget);
  });

  testWidgets('焦点成员退出后按最新计划回退，重新出现不恢复过期选择', (tester) async {
    await tester.pumpWidget(wrap(dock(multiple: true)));
    await tester.tap(find.text('1/3'));
    await tester.pump();
    expect(find.text('等待发布'), findsOneWidget);
    await tester.pumpWidget(wrap(dock(multiple: true, hideFirst: true)));
    expect(find.text('已全部完成'), findsOneWidget);
    await tester.pumpWidget(wrap(dock(multiple: true)));
    expect(tester.widget<LinearProgressIndicator>(bar).value, 1);
  });
  testWidgets('会话清单折叠高度为 36 + 2.5，空清单不占位', (tester) async {
    await tester.pumpWidget(
      wrap(
        Center(
          child: DesktopPlanChecklist(
            plan: plan,
            expanded: false,
            onToggle: () {},
          ),
        ),
      ),
    );
    expect(tester.getSize(find.byType(DesktopPlanChecklist)).height, 38.5);
    expect(find.text('核对样式'), findsOneWidget);
    expect(
      tester
          .widget<ClipRRect>(
            find.ancestor(of: bar, matching: find.byType(ClipRRect)).first,
          )
          .borderRadius,
      BorderRadius.zero,
    );
    await tester.pumpWidget(
      wrap(
        const DesktopPlanChecklist(
          plan: SessionPlanSnapshotModel(
            sessionId: 's',
            threadId: 't',
            turnId: '1',
            updatedAt: '',
            steps: [],
          ),
        ),
      ),
    );
    expect(bar, findsNothing);
  });
  testWidgets('底栏直角细进度条按百分比取整，摘要优先显示进行中步骤', (tester) async {
    await tester.pumpWidget(wrap(dock()));
    expect(find.text('核对样式'), findsOneWidget);
    expect(find.text('等待发布'), findsNothing);
    expect(find.text('1 / 3'), findsOneWidget);
    expect(tester.getSize(bar).height, 2.5);
    final progress = tester.widget<LinearProgressIndicator>(bar);
    final tokens = RcodexDesktopTokens.of(tester.element(bar));
    expect(progress.value, .33);
    expect(progress.backgroundColor, tokens.muted);
    expect(progress.color, tokens.semantic(DesktopTone.info).base);
    expect(progress.trackGap, 0);
    expect(progress.stopIndicatorRadius, 0);
    await tester.tap(find.text('任务清单'));
    await tester.pump();
    expect(find.text('等待发布'), findsOneWidget);
    await tester.pumpWidget(wrap(dock(expanded: true)));
    expect(find.byType(DesktopPlanChecklist), findsOneWidget);
    expect(tester.getSize(bar).height, 3);
    expect(
      tester
          .widget<ClipRRect>(
            find.ancestor(of: bar, matching: find.byType(ClipRRect)).first,
          )
          .borderRadius,
      BorderRadius.circular(DesktopRadius.pill),
    );
    expect(find.text('执行细节'), findsOneWidget);
  });

  testWidgets('多人切换只显示当前成员清单，完成使用成功色', (tester) async {
    await tester.pumpWidget(wrap(dock(multiple: true)));
    expect(bar, findsNothing);
    await tester.tap(find.text('1/1'));
    await tester.pump();
    final progress = tester.widget<LinearProgressIndicator>(bar);
    expect(progress.value, 1);
    expect(
      progress.color,
      RcodexDesktopTokens.of(
        tester.element(bar),
      ).semantic(DesktopTone.success).base,
    );
    expect(find.text('等待发布'), findsNothing);
    await tester.tap(find.text('1/3'));
    await tester.pump();
    expect(find.text('等待发布'), findsOneWidget);
  });

  testWidgets('群聊普通与过程输出均无正文边框及内边距，保留查看会话', (tester) async {
    final controller = ScrollController();
    addTearDown(controller.dispose);
    await tester.pumpWidget(
      wrap(
        DesktopBotGroupFeed(
          scrollController: controller,
          group: const BotGroupModel(id: 'g', name: '测试'),
          messages: [
            for (final kind in ['chat', 'bot_progress'])
              BotGroupMessageModel(
                seq: kind == 'chat' ? 1 : 2,
                id: kind,
                groupId: 'g',
                senderType: 'bot',
                senderName: '助手',
                senderBotId: 'one',
                kind: kind,
                content: '内容$kind',
              ),
          ],
          pendingMessages: const [],
          liveActivities: const [],
          endpoint: endpoint,
          processExpanded: true,
          hasMoreOlder: false,
          loadingOlder: false,
          showJumpToLatest: false,
          spotlightSeq: null,
          seqKeys: {},
          onLoadOlder: () {},
          onJumpToLatest: () {},
          onJumpToSeq: (_) {},
          onOpenSessionsForBot: (_) {},
          onSendDecision: (_) async => true,
          onPrefillInput: (_) {},
          onRetryPending: (_) {},
          onEditPending: (_) {},
          onRemovePending: (_) {},
          onRememberMessage: (_) {},
          onOpenFileLink: (_, _) {},
          onOpenHtmlPreview: (_, _) {},
        ),
      ),
    );
    expect(find.text('查看会话'), findsOneWidget);
    final bodies = find.byType(DesktopRichMarkdown);
    expect(bodies, findsNWidgets(2));
    expect(
      tester.getTopLeft(bodies.first).dx,
      tester.getTopLeft(bodies.last).dx,
    );
    expect(
      find.ancestor(
        of: bodies,
        matching: find.byWidgetPredicate(
          (widget) => widget is Container && widget.decoration is BoxDecoration,
        ),
      ),
      findsNothing,
    );
  });
}
