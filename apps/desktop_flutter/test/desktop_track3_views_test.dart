import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/gateway/desktop_chat_models.dart';
import 'package:rcodex_desktop/views/desktop_approval_bar.dart';
import 'package:rcodex_desktop/views/desktop_avatar_resolver.dart';
import 'package:rcodex_desktop/views/desktop_composer.dart';
import 'package:rcodex_desktop/views/desktop_conversation_message.dart';
import 'package:rcodex_desktop/views/desktop_conversation_support.dart';
import 'package:rcodex_desktop/views/desktop_file_preview.dart';
import 'package:rcodex_desktop/views/desktop_media_preview.dart';
import 'package:rcodex_desktop/views/desktop_model_picker.dart';
import 'package:rcodex_desktop/views/desktop_taskbot_companion.dart';
import 'package:rcodex_desktop/views/desktop_workspace_parts.dart';
import 'package:rcodex_protocol/models/account_profile.dart';
import 'package:rcodex_protocol/models/approval_request.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/input_request.dart';
import 'package:rcodex_protocol/models/session_change.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

Widget _wrapTestApp(Widget child) {
  return MaterialApp(
    theme: ThemeData(
      extensions: const [RcodexDesktopTokens(brightness: Brightness.light)],
    ),
    home: Scaffold(body: SingleChildScrollView(child: child)),
  );
}

