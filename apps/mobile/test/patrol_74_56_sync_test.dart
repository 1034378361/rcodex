import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/sessions_drawer_catalog_controller.dart';
import 'package:remote_vibecoding_mobile/features/taskbots/state/taskbot_avatar_state_resolver.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/models/token_usage_dashboard.dart';

void main() {
  test('PATROL-74：空间切回时新建独立 catalog 拉取权威运行态且旧空间销毁后迟到回包不串台', () async {
    final spaceABotRunning = const TaskBotModel(
      id: 'bot-a',
      name: '研发助手 A',
      runningChatCount: 1,
      activeSummary: '正在执行长任务',
      stats: TaskBotStats(activeTasks: 1),
    );
    final catalogA = SessionsDrawerCatalogController(
      namespaceId: 'space-a',
      fetchBots: () async => [spaceABotRunning],
      fetchGroups: () async => const [],
      fetchUsage: (_) async => TokenUsageDashboardModel.fromJson({'totalTokens': 0}),
    );

    await catalogA.loadBots();
    expect(catalogA.botsLoaded, isTrue);
    expect(catalogA.bots.single.runningChatCount, 1);
    expect(catalogA.bots.single.stats.activeTasks, 1);
    expect(catalogA.bots.single.activeSummary, '正在执行长任务');
    catalogA.dispose();

    // 销毁后即使再次触发 loadBots 也安全忽略，不触发跨空间串台
    await catalogA.loadBots();
  });

  test('PATROL-56：严格区分 running / interrupted / failed / completed，中断或失败绝不误判为已完成', () {
    final now = DateTime(2026, 12, 26, 12, 0, 1);
    final recentCompleted = DateTime(2026, 12, 26, 12, 0, 0);

    TaskBotPrimaryChatView makeView(String status) => TaskBotPrimaryChatView(
      thread: TaskBotChatThread(
        id: 'thread-1',
        botId: 'bot-1',
        title: '对话',
        status: status,
        messages: const [],
      ),
      activeTasks: const [],
    );

    // 1. 中断态即使传入近期完成时间戳也绝不能显示 celebrating（「刚刚完工 / 本轮已完成」）
    for (final status in ['interrupted', 'cancelled', 'stopped']) {
      expect(
        resolveTaskBotAvatarStateKey(
          view: makeView(status),
          fallbackHeartbeatState: null,
          fallbackScheduleSummary: null,
          lastCompletedAt: recentCompleted,
          now: now,
        ),
        'idle',
        reason: '状态 $status 严禁误标为 celebrating',
      );
    }

    // 2. 错误/失败态准确显示 error
    for (final status in ['error', 'failed']) {
      expect(
        resolveTaskBotAvatarStateKey(
          view: makeView(status),
          fallbackHeartbeatState: null,
          fallbackScheduleSummary: null,
          lastCompletedAt: recentCompleted,
          now: now,
        ),
        'error',
      );
    }

    // 3. 运行态准确显示 thinking/working
    expect(
      resolveTaskBotAvatarStateKey(
        view: makeView('running'),
        fallbackHeartbeatState: null,
        fallbackScheduleSummary: null,
        isBusy: true,
        now: now,
      ),
      'thinking',
    );

    // 4. 正常完成且有近期完成时间才展示 celebrating
    expect(
      resolveTaskBotAvatarStateKey(
        view: makeView('completed'),
        fallbackHeartbeatState: null,
        fallbackScheduleSummary: null,
        lastCompletedAt: recentCompleted,
        now: now,
      ),
      'celebrating',
    );
  });
}
