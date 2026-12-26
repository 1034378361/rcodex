import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/ui/botgroup_detail_sheets.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/ui/botgroup_markdown_mentions.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_composer_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_mention_draft.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_workflow_cards.dart';

void main() {
  const auth = AuthConfig(
    baseUrl: 'http://127.0.0.1:8787',
    username: 'admin',
    token: 'tok',
  );

  final sampleMembers = <BotGroupMemberModel>[
    BotGroupMemberModel.fromJson({
      'botId': 'bot-lead',
      'role': 'lead',
      'handle': 'pm',
      'name': '产品经理',
      'model': 'gpt-5',
      'available': true,
    }),
    BotGroupMemberModel.fromJson({
      'botId': 'bot-dev',
      'role': 'dev',
      'handle': 'dev',
      'name': '前端工程师',
      'model': 'claude-sonnet',
      'available': true,
    }),
    BotGroupMemberModel.fromJson({
      'botId': 'bot-ops',
      'role': 'ops',
      'handle': 'ops',
      'name': '运维发布',
      'available': true,
    }),
    BotGroupMemberModel.fromJson({
      'botId': 'bot-spec',
      'role': 'specialist',
      'handle': 'ux',
      'name': '交互专家',
      'model': 'gemini-2.5',
      'available': true,
    }),
    BotGroupMemberModel.fromJson({
      'botId': 'bot-rev',
      'role': 'reviewer',
      'handle': 'qa',
      'name': '质量审计',
      'available': true,
    }),
  ];

  group('BotGroupMemberModel / BotGroupMessageModel 正交字段与旧字段兼容', () {
    test('新字段与旧 role/senderRole 兼容反序列化且绝不扩权', () {
      final lead = BotGroupMemberModel.fromJson({
        'botId': 'b1',
        'handle': 'pm',
        'isLead': true,
        'canWriteFiles': false,
      });
      expect(lead.isLead, isTrue);
      expect(lead.canWriteFiles, isFalse);
      expect(lead.toJson().containsKey('role'), isFalse);

      // 显式空 capabilities 零授权：即使旧数据带 role=dev 也绝不扩权
      final zeroAuth = BotGroupMemberModel.fromJson({
        'botId': 'b2',
        'handle': 'arch',
        'role': 'dev',
        'capabilities': <String>[],
      });
      expect(zeroAuth.isLead, isFalse);
      expect(zeroAuth.canWriteFiles, isFalse);

      // 旧数据无 capabilities 时的无损兜底
      final legacyDev = BotGroupMemberModel.fromJson({
        'botId': 'b3',
        'handle': 'dev',
        'role': 'dev',
      });
      expect(legacyDev.isLead, isFalse);
      expect(legacyDev.canWriteFiles, isTrue);

      final legacyLeadMsg = BotGroupMessageModel.fromJson({
        'seq': 1,
        'senderType': 'bot',
        'senderName': 'PM',
        'senderRole': 'lead',
        'kind': 'chat',
        'content': 'hi',
      });
      expect(legacyLeadMsg.senderIsLead, isTrue);
    });
  });

  group('群成员弹窗标签（对齐 Console 花名册）', () {
    testWidgets('绑定工作区时仅展示「负责人」与「可改文件」，其余成员无标签且无旧角色词', (tester) async {
      final group = BotGroupModel.fromJson({
        'id': 'g-ws',
        'name': '产品设计群',
        'workspacePath': '/workspace/app',
        'members': [
          for (final m in sampleMembers)
            {
              'botId': m.botId,
              'isLead': m.isLead,
              'canWriteFiles': m.canWriteFiles,
              'handle': m.handle,
              'name': m.name,
              'model': m.model,
              'available': m.available,
            },
        ],
      });

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: Builder(
              builder: (context) => ElevatedButton(
                onPressed: () => showBotGroupMembersSheet(
                  context,
                  config: auth,
                  group: group,
                  onMentionMember: (_) {},
                ),
                child: const Text('打开成员'),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('打开成员'));
      await tester.pumpAndSettle();

      expect(find.text('负责人'), findsOneWidget);
      // dev + ops 具备写权限
      expect(find.text('可改文件'), findsNWidgets(2));
      for (final legacy in const ['Lead', '开发', '运维', '评审', '专家']) {
        expect(find.text(legacy), findsNothing);
      }
    });

    testWidgets('未绑定工作区时仅展示「负责人」，不展示「可改文件」与旧角色词', (tester) async {
      final group = BotGroupModel.fromJson({
        'id': 'g-no-ws',
        'name': '纯讨论群',
        'members': [
          for (final m in sampleMembers)
            {
              'botId': m.botId,
              'isLead': m.isLead,
              'canWriteFiles': m.canWriteFiles,
              'handle': m.handle,
              'name': m.name,
              'model': m.model,
              'available': m.available,
            },
        ],
      });

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: Builder(
              builder: (context) => ElevatedButton(
                onPressed: () => showBotGroupMembersSheet(
                  context,
                  config: auth,
                  group: group,
                  onMentionMember: (_) {},
                ),
                child: const Text('打开成员'),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('打开成员'));
      await tester.pumpAndSettle();

      expect(find.text('负责人'), findsOneWidget);
      expect(find.text('可改文件'), findsNothing);
      for (final legacy in const ['Lead', '开发', '运维', '评审', '专家']) {
        expect(find.text(legacy), findsNothing);
      }
    });
  });

  group('消息流头部与认领卡头部角色展示', () {
    testWidgets('BotGroupMessageCard 仅 lead 成员展示「负责人」，dev/用户消息不展示角色词', (
      tester,
    ) async {
      final leadMsg = BotGroupMessageModel.fromJson({
        'seq': 1,
        'senderType': 'bot',
        'senderBotId': 'bot-lead',
        'senderName': '产品经理',
        'senderRole': 'lead',
        'kind': 'chat',
        'content': '我来统筹',
      });
      final devMsg = BotGroupMessageModel.fromJson({
        'seq': 2,
        'senderType': 'bot',
        'senderBotId': 'bot-dev',
        'senderName': '前端工程师',
        'senderRole': 'dev',
        'kind': 'chat',
        'content': '我来开发',
      });
      final userMsg = BotGroupMessageModel.fromJson({
        'seq': 3,
        'senderType': 'user',
        'senderName': '水牛',
        'senderRole': 'lead',
        'kind': 'chat',
        'content': '收到',
      });

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: ListView(
              children: [
                BotGroupMessageCard(message: leadMsg, members: sampleMembers),
                BotGroupMessageCard(message: devMsg, members: sampleMembers),
                BotGroupMessageCard(message: userMsg, members: sampleMembers),
              ],
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('负责人'), findsOneWidget);
      for (final legacy in const ['Lead', '开发', '运维', '评审', '专家']) {
        expect(find.text(legacy), findsNothing);
      }
    });

    testWidgets('BotGroupClaimMessageItem 仅 lead 成员展示「负责人」，dev 成员不展示角色词', (
      tester,
    ) async {
      final leadClaim = BotGroupClaimItem(
        botId: 'bot-lead',
        name: '产品经理',
        note: '先拆解目标并对齐范围',
      );
      final devClaim = BotGroupClaimItem(
        botId: 'bot-dev',
        name: '前端工程师',
        note: '准备排查组件渲染逻辑',
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: ListView(
              children: [
                BotGroupClaimMessageItem(
                  userMessageSeq: 10,
                  claim: leadClaim,
                  claimsCount: 2,
                  members: sampleMembers,
                  messages: const [],
                  liveActivities: const [],
                  isLatestUserTurn: true,
                ),
                BotGroupClaimMessageItem(
                  userMessageSeq: 10,
                  claim: devClaim,
                  claimsCount: 2,
                  members: sampleMembers,
                  messages: const [],
                  liveActivities: const [],
                  isLatestUserTurn: true,
                ),
              ],
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('负责人'), findsOneWidget);
      for (final legacy in const ['Lead', '开发', '运维', '评审', '专家']) {
        expect(find.text(legacy), findsNothing);
      }
    });
  });

  group('@ 提及候选列表副标题拼接', () {
    testWidgets('负责人显示「负责人 · 模型名」，非负责人仅显示模型名且无前导点号，无模型负责人仅显示「负责人」', (
      tester,
    ) async {
      final members = <BotGroupMemberModel>[
        BotGroupMemberModel.fromJson({
          'botId': 'lead-with-model',
          'role': 'lead',
          'handle': 'pm',
          'name': '带模型负责人',
          'model': 'gpt-5',
          'available': true,
        }),
        BotGroupMemberModel.fromJson({
          'botId': 'lead-no-model',
          'role': 'lead',
          'handle': 'owner',
          'name': '无模型负责人',
          'available': true,
        }),
        BotGroupMemberModel.fromJson({
          'botId': 'dev-with-model',
          'role': 'dev',
          'handle': 'dev',
          'name': '带模型开发',
          'model': 'claude-sonnet',
          'available': true,
        }),
        BotGroupMemberModel.fromJson({
          'botId': 'ops-no-model',
          'role': 'ops',
          'handle': 'ops',
          'name': '无模型运维',
          'available': true,
        }),
      ];

      final draft = BotGroupMentionDraft(() => members);
      addTearDown(draft.dispose);

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: BotGroupComposerBar(
              controller: draft,
              members: members,
              hintText: '输入消息',
              submitting: false,
              onSubmit: () {},
            ),
          ),
        ),
      );

      // 触发 @ 提及候选列表
      draft.value = const TextEditingValue(
        text: '@',
        selection: TextSelection.collapsed(offset: 1),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('botgroup-mention-popup')), findsOneWidget);
      expect(find.text('负责人 · gpt-5'), findsOneWidget);
      expect(find.text('负责人'), findsOneWidget);
      expect(find.text('claude-sonnet'), findsOneWidget);
      expect(find.text(' · claude-sonnet'), findsNothing);
      expect(find.text('全员 · 最多同时唤醒 3 位成员'), findsOneWidget);
      for (final legacy in const ['Lead', '开发', '运维', '评审', '专家']) {
        expect(find.text(legacy), findsNothing);
      }
    });
  });
}
