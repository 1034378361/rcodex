import 'dart:async';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/input_receipts.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_conversation.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/ui/botgroup_pause_status_bar.dart';
import 'package:remote_vibecoding_mobile/features/side_chat/transport.dart';
import 'package:remote_vibecoding_mobile/features/task_board/board.dart';
import 'package:remote_vibecoding_mobile/features/task_board/board_view.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';

class Net extends MobileTransport {
  Net()
    : super(
        const AuthConfig(
          baseUrl: 'https://example.test',
          username: 'u',
          token: 't',
        ),
        const GatewayApi(),
      );
  final eventsController = StreamController<Data>();
  String? cursor;
  @override
  Stream<Data> events(
    String path,
    Map<String, String> query,
    Future<void> cancel,
  ) {
    cursor = query['afterSeq'];
    return eventsController.stream;
  }

  final writes = <(String, Data)>[];
  int revision = 0, reads = 0, size = 1;
  final gate = Completer<Data>();
  bool conflict = false, partial = false;
  @override
  Future<Data> json(
    String path, {
    Map<String, String> query = const {},
    String method = 'GET',
    Data? body,
  }) async {
    if (method == 'POST') {
      writes.add((path, body!));
      if (conflict) {
        revision++;
        throw MobileHttpError(409);
      }
      if (partial) {
        final ids = body['taskIds'] as List;
        return {
          'ok': true,
          'groupId': path.split('/')[2],
          'settled': [
            {'taskId': ids.first},
          ],
          'skipped': [
            for (final id in ids.skip(1)) {'taskId': id},
          ],
        };
      }
      return gate.future;
    }
    if (path.endsWith('task-board')) {
      reads++;
      return {
        'ok': true,
        'tasks': [],
        'summary': {'attentionCount': 1},
        'groups': [
          for (final id in ['a', 'b', 'c']) {'groupId': id, 'name': id},
        ],
      };
    }
    final group = path.split('/')[2];
    return {
      'ok': true,
      'groupId': group,
      'tasks': [
        for (int i = 0; i < size; i++)
          {
            'taskId': '$group$i',
            'revision': revision,
            'status': 'interrupted_by_restart',
            'rootSeq': i + 1,
            'canManualSettle': true,
          },
        {
          'taskId': 'protected',
          'revision': 1,
          'rootSeq': 123,
          'status': 'interrupted_by_restart',
          'canManualSettle': false,
        },
        {
          'taskId': 'running',
          'revision': 1,
          'rootSeq': 321,
          'status': 'running',
          'canManualSettle': true,
        },
      ],
    };
  }
}

Data pause(String reason, {String id = 'p', bool can = true}) => {
  'reason': reason,
  'canContinue': can,
  'id': id,
  'taskRootSeq': 7,
};
BotGroupConversation chat(String reason, {bool can = true}) =>
    BotGroupConversation(
      BotGroupModel(
        id: 'a',
        name: 'A',
        stats: BotGroupStatsModel.fromJson({
          'pauseState': pause(reason, can: can),
        }),
      ),
      () => true,
    );
Future<void> mount(
  WidgetTester t,
  BotGroupConversation c,
  Net net, {
  bool compact = false,
  ThemeData? theme,
  VoidCallback? mention,
}) async {
  await t.pumpWidget(
    MaterialApp(
      theme: theme ?? (compact ? ThemeData.dark() : ThemeData.light()),
      home: Scaffold(
        body: MediaQuery(
          data: MediaQueryData(
            size: const Size(320, 640),
            viewInsets: EdgeInsets.only(bottom: compact ? 200 : 0),
          ),
          child: Align(
            alignment: Alignment.topCenter,
            child: SizedBox(
              width: 320,
              child: StatefulBuilder(
                builder: (context, update) {
                  final p = c.visiblePause(live: false, pending: false);
                  if (p == null) return const SizedBox.shrink();
                  return BotGroupPauseStatusBar(
                    chat: c,
                    pause: p,
                    net: net,
                    update: update,
                    sync: () async {},
                    mention: mention ?? () {},
                  );
                },
              ),
            ),
          ),
        ),
      ),
    ),
  );
  await t.pump();
}

