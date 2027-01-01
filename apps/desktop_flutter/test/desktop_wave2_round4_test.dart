// ignore_for_file: depend_on_referenced_packages

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/views/taskbots/model_switch_banner.dart';
import 'package:rcodex_desktop/views/taskbots/taskbot_group_dispatch_capsule.dart';
import 'package:rcodex_desktop/views/taskbots/taskbot_group_dispatch_model.dart';
import 'package:rcodex_desktop/views/taskbots/taskbot_model_group_controller.dart';
import 'package:rcodex_desktop/views/taskbots/taskbot_project_picker_popover.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

Widget _wrap(Widget child, {bool disableAnimations = false}) {
  const tokens = RcodexDesktopTokens(brightness: Brightness.dark);
  return MediaQuery(
    data: MediaQueryData(disableAnimations: disableAnimations),
    child: MaterialApp(
      theme: ThemeData(brightness: Brightness.dark, extensions: const [tokens]),
      home: Scaffold(body: Center(child: child)),
    ),
  );
}

void main() {
  group('TaskBotModelGroup & BatchSwitchModelGroupsResult', () {
    test('完整解析 providerHealth/provider/reasoningEffort 与部分写穿失败回执', () {
      final group = TaskBotModelGroup.fromJson({
        'id': 'mg-1',
        'name': '主力研发组',
        'revision': 3,
        'provider': 'codex',
        'providerConfigId': 'prov-a',
        'providerDisplayName': 'Codex A',
        'effectiveModel': 'gpt-5',
        'reasoningEffort': 'high',
        'providerHealth': 'unavailable',
        'memberBotIds': ['b1', 'b2'],
      });
      expect(group.isHealthy, isFalse);
      expect(group.providerConfigId, 'prov-a');
      expect(group.reasoningEffort, 'high');
      expect(group.members, {'b1', 'b2'});

      final res = BatchSwitchModelGroupsResult.fromJson({
        'committed': true,
        'results': [
          {
            'groupId': 'mg-1',
            'revision': 4,
            'updatedBotIds': ['b1'],
            'deferredRunningBotIds': ['b1'],
            'materializedFailedBotIds': ['b2'],
          },
          {
            'groupId': 'mg-2',
            'revision': 2,
            'updatedBotIds': ['b3'],
            'deferredRunningBotIds': [],
            'materializedFailedBotIds': [],
          },
        ],
      });
      expect(res.hasPartialFailure, isTrue);
      expect(res.succeededGroupIds, ['mg-2']);
      expect(res.failedGroupIds, ['mg-1']);
      expect(res.materializedFailedBotIds, ['b2']);
      expect(res.deferredRunningBotIds, ['b1']);
    });
  });

  group('TaskBotModelGroupController', () {
    test('未分组投影、异常源汇总、批量计划策略与成员单机短路防呆', () {
      const botA = TaskBotModel(
        id: 'b1',
        name: '甲',
        provider: 'codex',
        providerConfigId: 'prov-a',
        model: 'm1',
        reasoningEffort: 'high',
        stats: TaskBotStats(activeTasks: 1),
      );
      const botB = TaskBotModel(
        id: 'b2',
        name: '乙',
        provider: 'codex',
        providerConfigId: 'prov-a',
        model: 'm2',
      );
      const botFree = TaskBotModel(id: 'b3', name: '丙');

      final g1 = TaskBotModelGroup.fromJson({
        'id': 'mg-1',
        'name': '组1',
        'revision': 1,
        'providerConfigId': 'prov-a',
        'providerDisplayName': '源A',
        'model': 'm1',
        'reasoningEffort': 'high',
        'providerHealth': 'error',
        'memberBotIds': ['b1'],
      });
      final g2 = TaskBotModelGroup.fromJson({
        'id': 'mg-2',
        'name': '组2',
        'revision': 2,
        'providerConfigId': 'prov-a',
        'providerDisplayName': '源A',
        'model': 'legacy-only',
        'providerHealth': 'ready',
        'memberBotIds': ['b2'],
      });

      final ctrl = TaskBotModelGroupController();
      ctrl.updateSnapshot(groups: [g2, g1], bots: [botA, botB, botFree]);

      // 异常源优先排序
      expect(ctrl.filteredGroups.first.id, 'mg-1');
      // 未分组投影
      expect(ctrl.ungroupedBots.map((b) => b.id), ['b3']);
      // 异常源汇总
      expect(ctrl.unhealthySources.single.groupCount, 1);
      expect(ctrl.unhealthySources.single.memberCount, 1);

      // sameModelFirst：g1 命中同名 m1，g2 回退 fallback
      final samePlan = buildBatchSwitchPlan(
        groups: [g1, g2],
        bots: [botA, botB, botFree],
        sourceProviderConfigId: 'prov-a',
        targetModels: const ['m1', 'fallback-m'],
        fallbackModel: 'fallback-m',
        strategy: BatchSwitchMatchStrategy.sameModelFirst,
      );
      expect(samePlan.first.targetModel, 'm1');
      expect(samePlan.first.runningMemberCount, 1);
      expect(samePlan.last.targetModel, 'fallback-m');

      // uniformModel：全部统一 fallback-m
      final uniformPlan = buildBatchSwitchPlan(
        groups: [g1, g2],
        bots: [botA, botB, botFree],
        sourceProviderConfigId: 'prov-a',
        targetModels: const ['m1', 'fallback-m'],
        fallbackModel: 'fallback-m',
        strategy: BatchSwitchMatchStrategy.uniformModel,
      );
      expect(uniformPlan.every((r) => r.targetModel == 'fallback-m'), isTrue);

      // 成员同规格切换短路防误移出
      expect(
        isNoOpMemberSwitch(
          botA,
          provider: 'codex',
          providerConfigId: 'prov-a',
          model: 'm1',
          reasoningEffort: 'high',
        ),
        isTrue,
      );
      expect(
        isNoOpMemberSwitch(
          botA,
          provider: 'codex',
          providerConfigId: 'prov-a',
          model: 'm2',
          reasoningEffort: 'high',
        ),
        isFalse,
      );

      // committed=true 且存在写穿失败成员时锁定 partialCommitted
      ctrl.recordBatchResult(
        BatchSwitchModelGroupsResult.fromJson({
          'committed': true,
          'results': [
            {
              'groupId': 'mg-1',
              'revision': 2,
              'updatedBotIds': [],
              'deferredRunningBotIds': [],
              'materializedFailedBotIds': ['b1'],
            },
          ],
        }),
      );
      expect(ctrl.batchPhase, BatchSwitchPhase.partialCommitted);
    });
  });

  group('taskbot_group_dispatch_model', () {
    test('幂等键格式、防重入锁、昵称优先与错误映射', () {
      final k1 = generateDispatchIdempotencyKey();
      final k2 = generateDispatchIdempotencyKey();
      expect(k1, startsWith('dsp_'));
      expect(k1, isNot(equals(k2)));

      final lock = DispatchLockGuard();
      expect(lock.tryAcquire('p1'), isTrue);
      expect(lock.tryAcquire('p1'), isFalse);
      expect(lock.isLocked('p1'), isTrue);
      lock.release('p1');
      expect(lock.tryAcquire('p1'), isTrue);

      final group = BotGroupDispatchTargetSummary.fromJson({
        'groupId': 'g1',
        'name': '主线群',
        'members': [
          {'handle': 'rd-dev', 'name': '前端同学'},
        ],
      });
      expect(resolveDispatchMemberLabel(group, 'rd-dev'), '前端同学');
      expect(resolveDispatchMemberLabel(group, 'all'), '全体成员');
      expect(formatDispatchError(Exception('TimeoutException')), contains('超时'));
      expect(formatDispatchError(Exception('404 not found')), contains('不可用'));
    });
  });

  group('taskbot_project_picker path helpers', () {
    test('兼容 Windows 盘符、UNC 与 macOS 中文路径规范化与匹配', () {
      expect(
        normalizeTaskBotProjectPath(r'C:\代码\rCodex\'),
        'C:/代码/rCodex',
      );
      expect(
        normalizeTaskBotProjectPath(r'\\server\共享\项目\'),
        '//server/共享/项目',
      );
      expect(
        formatProjectDisplay('/Users/dev/工作区/my-repo').tailPath,
        '.../工作区/my-repo',
      );
      expect(
        matchesTaskBotProjectQuery(r'D:\工作区\电商后端', '电商'),
        isTrue,
      );
    });
  });

  group('Wave 2 Round 4 Widgets', () {
    testWidgets('ModelSwitchBanner 运行中禁用按钮并支持减弱动效 0ms', (tester) async {
      await tester.pumpWidget(
        _wrap(
          ModelSwitchBanner(
            visible: true,
            running: true,
            onStartNewConversation: () {},
            onDismiss: () {},
          ),
          disableAnimations: true,
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('模型已变更，新开对话生效'), findsOneWidget);
      expect(find.text('任务运行中，完成后可新开'), findsOneWidget);
    });

    testWidgets('TaskBotGroupDispatchCapsule 三态渲染正确', (tester) async {
      final pending = TaskBotGroupDispatchProposal.fromJson({
        'id': 'p1',
        'status': 'pending',
        'groupName': '研发群',
        'autoDispatchFallbackReason': '存在多名负责人，需手动选群',
      });
      final dispatched = TaskBotGroupDispatchProposal.fromJson({
        'id': 'p2',
        'status': 'dispatched',
        'dispatchedGroupId': 'g1',
        'dispatchedGroupName': '设计群',
        'autoDispatched': true,
      });
      final cancelled = TaskBotGroupDispatchProposal.fromJson({
        'id': 'p3',
        'status': 'cancelled',
      });

      var opened = '';
      await tester.pumpWidget(
        _wrap(
          Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TaskBotGroupDispatchCapsule(proposal: pending),
              TaskBotGroupDispatchCapsule(
                proposal: dispatched,
                onOpenGroup: (id) => opened = id,
              ),
              TaskBotGroupDispatchCapsule(proposal: cancelled),
            ],
          ),
          disableAnimations: true,
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('存在多名负责人，需手动选群'), findsOneWidget);
      expect(find.text('待转发：研发群（点击选群）'), findsOneWidget);
      expect(find.text('已自动投放至 设计群'), findsOneWidget);
      expect(find.text('已取消转发'), findsOneWidget);

      await tester.tap(find.text('前往 ↗'));
      expect(opened, 'g1');
    });
  });
}
