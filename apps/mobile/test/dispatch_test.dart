import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/widgets/markdown_message_content.dart';
import "package:remote_vibecoding_mobile/widgets/dispatch/dispatch_preview.dart";
import "package:remote_vibecoding_mobile/widgets/dispatch/dispatch_body.dart";
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/app_dialog.dart';
import 'package:remote_vibecoding_mobile/widgets/dispatch/dispatch_card.dart';
import 'package:remote_vibecoding_mobile/widgets/dispatch/dispatch_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/dispatch/dispatch_policy.dart';
import 'package:remote_vibecoding_mobile/widgets/dispatch/callback_views.dart';
import 'package:remote_vibecoding_mobile/features/taskbots/ui/taskbot_message_tile.dart';

class _Session extends DispatchSession {
  _Session()
    : super(
        const GatewayApi(),
        const AuthConfig(baseUrl: '', username: '', token: ''),
        'b',
        't',
      );
  final keys = <String>[];
  @override
  Future<TaskBotGroupDispatchProposal?> send(
    TaskBotChatMessage message,
    TaskBotGroupDispatchProposal? p,
    String group,
    String content,
    List<String> mentions,
    List<TaskBotGroupDispatchAttachmentSource> files,
    bool auto,
    bool wake,
    String key,
  ) async {
    keys.add(key);
    expect(group, 'secret');
    expect(content, '草稿');
    expect(mentions, ['secret-handle']);
    if (keys.length == 1) throw Exception();
    return null;
  }

  @override
  Future<List<BotGroupDispatchTargetSummary>> targets({
    bool forceRefresh = false,
  }) async => [
    BotGroupDispatchTargetSummary.fromJson({
      'groupId': 'secret',
      'name': '协作一组',
      'description': '产品定义与研发协作主群',
      'members': [
        {'handle': 'secret-handle', 'name': '小明'},
      ],
    }),
  ];
}

class _QuickDirectSession extends DispatchSession {
  _QuickDirectSession({required this.onSend})
    : super(
        const GatewayApi(),
        const AuthConfig(baseUrl: '', username: '', token: ''),
        'b',
        't',
      );
  List<TaskBotGroupDispatchAttachmentSource>? sentFiles;
  final void Function(bool auto, bool wake) onSend;

  @override
  Future<TaskBotGroupDispatchProposal?> send(
    TaskBotChatMessage message,
    TaskBotGroupDispatchProposal? p,
    String group,
    String content,
    List<String> mentions,
    List<TaskBotGroupDispatchAttachmentSource> files,
    bool auto,
    bool wake,
    String key,
  ) async {
    sentFiles = files;
    onSend(auto, wake);
    return null;
  }

  @override
  Future<List<BotGroupDispatchTargetSummary>> targets({
    bool forceRefresh = false,
  }) async => [
    BotGroupDispatchTargetSummary.fromJson({
      'groupId': 'g1',
      'name': '产品设计与体验专家群',
      'description': '产品定义 + 交互架构',
      'members': const [],
    }),
    BotGroupDispatchTargetSummary.fromJson({
      'groupId': 'g2',
      'name': '运维发布群',
      'members': const [],
    }),
  ];
}

