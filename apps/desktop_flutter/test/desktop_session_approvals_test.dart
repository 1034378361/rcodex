import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/gateway/desktop_gateway.dart';
import 'package:rcodex_desktop/platform/desktop_window.dart';
import 'package:rcodex_desktop/shell/desktop_shell.dart';
import 'package:rcodex_desktop/views/desktop_approval_bar.dart';
import 'package:rcodex_desktop/views/desktop_conversation.dart';
import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

final class _Gateway {
  final counts = {'session-1': 0, 'session-2': 0};
  final sockets = <WebSocket, String>{};
  final paths = <String>[];
  int _needsInputRev = 0;
  String _needsInputSig = 'session-1:0,session-2:0';
  Completer<void>? delayPage;
  late final HttpServer server;
  late final DesktopData data;
  int get pages => paths.where((path) => path == '/sessions').length;
  int get timelines => paths.where((path) => path.endsWith('/timeline')).length;
  int get consoles =>
      sockets.values.where((path) => path == '/console-ws').length;

  String _currentCountsSig() =>
      counts.entries.map((e) => '${e.key}:${e.value}').join(',');

  Map<String, dynamic> _needsInputBody({bool bumpIfChanged = true}) {
    final sig = _currentCountsSig();
    if (bumpIfChanged && sig != _needsInputSig) {
      _needsInputSig = sig;
      _needsInputRev += 1;
    }
    final total = counts.values.fold<int>(0, (sum, n) => sum + n);
    return {
      'revision': _needsInputRev,
      'totalPendingCount': total,
      'runningSummary': 0,
      'byDomain': {'session': total, 'taskbot': 0, 'botgroup': 0},
      'items': [
        for (final entry in counts.entries)
          for (var i = 0; i < entry.value; i++)
            {
              'id': '${entry.key}-$i',
              'domain': 'session',
              'kind': 'approval',
              'actionMode': 'inline_action',
              'title': '隔离审批 $i',
              'target': {
                'sessionId': entry.key,
                'approvalId': '${entry.key}-$i',
              },
            },
      ],
    };
  }

  void _emitNeedsInputIfChanged() {
    final sig = _currentCountsSig();
    if (sig == _needsInputSig) return;
    final payload = _needsInputBody();
    final frame = jsonEncode({
      'type': 'needs-input-updated',
      'payload': payload,
      'timestamp': DateTime.now().toIso8601String(),
    });
    for (final socket in sockets.entries.where(
      (entry) => entry.value == '/console-ws',
    )) {
      socket.key.add(frame);
    }
  }

  Map<String, dynamic> summary(String id) => {
    'id': id,
    'title': '验收 $id',
    'activeTurnId': 'turn-1',
    'visibleInSessionList': true,
    'status': counts[id]! > 0 ? 'waiting-approval' : 'running',
    'pendingApprovalCount': counts[id],
  };

  Map<String, dynamic> approval(String id, int index) => {
    'id': '$id-$index',
    'sessionId': id,
    'summary': '隔离审批 $index',
    'reason': '只读确认',
    'status': 'pending',
  };

  Future<void> start() async {
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    data = DesktopData(
      AuthConfig(
        baseUrl: 'http://127.0.0.1:${server.port}',
        username: 'qa',
        token: 'mock',
      ),
    );
    server.listen((request) async {
      final path = request.uri.path;
      paths.add(path);
      if (WebSocketTransformer.isUpgradeRequest(request)) {
        final socket = await WebSocketTransformer.upgrade(request);
        sockets[socket] = path;
        socket.listen((_) {}, onDone: () => sockets.remove(socket));
        return;
      }
      await request.drain<void>();
      final id = request.uri.pathSegments.elementAtOrNull(1) ?? '';
      final body = switch (path) {
        '/sessions' => {
          'items': counts.keys.map(summary).toList(),
          'hasMore': false,
        },
        '/needs-input' => _needsInputBody(),
        _ when counts.containsKey(id) && path.endsWith('/approvals') => {
          'approvals': List.generate(
            counts[id]!,
            (index) => approval(id, index),
          ),
        },
        _ when path == '/sessions/$id' && counts.containsKey(id) => {
          'session': summary(id),
        },
        _ => {
          'items': [],
          'hasMore': false,
          'requests': [],
          'events': [],
          'plugins': [],
          'bots': [],
          'groups': [],
        },
      };
      request.response.headers.contentType = ContentType.json;
      if (path == '/sessions') await delayPage?.future;
      request.response.write(jsonEncode(body));
      await request.response.close();
    });
    addTearDown(() async {
      for (final socket in sockets.keys.toList()) {
        unawaited(socket.close());
      }
      await server.close(force: true);
    });
  }

