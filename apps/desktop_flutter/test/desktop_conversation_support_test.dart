import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_core/rcodex_core.dart';
import 'package:rcodex_desktop/gateway/desktop_chat_models.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/views/desktop_approval_bar.dart';
import 'package:rcodex_desktop/views/desktop_conversation_support.dart';
import 'package:rcodex_protocol/models/agent_timeline_item.dart';
import 'package:rcodex_protocol/models/approval_request.dart';
import 'package:rcodex_protocol/models/session_change.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  test('拒绝审批后推理和文件改动成功，胶囊仅按末步判定且增量不重复', () {
    final messages = <DesktopRichMessage>[];
    void project(String type, Map<String, dynamic> payload) {
      expect(
        DesktopConversationProjection.applyTraceEvent(
          messages,
          GatewayEvent(
            type: type,
            timestamp: '2026-12-14T00:00:00Z',
            payload: payload,
          ),
        ),
        isTrue,
      );
    }

    project('approval-resolved', {
      'approval': {'id': 'ap1', 'summary': '写文件'},
      'decision': 'rejected',
    });
    expect(messages.single.traceFailed, isTrue);
    for (final text in ['第一段', '第二段']) {
      project('session-output', {
        'eventType': 'item/reasoning/summaryTextDelta',
        'jsonPayload': {'itemId': 'r1', 'turnId': 'turn1', 'delta': text},
      });
    }
    expect(messages.single.traceSteps.last.detail, '第一段第二段');
    project('session-output', {
      'eventType': 'item/reasoning/completed',
      'jsonPayload': {
        'itemId': 'r1',
        'turnId': 'turn1',
        'summary': [
          {'text': '思考完成'},
        ],
      },
    });
    expect(messages.single.traceSteps.last.detail, '思考完成');
    for (final method in ['item/started', 'item/completed']) {
      project('session-output', {
        'eventType': method,
        'jsonPayload': {
          'turnId': 'turn1',
          'item': {
            'id': 'file1',
            'type': 'fileChange',
            'changes': [
              {'filePath': 'lib/测试.dart', 'kind': 'create'},
            ],
          },
        },
      });
    }
    final trace = messages.single;
    expect(trace.traceSteps.map((step) => step.kind), [
      DesktopChatTraceStepKind.approval,
      DesktopChatTraceStepKind.reasoning,
      DesktopChatTraceStepKind.file,
    ]);
    expect(trace.traceSteps.first.status, DesktopChatTraceStepStatus.error);
    expect(trace.traceFailed, isFalse);
    expect(trace.hasRunningTrace, isFalse);
    expect(trace.turnFileChanges!.files.single.path, 'lib/测试.dart');
    expect(trace.turnFileChanges!.files.single.status, 'added');
  });

  testWidgets('人工接管不提供始终允许，展示服务端理由和风险等级', (tester) async {
    final approval = ApprovalRequestModel.fromJson({
      'id': 'request-1',
      'status': 'pending',
      'method': 'computer-use-human-input',
      'reason': '请完成验证',
      'riskLevel': 'critical',
    });
    String? decision;
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: Scaffold(
          body: DesktopApprovalBar(
            approvals: [approval],
            busyApprovalId: null,
            onResolve: (_, value) async {
              decision = value;
            },
          ),
        ),
      ),
    );
    expect(find.text('本会话始终允许'), findsNothing);
    expect(find.text('请完成验证'), findsOneWidget);
    expect(find.textContaining('高风险操作'), findsOneWidget);
    expect(find.text('同意并接管'), findsNothing);
    final holdBtn = find.text('长按授权高危操作');
    expect(holdBtn, findsOneWidget);
    final gesture = await tester.startGesture(tester.getCenter(holdBtn));
    await tester.pump(const Duration(milliseconds: 120));
    await tester.pump(const Duration(milliseconds: 1250));
    await gesture.up();
    await tester.pump();
    expect(decision, 'approved');
  });

  test('从实时时间线事件投影消息并保留工具摘要', () {
    final event = GatewayEvent(
      type: 'session-timeline',
      sessionId: 'session-1',
      timestamp: '2026-12-11T00:00:00Z',
      payload: {
        'sequence': 4,
        'items': [
          {
            'itemId': 'assistant-1',
            'sessionId': 'session-1',
            'kind': 'assistant-message',
            'createdAt': '2026-12-11T00:00:00Z',
            'text': '实时回答',
            'status': 'streaming',
          },
          {
            'itemId': 'tool-1',
            'sessionId': 'session-1',
            'kind': 'tool-call',
            'createdAt': '2026-12-11T00:00:01Z',
            'detail': {'command': 'dart test', 'output': '通过'},
          },
        ],
      },
    );

    final page = DesktopConversationProjection.timelinePageFromEvent(event);
    expect(page, isNotNull);
    expect(page!.latestSequence, 4);
    expect(
      DesktopConversationProjection.messageFromTimeline(page.items.first)?.text,
      '实时回答',
    );
    expect(
      DesktopConversationProjection.messageFromTimeline(page.items.last)?.text,
      contains('命令：dart test'),
    );
  });

  test('代码高亮区分亮暗主题并在超长文本时安全降级', () {
    final darkHighlighter = DesktopCodeSyntaxHighlighter(
      const TextStyle(fontFamily: 'monospace'),
    );
    final lightHighlighter = DesktopCodeSyntaxHighlighter(
      const TextStyle(fontFamily: 'monospace'),
      brightness: Brightness.light,
    );
    final dark = darkHighlighter.format('final answer = 42;');
    final light = lightHighlighter.format('final answer = 42;');
    final plain = darkHighlighter.format('plain text without syntax');
    final tooLong = darkHighlighter.format('x' * 65537);

    expect(dark.toPlainText(), 'final answer = 42;');
    expect(light.toPlainText(), 'final answer = 42;');
    expect(dark.children, isNotEmpty);
    expect(light.children, isNotEmpty);
    expect(_spanColors(dark), contains(const Color(0xffffffff)));
    expect(_spanColors(light), contains(const Color(0xffd73a49)));
    expect(plain.toPlainText(), 'plain text without syntax');
    expect(tooLong.toPlainText().length, 65537);
  });

  test('桌面会话仅在 bots/groups 前景或 sessions 断连兜底时启用轮询', () {
    expect(desktopConversationShouldPoll(DesktopSection.bots, true), isTrue);
    expect(desktopConversationShouldPoll(DesktopSection.groups, true), isTrue);
    expect(
      desktopConversationShouldPoll(DesktopSection.sessions, true),
      isFalse,
    );
    expect(
      desktopConversationShouldPoll(
        DesktopSection.sessions,
        true,
        liveConnected: false,
      ),
      isTrue,
    );
    expect(desktopConversationShouldPoll(DesktopSection.bots, false), isFalse);
  });

  test('历史加载结果必须同时匹配代际和会话 ID', () {
    expect(
      desktopConversationLoadIsCurrent(
        requestGeneration: 3,
        currentGeneration: 3,
        requestEntryId: 'entry-1',
        currentEntryId: 'entry-1',
      ),
      isTrue,
    );
    expect(
      desktopConversationLoadIsCurrent(
        requestGeneration: 2,
        currentGeneration: 3,
        requestEntryId: 'entry-1',
        currentEntryId: 'entry-1',
      ),
      isFalse,
    );
    expect(
      desktopConversationLoadIsCurrent(
        requestGeneration: 3,
        currentGeneration: 3,
        requestEntryId: 'entry-1',
        currentEntryId: 'entry-2',
      ),
      isFalse,
    );
  });

  test('审批列表最多保留八条', () {
    final approvals = [
      for (var index = 0; index < 10; index++)
        ApprovalRequestModel.fromJson({
          'id': 'approval-$index',
          'sessionId': 'session-1',
          'status': 'pending',
          'summary': '审批 $index',
          'createdAt': '2026-12-11T00:00:00Z',
        }),
    ];

    trimDesktopConversationApprovals(approvals);

    expect(approvals, hasLength(desktopConversationMaxApprovals));
    expect(approvals.first.id, 'approval-0');
    expect(approvals.last.id, 'approval-7');
  });

  test('实时批处理在同一帧合并事件，释放后不再回调', () {
    final scheduled = <void Function()>[];
    final batches = <SessionLiveEventBatch>[];
    final batcher = SessionLiveEventBatcher(
      scheduleFlush: scheduled.add,
      onFlush: batches.add,
    );
    final event = GatewayEvent(
      type: 'session-output',
      timestamp: '2026-12-11T00:00:00Z',
      payload: const {'chunk': 'ok'},
    );

    batcher.addEvent(event);
    batcher.addEvent(event);
    expect(scheduled, hasLength(1));
    expect(batches, isEmpty);
    scheduled.removeAt(0)();
    expect(batches, hasLength(1));
    expect(batches.single.events, hasLength(2));

    batcher.dispose();
    batcher.addEvent(event);
    expect(scheduled, isEmpty);
  });

  testWidgets('审批条展示允许和拒绝操作', (tester) async {
    String? decision;
    final approval = ApprovalRequestModel.fromJson({
      'id': 'approval-1',
      'sessionId': 'session-1',
      'status': 'pending',
      'summary': '运行测试命令',
      'reason': '需要访问工作区',
      'command': 'dart test',
      'createdAt': '2026-12-11T00:00:00Z',
      'permissionMetadata': {
        'allowedDecisions': ['approved', 'rejected'],
      },
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.dark),
        home: Scaffold(
          body: DesktopApprovalBar(
            approvals: [approval],
            busyApprovalId: null,
            onResolve: (value, valueDecision) async {
              decision = valueDecision;
            },
          ),
        ),
      ),
    );

    expect(find.text('需要确认'), findsOneWidget);
    expect(find.text('运行测试命令'), findsOneWidget);
    expect(find.text('本会话始终允许'), findsNothing);
    await tester.tap(find.text('允许本次'));
    await tester.pump();
    expect(decision, 'approved');
  });

  test('流式 Trace 原地按轮聚合、终态收口与轮次文件改动挂载同构一致', () {
    final messages = <DesktopRichMessage>[];

    final step1Item = AgentTimelineItem.fromJson({
      'itemId': 'step-1',
      'sessionId': 's1',
      'turnId': 'turn-1',
      'kind': 'reasoning',
      'status': 'running',
      'createdAt': '2026-12-14T10:00:00Z',
      'text': '分析代码结构',
    });
    final step2Item = AgentTimelineItem.fromJson({
      'itemId': 'step-2',
      'sessionId': 's1',
      'turnId': 'turn-1',
      'kind': 'tool-call',
      'status': 'running',
      'title': '执行测试',
      'createdAt': '2026-12-14T10:00:01Z',
      'detail': {'command': 'flutter test'},
    });

    desktopUpsertRichMessage(
      messages,
      desktopRichMessageFromTimelineItem(step1Item)!,
    );
    desktopUpsertRichMessage(
      messages,
      desktopRichMessageFromTimelineItem(step2Item)!,
    );

    // 连续步骤聚合成单组 trace-${first.id}，不产生碎片卡片
    expect(messages, hasLength(1));
    expect(messages.single.id, 'trace-step-1');
    expect(messages.single.isTrace, isTrue);
    expect(messages.single.hasRunningTrace, isTrue);
    expect(messages.single.traceSteps, hasLength(2));
    expect(desktopFindTraceStep(messages, 'step-2')?.title, '执行测试');

    // 同 step.id 完成时原地刷新，不新增卡片
    final step2Done = AgentTimelineItem.fromJson({
      'itemId': 'step-2',
      'sessionId': 's1',
      'turnId': 'turn-1',
      'kind': 'tool-call',
      'status': 'done',
      'title': '执行测试',
      'createdAt': '2026-12-14T10:00:01Z',
      'detail': {'command': 'flutter test', 'output': 'All passed'},
    });
    desktopUpsertRichMessage(
      messages,
      desktopRichMessageFromTimelineItem(step2Done)!,
    );
    expect(messages, hasLength(1));
    expect(
      messages.single.traceSteps[1].status,
      DesktopChatTraceStepStatus.done,
    );
    expect(messages.single.hasRunningTrace, isTrue); // step-1 仍在 running

    // 终态收口清理残留 running 步骤
    expect(
      desktopSettleTraceMessages(messages, turnId: 'turn-1'),
      isTrue,
    );
    expect(messages.single.hasRunningTrace, isFalse);
    expect(
      messages.single.traceSteps.every(
        (s) => s.status == DesktopChatTraceStepStatus.done,
      ),
      isTrue,
    );

    // 助手文本到达后，turnFileChanges 优先挂载在同轮助手消息上
    final assistantItem = AgentTimelineItem.fromJson({
      'itemId': 'msg-1',
      'sessionId': 's1',
      'turnId': 'turn-1',
      'kind': 'assistant-message',
      'status': 'done',
      'createdAt': '2026-12-14T10:00:03Z',
      'text': '已完成修复。',
    });
    desktopUpsertRichMessage(
      messages,
      desktopRichMessageFromTimelineItem(assistantItem)!,
    );
    expect(messages, hasLength(2));

    final changeApplied = desktopApplyTurnFileChanges(messages, {
      'turn-1': SessionTurnFileChangesModel.fromJson({
        'turnId': 'turn-1',
        'files': [
          {'path': 'lib/a.dart', 'kind': 'modified'},
        ],
        'totalCount': 1,
      }),
    });
    expect(changeApplied, isTrue);
    expect(messages.first.turnFileChanges, isNull);
    expect(messages.last.turnFileChanges?.totalCount, 1);

    // desktopReconcileRichMessages 复用未变化的对象引用
    final incomingCopy = [
      DesktopRichMessage(
        id: messages.first.id,
        domain: messages.first.domain,
        author: messages.first.author,
        text: messages.first.text,
        isUser: messages.first.isUser,
        isTrace: messages.first.isTrace,
        turnId: messages.first.turnId,
        traceSteps: messages.first.traceSteps,
        hasRunningTrace: messages.first.hasRunningTrace,
        traceFailed: messages.first.traceFailed,
      ),
      messages.last.copyWith(text: '已完成修复（已更新）'),
    ];
    final reconciled = desktopReconcileRichMessages(messages, incomingCopy);
    expect(identical(reconciled.first, messages.first), isTrue);
    expect(reconciled.last.text, '已完成修复（已更新）');
  });

  testWidgets('DesktopChatScrollCoordinator 用户上滑立刻解锁贴底并禁止反向拉扯', (
    tester,
  ) async {
    bool? lastJumpVisible;
    final coordinator = DesktopChatScrollCoordinator(
      onShowJumpChanged: (visible) => lastJumpVisible = visible,
    )..attach();
    addTearDown(coordinator.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SizedBox(
            height: 200,
            child: NotificationListener<ScrollNotification>(
              onNotification: coordinator.handleNotification,
              child: ListView.builder(
                controller: coordinator.controller,
                itemCount: 40,
                itemBuilder: (_, i) => SizedBox(
                  height: 50,
                  child: Text('Row $i'),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    coordinator.followBottomIfSticking(() => true);
    await tester.pump();
    expect(coordinator.stickToBottom, isTrue);
    expect(
      coordinator.controller.position.pixels,
      moreOrLessEquals(coordinator.controller.position.maxScrollExtent),
    );

    // 模拟用户向上拖拽滚动，立刻解除贴底，不再自动跳回底部
    await tester.drag(find.byType(ListView), const Offset(0, 320));
    await tester.pump();
    expect(coordinator.stickToBottom, isFalse);
    expect(lastJumpVisible, isTrue);
    final userPixels = coordinator.controller.position.pixels;

    coordinator.followBottomIfSticking(() => true);
    await tester.pump();
    expect(coordinator.controller.position.pixels, userPixels);

    // 点击「回到底部」恢复贴底
    coordinator.scrollToBottom(() => true);
    await tester.pumpAndSettle();
    expect(coordinator.stickToBottom, isTrue);
    expect(lastJumpVisible, isFalse);
  });
}

Set<Color?> _spanColors(TextSpan root) {
  final colors = <Color?>{};

  void visit(InlineSpan span) {
    colors.add(span.style?.color);
    if (span is TextSpan) {
      for (final child in span.children ?? const <InlineSpan>[]) {
        visit(child);
      }
    }
  }

  visit(root);
  return colors;
}
