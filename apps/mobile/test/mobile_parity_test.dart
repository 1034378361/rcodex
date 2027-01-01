import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/side_chat/transport.dart';
import 'package:remote_vibecoding_mobile/features/task_board/board.dart';
import 'package:remote_vibecoding_mobile/features/task_board/directory.dart';
import 'package:remote_vibecoding_mobile/features/sessions/ui/request_sheet.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_live_panel.dart';
import 'package:remote_vibecoding_mobile/features/style_packs/store.dart';
import 'package:remote_vibecoding_mobile/features/style_packs/palette.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/theme/app_density_tokens.dart';
import 'package:shared_preferences/shared_preferences.dart';

class Net extends Fake implements MobileTransport {
  Data response = {};
  final writes = <Data>[];
  Data query = {};
  Completer<Data>? pending;
  @override
  Future<Data> json(
    String path, {
    Map<String, String> query = const {},
    String method = 'GET',
    Data? body,
  }) async {
    if (path == '/botgroups/task-board') this.query = query;
    if (body != null) writes.add(body);
    return pending?.future ?? Future.value(response);
  }
}

void main() {
  test('状态优先级、群过滤、最新消息回退与合并组写入互斥', () async {
    final n = Net()
      ..response = {
        'ok': true,
        'tasks': [
          null,
          {},
          for (final g in ['a', 'b'])
            for (final s in columns.keys)
              {
                'id': s,
                'groupId': g,
                'effectiveStatus': s,
                'rootSeq': 7,
                'latestSeq': 15,
                'mergeGroupId': 'x',
              },
        ],
      };
    final b = Board(n);
    await b.load(span: 'open', filter: 'a');
    expect(n.query['range'], 'open');
    expect(b.visible.single.id, 'attention');
    b.column = 'running';
    final task = b.visible.single;
    expect(task.jump(), (group: 'a', target: 15, root: 7));
    expect(BoardTask({'rootSeq': 7}).jump().target, 7);
    expect(BoardTask({}).jump().target, 0);
    n.pending = Completer();
    final a = b.patch(task, 'ignore');
    expect(await b.patch(task, 'ignore'), false);
    expect(n.writes.single, {'action': 'ignore', 'applyToMergeGroup': true});
    n.pending!.complete({'ok': false});
    expect(await a, false);
    expect(b.visible.single, task);
    n.pending = null;
    await b.load(ignored: true);
    expect(b.visible.single.operations, ['restore']);
    expect(n.query['includeIgnored'], '1');
  });
  test('成员、群名搜索与最近四个对象', () {
    final groups = List.generate(
      6,
      (i) => BotGroupModel.fromJson({
        'id': 'g$i',
        'name': '团队$i',
        'enabled': true,
        'updatedAt': '2026-10-0${i + 1}T10:00:00Z',
        'members': [
          {'botId': 'b$i', 'name': 'Dev$i', 'handle': 'developer$i'},
        ],
      }),
    );
    expect(searchGroups(groups, ' dev2 ').single.id, 'g2');
    expect(searchGroups(groups, '团队1').single.id, 'g1');
    expect(recentTargets([], groups).length, 4);
  });
  testWidgets('统一发起需求底单保留三类快捷操作', (tester) async {
    Object? picked;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (ctx) => TextButton(
              onPressed: () async {
                picked = await showRequestSheet(ctx, [], []);
              },
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    for (final entry in {
      'request-0': StartAction.direct,
      'request-extra-0': StartAction.importThread,
      'request-extra-1': StartAction.newBot,
      'request-extra-2': StartAction.newGroup,
    }.entries) {
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      final target = find.byKey(ValueKey(entry.key));
      await tester.ensureVisible(target);
      await tester.tap(target);
      await tester.pumpAndSettle();
      expect(picked, entry.value);
    }
  });
  testWidgets('取消单人打断，批量确认期间换任务不打断', (tester) async {
    BotGroupLiveSheetSnapshot snap(int count) => BotGroupLiveSheetSnapshot(
      activities: [
        for (var i = 0; i < count; i++)
          BotGroupLiveActivityModel.fromJson({
            'botId': 'b$i',
            'botName': 'dev$i',
            'sessionId': 's$i',
            'status': 'running',
            'label': '执行',
          }),
      ],
      members: const [],
      tracesBySession: const {},
    );
    final live = ValueNotifier(snap(1));
    int calls = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (ctx) => TextButton(
              onPressed: () => showBotGroupLiveSheet(
                ctx,
                snapshotListenable: live,
                onFocusSessionChanged: (_) {},
                onInterrupt: ({botId}) async {
                  calls++;
                },
                onResolveApproval: (_, _, _) async {},
              ),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    Future<void> interrupt() async {
      await tester.tap(
        find.byKey(const ValueKey('botgroup-live-interrupt-all-btn')),
      );
      await tester.pumpAndSettle();
    }

    await interrupt();
    await tester.tap(find.text('取消').first);
    await tester.pumpAndSettle();
    expect(calls, 0);
    live.value = snap(2);
    await tester.pumpAndSettle();
    await interrupt();
    expect(find.text('确认全部中止？'), findsOneWidget);
    live.value = snap(3);
    await tester.pump();
    await tester.tap(find.text('确认全部中止'));
    await tester.pumpAndSettle();
    expect(calls, 0);
    await tester.pumpWidget(const SizedBox());
    live.dispose();
  });
  test('官方双主题及 v1/v2 异常色值 AA 降级', () {
    expect(officialPacks.length, 6);
    for (final base in [
      AppThemeFactory.warmPaper(),
      AppThemeFactory.warmCharcoal(),
    ]) {
      expect(applyPack(base, officialPacks.first), same(base));
      for (final pack in [
        ...officialPacks.skip(1),
        for (final v in [1, 2])
          {
            'schemaVersion': v,
            'density': 'compact',
            'tokens': {
              for (final mode in ['light', 'dark'])
                mode: {
                  'surface': '#fff',
                  'foreground': '#fff',
                  'foregroundMuted': '#eee',
                  'primary': '#fff',
                  'primaryForeground': '#fff',
                  'accent': '#123',
                  'border': 'red',
                },
            },
          },
      ]) {
        final theme = applyPack(base, pack);
        final t = theme.extension<AppThemeTokens>()!;
        expect(t.packActive, true);
        for (final c in [t.textPrimary, t.textMuted, t.textSecondary]) {
          expect(contrast(c, t.surface), greaterThanOrEqualTo(4.5));
        }
        expect(
          contrast(t.textPrimary, t.pageBackground),
          greaterThanOrEqualTo(4.5),
        );
        expect(contrast(t.onDarkAction, t.primary), greaterThanOrEqualTo(4.5));
        if (pack['id'] == null) {
          expect(t.border, base.extension<AppThemeTokens>()!.border);
          expect(
            t.accent,
            pack['schemaVersion'] == 1 ? t.primary : hex('#123'),
          );
          expect(theme.extension<AppDensityTokens>()!.compact, true);
        }
      }
    }
  });
  test('同步失败回滚，跨空间旧响应失效，离线恢复缓存', () async {
    SharedPreferences.setMockInitialValues({});
    final n = Net()
      ..response = {
        'ok': true,
        'customPacks': [],
        'activePackId': 'warm-paper',
      };
    final store = StylePacks();
    await store.bind('one', n);
    n.pending = Completer();
    final write = store.select(officialPacks.last);
    expect(store.active, officialPacks.last);
    n.pending!.complete({'ok': false});
    expect(await write, false);
    expect(store.active, officialPacks[1]);
    n.pending = Completer();
    final stale = store.refresh();
    await store.bind('two', Net());
    n.pending!.complete(n.response);
    await stale;
    expect(store.customTheme, false);
    await store.bind('one', Net());
    expect(store.active, officialPacks[1]);
  });
}