void main() {
  group('CR/IF 辅助函数', () {
    test('formatCompactTokenCount 与 extractEmbeddedFileArtifacts 正确解析', () {
      expect(formatCompactTokenCount(850), '850');
      expect(formatCompactTokenCount(12450), '12.5K');
      expect(formatCompactTokenCount(1500000), '1.5M');

      final artifacts = extractEmbeddedFileArtifacts(
        '查看 [报告](file:///tmp/report.html) 与 [配置](file:///tmp/app.yaml) 以及重复 [报告](file:///tmp/report.html)',
      );
      expect(artifacts, hasLength(2));
      expect(artifacts.first.name, '报告');
      expect(artifacts.first.path, '/tmp/report.html');
      expect(artifacts.last.name, '配置');
    });

    test('desktopTraceStepsToUiData 正确映射全部步骤类型与状态', () {
      final mapped = desktopTraceStepsToUiData([
        DesktopTraceStep(
          id: 's1',
          kind: DesktopChatTraceStepKind.command,
          title: 'flutter test',
          status: DesktopChatTraceStepStatus.running,
          timestamp: DateTime(2026, 12, 11, 10, 5),
        ),
        DesktopTraceStep(
          id: 's2',
          kind: DesktopChatTraceStepKind.error,
          title: 'exit 1',
          status: DesktopChatTraceStepStatus.error,
        ),
      ]);
      expect(mapped, hasLength(2));
      expect(mapped.first.kind, DesktopTraceStepKind.command);
      expect(mapped.first.status, DesktopTraceStepStatus.running);
      expect(mapped.last.kind, DesktopTraceStepKind.error);
      expect(mapped.last.status, DesktopTraceStepStatus.error);
    });
  });

  group('审批条与 AskUser 卡片', () {
    testWidgets('DesktopApprovalBar 长命令默认折叠并支持 allowAlways=false', (
      tester,
    ) async {
      final longCmd = 'echo "${'x' * 140}"';
      final approval = ApprovalRequestModel(
        id: 'app-1',
        sessionId: 'sess-1',
        status: 'pending',
        summary: '执行长命令',
        reason: '需要确认',
        createdAt: '2026-12-11T00:00:00Z',
        command: longCmd,
      );
      String? resolvedDecision;

      await tester.pumpWidget(
        _wrapTestApp(
          DesktopApprovalBar(
            approvals: [approval],
            busyApprovalId: null,
            allowAlways: false,
            onResolve: (_, decision) async {
              resolvedDecision = decision;
            },
          ),
        ),
      );

      expect(find.text('本会话始终允许'), findsNothing);
      expect(find.text('展开命令'), findsOneWidget);
      expect(find.byType(DesktopCodeBlock), findsNothing);

      await tester.tap(find.text('展开命令'));
      await tester.pumpAndSettle();
      expect(find.byType(DesktopCodeBlock), findsOneWidget);

      await tester.tap(find.text('允许本次'));
      await tester.pump();
      expect(resolvedDecision, 'approved');
    });

    testWidgets('DesktopAskUserCard 渲染序号卡片、无 FilterChip 且支持跳过与忽略', (
      tester,
    ) async {
      final request = InputRequestModel(
        id: 'req-1',
        sessionId: 'sess-1',
        status: 'pending',
        summary: '选择发布环境',
        createdAt: '2026-12-11T00:00:00Z',
        questions: const [
          InputRequestQuestionModel(
            id: 'q1',
            header: '环境',
            question: '目标集群？',
            isOther: false,
            isSecret: false,
            options: [
              InputRequestOptionModel(
                id: 'staging',
                label: '预发环境',
                description: '用于灰度验证',
              ),
              InputRequestOptionModel(
                id: 'prod',
                label: '生产环境',
                description: '正式流量集群',
              ),
            ],
          ),
        ],
      );

      List<String>? submittedSkipped;
      var cancelled = false;

      await tester.pumpWidget(
        _wrapTestApp(
          DesktopAskUserCard(
            request: request,
            onSubmit: (_) async {},
            onSubmitExtended: (_, skipped) async {
              submittedSkipped = skipped;
            },
            onCancel: () async {
              cancelled = true;
            },
          ),
        ),
      );

      expect(find.byType(FilterChip), findsNothing);
      expect(find.text('预发环境'), findsOneWidget);
      expect(find.text('用于灰度验证'), findsOneWidget);
      expect(find.text('1'), findsOneWidget);
      expect(find.text('2'), findsOneWidget);

      await tester.tap(find.text('暂不回答'));
      await tester.pump();
      await tester.tap(find.text('提交回答'));
      await tester.pump();
      expect(submittedSkipped, ['q1']);

      await tester.tap(find.text('忽略提问'));
      await tester.pump();
      expect(cancelled, isTrue);
    });
  });

  group('富文本消息、错误卡与 Turn 改动卡', () {
    testWidgets('用户气泡使用 DesktopRichMarkdown 且助手气泡支持错误卡、改动卡与记住回调', (
      tester,
    ) async {
      DesktopRichMessage? remembered;
      var reviewed = false;
      String? retriedDetail;

      final userMsg = const DesktopRichMessage(
        id: 'u1',
        domain: DesktopChatViewDomain.session,
        author: 'Abner',
        text: '请检查 **构建脚本**',
        isUser: true,
      );
      final assistantMsg = DesktopRichMessage(
        id: 'a1',
        domain: DesktopChatViewDomain.session,
        author: 'Codex',
        text: '已完成检查并更新配置。',
        isUser: false,
        model: 'gpt-5.3-codex',
        reasoningEffort: 'high',
        createdAt: DateTime(2026, 12, 11, 14, 30),
        errorCard: const DesktopSessionErrorCardData(
          itemId: 'err-1',
          summary: '上游超时',
          errorCode: 'ETIMEDOUT',
          detail: 'upstream socket timeout stack',
          promptText: 'retry prompt',
        ),
        turnFileChanges: const SessionTurnFileChangesModel(
          files: [
            SessionChangedFileModel(
              path: 'apps/desktop_flutter/lib/main.dart',
              status: 'modified',
              insertions: 12,
              deletions: 3,
              hasLargeDiff: false,
              summary: '',
              updatedAt: null,
            ),
          ],
          totalCount: 1,
          truncated: false,
        ),
      );

      await tester.pumpWidget(
        _wrapTestApp(
          Column(
            children: [
              DesktopConversationMessage(message: userMsg),
              DesktopConversationMessage(
                message: assistantMsg,
                onRemember: (m) => remembered = m,
                onReviewTurnFiles: () => reviewed = true,
                onRetryPrompt: (d) => retriedDetail = d,
              ),
            ],
          ),
        ),
      );

      expect(find.byType(DesktopRichMarkdown), findsNWidgets(2));
      expect(find.byType(DesktopSessionErrorCard), findsOneWidget);
      expect(find.byType(DesktopSessionTurnFilesCard), findsOneWidget);
      expect(find.text('gpt-5.3-codex · high'), findsOneWidget);

      final assistantFinder = find.byType(DesktopConversationMessage).last;
      final gesture = await tester.createGesture(kind: PointerDeviceKind.mouse);
      await gesture.addPointer(location: Offset.zero);
      addTearDown(gesture.removePointer);
      await gesture.moveTo(tester.getCenter(assistantFinder));
      await tester.pump();

      expect(find.byType(DesktopMessageKit), findsNWidgets(2));
      await tester.tap(find.byTooltip('记住此结论'));
      await tester.pump();
      expect(remembered?.id, 'a1');

      await tester.tap(find.text('审阅全部'));
      await tester.pump();
      expect(reviewed, isTrue);

      await tester.tap(find.text('重试'));
      await tester.pump();
      expect(retriedDetail, 'retry prompt');
    });

    testWidgets('DesktopTracePillGroup 在仅有 Trace 的回合下仍展示 Turn 改动卡', (
      tester,
    ) async {
      var reviewed = false;
      await tester.pumpWidget(
        _wrapTestApp(
          DesktopTracePillGroup(
            steps: [
              DesktopTraceStep(
                id: 't1',
                kind: DesktopChatTraceStepKind.tool,
                title: '修改配置',
                status: DesktopChatTraceStepStatus.done,
                timestamp: DateTime(2026, 12, 11, 14, 35),
              ),
            ],
            turnFileChanges: const SessionTurnFileChangesModel(
              files: [
                SessionChangedFileModel(
                  path: 'lib/app.dart',
                  status: 'modified',
                  insertions: 4,
                  deletions: 1,
                  hasLargeDiff: false,
                  summary: '',
                  updatedAt: null,
                ),
              ],
              totalCount: 1,
              truncated: false,
            ),
            onReviewTurnFiles: () => reviewed = true,
          ),
        ),
      );
      expect(find.byType(DesktopTraceBlock), findsOneWidget);
      expect(find.byType(DesktopSessionTurnFilesCard), findsOneWidget);
      await tester.tap(find.text('审阅全部'));
      await tester.pump();
      expect(reviewed, isTrue);
    });
  });

  group('Composer URL 预览条与斜杠拦截', () {
    testWidgets('自动识别 HTTP URL 渲染胶囊并在 /remember 时触发拦截', (tester) async {
      String? intercepted;
      var sendCalled = false;

      await tester.pumpWidget(
        _wrapTestApp(
          DesktopComposer(
            showSessionControls: false,
            prefillText: '请查阅 https://rcodex.org/docs 了解详情',
            prefillNonce: 1,
            onInterceptSubmit: (text) async {
              intercepted = text;
              return true;
            },
            onSend: (_, _) async {
              sendCalled = true;
            },
          ),
        ),
      );
      await tester.pump();

      expect(find.text('rcodex.org/docs'), findsOneWidget);

      await tester.enterText(
        find.byKey(const ValueKey('message-input')),
        '/remember 发布域名是 dl.rcodex.org',
      );
      await tester.pump();
      await tester.tap(find.byKey(const ValueKey('send-button')));
      await tester.pump();

      expect(intercepted, '/remember 发布域名是 dl.rcodex.org');
      expect(sendCalled, isFalse);
    });
  });

  group('智能体伴随态与待确认任务条', () {
    test('resolveTaskBotMood 遵循 waiting > patrolling > working 优先级', () {
      const waitingView = TaskBotPrimaryChatView(
        thread: TaskBotChatThread(
          id: 't1',
          botId: 'b1',
          title: 'bot',
          status: 'waiting_approval',
        ),
        heartbeatState: TaskBotHeartbeatState(running: true),
      );
      expect(resolveTaskBotMood(waitingView), DesktopTaskBotMood.waiting);

      const patrolView = TaskBotPrimaryChatView(
        thread: TaskBotChatThread(
          id: 't1',
          botId: 'b1',
          title: 'bot',
          status: 'running',
        ),
        heartbeatState: TaskBotHeartbeatState(running: true),
      );
      expect(resolveTaskBotMood(patrolView), DesktopTaskBotMood.patrolling);

      const thinkingView = TaskBotPrimaryChatView(
        thread: TaskBotChatThread(
          id: 't1',
          botId: 'b1',
          title: 'bot',
          status: 'idle',
        ),
        liveActivity: TaskBotLiveActivity(
          kind: 'chat',
          status: 'running',
          label: '思考中',
          reasoning: '正在拆解任务',
        ),
      );
      expect(resolveTaskBotMood(thinkingView), DesktopTaskBotMood.thinking);
    });

    testWidgets('DesktopTaskBotPendingTasksBar 触发确认与退回回调', (tester) async {
      const task = TaskBotActiveTask(
        id: 'task-1',
        title: '重构路由',
        status: 'awaiting_confirmation',
        stage: 'confirm',
      );
      String? confirmedId;
      String? revisedId;

      await tester.pumpWidget(
        _wrapTestApp(
          DesktopTaskBotPendingTasksBar(
            tasks: const [task],
            onConfirm: (t) => confirmedId = t.id,
            onRevise: (t) => revisedId = t.id,
            onCancel: (_) {},
          ),
        ),
      );

      await tester.tap(find.text('确认执行'));
      await tester.pump();
      expect(confirmedId, 'task-1');

      await tester.tap(find.text('退回修改'));
      await tester.pump();
      expect(revisedId, 'task-1');
    });
  });

  group('CR-01 / CR-02 / QA P1-3 / P1-9 走查收口', () {
    test('parseDesktopFileTarget 解析 file:// 与相对路径行号锚点', () {
      final abs = parseDesktopFileTarget('file:///tmp/app.dart:42:8');
      expect(abs.filePath, '/tmp/app.dart');
      expect(abs.line, 42);

      final rel = parseDesktopFileTarget(
        'lib/views/home.dart:15',
        workspacePath: '/repo/demo',
      );
      expect(rel.filePath, '/repo/demo/lib/views/home.dart');
      expect(rel.line, 15);
    });

    testWidgets('Session 无头像且助手呈现 tok/s；TaskBot 24px 头像左置并含 sourceLabel', (
      tester,
    ) async {
      await tester.pumpWidget(
        _wrapTestApp(
          Column(
            children: [
              const DesktopConversationMessage(
                message: DesktopRichMessage(
                  id: 's-u1',
                  domain: DesktopChatViewDomain.session,
                  author: '我',
                  text: '你好',
                  isUser: true,
                ),
              ),
              const DesktopConversationMessage(
                message: DesktopRichMessage(
                  id: 's-a1',
                  domain: DesktopChatViewDomain.session,
                  author: 'Codex',
                  text: '已完成',
                  isUser: false,
                  tokensPerSecond: 48.2,
                ),
              ),
              const DesktopConversationMessage(
                message: DesktopRichMessage(
                  id: 'b-a1',
                  domain: DesktopChatViewDomain.taskBot,
                  author: '巡检助手',
                  text: '巡检正常',
                  isUser: false,
                  sourceLabel: '巡检',
                ),
              ),
            ],
          ),
        ),
      );

      expect(find.byType(DesktopAccountAvatar), findsNothing);
      expect(find.text('48.2 tok/s'), findsOneWidget);
      expect(find.byType(DesktopBotAvatar), findsOneWidget);
      expect(find.text('巡检'), findsOneWidget);
    });

    testWidgets('DesktopRichMarkdown 支持本地文件芯片、宽表横滚与纯文本 @ 胶囊（跳过代码块）', (
      tester,
    ) async {
      String? openedHref;
      await tester.pumpWidget(
        _wrapTestApp(
          SizedBox(
            width: 320,
            child: DesktopRichMarkdown(
              content: '''
请 @战牛 和 @全体成员 核对 [app.dart](file:///tmp/app.dart:12)，联系 dev@example.com。

```dart
// @战牛 不应渲染为代码块中的胶囊
```

| 列一 | 列二 | 列三 | 列四 | 列五 | 列六 |
| --- | --- | --- | --- | --- | --- |
| very_long_value_1 | very_long_value_2 | very_long_value_3 | very_long_value_4 | very_long_value_5 | very_long_value_6 |
''',
              mentionMembers: const [
                DesktopMentionTarget(
                  botId: 'b-niu',
                  handle: 'bot-niu',
                  name: '战牛',
                ),
              ],
              onOpenFileLink: (href, _) => openedHref = href,
            ),
          ),
        ),
      );
      await tester.pump();

      expect(find.byType(DesktopLocalFileChip), findsOneWidget);
      expect(find.byType(DesktopMentionPill), findsNWidgets(2));
      expect(
        find.byWidgetPredicate(
          (w) => w is SingleChildScrollView && w.scrollDirection == Axis.horizontal,
        ),
        findsWidgets,
      );

      await tester.tap(find.byType(DesktopLocalFileChip));
      await tester.pump();
      expect(openedHref, 'file:///tmp/app.dart:12');
    });

    testWidgets('DesktopApprovalBar 拒绝按钮为 ghost 红字样式且始终允许含 Tooltip', (
      tester,
    ) async {
      const approval = ApprovalRequestModel(
        id: 'ap-ghost',
        sessionId: 'sess-1',
        status: 'pending',
        summary: '执行构建',
        reason: '需要确认',
        createdAt: '2026-12-11T00:00:00Z',
        command: 'flutter build',
      );
      await tester.pumpWidget(
        _wrapTestApp(
          DesktopApprovalBar(
            approvals: const [approval],
            busyApprovalId: null,
            onResolve: (_, _) async {},
          ),
        ),
      );

      final rejectBtn = tester.widget<DesktopButton>(
        find.ancestor(
          of: find.text('拒绝'),
          matching: find.byType(DesktopButton),
        ),
      );
      expect(rejectBtn.kind, DesktopButtonKind.ghost);
      expect(find.byTooltip('允许该类操作在当前会话后续自动放行'), findsOneWidget);
    });
  });

  group('轨道 B2：LN-08 统一托盘边框 / AV-02 / AV-06 / 图标与品牌接入', () {
    testWidgets('DesktopComposer dockedTray 与输入框共用单层外框及 borderSubtle 分隔线', (
      tester,
    ) async {
      await tester.pumpWidget(
        _wrapTestApp(
          DesktopComposer(
            showSessionControls: false,
            dockedTray: const Padding(
              padding: EdgeInsets.all(8),
              child: Text('审批托盘内容'),
            ),
            onSend: (_, _) async {},
          ),
        ),
      );

      expect(find.text('审批托盘内容'), findsOneWidget);
      final tokens = const RcodexDesktopTokens(brightness: Brightness.light);
      final divider = tester.widget<Divider>(find.byType(Divider));
      expect(divider.color, tokens.borderSubtle);

      final composerBox = tester.widget<DecoratedBox>(
        find.ancestor(
          of: find.text('审批托盘内容'),
          matching: find.byType(DecoratedBox),
        ).first,
      );
      final boxDec = composerBox.decoration as BoxDecoration;
      expect(boxDec.borderRadius, BorderRadius.circular(18));
    });

    testWidgets('DesktopDirectoryTree 使用 DesktopIcon 且零 Material Icon', (
      tester,
    ) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData(
            extensions: const [RcodexDesktopTokens(brightness: Brightness.light)],
          ),
          home: Scaffold(
            body: DesktopDirectoryTree(
              paths: const ['lib/main.dart', 'lib/views/home.dart'],
              onSelected: (_) {},
            ),
          ),
        ),
      );

      expect(find.byType(Icon), findsNothing);
      final icons = tester
          .widgetList<DesktopIcon>(find.byType(DesktopIcon))
          .map((w) => w.glyph)
          .toList();
      expect(icons, contains(DesktopGlyph.folder));
      expect(icons, contains(DesktopGlyph.fileText));
    });

    testWidgets('DesktopModelPickerPopover 与消息头接入品牌图标且无硬框模型药丸', (
      tester,
    ) async {
      await tester.pumpWidget(
        _wrapTestApp(
          Column(
            children: [
              DesktopModelPickerPopover(
                data: null,
                value: const DesktopModelPickerValue(
                  provider: 'anthropic',
                  model: 'claude-3-7-sonnet',
                ),
                onChanged: (_) {},
              ),
              const DesktopConversationMessage(
                message: DesktopRichMessage(
                  id: 's-brand',
                  domain: DesktopChatViewDomain.session,
                  author: 'Claude',
                  text: '已检查',
                  isUser: false,
                  provider: 'anthropic',
                  model: 'claude-3-7-sonnet',
                ),
              ),
            ],
          ),
        ),
      );

      expect(find.byType(DesktopModelBrandIcon), findsNWidgets(2));
      final pillContainer = tester.widget<Container>(
        find.ancestor(
          of: find.text('claude-3-7-sonnet'),
          matching: find.byType(Container),
        ).first,
      );
      final box = pillContainer.decoration as BoxDecoration;
      expect(box.border, isNull);
    });

    testWidgets('AV-02/AV-06 消息与伴随卡按 endpoint 完整解析头像并读取账号头像缓存', (
      tester,
    ) async {
      const endpoint = AuthConfig(
        baseUrl: 'http://127.0.0.1:8787',
        username: 'abner',
        token: 'tok-xyz',
      );
      DesktopAccountProfileCache.clear();
      addTearDown(DesktopAccountProfileCache.clear);
      DesktopAccountProfileCache.put(
        endpoint,
        resolveDesktopAccountAvatar(
          profile: const AccountProfileModel(
            username: 'abner',
            displayName: 'Abner',
            avatarMode: AccountAvatarMode.custom,
            avatarUrl: '/account/avatar/abner?v=3',
          ),
          endpoint: endpoint,
        ),
      );

      const botAvatar = TaskBotAvatarConfig(
        states: {
          'working': TaskBotAvatarStateMedia(
            mediaUrl: '/taskbots/avatars/working.webp',
            mediaKind: 'image',
          ),
        },
        mediaUrl: '/taskbots/avatars/preset-ux.webp',
        mediaKind: 'image',
      );

      await tester.pumpWidget(
        _wrapTestApp(
          Column(
            children: [
              const DesktopConversationMessage(
                endpoint: endpoint,
                message: DesktopRichMessage(
                  id: 'bg-u1',
                  domain: DesktopChatViewDomain.botGroup,
                  author: 'Abner',
                  text: '@战牛 请检查',
                  isUser: true,
                ),
              ),
              const DesktopConversationMessage(
                endpoint: endpoint,
                ownerId: 'bot-1',
                message: DesktopRichMessage(
                  id: 'tb-a1',
                  domain: DesktopChatViewDomain.taskBot,
                  author: 'UX',
                  text: '已生成',
                  isUser: false,
                  avatar: botAvatar,
                ),
              ),
              const DesktopTaskBotCompanionCard(
                botId: 'bot-1',
                botName: 'UX',
                mood: DesktopTaskBotMood.working,
                avatar: botAvatar,
                endpoint: endpoint,
              ),
            ],
          ),
        ),
      );

      final accountAvatar = tester.widget<DesktopAccountAvatar>(
        find.byType(DesktopAccountAvatar),
      );
      expect(
        accountAvatar.imageUrl,
        'http://127.0.0.1:8787/account/avatar/abner?v=3',
      );
      expect(accountAvatar.imageHeaders, {'Authorization': 'Bearer tok-xyz'});

      await tester.tap(find.text("专注执行中"));
      await tester.pump();
      final botAvatars = tester
          .widgetList<DesktopBotAvatar>(find.byType(DesktopBotAvatar))
          .toList();
      expect(botAvatars, hasLength(2));
      expect(
        botAvatars.first.avatar?.mediaUrl,
        'http://127.0.0.1:8787/taskbots/avatars/preset-ux.webp',
      );
      expect(
        botAvatars.last.avatar?.mediaUrl,
        'http://127.0.0.1:8787/taskbots/avatars/working.webp',
      );
      expect(botAvatars.last.imageHeaders, {'Authorization': 'Bearer tok-xyz'});
    });

    test('file:// URI 带 #L 行号锚点、?query 或 authority 时不抛 UnsupportedError', () {
      final artifacts = extractEmbeddedFileArtifacts('''
[行号链接](file:///tmp/notes.md#L10-L20)
[查询链接](file:///tmp/app.dart?line=12)
[localhost](file://localhost/tmp/local.dart)
[两斜杠](file://Users/abner/report.html)
''');
      expect(artifacts.map((a) => a.path).toList(), [
        '/tmp/notes.md',
        '/tmp/app.dart',
        '/tmp/local.dart',
        '/Users/abner/report.html',
      ]);

      expect(
        parseDesktopFileTarget('file://localhost/tmp/local.dart#L15').filePath,
        '/tmp/local.dart',
      );
      expect(
        parseDesktopFileTarget('file://Users/abner/report.html:22').line,
        22,
      );
      expect(
        DesktopMarkdownPolicy.parseFileLinkTarget(
          'file:///tmp/notes.md#L10-L20',
        ).path,
        '/tmp/notes.md',
      );
      expect(
        DesktopMarkdownPolicy.parseFileLinkTarget(
          'file://Users/abner/a.dart:12:4',
        ),
        (path: '/Users/abner/a.dart', line: 12, column: 4),
      );
    });

    testWidgets('暗色主题 ListView 中渲染带 file:// 锚点与两斜杠路径消息不触发 ErrorWidget', (
      tester,
    ) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.dark),
          home: Scaffold(
            body: SizedBox(
              width: 980,
              height: 750,
              child: ListView.builder(
                padding: const EdgeInsets.fromLTRB(20, 14, 176, 18),
                itemCount: 1,
                itemBuilder: (context, index) => Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 768),
                    child: const DesktopConversationMessage(
                      ownerId: 'bot-naizi',
                      endpoint: AuthConfig(
                        baseUrl: 'http://127.0.0.1:8788',
                        username: 'abner',
                        token: 'tok',
                      ),
                      message: DesktopRichMessage(
                        id: 'msg-anchor',
                        domain: DesktopChatViewDomain.taskBot,
                        author: '奶子哥',
                        text:
                            '请查看 [设计规范](file:///tmp/spec.md#L10-L20) 与 [report.html](file://Users/abner/report.html?v=1)。',
                        isUser: false,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pump();

      expect(find.byType(ErrorWidget), findsNothing);
      expect(find.byType(DesktopHtmlArtifactCard), findsOneWidget);
      expect(find.byType(DesktopFileArtifactCard), findsOneWidget);
    });
  });
}
