import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/models/botgroup_creation.dart';
import 'package:rcodex_protocol/models/template_library.dart';

void main() {
  group('协作群 role 退役与正交字段兼容反序列化', () {
    test('BotGroupMemberModel 支持新字段与旧 role 兜底且遵循零授权防扩权', () {
      final modern = BotGroupMemberModel.fromJson({
        'botId': 'bot-lead',
        'handle': 'pm',
        'isLead': true,
        'canWriteFiles': false,
        'capabilities': ['code.review', 'orchestrate.delegate'],
        'resourceScopes': ['apps/mobile/**'],
        'policyVersion': 2,
      });
      expect(modern.isLead, isTrue);
      expect(modern.canWriteFiles, isFalse);
      expect(modern.capabilities, ['code.review', 'orchestrate.delegate']);
      expect(modern.resourceScopes, ['apps/mobile/**']);
      expect(modern.policyVersion, 2);
      expect(modern.toJson().containsKey('role'), isFalse);
      expect(modern.toJson()['isLead'], isTrue);
      expect(modern.toJson()['canWriteFiles'], isFalse);

      // 显式空 capabilities 零授权：即使旧数据带 role=dev 也不得扩权
      final zeroAuth = BotGroupMemberModel.fromJson({
        'botId': 'bot-arch',
        'handle': 'arch',
        'role': 'dev',
        'capabilities': <String>[],
      });
      expect(zeroAuth.isLead, isFalse);
      expect(zeroAuth.canWriteFiles, isFalse);
      expect(zeroAuth.capabilities, isEmpty);

      // 旧数据仅含 role 时无损迁移
      final legacyOps = BotGroupMemberModel.fromJson({
        'botId': 'bot-ops',
        'handle': 'ops',
        'role': 'ops',
      });
      expect(legacyOps.isLead, isFalse);
      expect(legacyOps.canWriteFiles, isTrue);
    });

    test('BotGroupMessageModel 与 BotGroupLiveActivityModel 兼容旧 senderRole/role', () {
      final legacyMsg = BotGroupMessageModel.fromJson({
        'seq': 1,
        'id': 'm1',
        'groupId': 'g1',
        'senderType': 'bot',
        'senderName': 'PM',
        'senderRole': 'lead',
        'kind': 'chat',
        'content': 'hello',
      });
      expect(legacyMsg.senderIsLead, isTrue);

      final modernMsg = BotGroupMessageModel.fromJson({
        'seq': 2,
        'id': 'm2',
        'groupId': 'g1',
        'senderType': 'bot',
        'senderName': 'Dev',
        'senderIsLead': false,
        'kind': 'chat',
        'content': 'ok',
      });
      expect(modernMsg.senderIsLead, isFalse);

      final legacyLive = BotGroupLiveActivityModel.fromJson({
        'botId': 'bot-1',
        'botName': 'PM',
        'status': 'running',
        'label': '思考中',
        'role': 'lead',
      });
      expect(legacyLive.isLead, isTrue);
    });

    test('BotGroupAiCommitMemberPayload 与 TemplateLibrary 模型不再输出 role/recommendedRole', () {
      const reusePayload = BotGroupAiCommitMemberPayload.reuse(
        botId: 'bot-1',
        isLead: true,
        canWriteFiles: false,
        handle: 'pm',
        focus: '统筹',
      );
      final reuseJson = reusePayload.toJson();
      expect(reuseJson['isLead'], isTrue);
      expect(reuseJson['canWriteFiles'], isFalse);
      expect(reuseJson.containsKey('role'), isFalse);

      final roleSummary = RoleTemplateSummaryModel.fromJson({
        'id': 'rt-1',
        'source': 'builtin',
        'name': '前端工程师',
        'description': '前端落地',
        'category': 'engineering',
        'recommendedRole': 'dev',
        'updatedAt': '2026-12-26T00:00:00Z',
      });
      expect(roleSummary.defaultIsLead, isFalse);
      expect(roleSummary.defaultCanWriteFiles, isTrue);

      const selectedMember = ApplyOrgBlueprintSelectedMember(
        memberKey: 'fe',
        isLead: false,
        canWriteFiles: true,
      );
      expect(selectedMember.toJson().containsKey('role'), isFalse);
      expect(selectedMember.toJson()['canWriteFiles'], isTrue);
    });
  });
}