  void send(String path, String type, Map<String, dynamic> payload) {
    final frame = jsonEncode({
      'type': type,
      'payload': payload,
      'sessionId': 'session-1',
      'timestamp': DateTime.now().toIso8601String(),
    });
    for (final socket in sockets.entries.where(
      (entry) => entry.value == path,
    )) {
      socket.key.add(frame);
    }
    if (type == 'console-sessions-update' ||
        type == 'console-snapshot' ||
        type == 'approval-requested' ||
        type == 'approval-resolved') {
      _emitNeedsInputIfChanged();
    }
  }

  void update(
    int revision, {
    List<Map<String, dynamic>>? sessions,
    bool reconcile = false,
  }) {
    send('/console-ws', 'console-sessions-update', {
      'revision': revision,
      'sessions': sessions ?? counts.keys.map(summary).toList(),
      'events': [],
      'requiresReconcile': reconcile,
    });
  }

  void live(bool pending) {
    send('/ws', 'session-status', {'session': summary('session-1')});
    send('/ws', pending ? 'approval-requested' : 'approval-resolved', {
      'approval': {
        ...approval('session-1', 0),
        if (!pending) 'status': 'approved',
      },
    });
  }
}

final class _Harness {
  _Harness(this.tester);
  final WidgetTester tester;
  final tray = <int>[];
  final worker = DesktopWorkerState(
    const GatewayWorkerSnapshot(GatewayWorkerStatus.stopped),
  );
  final nav = find.byKey(const ValueKey('nav-sessions'));
  final bar = find.byType(DesktopApprovalBar);

  Future<void> tick([int frames = 1]) async {
    for (var step = 0; step < frames; step++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 10)),
      );
      await tester.pump(const Duration(milliseconds: 30));
    }
  }

  Future<void> wait(bool Function() ready) async {
    for (var step = 0; step < 120 && !ready(); step++) {
      await tick();
    }
    expect(ready(), isTrue);
  }

  Future<void> show(_Gateway gateway, {DesktopWindow? window}) async {
    await tester.runAsync(gateway.start);
    DesktopShell shell() => DesktopShell(
      window: window,
      data: gateway.data,
      worker: worker,
      busy: false,
      history: const [],
      actions: (
        startStop: () {},
        restart: () {},
        attach: () {},
        log: () {},
        copy: () {},
        console: () {},
      ),
      closeWindow: () {},
      quit: () {},
      theme: ThemeMode.light,
      onTheme: (_) {},
      onApprovalsChanged: tray.add,
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: window == null
            ? shell()
            : ListenableBuilder(listenable: window, builder: (_, _) => shell()),
      ),
    );
    await wait(
      () => gateway.consoles > 0 && gateway.sockets.containsValue('/ws'),
    );
    await tick(12);
  }

  bool badge(int count) =>
      find
          .descendant(
            of: nav,
            matching: count == 0
                ? find.byType(DesktopBadge)
                : find.text('$count'),
          )
          .evaluate()
          .length ==
      (count == 0 ? 0 : 1);

  Future<void> check(int count, int sessions, int cards) async {
    await wait(
      () =>
          badge(count) &&
          (bar.evaluate().isEmpty
                  ? 0
                  : tester.widget<DesktopApprovalBar>(bar).approvals.length) ==
              cards &&
          (tray.lastOrNull ?? 0) == count &&
          find.textContaining('项待审批（').evaluate().length ==
              (count == 0 ? 0 : 1),
    );
    expect(
      find.textContaining('项待审批（'),
      count == 0 ? findsNothing : findsOneWidget,
    );
    if (count > 0) {
      expect(find.text('$count 项待审批（$sessions 个会话）'), findsOneWidget);
    }
  }

  Future<void> close() async {
    await tester.pumpWidget(const SizedBox.shrink());
    await tick(4);
    await tester.pump(const Duration(seconds: 25));
  }
}

