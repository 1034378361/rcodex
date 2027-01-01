import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_ask_user_parser.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_delegation_model.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_interaction_flow_graph.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_mention_matcher.dart';
import 'package:rcodex_protocol/models/botgroup.dart';

void main() {
  group('botgroup_ask_user_parser', () {
    test('解析多行、行内与反问子问题，并支持草稿保护与已拍板匹配', () {
      final multiline = parseAskUserDecision(
        '请选择上线策略：\n1. 灰度发布（推荐）\n2. 全量发布',
      );
      expect(multiline.interactiveChoices, isTrue);
      expect(multiline.prompt, '请选择上线策略：');
      expect(multiline.options.map((o) => o.key), ['1', '2']);

      final subQuestions = parseAskUserDecision(
        '请补充：1) 目标环境是什么？2) 是否需要停机？',
      );
      expect(subQuestions.interactiveChoices, isFalse);
      expect(subQuestions.options, hasLength(2));

      const opt1 = ParsedAskUserOption(
        key: '1',
        label: '灰度发布',
        isSubQuestion: false,
      );
      const opt2 = ParsedAskUserOption(
        key: '2',
        label: '全量发布',
        isSubQuestion: false,
      );
      final base1 = buildAskOptionReplyText(opt1);

      // 保留补充尾部切换方案
      final switched = switchAskOptionDraft(
        currentDraft: '$base1，先切 10% 流量',
        currentBaseTemplate: base1,
        nextOption: opt2,
      );
      expect(switched.status, SwitchAskOptionDraftStatus.switched);
      expect(switched.nextDraft, '选择方案 2：全量发布，先切 10% 流量');

      // 用户重写全文时触发确认保护
      final confirm = switchAskOptionDraft(
        currentDraft: '完全自定义的新要求',
        currentBaseTemplate: base1,
        nextOption: opt2,
      );
      expect(confirm.status, SwitchAskOptionDraftStatus.confirmNeeded);

      final summary = resolveAskMatchedDecisionSummary(
        options: const [opt1, opt2],
        matchedReply: '选择方案 1：灰度发布，先切 10% 流量',
      );
      expect(summary.selectedKey, '1');
      expect(summary.kind, AskMatchedDecisionKind.supplemented);
      expect(summary.summaryText, '先切 10% 流量');
    });
  });

  group('botgroup_mention_matcher', () {
    test('最长前缀匹配、邮箱防误伤与光标替换', () {
      final matcher = buildBotGroupMentionMatcher(const [
        BotGroupMentionTarget(botId: 'b1', name: '铁血战马', handle: 'bot-a'),
        BotGroupMentionTarget(botId: 'b2', name: '铁血', handle: 'bot-b'),
      ]);

      final matches = findMentionMatchesInText(
        '联系 foo@bar.com 无效，@铁血战马 和 @全体成员 请看下',
        matcher,
      );
      expect(matches.map((m) => m.token), ['铁血战马', '全体成员']);

      const draft = '你好 @铁血';
      final trigger = extractMentionTriggerAtCaret(draft, draft.length);
      expect(trigger?.atIndex, 3);
      expect(trigger?.query, '铁血');

      final applied = applyMentionSelectionAtCaret(
        draft,
        draft.length,
        '铁血战马',
      );
      expect(applied.nextDraft, '你好 @铁血战马 ');
      expect(applied.nextCaret, applied.nextDraft.length);
    });
  });

  group('botgroup_delegation_model', () {
    const members = [
      BotGroupMemberModel(botId: 'b1', isLead: true, handle: 'lead', name: '水牛'),
      BotGroupMemberModel(botId: 'b2', canWriteFiles: true, handle: 'dev', name: '战马'),
      BotGroupMemberModel(botId: 'b3', handle: 'ops', name: '运维'),
    ];

    test('双源提取委派目标并排除 steered/busyDeferred', () {
      const userMsg = BotGroupMessageModel(
        seq: 10,
        id: 'u10',
        groupId: 'g1',
        senderType: 'user',
        senderName: '主人',
        kind: 'chat',
        mentions: ['b1', 'b2', 'b3'],
        steeredBotIds: ['b2'],
        content: '@水牛 @战马 @运维',
      );
      final targets = extractDelegationTargets(userMsg, members);
      expect(targets.map((t) => t.botId), ['b1', 'b3']);
      expect(doesMessageDispatchTarget(userMsg, 'b2', '战马', members), isFalse);
      expect(doesMessageDispatchTarget(userMsg, 'b1', '水牛', members), isTrue);
    });

    test('终态按目标和来源序号匹配，兼容系统代发、昵称及中断回复', () {
      for (final status in DelegationTerminalStatus.values) {
        final event = BotGroupMessageModel.fromJson({
          'seq': 8,
          'kind': 'stage_event',
          'meta': {
            'botId': 'b2',
            'handoffTerminal': status.name,
            'sourceMessageSeqs': [3],
          },
        });
        expect(
          findDelegationTerminal(3, 'b2', '战马', [event], members)?.status,
          status,
        );
        expect(findDelegationTerminal(2, 'b2', '战马', [event], members), isNull);
        expect(findDelegationTerminal(3, 'b1', '水牛', [event], members), isNull);
      }
      final partial = BotGroupMessageModel.fromJson({
        'seq': 7,
        'senderType': 'bot',
        'senderName': '@dev',
        'content': '未完成',
        'meta': {'interrupted': true},
      });
      expect(
        findDelegationTerminal(3, 'b2', '战马', [partial], members)?.status,
        DelegationTerminalStatus.interrupted,
      );
      for (final boundary in [
        {
          'seq': 5,
          'kind': 'stage_event',
          'meta': {'action': 'reset_context'},
        },
        {
          'seq': 5,
          'senderType': 'user',
          'meta': {'forcedInterrupt': true},
        },
      ]) {
        final messages = [BotGroupMessageModel.fromJson(boundary), partial];
        expect(isDispatchSuperseded(3, 'b2', '战马', messages, members), isTrue);
        expect(
          findDelegationTerminal(3, 'b2', '战马', messages, members),
          isNull,
        );
      }
    });

    test('findDelegationReply 按 sourceMessageSeqs 精确匹配并在 reset_context 截断', () {
      const messages = [
        BotGroupMessageModel(
          seq: 1,
          id: 'm1',
          groupId: 'g1',
          senderType: 'user',
          senderName: '主人',
          kind: 'chat',
          mentions: ['b2'],
          content: '@战马 做 A',
        ),
        BotGroupMessageModel(
          seq: 2,
          id: 'm2',
          groupId: 'g1',
          senderType: 'stage_event',
          senderName: '系统',
          kind: 'stage_event',
          metaAction: 'reset_context',
          content: '新话题',
        ),
        BotGroupMessageModel(
          seq: 3,
          id: 'm3',
          groupId: 'g1',
          senderType: 'bot',
          senderBotId: 'b2',
          senderName: '战马',
          kind: 'chat',
          sourceMessageSeqs: [1],
          content: '跨重置回复',
        ),
      ];
      expect(findDelegationReply(1, 'b2', '战马', messages, members), isNull);
    });
  });

  group('botgroup_interaction_flow_graph', () {
    const members = [
      BotGroupMemberModel(botId: 'b1', isLead: true, handle: 'lead', name: '水牛'),
      BotGroupMemberModel(botId: 'b2', canWriteFiles: true, handle: 'dev', name: '战马'),
    ];

    test('AskUser 同轮承接决策节点、几何布局与因果溯源 BFS', () {
      const messages = [
        BotGroupMessageModel(
          seq: 1,
          id: 'm1',
          groupId: 'g1',
          senderType: 'user',
          senderName: '主人',
          kind: 'chat',
          mentions: ['b1'],
          content: '@水牛 评估方案',
        ),
        BotGroupMessageModel(
          seq: 2,
          id: 'm2',
          groupId: 'g1',
          senderType: 'bot',
          senderBotId: 'b1',
          senderName: '水牛',
          kind: 'chat',
          askUser: true,
          askUserQuestion: '选方案1还是2？',
          sourceMessageSeqs: [1],
          content: '请拍板',
        ),
        BotGroupMessageModel(
          seq: 3,
          id: 'm3',
          groupId: 'g1',
          senderType: 'user',
          senderName: '主人',
          kind: 'chat',
          mentions: ['b2'],
          content: '选择方案 1，@战马 执行',
        ),
        BotGroupMessageModel(
          seq: 4,
          id: 'm4',
          groupId: 'g1',
          senderType: 'bot',
          senderBotId: 'b2',
          senderName: '战马',
          kind: 'chat',
          sourceMessageSeqs: [3],
          content: '已完成开发',
        ),
      ];

      final rounds = buildInteractionFlowRounds(
        messages: messages,
        members: members,
        liveActivities: const [],
      );
      expect(rounds, hasLength(1));
      final round = rounds.single;
      expect(round.nodes.map((n) => n.kind), [
        InteractionFlowNodeKind.root,
        InteractionFlowNodeKind.step,
        InteractionFlowNodeKind.decision,
        InteractionFlowNodeKind.step,
      ]);

      final layout = computeInteractionFlowLayout(round);
      expect(layout.maxCol, 3);
      expect(layout.positions.length, 4);

      final path = collectInteractionFlowRelatedPath(round.edges, 'msg-3');
      expect(path.nodeIds, {'root-1', 'msg-2', 'msg-3', 'msg-4'});
    });

    test('单轮超过 30 节点时自动折叠为 folded 节点并保持原始总数统计', () {
      final messages = <BotGroupMessageModel>[
        const BotGroupMessageModel(
          seq: 1,
          id: 'm1',
          groupId: 'g1',
          senderType: 'user',
          senderName: '主人',
          kind: 'chat',
          content: '长流程任务',
        ),
        for (var i = 2; i <= 36; i++)
          BotGroupMessageModel(
            seq: i,
            id: 'm$i',
            groupId: 'g1',
            senderType: 'bot',
            senderBotId: 'b2',
            senderName: '战马',
            kind: 'chat',
            sourceMessageSeqs: [i - 1],
            content: '步骤 $i',
          ),
      ];

      final rounds = buildInteractionFlowRounds(
        messages: messages,
        members: members,
        liveActivities: const [],
      );
      final round = rounds.single;
      expect(round.rawNodeCount, 36);
      expect(round.nodes.length, interactionFlowMaxNodes);
      expect(round.foldedCount, 7);
      expect(
        round.nodes.where((n) => n.kind == InteractionFlowNodeKind.folded),
        hasLength(1),
      );
    });
  });
}