void main() {
  Widget app(Widget child) => MaterialApp(
    theme: AppThemeFactory.warmPaper(),
    home: Scaffold(
      body: SizedBox(width: 320, child: SingleChildScrollView(child: child)),
    ),
  );
  test('投递摘要保留链接名并折叠围栏代码', () {
    expect(
      cleanMarkdownPreview(
        '# **标题**\n\n> [查看](file:///tmp/test)\n```dart\nx\n```',
      ),
      '标题\n查看\n[代码片段]',
    );
  });
  testWidgets('短文不折叠，长文可反复展开和收起', (tester) async {
    Future<void> show(double height) => tester.pumpWidget(
      app(
        DispatchBody(
          background: Colors.white,
          child: SizedBox(height: height),
        ),
      ),
    );
    await show(280);
    await tester.pumpAndSettle();
    expect(find.text('展开全文'), findsNothing);
    await show(400);
    await tester.pumpAndSettle();
    await tester.tap(find.text('展开全文'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('收起'));
    await tester.pumpAndSettle();
    expect(find.text('展开全文'), findsOneWidget);
  });
  testWidgets('回传卡窄屏双语亮暗主题保留来源群、折叠和附件定位', (tester) async {
    addTearDown(() => AppText.setResolvedLocale(const Locale('zh')));
    for (final width in [320.0, 375.0]) {
      for (final dark in [true, false]) {
        for (final lang in ['zh', 'en']) {
          AppText.setResolvedLocale(Locale(lang));
          var seq = 0;
          final message = TaskBotChatMessage.fromJson({
            'id': 'm',
            'content': '**Test**\n\n' * 32,
            'groupCallback': {
              'groupName': 'Group' * 40,
              'groupId': 'g',
              'finalMessageSeq': 42,
              'status': 'completed',
              'finalSenderName': 'Agent' * 40,
              'artifacts': [
                {'kind': 'attachment', 'label': 'file.txt'},
              ],
            },
          });
          await tester.pumpWidget(
            MaterialApp(
              theme: dark
                  ? AppThemeFactory.warmCharcoal()
                  : AppThemeFactory.warmPaper(),
              home: Scaffold(
                body: SingleChildScrollView(
                  child: SizedBox(
                    width: width,
                    child: CallbackReceiptCard(
                      session: _Session(),
                      message: message,
                      open: (_, n) => seq = n,
                    ),
                  ),
                ),
              ),
            ),
          );
          await tester.pumpAndSettle();
          final markdown = tester.widget<MarkdownMessageContent>(
            find.byType(MarkdownMessageContent),
          );
          expect(markdown.botGroupId, 'g');
          expect(markdown.selectable, isFalse);
          expect(
            find.text(lang == 'en' ? 'Show more' : '展开全文'),
            findsOneWidget,
          );
          await tester.tap(find.text('file.txt'));
          expect(seq, 42);
          expect(tester.takeException(), isNull);
        }
      }
    }
  });
  testWidgets('模糊群不能直投，精确群仅显示昵称，直投条定位消息', (tester) async {
    await tester.binding.setSurfaceSize(const Size(320, 640));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    var seq = 0;
    Future<void> show(Map data) async {
      final m = TaskBotChatMessage.fromJson({
        'id': 'id',
        'groupDispatches': [
          {
            'id': 'p',
            'status': 'pending',
            'candidateGroupIds': ['secret'],
            'mentions': ['secret-handle'],
            ...data,
          },
        ],
      });
      await tester.pumpWidget(
        app(
          DispatchCard(
            session: _Session(),
            message: m,
            proposal: m.groupDispatches.single,
            open: (_, value) => seq = value,
            refresh: () {},
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    }

    await show({});
    expect(find.text('投放到群'), findsNothing);
    expect(find.text('协作一组'), findsOneWidget);
    await tester.tap(find.text('协作一组'));
    await tester.pumpAndSettle();
    expect(find.text('转发至 协作一组'), findsOneWidget);
    expect(find.text('小明'), findsOneWidget);
    expect(find.textContaining('secret'), findsNothing);
    expect(tester.takeException(), isNull);
    Navigator.of(tester.element(find.text('转发至 协作一组'))).pop();
    await tester.pumpAndSettle();
    await show({
      'groupId': 'secret',
      'groupName': '协作一组',
      'autoDispatchFallbackReason': '请手动确认',
    });
    expect(find.text('@小明'), findsOneWidget);
    expect(find.textContaining('secret'), findsNothing);
    expect(find.text('投放到群'), findsOneWidget);
    expect(find.text('暂无投放内容'), findsOneWidget);
    final send = find.widgetWithText(FilledButton, '投放到群');
    expect(tester.widget<FilledButton>(send).onPressed, isNull);
    await show({
      'groupId': 'secret',
      'attachments': [
        {'source': 'workspace', 'path': 'report.md'},
      ],
    });
    expect(find.text('仅包含 1 个附件'), findsOneWidget);
    expect(tester.widget<FilledButton>(send).onPressed, isNotNull);
    await show({'groupId': 'secret', 'content': '**完整原文**'});
    await tester.tap(find.text('完整原文'));
    await tester.pumpAndSettle();
    expect(find.text('**完整原文**'), findsAtLeastNWidgets(1));
    Navigator.of(tester.element(find.text('**完整原文**').first)).pop();
    await tester.pumpAndSettle();
    await show({
      'status': 'dispatched',
      'autoDispatched': true,
      'dispatchedGroupName': '长群名' * 30,
      'dispatchedMessageSeq': 4,
      'callbackStatus': 'delivered',
    });
    await tester.tap(find.textContaining('已自动投放至'));
    expect(seq, 4);
  });
  testWidgets('授权默认关闭，回传和唤醒联动', (tester) async {
    var value = const TaskBotGroupDispatchPolicy();
    await tester.pumpWidget(
      app(
        StatefulBuilder(
          builder: (ctx, set) => DispatchPolicyPanel(
            policy: value,
            load: () async => [],
            changed: (v) => set(() => value = v),
          ),
        ),
      ),
    );
    expect(find.text('回传后自动唤醒继续'), findsNothing);
    await tester.tap(find.text('协作群直投授权'));
    await tester.pumpAndSettle();
    expect(find.text('回传后自动唤醒继续'), findsOneWidget);
    await tester.tap(find.text('直投后自动回传结果'));
    await tester.pumpAndSettle();
    expect(value.wakeSourceBot, false);
    expect(find.text('回传后自动唤醒继续'), findsNothing);
  });
  for (final dark in [false, true]) {
    testWidgets('转发浮层 dark=$dark 展开微调保留草稿、成员、防误关与失败重试键', (tester) async {
      await tester.binding.setSurfaceSize(const Size(320, 720));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final session = _Session();
      await tester.pumpWidget(
        MaterialApp(
          theme: dark
              ? AppThemeFactory.warmCharcoal()
              : AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: Builder(
              builder: (ctx) => TextButton(
                onPressed: () => session.edit(
                  ctx,
                  TaskBotChatMessage.fromJson({'id': 'msg', 'content': '原文'}),
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      // 简介正常渲染
      expect(find.text('产品定义与研发协作主群'), findsOneWidget);
      // 展开微调区
      await tester.tap(find.byKey(const ValueKey('dispatch-adjust-toggle')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('协作一组'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('小明'));
      await tester.pumpAndSettle();
      final field = find.byKey(const ValueKey('dispatch-content'));
      await tester.enterText(field, '草稿');
      await tester.pumpAndSettle();
      // 脏草稿拦截关闭并弹二次确认
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(find.byType(AppDialog), findsOneWidget);
      expect(find.text('放弃已微调的内容？'), findsOneWidget);
      await tester.tap(find.text('继续编辑'));
      await tester.pumpAndSettle();
      // 收起微调区展示「已微调」柔标
      await tester.tap(find.byKey(const ValueKey('dispatch-adjust-toggle')));
      await tester.pumpAndSettle();
      expect(find.text('已微调'), findsOneWidget);
      // 折叠态直接点群携已微调草稿直发：首次失败保留浮层原位报错，第二次复用幂等键成功
      await tester.tap(find.byKey(const ValueKey('dispatch-group-secret')));
      await tester.pumpAndSettle();
      expect(find.text('操作失败，请稍后重试'), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('dispatch-group-secret')));
      await tester.pumpAndSettle();
      await tester.pump(const Duration(seconds: 3));
      expect(session.keys, hasLength(2));
      expect(session.keys.first, session.keys.last);
      expect(find.byKey(const ValueKey('dispatch-group-secret')), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('纯返回附件手动转发可移除单项，发送只包含保留项', (tester) async {
    final session = _QuickDirectSession(onSend: (_, _) {});
    final message = TaskBotChatMessage.fromJson({
      'id': 'returned',
      'role': 'assistant',
      'content': '',
      'returnedAttachments': [
        {'scope': 'taskbot_output', 'relativePath': 'a/plan.html'},
        {'scope': 'workspace', 'relativePath': 'b/doc.md'},
      ],
    });
    await tester.pumpWidget(app(Builder(
      builder: (ctx) => TextButton(
        onPressed: () => session.edit(ctx, message, preset: 'g1', initialExpandAdjust: true),
        child: const Text('open'),
      ),
    )));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(find.text('plan.html'), findsOneWidget);
    expect(find.text('doc.md'), findsOneWidget);
    final remove = find.byTooltip('移除').first;
    await tester.ensureVisible(remove);
    await tester.tap(remove);
    await tester.pumpAndSettle();
    expect(find.text('plan.html'), findsNothing);
    final submit = find.byKey(const ValueKey('dispatch-submit-btn'));
    await tester.ensureVisible(submit);
    await tester.tap(submit);
    await tester.pumpAndSettle();
    expect(session.sentFiles!.single.path, 'b/doc.md');
    await tester.pump(const Duration(seconds: 3));
  });

  testWidgets('320dp + 1.3x 大字号双联动勾选与纯附件转发零溢出', (tester) async {
    await tester.binding.setSurfaceSize(const Size(320, 720));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final sentCalls = <(bool, bool)>[];
    final session = _QuickDirectSession(onSend: (auto, wake) {
      sentCalls.add((auto, wake));
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: MediaQuery(
          data: const MediaQueryData(
            size: Size(320, 720),
            textScaler: TextScaler.linear(1.3),
          ),
          child: Scaffold(
            body: Builder(
              builder: (ctx) => TextButton(
                onPressed: () => session.edit(
                  ctx,
                  TaskBotChatMessage.fromJson({
                    'id': 'msg-attach',
                    'content': '',
                    'attachments': [
                      {
                        'id': 'att-1',
                        'originalName': 'report.pdf',
                        'mimeType': 'application/pdf',
                        'size': 1024,
                      },
                    ],
                  }),
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(find.text('附件消息'), findsOneWidget);
    // 关闭「完成后自动回传」自动联动取消并禁用「回传后自动唤醒继续」
    await tester.tap(find.text('完成后自动回传'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('dispatch-group-g1')));
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 3));
    expect(sentCalls, [(false, false)]);
    expect(tester.takeException(), isNull);
  });

  testWidgets('回传失败保留摘要并可再次确认', (tester) async {
    var calls = 0;
    await tester.pumpWidget(
      app(
        Builder(
          builder: (ctx) => TextButton(
            onPressed: () =>
                showCallbackSheet(ctx, '来源', '草稿', (text, wake) async {
                  calls++;
                  if (calls == 1) throw Exception();
                }),
            child: const Text('open'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField), '修改');
    await tester.tap(find.text('确认回传'));
    await tester.pumpAndSettle();
    expect(find.text('修改'), findsOneWidget);
    await tester.tap(find.text('确认回传'));
    await tester.pumpAndSettle();
    expect(calls, 2);
  });

  testWidgets('智能体消息底部直达复制与转发入口、纯附件可转发且顶部移除冗余三点', (tester) async {
    var forwarded = 0;
    const bot = TaskBotModel(id: 'b1', name: '前端助手');

    // 1. 含正文回复：底部露出「复制」与「转发到协作群」，顶部不再显示小三点
    await tester.pumpWidget(
      app(
        Builder(
          builder: (ctx) => buildTaskBotMessageTile(
            ctx,
            TaskBotChatMessage.fromJson({
              'id': 'm-text',
              'role': 'assistant',
              'content': '已完成方案输出',
            }),
            bot: bot,
            receipt: null,
            markdown: () => const Text('已完成方案输出'),
            attachments: () => const SizedBox.shrink(),
            tick: () {},
            dispatch: () => forwarded += 1,
            reedit: () {},
            interruptible: false,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('taskbot-msg-actions-m-text')), findsNothing);
    expect(find.byKey(const ValueKey('taskbot-msg-copy-m-text')), findsOneWidget);
    expect(find.byKey(const ValueKey('taskbot-msg-forward-m-text')), findsOneWidget);
    expect(tester.getSize(find.byKey(const ValueKey('taskbot-msg-forward-m-text'))).height, greaterThanOrEqualTo(44));
    await tester.tap(find.byKey(const ValueKey('taskbot-msg-forward-m-text')));
    expect(forwarded, 1);

    // 2. 纯附件无正文回复：隐藏「复制」，仍显示「转发到协作群」
    await tester.pumpWidget(
      app(
        Builder(
          builder: (ctx) => buildTaskBotMessageTile(
            ctx,
            TaskBotChatMessage.fromJson({
              'id': 'm-file',
              'role': 'assistant',
              'content': '',
              'attachments': [
                {
                  'id': 'a1',
                  'originalName': 'spec.pdf',
                  'mimeType': 'application/pdf',
                  'size': 2048,
                },
              ],
            }),
            bot: bot,
            receipt: null,
            markdown: () => const SizedBox.shrink(),
            attachments: () => const Text('spec.pdf'),
            tick: () {},
            dispatch: () => forwarded += 1,
            reedit: () {},
            interruptible: false,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('taskbot-msg-copy-m-file')), findsNothing);
    expect(find.byKey(const ValueKey('taskbot-msg-forward-m-file')), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('taskbot-msg-forward-m-file')));
    expect(forwarded, 2);

    // 3. 回传消息场景（leftInset: 0）：实体柔底胶囊热区 ≥ 44dp 且支持复制/转发
    var cbForwarded = 0;
    var cbCopied = 0;
    await tester.pumpWidget(
      app(
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            CallbackReceiptCard(
              session: _QuickDirectSession(onSend: (_, _) {}),
              message: TaskBotChatMessage.fromJson({
                'id': 'm-cb',
                'role': 'assistant',
                'content': '群回传结论正文',
                'groupCallback': {
                  'groupId': 'g1',
                  'groupName': '产品设计群',
                  'status': 'completed',
                  'finalMessageSeq': 12,
                  'finalSenderName': 'PM',
                },
              }),
              open: (_, _) {},
            ),
            TaskBotReplyQuickActions(
              key: const ValueKey('taskbot-msg-quick-actions-m-cb'),
              messageId: 'm-cb',
              leftInset: 0,
              showCopy: true,
              onCopy: () => cbCopied += 1,
              onForward: () => cbForwarded += 1,
            ),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(tester.getSize(find.byKey(const ValueKey('taskbot-msg-copy-m-cb'))).height, greaterThanOrEqualTo(44));
    expect(tester.getSize(find.byKey(const ValueKey('taskbot-msg-forward-m-cb'))).height, greaterThanOrEqualTo(44));
    await tester.tap(find.byKey(const ValueKey('taskbot-msg-copy-m-cb')));
    await tester.tap(find.byKey(const ValueKey('taskbot-msg-forward-m-cb')));
    expect(cbCopied, 1);
    expect(cbForwarded, 1);
  });

  testWidgets('转发浮层紧凑群项高度符合 V2 规范（含简介/无简介均 ≥ 44dp 且紧凑）', (tester) async {
    final session = _QuickDirectSession(onSend: (_, _) {});
    await tester.pumpWidget(
      app(
        Builder(
          builder: (ctx) => TextButton(
            onPressed: () => session.edit(
              ctx,
              TaskBotChatMessage.fromJson({'id': 'm-compact', 'content': '测试摘要'}),
            ),
            child: const Text('open'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    final g1Size = tester.getSize(find.byKey(const ValueKey('dispatch-group-g1')));
    final g2Size = tester.getSize(find.byKey(const ValueKey('dispatch-group-g2')));
    expect(g1Size.height, inInclusiveRange(48, 56));
    expect(g2Size.height, inInclusiveRange(44, 48));
    expect(tester.takeException(), isNull);
  });

  testWidgets('DispatchCard 已投放状态条支持 30dp/0dp 左缩进与垂直居中紧凑胶囊', (tester) async {
    final opened = <(String, int)>[];
    final msg = TaskBotChatMessage.fromJson({'id': 'm-d1', 'content': 'ok'});
    final proposal = TaskBotGroupDispatchProposal.fromJson({
      'id': 'p-d1',
      'status': 'dispatched',
      'groupId': 'g1',
      'groupName': '产品设计群',
      'dispatchedGroupId': 'g1',
      'dispatchedGroupName': '产品设计群',
      'dispatchedMessageSeq': 88,
      'callbackStatus': 'delivered',
      'attachmentCount': 2,
    });
    await tester.pumpWidget(
      app(
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            DispatchCard(
              key: const ValueKey('card-inset-30'),
              session: _QuickDirectSession(onSend: (_, _) {}),
              message: msg,
              proposal: proposal,
              open: (gid, seq) => opened.add((gid, seq)),
              refresh: () {},
            ),
            DispatchCard(
              key: const ValueKey('card-inset-0'),
              session: _QuickDirectSession(onSend: (_, _) {}),
              message: msg,
              proposal: proposal,
              open: (gid, seq) => opened.add((gid, seq)),
              refresh: () {},
              dispatchedLeftInset: 0,
            ),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();
    final pill30 = find.descendant(
      of: find.byKey(const ValueKey('card-inset-30')),
      matching: find.byKey(const ValueKey('dispatch-dispatched-pill-p-d1')),
    );
    final pill0 = find.descendant(
      of: find.byKey(const ValueKey('card-inset-0')),
      matching: find.byKey(const ValueKey('dispatch-dispatched-pill-p-d1')),
    );
    expect(tester.getTopLeft(pill30).dx - tester.getTopLeft(pill0).dx, closeTo(30, 0.5));
    expect(tester.getSize(pill30).height, inInclusiveRange(28, 38));
    await tester.tap(pill30);
    expect(opened, [('g1', 88)]);
  });

  testWidgets('智能体 1v1 底部快捷操作为无文本纯弱图标（亮暗双主题与 44dp 热区）', (tester) async {
    for (final dark in [false, true]) {
      final theme = dark
          ? AppThemeFactory.warmCharcoal()
          : AppThemeFactory.warmPaper();
      final expectedColor = theme.extension<AppThemeTokens>()!.textMuted;
      await tester.pumpWidget(
        MaterialApp(
          theme: theme,
          home: Scaffold(
            body: SizedBox(
              width: 320,
              child: TaskBotReplyQuickActions(
                messageId: 'm-tone-$dark',
                showCopy: true,
                onCopy: () {},
                onForward: () {},
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final copyFinder = find.byKey(ValueKey('taskbot-msg-copy-m-tone-$dark'));
      final forwardFinder = find.byKey(ValueKey('taskbot-msg-forward-m-tone-$dark'));

      // 均不展示文本标签与胶囊底框
      expect(find.descendant(of: copyFinder, matching: find.byType(Text)), findsNothing);
      expect(find.descendant(of: forwardFinder, matching: find.byType(Text)), findsNothing);
      expect(find.descendant(of: copyFinder, matching: find.byType(DecoratedBox)), findsNothing);
      expect(find.descendant(of: forwardFinder, matching: find.byType(DecoratedBox)), findsNothing);

      final copyIcon = tester.widget<Icon>(
        find.descendant(of: copyFinder, matching: find.byType(Icon)),
      );
      final forwardIcon = tester.widget<Icon>(
        find.descendant(of: forwardFinder, matching: find.byType(Icon)),
      );
      expect(copyIcon.icon, Icons.copy_rounded);
      expect(forwardIcon.icon, Icons.send_outlined);
      expect(copyIcon.color, expectedColor);
      expect(forwardIcon.color, expectedColor);
      expect(tester.getSize(copyFinder), const Size(44, 44));
      expect(tester.getSize(forwardFinder), const Size(44, 44));
      expect(tester.takeException(), isNull);
    }
  });
}
