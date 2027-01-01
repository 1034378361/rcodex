/// Round 8/10（Wave 3C）独立单元测试：
/// - `SkillInstallQueueStore` 最大并发 2、去重、历史上限 32 与失败常驻；
/// - `partitionPinnedActionResponse` 严格分流 succeeded / skipped；
/// - `buildUsageDimensionRows` 五维纯投影（零造假）；
/// - `TargetScheduleStatusStrip` Widget 渲染（rcodexDesktopTheme + disableAnimations: true）。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/views/automation/target_schedules_panel.dart';
import 'package:rcodex_desktop/views/skills/skill_install_queue_store.dart';
import 'package:rcodex_desktop/views/usage/usage_analytics_models.dart';
import 'package:rcodex_desktop/views/usage/usage_dimensions_tabs.dart';
import 'package:rcodex_protocol/models/memory_hygiene.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  group('SkillInstallQueueStore', () {
    test('enforces maxConcurrency=2 and deduplicates active tasks', () async {
      final completers = <String, Completer<void>>{};
      var maxActiveObserved = 0;
      late SkillInstallQueueStore store;
      store = SkillInstallQueueStore(
        maxConcurrency: 2,
        maxHistory: 32,
        autoHideDelay: const Duration(seconds: 60),
        runner: (task) {
          if (store.activeCount > maxActiveObserved) {
            maxActiveObserved = store.activeCount;
          }
          final c = Completer<void>();
          completers[task.id] = c;
          return c.future;
        },
      );

      expect(store.enqueue('a', '技能A'), isTrue);
      expect(store.enqueue('a', '技能A重复'), isFalse);
      expect(store.enqueue('b', '技能B'), isTrue);
      expect(store.enqueue('c', '技能C'), isTrue);

      expect(store.activeCount, 2);
      expect(maxActiveObserved, 2);
      expect(store.pendingCount, 3);

      completers['a']!.complete();
      await Future<void>.delayed(Duration.zero);
      expect(store.completedCount, 1);
      expect(store.activeCount, 2);

      completers['b']!.complete();
      completers['c']!.complete();
      await Future<void>.delayed(Duration.zero);
      expect(store.completedCount, 3);
      store.dispose();
    });

    test('keeps failure sticky and allows retry', () async {
      var shouldFail = true;
      final store = SkillInstallQueueStore(
        maxConcurrency: 2,
        autoHideDelay: const Duration(milliseconds: 20),
        runner: (_) async {
          if (shouldFail) throw Exception('network error');
        },
      );
      store.enqueue('x', '失败技能');
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(store.hasFailure, isTrue);
      expect(store.visible, isTrue);

      shouldFail = false;
      store.retry('x');
      await Future<void>.delayed(Duration.zero);
      expect(store.hasFailure, isFalse);
      expect(store.completedCount, 1);
      store.dispose();
    });
  });

  group('Memory hygiene partitionPinnedActionResponse', () {
    test('separates succeeded and skipped items strictly', () {
      final parsed = MemoryBatchPinnedActionResultModel.fromJson({
        'succeeded': [
          {'id': 'mem_1'},
        ],
        'skipped': [
          {'id': 'mem_2', 'code': 'version_conflict'},
          {'id': 'mem_3', 'code': 'guard_rejected'},
        ],
      });
      final split = partitionPinnedActionResponse(parsed);
      expect(split.succeeded, ['mem_1']);
      expect(split.skipped.map((e) => e.id).toList(), ['mem_2', 'mem_3']);
      expect(split.skipped.first.code, 'version_conflict');
    });

    test('parses real Gateway local-to-ov preview and job payloads', () {
      final preview = LocalToOvSyncPreviewModel.fromJson({
        'eligibleCount': 12,
        'alreadySyncedCount': 7,
        'pendingCount': 5,
        'activeJob': {
          'id': 'job_1',
          'status': 'failed',
          'total': 5,
          'synced': 3,
          'skipped': 1,
          'failed': 1,
          'failedItems': [
            {
              'uri': 'viking://resources/a.md',
              'title': '条目A',
              'error': '投放失败',
            },
          ],
        },
      });
      expect(preview.totalCount, 12);
      expect(preview.skippedCount, 7);
      expect(preview.pendingCount, 5);
      expect(preview.activeJob, isNotNull);
      expect(preview.activeJob!.isRunning, isFalse);
      expect(preview.activeJob!.succeeded, 3);
      expect(preview.activeJob!.skipped, 1);
      expect(preview.activeJob!.failed, 1);
      expect(preview.activeJob!.failedIds, ['viking://resources/a.md']);
    });
  });

  group('Usage 5-dimension pure projection', () {
    test('projects all 5 real dimensions without fake fallback rows', () {
      const model = UsageAnalyticsModel(
        period: '7d',
        modelRankings: [
          UsageRankingRow(
            id: 'm1',
            label: 'Claude',
            rawTokens: 300,
            effectiveTokens: 200,
            count: 2,
          ),
          UsageRankingRow(
            id: 'm2',
            label: 'GPT',
            rawTokens: 100,
            effectiveTokens: 80,
            count: 1,
          ),
        ],
        contextPressure: [
          UsageContextPressureRow(
            sessionId: 's1',
            title: '重构会话',
            modelLabel: 'Claude',
            totalTokens: 70000,
            modelContextWindow: 100000,
            usedPercent: 70.0,
          ),
        ],
      );

      final models = buildUsageDimensionRows(model, UsageDimensionTab.models);
      expect(models.length, 2);
      expect(models.first.sharePercent, closeTo(75.0, 0.01));

      final pressure = buildUsageDimensionRows(model, UsageDimensionTab.pressure);
      expect(pressure.length, 1);
      expect(pressure.first.primaryMetric, '70.0%');

      expect(buildUsageDimensionRows(model, UsageDimensionTab.providers), isEmpty);
      expect(buildUsageDimensionRows(model, UsageDimensionTab.sessions), isEmpty);
      expect(buildUsageDimensionRows(model, UsageDimensionTab.workspaces), isEmpty);
    });
  });

  group('TargetScheduleStatusStrip widget test', () {
    testWidgets('renders compact strip when activeCount > 0', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.light),
          home: const MediaQuery(
            data: MediaQueryData(disableAnimations: true),
            child: Scaffold(
              body: TargetScheduleStatusStrip(activeCount: 2),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('已配置 2 个定时任务'), findsOneWidget);
    });
  });
}
