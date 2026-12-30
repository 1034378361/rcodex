import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/botgroup_todo.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_todos.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/ui/botgroup_todo_sheet.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';

class _Environment extends GatewayApiEnvironment {
  _Environment(this.httpClient);
  @override
  final http.Client httpClient;
}

const auth = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'test',
  token: 'test',
);
Map<String, dynamic> snapshot(int revision) => {
  'groupId': 'g',
  'revision': revision,
  'autoSchedule': {'state': 'disabled'},
  'counts': {'ready': 1, 'interrupted': 0},
  'autoConfig': {
    'enabled': false,
    'dailyLimit': 3,
    'idleThresholdMinutes': 10,
    'mode': 'plan_only',
  },
  'dailyQuota': {'usedCount': 0},
  'hasValidLead': true,
  'items': [
    for (final id in ['b', 'a'])
      {
        'id': id,
        'title': 'x' * 120,
        'priority': 'P1',
        'createdAt': '2026',
        'status': 'ready',
        'category': 'idea',
      },
  ],
};
GroupTodos store(Future<http.Response> Function(http.Request) handler) =>
    GroupTodos(
      GatewayApi(environment: _Environment(MockClient(handler))),
      auth,
      'g',
    );
void main() {
  test('同优先级按编号排序，旧事件与其他群不覆盖待办和草稿', () {
    final s = store((_) async => http.Response('', 500));
    addTearDown(s.dispose);
    expect(TodoSnapshot(snapshot(3)).items.first.id, 'a');
    s.draft.title = 'draft';
    s.receive(TodoChange(snapshot(3)));
    s.receive(TodoChange(snapshot(2)));
    s.receive(TodoChange({...snapshot(4), 'groupId': 'other'}));
    expect(s.change?.revision, 3);
    expect(s.draft.title, 'draft');
  });
  test('群忙先确认，取消不发第二次，确认才排队', () async {
    final calls = <bool>[];
    final s = store((r) async {
      if (r.method == 'GET') return http.Response(jsonEncode(snapshot(1)), 200);
      final queue =
          (jsonDecode(r.body) as TodoJson)['confirmQueueWhenBusy'] as bool;
      calls.add(queue);
      return queue
          ? http.Response('{"ok":true}', 200)
          : http.Response('{"error":"botgroup_busy_confirm_required"}', 409);
    });
    addTearDown(s.dispose);
    await s.dispatch('a', () async => false);
    await s.dispatch('a', () async => true);
    expect(calls, [false, false, true]);
  });
  testWidgets('320dp 快记默认仅记录，保存失败保留输入', (tester) async {
    tester.view.physicalSize = const Size(320, 720);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final calls = <TodoJson>[];
    final s = store((r) async {
      if (r.method == 'GET') return http.Response(jsonEncode(snapshot(1)), 200);
      calls.add(jsonDecode(r.body) as TodoJson);
      return http.Response('{"error":"unavailable"}', 503);
    });
    addTearDown(s.dispose);
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(body: TodoSheet(s)),
      ),
    );
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('todo-title-input')), 'draft');
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('todo-submit-btn')));
    await tester.pumpAndSettle();
    expect(calls.single['status'], 'note');
    expect(s.error, isNotNull);
    expect(find.text('draft'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('终态 done 严禁展示残留过程 summary，非终态正常展示，且分类切换无歧义', (tester) async {
    final s = store((r) async {
      final data = snapshot(2);
      data['items'] = [
        {
          'id': 'done-1',
          'title': '已完成任务',
          'priority': 'P1',
          'createdAt': '2026',
          'status': 'done',
          'category': 'bug',
          'lastRunSummary': '服务重启中断，可重置待推进或重试',
          'linkedMessageSeq': 42,
        },
        {
          'id': 'paused-1',
          'title': '中断任务',
          'priority': 'P0',
          'createdAt': '2026',
          'status': 'interrupted',
          'category': 'idea',
          'lastRunSummary': '本轮等待管理员拍板',
        },
      ];
      return http.Response(
        jsonEncode(data),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
    });
    addTearDown(s.dispose);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: MediaQuery(
          data: const MediaQueryData(
            size: Size(320, 720),
            textScaler: TextScaler.linear(1.3),
          ),
          child: Scaffold(body: TodoSheet(s)),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 产品终态口径硬红线：done 状态绝不显示残留过程 summary
    expect(find.text('已完成任务'), findsOneWidget);
    expect(find.text('服务重启中断，可重置待推进或重试'), findsNothing);
    // 非终态 interrupted 正常显示 summary
    expect(find.text('本轮等待管理员拍板'), findsOneWidget);
    // 无歧义分类切换：全部类型 -> 仅看灵感 -> 仅看 Bug
    expect(find.text('全部类型'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('todo-filter-category')));
    await tester.pumpAndSettle();
    expect(find.text('仅看灵感'), findsOneWidget);
    expect(find.text('已完成任务'), findsNothing);
    expect(find.text('中断任务'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('todo-filter-category')));
    await tester.pumpAndSettle();
    expect(find.text('仅看 Bug'), findsOneWidget);
    expect(find.text('已完成任务'), findsOneWidget);
    expect(find.text('中断任务'), findsNothing);
    expect(find.text('清理已完成'), findsOneWidget);
    final clearDoneSize = tester.getSize(
      find.ancestor(
        of: find.text('清理已完成'),
        matching: find.byType(TextButton),
      ),
    );
    expect(clearDoneSize.width, greaterThanOrEqualTo(44));
    expect(clearDoneSize.height, greaterThanOrEqualTo(44));
    expect(tester.takeException(), isNull);
  });

  testWidgets('单项操作仅局部加载不锁全页（无 AbsorbPointer）且热区 ≥ 44dp', (tester) async {
    final gate = Completer<void>();
    final s = store((r) async {
      if (r.method == 'GET') return http.Response(jsonEncode(snapshot(1)), 200);
      await gate.future;
      return http.Response('{"ok":true}', 200);
    });
    addTearDown(s.dispose);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(body: TodoSheet(s)),
      ),
    );
    await tester.pumpAndSettle();
    expect(tester.getSize(find.byKey(const ValueKey('todo-check-a'))).height, greaterThanOrEqualTo(44));
    final actionSize = tester.getSize(find.byKey(const ValueKey('todo-action-a')));
    expect(actionSize.width, greaterThanOrEqualTo(44));
    expect(actionSize.height, greaterThanOrEqualTo(44));

    // 点击条目 a 的勾选触发局部 busyItemId，页面无整页 AbsorbPointer 阻断
    await tester.tap(find.byKey(const ValueKey('todo-check-a')));
    await tester.pump();
    expect(s.busyItemId, 'a');
    expect(
      find.byWidgetPredicate((w) => w is AbsorbPointer && w.absorbing),
      findsNothing,
    );
    gate.complete();
    await tester.pumpAndSettle();
    expect(s.busyItemId, isNull);
  });

  testWidgets('暖纸无砖清单、自动推进折叠分段配置与短列表壳体自适应零溢出', (tester) async {
    tester.view.physicalSize = const Size(320, 720);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final s = store((r) async {
      final data = snapshot(2);
      data['autoConfig'] = {
        'enabled': true,
        'dailyLimit': 3,
        'idleThresholdMinutes': 10,
        'mode': 'plan_only',
      };
      data['items'] = [
        {
          'id': 'ready-1',
          'title': '普通待推进项',
          'priority': 'P1',
          'createdAt': '2026',
          'status': 'ready',
          'category': 'idea',
        },
        {
          'id': 'run-1',
          'title': '推进中任务',
          'priority': 'P0',
          'createdAt': '2026',
          'status': 'in_progress',
          'category': 'bug',
        },
      ];
      return http.Response(
        jsonEncode(data),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
    });
    addTearDown(s.dispose);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 612),
              child: TodoSheet(s),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 普通行透明无砖，高亮行带轻底色
    final readyRow = tester.widget<Container>(
      find.byKey(const ValueKey('todo-item-ready-1')),
    );
    final runRow = tester.widget<Container>(
      find.byKey(const ValueKey('todo-item-run-1')),
    );
    expect((readyRow.decoration as BoxDecoration).color, Colors.transparent);
    expect((runRow.decoration as BoxDecoration).color, isNot(Colors.transparent));

    // 短列表按内容自适应收紧（不硬撑到 0.82 * 720 = 590.4）
    expect(tester.getSize(find.byType(TodoSheet)).height, lessThan(560));

    // 展开自动推进分段配置区零溢出
    await tester.tap(find.byKey(const ValueKey('todo-auto-toggle')));
    await tester.pumpAndSettle();
    expect(find.text('Lead 空闲自动推进'), findsOneWidget);

    // 输入未保存草稿时 PopScope.canPop 置为 false 拦截误滑退出
    expect(
      tester.widget<PopScope<Object?>>(find.byType(PopScope<Object?>)).canPop,
      isTrue,
    );
    await tester.enterText(
      find.byKey(const ValueKey('todo-title-input')),
      '未保存草稿',
    );
    await tester.pump();
    expect(
      tester.widget<PopScope<Object?>>(find.byType(PopScope<Object?>)).canPop,
      isFalse,
    );

    // 有未保存草稿时连点关闭钮仅弹出 1 个确认框（防重入不叠弹）
    final closeInkWell = tester.widget<InkWell>(
      find.ancestor(
        of: find.byIcon(Icons.close_rounded),
        matching: find.byType(InkWell),
      ),
    );
    closeInkWell.onTap!();
    closeInkWell.onTap!();
    await tester.pumpAndSettle();
    expect(find.text('放弃未保存草稿？'), findsOneWidget);
    await tester.tap(find.text('取消'));
    await tester.pumpAndSettle();
    expect(find.text('放弃未保存草稿？'), findsNothing);
    expect(tester.takeException(), isNull);
  });
}
