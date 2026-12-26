import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/models/taskbot_process.dart';
import 'package:remote_vibecoding_mobile/theme/app_motion.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_chat_cards.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_live_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_process_view.dart';

void main() {
  const bot = TaskBotModel(id: 'bot-1', name: '前端助手');

  tearDown(() {
    AppText.setLocalePreset(AppLocalePreset.system);
    AppMotion.styleNotifier.value = AppMotionStylePreset.vivid;
  });

  test('TaskBotProcessSummary Top-2 动作去重归纳与纯文本回退', () {
    final mixed = TaskBotProcessSummary.fromItems(const [
      TaskBotProcessItem('t1', 'text', '先检查构建配置', 'commentary'),
      TaskBotProcessItem('s1', 'file', '读取 pubspec.yaml', 'completed'),
      TaskBotProcessItem('s2', 'command', 'flutter analyze', 'completed'),
      TaskBotProcessItem('s3', 'tool', '检索符号', 'failed'),
      TaskBotProcessItem('s4', 'file', '更新视图', 'completed'),
    ]);
    expect(mixed.kinds, ['file', 'command']);
    expect(mixed.stepCount, 5);
    expect(mixed.hasError, isTrue);

    AppText.setLocalePreset(AppLocalePreset.zh);
    expect(
      mixed.buildHeaderTitle(elapsed: const Duration(seconds: 14)),
      '处理文件、执行命令 · 5 步 · 14s',
    );

    AppText.setLocalePreset(AppLocalePreset.en);
    expect(
      mixed.buildHeaderTitle(elapsed: const Duration(seconds: 75)),
      'Edit files, Run commands · 5 steps · 1m15s',
    );

    final textOnly = TaskBotProcessSummary.fromItems(const [
      TaskBotProcessItem('t1', 'text', '正在整理思路', 'commentary'),
    ]);
    expect(textOnly.kinds, ['text']);
    expect(textOnly.hasError, isFalse);
    AppText.setLocalePreset(AppLocalePreset.zh);
    expect(textOnly.buildHeaderTitle(), '阶段播报 · 1 步');
    AppText.setLocalePreset(AppLocalePreset.en);
    expect(textOnly.buildHeaderTitle(), 'Progress notes · 1 step');
  });

  testWidgets('归档首载展示 44dp 骨架，空结果自动消失，失败可原位重试恢复', (tester) async {
    final firstLoad = Completer<Map<String, dynamic>>();
    final turnEmpty = TaskBotProcess('turn-skeleton-empty', (id, after) {
      return firstLoad.future;
    });
    addTearDown(turnEmpty.dispose);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: TaskBotProcessView(turn: turnEmpty, bot: bot),
        ),
      ),
    );
    await tester.pump();

    final skeleton = find.byKey(
      const ValueKey('taskbot-process-skeleton-turn-skeleton-empty'),
    );
    expect(skeleton, findsOneWidget);
    expect(tester.getSize(skeleton).height, 44);
    expect(find.textContaining('0 步'), findsNothing);

    firstLoad.complete({
      'turnId': 'turn-skeleton-empty',
      'nextCursor': 0,
      'hasMore': false,
      'events': <Map<String, dynamic>>[],
    });
    await tester.pumpAndSettle();
    expect(skeleton, findsNothing);
    expect(
      find.byKey(const ValueKey('taskbot-process-toggle-turn-skeleton-empty')),
      findsNothing,
    );

    // 失败场景：显示执行过程加载失败 + 重试，点击后成功拉出步骤
    var shouldFail = true;
    final turnFail = TaskBotProcess('turn-retry', (id, after) async {
      if (shouldFail) throw StateError('network error');
      return {
        'turnId': id,
        'nextCursor': 1,
        'hasMore': false,
        'events': [
          {
            'seq': 1,
            'kind': 'file',
            'itemId': 'f1',
            'title': '读取配置.json',
            'status': 'completed',
          },
        ],
      };
    });
    addTearDown(turnFail.dispose);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: Scaffold(
          body: TaskBotProcessView(turn: turnFail, bot: bot),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('执行过程加载失败'), findsOneWidget);
    expect(find.text('重试'), findsOneWidget);

    shouldFail = false;
    await tester.tap(find.text('重试'));
    await tester.pumpAndSettle();

    expect(find.text('执行过程加载失败'), findsNothing);
    expect(find.text('处理文件 · 1 步'), findsOneWidget);
  });

  testWidgets('实时卡片单一主标题栏、热区隔离、含失败微胶囊与局部计时', (tester) async {
    final events = <Map<String, dynamic>>[
      {
        'seq': 1,
        'kind': 'text',
        'itemId': 'p1',
        'text': '我先检查脚本并跑一组测试。',
        'phase': 'commentary',
        'op': 'replace',
      },
      {
        'seq': 2,
        'kind': 'command',
        'itemId': 'c1',
        'title': 'flutter test',
        'status': 'failed',
      },
      {
        'seq': 3,
        'kind': 'file',
        'itemId': 'f1',
        'title': 'taskbot_process_view.dart',
        'status': 'running',
      },
    ];
    final turn = TaskBotProcess('turn-live-card', (id, after) async {
      return {
        'turnId': id,
        'nextCursor': events.length,
        'hasMore': false,
        'events': events.skip(after).toList(),
      };
    });
    addTearDown(turn.dispose);
    await turn.refreshLive();

    var detailsTapped = 0;
    final fixedNow = DateTime(2026, 12, 16, 10, 0, 14);
    final startedAt = DateTime(2026, 12, 16, 10, 0, 0);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: SingleChildScrollView(
            child: TaskBotLiveActivityCard(
              bot: bot,
              activity: const TaskBotLiveActivity(
                kind: 'task',
                status: 'running',
                label: '执行中',
                processTurnId: 'turn-live-card',
              ),
              process: turn,
              startedAt: startedAt,
              nowProvider: () => fixedNow,
              onDetails: () => detailsTapped += 1,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 仅存在单一主标题栏，无双层叠加；「含失败」融入标题流不再使用胶囊贴片
    expect(find.byType(TaskBotProcessHeader), findsOneWidget);
    expect(find.text('执行命令、处理文件 · 3 步 · 含失败 · 14s'), findsOneWidget);
    expect(find.text('我先检查脚本并跑一组测试。'), findsOneWidget);
    expect(find.text('flutter test'), findsOneWidget);
    expect(find.text('命令'), findsOneWidget);
    expect(find.text('执行失败'), findsOneWidget);
    expect(find.text('taskbot_process_view.dart'), findsOneWidget);

    // 点右侧详情按钮只打开详情，不折叠流水
    await tester.tap(find.byKey(const ValueKey('taskbot-live-details')));
    await tester.pumpAndSettle();
    expect(detailsTapped, 1);
    expect(find.text('flutter test'), findsOneWidget);

    // 点左侧主标题折叠流水，不触发详情
    await tester.tap(
      find.byKey(const ValueKey('taskbot-process-toggle-turn-live-card')),
    );
    await tester.pumpAndSettle();
    expect(detailsTapped, 1);
    expect(find.text('flutter test'), findsNothing);
  });

  testWidgets('Live Sheet 内部去重：showHeader 为 false，无折叠头直接展示同源流水', (
    tester,
  ) async {
    final turn = TaskBotProcess('turn-sheet', (id, after) async {
      return {
        'turnId': id,
        'nextCursor': 2,
        'hasMore': false,
        'events': [
          {
            'seq': 1,
            'kind': 'text',
            'itemId': 't1',
            'text': 'Sheet 播报阶段说明',
            'phase': 'commentary',
            'op': 'replace',
          },
          {
            'seq': 2,
            'kind': 'tool',
            'itemId': 's1',
            'title': '校验交付清单',
            'status': 'running',
          },
        ],
      };
    });
    addTearDown(turn.dispose);
    await turn.refreshLive();

    final snapshot = ValueNotifier(
      TaskBotLiveSheetSnapshot(
        bot: bot,
        activity: const TaskBotLiveActivity(
          kind: 'task',
          status: 'running',
          label: '正在处理',
          taskTitle: '整理发布清单',
          processTurnId: 'turn-sheet',
        ),
        process: turn,
        startedAt: DateTime.now(),
      ),
    );
    addTearDown(snapshot.dispose);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Builder(
            builder: (ctx) => FilledButton(
              onPressed: () => showTaskBotLiveSheet(
                ctx,
                snapshotListenable: snapshot,
                onCancelTask: (_) async {},
              ),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    final sheet = find.byKey(const ValueKey('taskbot-live-sheet'));
    expect(sheet, findsOneWidget);
    expect(
      find.descendant(of: sheet, matching: find.byType(TaskBotProcessHeader)),
      findsNothing,
    );
    expect(
      find.descendant(of: sheet, matching: find.text('Sheet 播报阶段说明')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: sheet, matching: find.text('校验交付清单')),
      findsOneWidget,
    );

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('320dp 窄屏 + 1.35x 大字号 + 减弱动效下零溢出且部分失败可底部重试', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(320, 640));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    AppMotion.styleNotifier.value = AppMotionStylePreset.minimal;

    var pageCount = 0;
    final turn = TaskBotProcess('turn-partial', (id, after) async {
      pageCount += 1;
      if (pageCount == 1) {
        return {
          'turnId': id,
          'nextCursor': 1,
          'hasMore': true,
          'events': [
            {
              'seq': 1,
              'kind': 'command',
              'itemId': 'c1',
              'title': 'scripts/build_android_apk.sh --version 2.0.8 --flavor prod',
              'status': 'running',
            },
          ],
        };
      }
      if (pageCount == 2) {
        throw StateError('page 2 failed');
      }
      return {
        'turnId': id,
        'nextCursor': 2,
        'hasMore': false,
        'events': [
          {
            'seq': 2,
            'kind': 'file',
            'itemId': 'f1',
            'title': 'deploy/version/version.json',
            'status': 'completed',
          },
        ],
      };
    });
    addTearDown(turn.dispose);
    await turn.refreshLive();

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: MediaQuery(
          data: const MediaQueryData(textScaler: TextScaler.linear(1.35)),
          child: Scaffold(
            body: SingleChildScrollView(
              child: TaskBotProcessView(
                turn: turn,
                bot: bot,
                live: true,
                onDetails: () {},
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('部分步骤加载失败'), findsOneWidget);
    expect(find.textContaining('scripts/build_android_apk.sh'), findsOneWidget);
    // 1.35x 大字号放宽至最多 2 行防过度截断，同时避免无限制拉高
    expect(
      tester
          .widget<Text>(find.textContaining('scripts/build_android_apk.sh'))
          .maxLines,
      2,
    );

    await tester.tap(find.text('重试'));
    await tester.pumpAndSettle();
    expect(find.text('部分步骤加载失败'), findsNothing);
    expect(find.text('deploy/version/version.json'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  test('TaskBotProcess 解析 at/detail（兼容旧事件）、标题清洗与归档总耗时计算', () async {
    final turn = TaskBotProcess('turn-meta', (id, after) async {
      return {
        'turnId': id,
        'nextCursor': 4,
        'hasMore': false,
        'events': [
          {
            'seq': 1,
            'kind': 'tool',
            'itemId': 't1',
            'title': 'Tool "\\"rakazo\\"   search\nquery"',
            'status': 'running',
            'at': '2026-12-26T02:00:00.000Z',
            'detail': '{"q":"\\"rakazo\\""}',
          },
          {
            // 后续状态更新不带 detail 时保留原 detail，更新 at
            'seq': 2,
            'kind': 'tool',
            'itemId': 't1',
            'title': 'Tool "\\"rakazo\\"   search\nquery"',
            'status': 'completed',
            'at': '2026-12-26T02:00:18.000Z',
          },
          {
            // 旧事件缺省 at 与 detail
            'seq': 3,
            'kind': 'command',
            'itemId': 'c1',
            'title': 'flutter test',
            'status': 'failed',
          },
          {
            'seq': 4,
            'kind': 'file',
            'itemId': 'f1',
            'title': 'lib/main.dart',
            'status': 'completed',
            'at': '2026-12-26T02:01:05.000Z',
          },
        ],
      };
    });
    addTearDown(turn.dispose);
    await turn.refresh();

    final rows = turn.rows();
    expect(rows.length, 3);
    expect(rows[0].at, '2026-12-26T02:00:18.000Z');
    expect(rows[0].detail, '{"q":"\\"rakazo\\""}');
    expect(
      TaskBotProcessItem.compactDisplayTitle(rows[0].kind, rows[0].text),
      '""rakazo" search query"',
    );
    // command 类型不误剥离 Tool 前缀
    expect(
      TaskBotProcessItem.compactDisplayTitle('command', 'Tool --version'),
      'Tool --version',
    );
    expect(rows[1].at, isNull);
    expect(rows[1].detail, isNull);

    // 归档总耗时：02:00:18 -> 02:01:05 = 47s
    expect(
      TaskBotProcessItem.computeArchivedDuration(rows),
      const Duration(seconds: 47),
    );
    // 差值 < 1s 或无有效 at 返回 null
    expect(
      TaskBotProcessItem.computeArchivedDuration(const [
        TaskBotProcessItem(
          'a',
          'command',
          'ls',
          'completed',
          at: '2026-12-26T02:00:00.000Z',
        ),
        TaskBotProcessItem(
          'b',
          'command',
          'pwd',
          'completed',
          at: '2026-12-26T02:00:00.500Z',
        ),
      ]),
      isNull,
    );
    expect(
      TaskBotProcessItem.computeArchivedDuration(const [
        TaskBotProcessItem('a', 'command', 'ls', 'completed'),
      ]),
      isNull,
    );
  });

  testWidgets('单行密度、去灰勾改时间、失败行透明融合、点击原地展开详情与实时追加保活展开态', (
    tester,
  ) async {
    final longDetail = List.generate(25, (i) => 'line ${i + 1}: output').join('\n');
    final nowLocal = DateTime.now();
    final t1 = DateTime(nowLocal.year, nowLocal.month, nowLocal.day, 10, 12, 0);
    final t2 = DateTime(nowLocal.year, nowLocal.month, nowLocal.day, 10, 12, 22);
    final events = <Map<String, dynamic>>[
      {
        'seq': 1,
        'kind': 'tool',
        'itemId': 'tool-1',
        'title': 'Tool "search \\"flutter\\""',
        'status': 'completed',
        'at': t1.toIso8601String(),
        'detail': longDetail,
      },
      {
        'seq': 2,
        'kind': 'command',
        'itemId': 'cmd-fail',
        'title': 'dart test test/unit.dart',
        'status': 'failed',
        'at': t2.toIso8601String(),
        'detail': 'Exit code 1\nAssertionError: expected true',
      },
      {
        'seq': 3,
        'kind': 'file',
        'itemId': 'file-legacy',
        'title': 'README.md',
        'status': 'completed',
      },
    ];
    final turn = TaskBotProcess('turn-align', (id, after) async {
      return {
        'turnId': id,
        'nextCursor': events.length,
        'hasMore': false,
        'events': events.skip(after).toList(),
      };
    });
    addTearDown(turn.dispose);
    await turn.refresh();

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: SingleChildScrollView(
            child: TaskBotProcessView(turn: turn, bot: bot, live: false),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 归档折叠头：含失败以富文本轻柔融入且展示归档总耗时 22s
    expect(
      find.textContaining('调用工具、执行命令 · 3 步 · 含失败 · 22s'),
      findsOneWidget,
    );

    // 展开归档时间轴
    await tester.tap(
      find.byKey(const ValueKey('taskbot-process-toggle-turn-align')),
    );
    await tester.pumpAndSettle();

    // 1) tool 标题已剥离冗余 Tool 前缀并还原转义引号，常规字号严格单行
    final cleanedTitleFinder = find.text('"search "flutter""');
    expect(cleanedTitleFinder, findsOneWidget);
    expect(tester.widget<Text>(cleanedTitleFinder).maxLines, 1);

    // 2) 告别灰勾 ✓，右侧展示紧凑时间 10:12
    expect(find.byIcon(Icons.check_rounded), findsNothing);
    expect(find.text('10:12'), findsNWidgets(2));

    // 3) 失败行保留原始「命令」微标 + 下方「执行失败」副行 + 整行背景透明
    expect(find.text('命令'), findsOneWidget);
    expect(find.text('执行失败'), findsOneWidget);
    final failRowFinder = find.ancestor(
      of: find.text('dart test test/unit.dart'),
      matching: find.byType(Material),
    );
    expect(tester.widget<Material>(failRowFinder.first).color, Colors.transparent);

    // 4) 点击失败行原地展开详情（SelectableText）
    expect(find.textContaining('Exit code 1'), findsNothing);
    await tester.tap(find.text('dart test test/unit.dart'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Exit code 1'), findsOneWidget);

    // 5) 点击超 20 行 detail 的工具行，展开并启用 280dp 限高滚动容器
    await tester.tap(cleanedTitleFinder);
    await tester.pumpAndSettle();
    expect(find.textContaining('line 1: output'), findsOneWidget);
    final bounded = find.byWidgetPredicate(
      (w) => w is ConstrainedBox && w.constraints.maxHeight == 280,
    );
    expect(bounded, findsOneWidget);

    // 6) 追加新步骤后，已展开的旧步骤仍保持展开不合拢
    events.add({
      'seq': 4,
      'kind': 'file',
      'itemId': 'file-new',
      'title': 'CHANGELOG.md',
      'status': 'completed',
      'at': t2.toIso8601String(),
    });
    await turn.refresh();
    await tester.pumpAndSettle();
    expect(find.text('CHANGELOG.md'), findsOneWidget);
    expect(find.textContaining('Exit code 1'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
