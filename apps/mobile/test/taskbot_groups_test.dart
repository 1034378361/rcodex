import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:remote_vibecoding_mobile/features/taskbots/state/taskbot_tags.dart';
import 'package:remote_vibecoding_mobile/features/taskbots/ui/taskbot_catalog.dart';
import 'package:remote_vibecoding_mobile/features/taskbots/ui/taskbot_tag_editor.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _Env extends GatewayApiEnvironment {
  _Env(this.httpClient);
  @override
  final http.Client httpClient;
}

const config = AuthConfig(
  baseUrl: 'http://localhost:8787',
  username: 'test',
  token: 'test',
  connectionMode: GatewayConnectionMode.primaryOnly,
);
const bots = [
  TaskBotModel(id: '1', name: 'Alpha', tags: ['Dev', 'Ops'], pinned: true),
  TaskBotModel(
    id: '2',
    name: 'Beta',
    tags: ['dev'],
    pendingApprovalCount: 1,
    runningChatCount: 1,
  ),
  TaskBotModel(id: '3', name: 'Gamma', description: 'Test'),
];

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  test('主标签归桶、次标签筛选、简介检索和无标签兜底', () {
    final pool = taskBotTagPool(bots);
    expect(pool, ['Dev', 'Ops']);
    expect(tagBuckets(bots, pool).keys, [pinnedBucket, 'dev', '']);
    expect(tagBuckets(bots, pool).values.expand((v) => v), bots);
    expect(tagBuckets(bots, pool, filter: 'ops', query: 'alp')[pinnedBucket], [
      bots.first,
    ]);
    expect(tagBuckets(bots, pool, filter: '', query: 'test')[''], [bots.last]);
    expect(tagBuckets([bots.last], [])[''], [bots.last]);
    expect(tagBuckets(bots, pool, query: 'OPS')[pinnedBucket], [bots.first]);
  });
  test('控制字符、空白、重复、长度和数量', () {
    expect(sanitizeTaskBotTag(' A\u0000    B  '), 'A B');
    expect(taskBotTagError([], ' \u0000'), isNotNull);
    expect(taskBotTagError(['a'], ' A '), isNotNull);
    expect(taskBotTagError([], '🐱' * 16), isNull);
    expect(taskBotTagError([], '🐱' * 17), isNotNull);
    expect(taskBotTagError(['a', 'b', 'c', 'd', 'e'], 'f'), isNotNull);
  });

  final calls = <http.Request>[];
  bool empty = false, failed = false;
  setUp(() {
    calls.clear();
    empty = false;
    failed = false;
  });
  final api = GatewayApi(
    environment: _Env(
      MockClient((r) async {
        calls.add(r);
        final path = r.url.path;
        http.Response reply(Map data, [int code = 200]) => http.Response(
          jsonEncode(data),
          code,
          headers: {'content-type': 'application/json; charset=utf-8'},
        );
        if (path == '/taskbots/model-groups' && r.method == 'GET') {
          if (failed) return reply({'error': 'network_error'}, 500);
          return reply({
            'groups': [
              if (!empty)
                for (final id in ['A', 'B'])
                  {
                    'name': 'Team $id',
                    'id': id,
                    'providerConfigId': 'p',
                    'revision': id == 'A' ? 3 : 4,
                    'memberBotIds': [id == 'A' ? '1' : '2'],
                  },
            ],
          });
        }
        if (path.endsWith('/members') &&
            (jsonDecode(r.body) as Map<String, dynamic>)['allowTransfer'] !=
                true) {
          return reply({'error': 'model_group_member_already_grouped'}, 409);
        }
        if (path == '/models') {
          return reply({
            'providers': [
              {
                'provider': 'codex',
                'providerConfigId': 'p',
                'label': 'Source',
                'models': [
                  {'id': 'x', 'label': 'X'},
                ],
              },
            ],
          });
        }
        if (path.endsWith('/switch-preview')) {
          return reply({
            'valid': true,
            'summary': {
              'willUpdateCount': 1,
              'runningNowCount': 1,
              'totalMembers': 1,
            },
          });
        }
        if (path == '/taskbots') {
          return reply({
            'bots': [for (final b in bots) b.toJson()],
          });
        }
        if (path == '/taskbots/1') return reply({'bot': bots.first.toJson()});
        return reply({'ok': true});
      }),
    ),
  );
  Future<void> mount(
    WidgetTester t, {
    bool dark = false,
    double scale = 1,
    List<TaskBotModel> items = bots,
  }) async {
    await t.pumpWidget(
      MaterialApp(
        theme: dark ? ThemeData.dark() : ThemeData.light(),
        home: MediaQuery(
          data: MediaQueryData(
            textScaler: TextScaler.linear(scale),
            disableAnimations: scale > 1,
          ),
          child: Scaffold(
            body: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: CustomScrollView(
                slivers: [
                  TaskBotCatalog(
                    config: config,
                    api: api,
                    bots: items,
                    refresh: () async {},
                    open: (_) async {},
                    tile: (bot) => Text(bot.name),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    await t.pumpAndSettle();
  }

  Future<void> tap(WidgetTester t, String text) async {
    if (text == '模型分组' || text == 'Model groups') {
      await t.tap(find.byIcon(Icons.tune_rounded));
      await t.pumpAndSettle();
      text = text == '模型分组' ? '模型分组管理' : 'Manage model groups';
      await t.ensureVisible(find.text(text));
    }
    await t.tap(find.text(text).last);
    await t.pumpAndSettle();
  }

  Future<void> groupByTag(WidgetTester t) async {
    await t.tap(find.byIcon(Icons.tune_rounded));
    await t.pumpAndSettle();
    await tap(t, '按标签分组');
    await tap(t, '全部 · 3');
  }

  testWidgets('搜索栏展开和收起时首项均留 6dp，列表项间距不变', (t) async {
    await mount(t);
    final pinned = find.text('Alpha');
    expect(pinned, findsOneWidget);
    expect(find.text('置顶 · 1'), findsNothing);
    final search = find.byTooltip('搜索智能体');
    void checkGap(Finder bar) {
      expect(t.getTopLeft(pinned).dy - t.getBottomLeft(bar).dy, 6);
    }

    checkGap(search);
    await t.tap(search);
    await t.pumpAndSettle();
    final cancel = find.text('取消');
    checkGap(find.ancestor(of: cancel, matching: find.byType(Row)).first);
    await t.tap(cancel);
    await t.pumpAndSettle();
    checkGap(search);
    expect(t.getTopLeft(find.text('Beta')).dy, t.getBottomLeft(pinned).dy);
  });

  testWidgets('组合筛选独立清除、取消与底单重置', (t) async {
    await t.binding.setSurfaceSize(const Size(320, 640));
    addTearDown(() => t.binding.setSurfaceSize(null));
    await mount(t);
    final button = find.byTooltip('搜索智能体');
    final field = find.byType(TextField);
    Future<void> press(Finder target) async {
      await t.tap(target);
      await t.pumpAndSettle();
    }

    expect(t.getSize(button), const Size.square(44));
    await press(find.byIcon(Icons.tune_rounded));
    await tap(t, 'Ops · 1');
    final clearTag = find.byTooltip('清空筛选');
    expect(t.getSize(clearTag), const Size.square(44));
    final menu = find
        .ancestor(
          of: find.byIcon(Icons.tune_rounded),
          matching: find.byType(InkWell),
        )
        .first;
    expect(t.getRect(menu).right, t.getRect(clearTag).left);
    expect(t.getSize(menu).height, 44);
    await press(button);
    expect(t.testTextInput.isVisible, isTrue);
    await t.enterText(field, 'Beta');
    await t.pumpAndSettle();
    expect(find.text(' · 0'), findsOneWidget);
    await press(clearTag);
    expect(find.text('Beta'), findsNWidgets(2));
    await press(find.byTooltip('清空'));
    expect(t.testTextInput.isVisible, isTrue);
    await press(menu);
    await tap(t, '未分类 · 1');
    await t.enterText(field, 'gam');
    await t.pumpAndSettle();
    await tap(t, '取消');
    expect(field, findsNothing);
    expect(t.testTextInput.isVisible, isFalse);
    expect(find.text('未分类'), findsOneWidget);
    expect(find.text('Alpha'), findsNothing);
    await press(button);
    await t.enterText(field, 'zzz');
    await t.pumpAndSettle();
    await press(menu);
    await tap(t, '重置');
    expect(field, findsNothing);
    expect(find.text(' · 3'), findsOneWidget);
    await press(button);
    await press(button);
    expect(field, findsNothing);
  });

  testWidgets('英文暗色大字长标签保留数量和完整语义', (t) async {
    AppText.setLocalePreset(AppLocalePreset.en);
    addTearDown(() => AppText.setLocalePreset(AppLocalePreset.system));
    await t.binding.setSurfaceSize(const Size(280, 640));
    addTearDown(() => t.binding.setSurfaceSize(null));
    const long = 'International Engineering';
    await mount(
      t,
      dark: true,
      scale: 1.4,
      items: const [
        TaskBotModel(id: 'l', name: 'Long', tags: [long]),
      ],
    );
    await t.tap(find.byIcon(Icons.tune_rounded));
    await t.pumpAndSettle();
    await tap(t, '$long · 1');
    await t.tap(find.byTooltip('Search agents'));
    await t.pumpAndSettle();
    expect(find.bySemanticsLabel(RegExp(long)), findsOneWidget);
    expect(find.text(' · 1'), findsOneWidget);
    expect(find.text('Cancel'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets('旧分组缓存不覆盖新版平铺，显式切换分组持久化', (t) async {
    const suffix = 'http://localhost:8787.test.null';
    SharedPreferences.setMockInitialValues({'bots.tags.$suffix': false});
    await mount(t);
    expect(find.text('Dev · 1'), findsNothing);
    expect(find.text('Beta'), findsOneWidget);
    await groupByTag(t);
    expect(
      (await SharedPreferences.getInstance()).getBool('bots.tags.v2.$suffix'),
      false,
    );
    await t.pumpWidget(const SizedBox());
    await mount(t);
    expect(find.text('Dev · 1'), findsOneWidget);
  });

  test('小组和未分类同样参与待办、运行与组内最新动作提权', () {
    final entries = [
      const TaskBotModel(
        id: 'old',
        name: 'old',
        tags: ['big'],
        lastMessageAt: '2026-01-01',
        updatedAt: '2030-01-01',
      ),
      const TaskBotModel(id: 'idle', name: 'idle', tags: ['big']),
      const TaskBotModel(
        id: 'reply',
        name: 'reply',
        tags: ['small'],
        lastMessageAt: '2026-01-02',
      ),
      const TaskBotModel(
        id: 'latest',
        name: 'latest',
        lastMessageAt: '2025-02-01',
        lastActiveAt: '2026-01-03',
      ),
      bots.first,
    ];
    Iterable<String> groups() =>
        tagBuckets(entries, taskBotTagPool(entries)).keys;
    expect(sortTaskBotsLikeConsole(entries).map((b) => b.id), [
      '1',
      'latest',
      'reply',
      'old',
      'idle',
    ]);
    expect(groups(), [pinnedBucket, '', 'small', 'big']);
    entries[3] = const TaskBotModel(
      id: 'run',
      name: 'run',
      runningChatCount: 1,
    );
    entries[2] = const TaskBotModel(
      id: 'wait',
      name: 'wait',
      tags: ['small'],
      stats: TaskBotStats(awaitingConfirmation: 1),
    );
    expect(groups(), [pinnedBucket, 'small', '', 'big']);
    entries[3] = const TaskBotModel(
      id: 'wait',
      name: 'wait',
      pendingApprovalCount: 1,
    );
    entries[2] = const TaskBotModel(
      id: 'run',
      name: 'run',
      tags: ['small'],
      stats: TaskBotStats(runningScheduleCount: 1),
    );
    expect(groups(), [pinnedBucket, '', 'small', 'big']);
  });

  testWidgets('英文暗色窄屏与空分组入口', (t) async {
    AppText.setLocalePreset(AppLocalePreset.en);
    addTearDown(() => AppText.setLocalePreset(AppLocalePreset.system));
    await t.binding.setSurfaceSize(const Size(320, 640));
    addTearDown(() => t.binding.setSurfaceSize(null));
    await mount(t, dark: true);
    expect(find.text('Untagged · 1'), findsNothing);
    expect(find.text('Gamma'), findsOneWidget);
    await tap(t, 'Model groups');
    expect(find.text('Ungrouped · 1'), findsOneWidget);
    expect(t.takeException(), isNull);
  });
  testWidgets('拉取失败不展示伪空分组，重试恢复成员', (t) async {
    failed = true;
    await mount(t);
    await tap(t, '模型分组');
    expect(find.text('操作失败，请刷新后重试'), findsOneWidget);
    expect(find.text('未分组 · 3'), findsNothing);
    failed = false;
    await t.tap(find.byIcon(Icons.refresh));
    await t.pumpAndSettle();
    expect(find.text('未分组 · 1'), findsOneWidget);
  });
  testWidgets('折叠计数、置顶可见、恢复偏好和搜索清空', (t) async {
    await mount(t);
    await groupByTag(t);
    expect(find.text('置顶 · 1'), findsOneWidget);
    await tap(t, 'Dev · 1');
    expect(find.text('Alpha'), findsOneWidget);
    expect(find.text('Beta'), findsNothing);
    expect(find.text('待处理 1 · 运行中 1'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
    await mount(t);
    expect(find.text('Beta'), findsNothing);
    await t.tap(find.byTooltip('搜索智能体'));
    await t.pump();
    await t.enterText(find.byType(TextField), 'zzz');
    await t.pumpAndSettle();
    await tap(t, '清除筛选');
    expect(find.text('Gamma'), findsOneWidget);
    await t.tap(find.byIcon(Icons.tune_rounded));
    await t.pumpAndSettle();
    await tap(t, '平铺');
    await tap(t, '全部 · 3');
    await t.pumpAndSettle();
    expect(find.text('Beta'), findsOneWidget);
  });
  testWidgets('置顶仅出现一次，次标签筛选临时展开，清除后恢复折叠', (t) async {
    await mount(t);
    await groupByTag(t);
    expect(find.text('Alpha'), findsOneWidget);
    await tap(t, '置顶 · 1');
    expect(find.text('Alpha'), findsNothing);
    await t.tap(find.byIcon(Icons.tune_rounded));
    await t.pumpAndSettle();
    await tap(t, 'Ops · 1');
    expect(find.text('Alpha'), findsOneWidget);
    expect(find.text('Dev · 1'), findsNothing);
    await t.tap(find.byTooltip('清空筛选'));
    await t.pumpAndSettle();
    expect(find.text('Alpha'), findsNothing);
    expect(find.text('Beta'), findsOneWidget);
  });
  testWidgets('选择标签并调整主标签', (t) async {
    await mount(t);
    final result = editBotTags(t.element(find.text('Alpha')), ['Ops'], null);
    await t.pumpAndSettle();
    await tap(t, '研发');
    await t.tap(find.byIcon(Icons.star_outline_rounded));
    await t.pumpAndSettle();
    await tap(t, '完成');
    expect(await result, ['研发', 'Ops']);
  });
  testWidgets('空分组保留所有未分组成员', (t) async {
    empty = true;
    await mount(t);
    await tap(t, '模型分组');
    expect(find.text('未分组 · 3'), findsOneWidget);
    expect(find.text('新建分组'), findsWidgets);
  });
  for (final accept in [false, true]) {
    testWidgets('跨组迁移只在确认后授权 $accept', (t) async {
      await mount(t);
      await tap(t, '模型分组');
      await t.tap(find.byIcon(Icons.more_horiz).first);
      await t.pumpAndSettle();
      await tap(t, '管理成员');
      await tap(t, 'Beta');
      await tap(t, '保存');
      expect(find.text('Beta · Team B → Team A'), findsOneWidget);
      await tap(t, accept ? '确认迁移' : '取消');
      final writes = calls
          .where((r) => r.url.path.endsWith('/members'))
          .map((r) => (jsonDecode(r.body) as Map<String, dynamic>))
          .toList();
      expect(writes.length, accept ? 2 : 1);
      expect(writes.first.containsKey('allowTransfer'), isFalse);
      if (accept) {
        expect(writes.last['expectedSourceRevisions'], {'B': 4});
        expect(writes.last['expectedRevision'], 3);
      }
    });
    testWidgets('换模型先预览再确认 $accept', (t) async {
      await mount(t);
      await tap(t, '模型分组');
      await t.tap(find.byIcon(Icons.more_horiz).first);
      await t.pumpAndSettle();
      await tap(t, '切换模型');
      await tap(t, 'Source');
      await tap(t, 'X');
      expect(find.textContaining('将更新 1 / 1'), findsOneWidget);
      expect(calls.last.url.path, endsWith('/switch-preview'));
      await tap(t, accept ? '确认切换' : '取消');
      final switches = calls.where((r) => r.url.path.endsWith('/switch'));
      expect(switches.length, accept ? 1 : 0);
      if (accept) {
        expect(jsonDecode(switches.single.body), {
          'providerConfigId': 'p',
          'model': 'x',
          'expectedRevision': 3,
        });
      }
    });
  }
  test('标签清空与模型分组增删改契约', () async {
    await api.updateTaskBotSettings(config, '1', {'tags': null});
    expect(calls.last.method, 'PATCH');
    expect(jsonDecode(calls.last.body), {'tags': null});
    final g = (await api.fetchTaskBotModelGroups(config)).first;
    await api.saveTaskBotModelGroup(
      config,
      null,
      'New',
      '',
      target: {'providerConfigId': 'p'},
    );
    expect(calls.last.method, 'POST');
    await api.saveTaskBotModelGroup(config, g, 'Edit', '');
    expect(calls.last.method, 'PATCH');
    expect(
      (jsonDecode(calls.last.body) as Map<String, dynamic>)['expectedRevision'],
      3,
    );
    await api.deleteTaskBotModelGroup(config, g);
    expect(calls.last.method, 'DELETE');
  });
}