void main() {
  setUp(() {
    final previous = HttpOverrides.current;
    HttpOverrides.global = null;
    addTearDown(() => HttpOverrides.global = previous);
  });

  _Harness harness(WidgetTester tester) {
    tester.view.physicalSize = const Size(1600, 1050);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    return _Harness(tester);
  }

  testWidgets('真实双 WS：审批 0→1→0、多会话、乱序去重、后台切页和流式请求上界', (tester) async {
    final ui = harness(tester);
    final gateway = _Gateway();
    await ui.show(gateway);
    await ui.check(0, 0, 0);
    final conversation = tester.state(find.byType(DesktopConversation));

    final timelines = gateway.timelines;
    gateway.counts['session-1'] = 1;
    gateway.update(1);
    gateway.live(true);
    await ui.check(1, 1, 1);
    gateway.counts['session-1'] = 0;
    gateway.update(2);
    gateway.live(false);
    await ui.check(0, 0, 0);
    gateway.counts['session-1'] = 1;
    gateway.counts['session-2'] = 2;
    gateway.update(3);
    await ui.check(3, 2, 1);
    final stale = [
      {
        ...gateway.summary('session-1'),
        'status': 'running',
        'pendingApprovalCount': 0,
      },
    ];
    gateway.update(3, sessions: stale);
    gateway.update(2, sessions: stale);
    await ui.tick(10);
    await ui.check(3, 2, 1);
    await ui.tick(20);
    final pages = gateway.pages;
    for (var revision = 4; revision <= 53; revision++) {
      gateway.update(revision);
    }
    await ui.tick(20);
    await ui.wait(() => gateway.pages > pages);
    await ui.tick(20);
    expect(gateway.pages, pages + 1);
    expect(gateway.timelines, timelines);
    expect(tester.state(find.byType(DesktopConversation)), same(conversation));
    expect(ui.tray, [1, 0, 3]);
    final search = find.descendant(
      of: find.byType(DesktopTrailDirectory),
      matching: find.byType(TextField),
    );
    await tester.enterText(search, 'session');
    await tester.tap(find.byKey(const ValueKey('extra-templates')));
    await ui.wait(() => find.byType(DesktopConversation).evaluate().isEmpty);
    gateway.counts['session-2'] = 0;
    gateway.update(54, sessions: [gateway.summary('session-2')]);
    await ui.wait(() => ui.badge(1));
    await tester.tap(ui.nav);
    await ui.check(1, 1, 1);
    expect(tester.state(find.byType(DesktopConversation)), same(conversation));
    expect(tester.widget<TextField>(search).controller!.text, 'session');
    await ui.close();
  });

  testWidgets('真实双 WS：冷启解除、仅审批事件、断连补偿、重连降 revision 和切节点', (tester) async {
    final ui = harness(tester);
    final gateway = _Gateway();
    gateway.counts['session-1'] = 1;
    await ui.show(gateway);
    await ui.check(1, 1, 1);
    gateway.counts['session-1'] = 0;
    gateway.update(10);
    gateway.live(false);
    await ui.check(0, 0, 0);
    gateway.counts['session-1'] = 1;
    gateway.send('/ws', 'approval-requested', {
      'approval': gateway.approval('session-1', 0),
    });
    await ui.check(1, 1, 1);
    gateway.counts['session-1'] = 0;
    final pages = gateway.pages;
    final connected = gateway.consoles;
    for (final socket
        in gateway.sockets.entries
            .where((entry) => entry.value == '/console-ws')
            .toList()) {
      unawaited(socket.key.close());
    }
    await ui.wait(() => gateway.pages > pages);
    await ui.check(0, 0, 0);
    await ui.wait(() => gateway.consoles == connected);
    gateway.counts['session-1'] = 1;
    gateway.update(1);
    await ui.check(1, 1, 1);
    final other = _Gateway();
    await ui.show(other);
    await ui.check(0, 0, 0);
    other.counts['session-2'] = 1;
    other.update(1);
    await ui.check(1, 1, 0);
    expect(ui.tray.last, 1);
    await ui.close();
  });

  testWidgets('窗口失焦不漏报，慢对账不覆盖增量，缺摘要与快照可恢复', (tester) async {
    final ui = harness(tester);
    final gateway = _Gateway();
    final window = DesktopWindow(File('build/unused-approval-prefs.json'));
    addTearDown(window.dispose);
    await ui.show(gateway, window: window);
    final connected = gateway.consoles;
    window.onWindowBlur();
    await ui.wait(() => !gateway.sockets.containsValue('/ws'));
    expect(gateway.consoles, connected);
    final pages = gateway.pages;
    final delayed = gateway.delayPage = Completer<void>();
    gateway.update(1, reconcile: true);
    await ui.wait(() => gateway.pages > pages);
    gateway.counts['session-1'] = 1;
    gateway.update(2);
    await ui.check(1, 1, 1);
    gateway.delayPage = null;
    delayed.complete();
    await ui.tick(20);
    expect(ui.tray, [1]);
    window.onWindowFocus();
    await ui.wait(() => gateway.sockets.containsValue('/ws'));
    await ui.tick(20);
    gateway.counts['session-1'] = 0;
    gateway.send('/console-ws', 'console-sessions-update', {
      'revision': 3,
      'events': [
        {'type': 'approval-resolved', 'sessionId': 'session-1'},
      ],
    });
    await ui.check(0, 0, 0);
    gateway.counts['session-2'] = 2;
    gateway.send('/console-ws', 'console-snapshot', {
      'revision': 5,
      'sessions': [
        gateway.summary('session-2'),
        {
          ...gateway.summary('session-2'),
          'id': 'hidden',
          'visibleInSessionList': false,
        },
      ],
    });
    await ui.check(2, 1, 0);
    gateway.send('/console-ws', 'console-snapshot', {
      'revision': 4,
      'sessions': [],
    });
    await ui.tick(10);
    expect(ui.tray, [1, 0, 2]);
    await ui.close();
  });
}