void main() {
  testWidgets('暖炭停摆条常规与紧凑报错均为实底且文字对比度达标', (t) async {
    final c = chat('interrupted_recovery');
    final theme = AppThemeFactory.warmCharcoal();
    final ratios = <double>[], alphas = <double>[];
    for (final compact in [false, true]) {
      if (compact) c.failedId = 'p';
      await mount(t, c, Net(), compact: compact, theme: theme);
      final bar = find.byType(BotGroupPauseStatusBar);
      final tokens = t.element(bar).appThemeTokens;
      final box = t.widget<DecoratedBox>(
        find.descendant(of: bar, matching: find.byType(DecoratedBox)).first,
      );
      final background = (box.decoration as BoxDecoration).color!;
      final title = t.widget<Text>(
        find.descendant(of: bar, matching: find.byType(Text)).first,
      );
      final ink = title.style!.color!;
      expect(ink, compact ? tokens.dangerText : tokens.warningText);
      final luminances = [ink.computeLuminance(), background.computeLuminance()]
        ..sort();
      ratios.add((luminances.last + .05) / (luminances.first + .05));
      alphas.add(background.a);
    }
    expect(
      ratios,
      everyElement(greaterThanOrEqualTo(4.5)),
      reason: '背景不透明度 $alphas',
    );
    expect(alphas, everyElement(1.0));
  });

  test('重连传游标，只响应本群事件及显式清除', () async {
    final n = Net(), c = chat('hop_limit');
    final receipts = InputReceipts(
      n,
      'a',
      onPause: c.applyPause,
      afterSeq: () => 12,
    );
    final listening = receipts.listen();
    expect(n.cursor, '12');
    void send(String group, Object? value) => n.eventsController.add({
      'groupId': group,
      'type': 'pause_updated',
      'payload': {'pauseState': value},
    });
    send('b', null);
    send('a', pause('awaiting_confirmation', id: 'second'));
    await Future<void>.delayed(Duration.zero);
    expect(c.pauseVersion, 1);
    expect(c.group.stats.pauseState?.id, 'second');
    send('a', null);
    await Future<void>.delayed(Duration.zero);
    expect(c.group.stats.pauseState, isNull);
    receipts.dispose();
    send('a', pause('hop_limit'));
    await listening;
    await n.eventsController.close();
    expect(c.group.stats.pauseState, isNull);
  });
  testWidgets('跨群底单默认最多50，允许取消及重选', (t) async {
    final n = Net()..size = 20;
    await t.pumpWidget(
      MaterialApp(theme: ThemeData.dark(), home: BoardView(n)),
    );
    await t.pumpAndSettle();
    await t.tap(find.text('一键清理'));
    await t.pumpAndSettle();
    expect(find.text('确认清理（50）'), findsOneWidget);
    await t.tap(find.text('已选 50 / 60 条'));
    await t.pumpAndSettle();
    expect(find.text('确认清理（0）'), findsOneWidget);
    await t.tap(find.text('已选 0 / 60 条'));
    await t.pumpAndSettle();
    expect(find.text('确认清理（50）'), findsOneWidget);
    expect(n.writes, isEmpty);
  });
  testWidgets('清理提交互斥，成功刷新看板和角标', (t) async {
    final n = Net();
    final before = InterruptedTasks.changed.value;
    await t.pumpWidget(
      MaterialApp(
        home: Scaffold(body: BoardView(n, group: 'a')),
      ),
    );
    await t.pumpAndSettle();
    await t.tap(find.text('一键清理'));
    await t.pumpAndSettle();
    await t.tap(find.text('确认清理（1）'));
    await t.tap(find.text('确认清理（1）'));
    await t.pump();
    await t.binding.handlePopRoute();
    await t.pump();
    expect(find.text('正在清理…'), findsOneWidget);
    expect(n.writes.length, 1);
    n.size = 0;
    n.gate.complete({
      'ok': true,
      'groupId': 'a',
      'settled': [
        {'taskId': 'a0'},
      ],
      'skipped': [],
    });
    await t.pumpAndSettle();
    expect(n.reads, 2);
    expect(InterruptedTasks.changed.value, before + 1);
    expect(find.text('一键清理'), findsNothing);
    expect(find.text('已清理 1 条历史中断任务'), findsOneWidget);
    AppToast.dismiss();
    await t.pumpAndSettle();
  });
  test('快照往返、三级互斥、同 ID 收起与新事件优先', () {
    final c = chat('interrupted_recovery');
    final old = c.group;
    expect(BotGroupStatsModel.fromJson(old.stats.toJson()).pauseState?.id, 'p');
    expect(c.visiblePause(live: true, pending: false), isNull);
    expect(c.visiblePause(live: false, pending: true), isNull);
    c.group = old.copyWithStats(old.stats.copyWith(pendingAskCount: 1));
    expect(c.visiblePause(live: false, pending: false), isNull);
    c.group = old;
    c.dismissedPauseId = 'p';
    expect(c.visiblePause(live: false, pending: false), isNull);
    c.applyPause(pause('hop_limit', id: 'new'));
    c.applyTimeline(old, 0);
    expect(c.visiblePause(live: false, pending: false)?.id, 'new');
    c.applyPause(null);
    expect(c.group.stats.pauseState, isNull);
  });
  for (final e in {
    'interrupted_recovery': '服务重连后任务已暂停',
    'hop_limit': '本轮自动协作已达',
    'pingpong_limit': '成员来回讨论',
    'all_passed': '当前暂无成员',
    'awaiting_confirmation': '方案已就绪',
  }.entries) {
    testWidgets('停摆文案 ${e.key}', (t) async {
      await mount(t, chat(e.key), Net());
      expect(find.textContaining(e.value), findsOneWidget);
      expect(
        find.text(
          e.key == 'all_passed'
              ? '@指定成员'
              : e.key == 'awaiting_confirmation'
              ? '确认并继续'
              : '继续推进',
        ),
        findsOneWidget,
      );
      expect(t.getSize(find.byType(BotGroupPauseStatusBar)).width, 320);
      await t.tap(find.byTooltip('暂不处理'));
      await t.pump();
      expect(find.byType(BotGroupPauseStatusBar), findsNothing);
    });
  }
  testWidgets('不可继续时仅触发指定成员，键盘态不超过48', (t) async {
    final n = Net();
    int calls = 0;
    await mount(
      t,
      chat('hop_limit', can: false),
      n,
      compact: true,
      mention: () => calls++,
    );
    expect(
      t.getSize(find.byType(BotGroupPauseStatusBar)).height,
      lessThanOrEqualTo(48),
    );
    await t.tap(find.text('@指定成员'));
    expect(calls, 1);
    expect(n.writes, isEmpty);
  });
  testWidgets('双击仅发一次并识别其他端已恢复', (t) async {
    final n = Net();
    await mount(t, chat('interrupted_recovery'), n);
    await t.tap(find.text('继续推进'));
    await t.tap(find.text('继续推进'));
    await t.pump();
    expect(find.text('正在恢复…'), findsOneWidget);
    expect(n.writes.single.$1, '/botgroups/a/resume');
    expect(n.writes.single.$2, {'pauseId': 'p', 'taskRootSeq': 7});
    n.gate.complete({'ok': true, 'alreadyResumed': true});
    await t.pumpAndSettle();
    expect(find.byType(BotGroupPauseStatusBar), findsNothing);
    expect(find.text('协作已在推进中'), findsOneWidget);
    AppToast.dismiss();
    await t.pumpAndSettle();
  });
  testWidgets('恢复失败可内联重试', (t) async {
    final n = Net();
    await mount(t, chat('awaiting_confirmation'), n);
    await t.tap(find.text('确认并继续'));
    n.gate.completeError(MobileHttpError(503));
    await t.pumpAndSettle();
    await t.tap(find.text('重试'));
    await t.pumpAndSettle();
    expect(n.writes.length, 2);
  });
  test('跨群选中上限、版本校验和部分跳过', () async {
    final n = Net()
      ..size = 20
      ..partial = true;
    final b = Board(n);
    addTearDown(b.dispose);
    await b.load();
    final state = b.interrupted;
    await state.pending;
    expect(state.items.length, 60);
    expect(state.protected, 3);
    final keys = state.items.map((i) => i.key);
    await expectLater(state.settle(keys.take(51).toSet()), throwsStateError);
    expect(n.writes, isEmpty);
    final result = await state.settle(keys.take(50).toSet());
    expect(result.settled, 3);
    expect(result.conflicts, 47);
    expect(n.writes.length, 3);
    for (final (path, body) in n.writes) {
      expect(path, endsWith('/tasks/settle-interrupted'));
      expect(body['mode'], 'selected');
      expect(body['expectedRevisions'], {
        for (final id in body['taskIds']) id: 0,
      });
      expect(body['taskIds'], isNot(contains('protected')));
    }
  });
  testWidgets('待关注横幅与冲突自动刷新、剔除变更任务', (t) async {
    final n = Net()..conflict = true;
    await t.binding.setSurfaceSize(const Size(320, 640));
    addTearDown(() => t.binding.setSurfaceSize(null));
    await t.pumpWidget(
      MaterialApp(
        home: Scaffold(body: BoardView(n, group: 'a')),
      ),
    );
    await t.pumpAndSettle();
    expect(find.text('1 条历史重启中断任务可清理'), findsOneWidget);
    await t.tap(find.text('进行中'));
    await t.pumpAndSettle();
    expect(find.text('一键清理'), findsNothing);
    await t.tap(find.text('待关注'));
    await t.pumpAndSettle();
    await t.tap(find.text('一键清理'));
    await t.pumpAndSettle();
    await t.tap(find.text('1 条受保护'));
    await t.pumpAndSettle();
    expect(find.textContaining('有未决拍板'), findsOneWidget);
    await t.tap(find.text('确认清理（1）'));
    await t.pumpAndSettle();
    expect(n.reads, 2);
    expect(find.text('1 条任务状态已变化，已自动刷新最新列表'), findsOneWidget);
    expect(find.text('确认清理（0）'), findsOneWidget);
  });
}
