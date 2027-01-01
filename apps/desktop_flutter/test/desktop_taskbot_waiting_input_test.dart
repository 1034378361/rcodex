// 当前桌面 app 通过 rcodex_protocol 间接提供测试 HTTP 客户端，根 pubspec 已冻结。
// ignore_for_file: depend_on_referenced_packages

import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/views/desktop_composer.dart';
import 'package:rcodex_desktop/views/desktop_conversation.dart';
import 'package:rcodex_desktop/views/desktop_conversation_activity.dart';
import 'package:rcodex_desktop/views/desktop_model_picker.dart';
import 'package:rcodex_desktop/views/desktop_taskbot_settings.dart';
import 'package:rcodex_desktop/views/desktop_taskbots_view.dart';
import 'package:rcodex_desktop/views/taskbot_settings_api.dart';
import 'package:rcodex_desktop/views/desktop_workspace_parts.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
);

Map<String, dynamic> _inputJson({
  required String id,
  required String sessionId,
  required String questionText,
  required String optionId,
  required String optionLabel,
}) {
  return {
    'id': id,
    'sessionId': sessionId,
    'status': 'pending',
    'summary': '请确认下一步策略',
    'createdAt': '2026-12-14T10:00:00Z',
    'questions': [
      {
        'id': 'q1',
        'header': '选择策略',
        'question': questionText,
        'isOther': false,
        'isSecret': false,
        'options': [
          {'id': optionId, 'label': optionLabel, 'description': '按既定方案继续执行'},
        ],
      },
    ],
  };
}

class _Settings extends BotSettingsApi {
  _Settings() : super(_config, 'bot-1');
  BotJson json = {
    'id': 'bot-1',
    'name': '助手',
    'provider': 'codex',
    'providerConfigId': 'a',
    'model': 'before',
    'reasoningEffort': 'low',
  };
  final writes = <BotJson>[];
  Completer<void>? gate;
  bool fail = false;
  @override
  Future<BotSettings> fetch() async => BotSettings(json);
  @override
  Future<BotSettings> update(BotJson patch) async {
    writes.add(patch);
    await gate?.future;
    if (fail) throw StateError('rejected');
    json = {...json, ...patch};
    if (json.remove('detachFromModelGroup') == true) {
      json.remove('modelGroupId');
      json.remove('modelGroupName');
      json['modelConfigSource'] = 'independent';
    }
    return BotSettings(json);
  }
}

void main() {
  test('分组来源或非空分组 ID 均需确认，模型差量区分清空与未变', () {
    final json = _Settings().json;
    expect(
      BotSettings({...json, 'modelConfigSource': 'group'}).grouped,
      isTrue,
    );
    expect(BotSettings({...json, 'modelGroupId': 'g'}).grouped, isTrue);
    expect(BotSettings({...json, 'modelGroupId': '  '}).grouped, isFalse);
    final bot = BotSettings(json).bot;
    const cleared = DesktopModelPickerValue(provider: 'codex', model: '');
    expect(taskBotModelChanges(bot, cleared), {
      'providerConfigId': null,
      'model': null,
      'reasoningEffort': null,
    });
    expect(
      taskBotModelChanges(
        BotSettings({'id': 'bot-1', 'name': '助手'}).bot,
        cleared,
      ),
      isEmpty,
    );
  });

  testWidgets('分组智能体改名不提交模型字段，配置页修改强度需确认脱组', (tester) async {
    final settings = _Settings();
    settings.json['modelGroupId'] = 'g';
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: DesktopTaskBotSettings(
            data: DesktopData(_config),
            bot: BotSettings(settings.json).bot,
            api: settings,
            onUpdated: () {},
            onDeleted: () {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).first, '改名');
    await tester.pump();
    await tester.tap(find.text('保存配置'));
    await tester.pumpAndSettle();
    final saved = settings.writes.single;
    expect(saved['name'], '改名');
    for (final key in [
      'provider',
      'providerConfigId',
      'model',
      'reasoningEffort',
      'detachFromModelGroup',
    ]) {
      expect(saved, isNot(contains(key)));
    }
    await tester.pump(const Duration(seconds: 4));
    final picker = tester.widget<DesktopModelPickerPopover>(
      find.byType(DesktopModelPickerPopover),
    );
    picker.onChanged(
      taskBotModelValue(
        BotSettings(settings.json).bot,
      ).copyWith(reasoningEffort: 'high'),
    );
    await tester.pump();
    await tester.tap(find.text('保存配置'));
    // 配置页等待确认时有持续运行的进度条，只推进弹窗入场。
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(settings.writes, hasLength(1));
    await tester.tap(find.text('仅移出分组并单独修改'));
    await tester.pumpAndSettle();
    expect(settings.writes.last['detachFromModelGroup'], isTrue);
    expect(settings.writes.last['reasoningEffort'], 'high');
    await tester.pump(const Duration(seconds: 4));
  });

  testWidgets('智能体快捷切换校验分组、重复提交、上下文与失败保留草稿', (tester) async {
    tester.view.physicalSize = const Size(1440, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final settings = _Settings();
    int deletes = 0;
    final oldList = Completer<void>();
    final freshList = Completer<void>();
    int lists = 0;
    final client = MockClient((req) async {
      if (req.method == 'DELETE') deletes++;
      final body = switch (req.url.path) {
        '/taskbots' => {
          'bots': [settings.json],
        },
        '/taskbots/bot-1/chat' => {
          'thread': {
            'id': 't',
            'botId': 'bot-1',
            'messages': [
              {'id': 'm', 'role': 'user', 'content': '历史消息'},
            ],
          },
          'activeTasks': [],
        },
        _ => {},
      };
      final payload = jsonEncode(body);
      if (req.url.path == '/taskbots') {
        lists++;
        if (lists == 2) await oldList.future;
        if (lists == 3) await freshList.future;
      }
      return http.Response(
        payload,
        200,
        headers: {'content-type': 'application/json'},
      );
    });
    addTearDown(client.close);
    final data = DesktopData(
      _config,
      api: GatewayApi(environment: _TestEnvironment(client)),
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.dark),
        home: Scaffold(
          body: DesktopTaskBotsView(
            data: data,
            foreground: false,
            onInspect: (_) {},
            onSelect: (_) {},
            settingsApiFor: (_) => settings,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    DesktopComposer composer() =>
        tester.widget<DesktopComposer>(find.byType(DesktopComposer));
    expect(composer().modelLabel, 'before');
    final input = find.byKey(const ValueKey('message-input'));
    await tester.enterText(input, '保留草稿');
    const next = DesktopModelPickerValue(
      provider: 'codex',
      providerConfigId: 'b',
      model: 'after',
      reasoningEffort: 'high',
    );
    await tester.tap(find.byTooltip('刷新').first);
    await tester.pump();
    expect(lists, 2);
    settings.gate = Completer<void>();
    final change = tester
        .widget<DesktopModelPickerPopover>(
          find.byType(DesktopModelPickerPopover),
        )
        .onChanged;
    change(next);
    change(next);
    await tester.pump();
    expect(composer().onModelValueChanged, isNull);
    expect(settings.writes, [
      {'providerConfigId': 'b', 'model': 'after', 'reasoningEffort': 'high'},
    ]);
    settings.gate!.complete();
    await tester.pumpAndSettle();
    expect(composer().modelLabel, 'after');
    oldList.complete();
    await tester.pumpAndSettle();
    expect(lists, 3);
    expect(composer().modelLabel, 'after');
    freshList.complete();
    await tester.pumpAndSettle();
    await tester.tap(find.text('新开会话立即生效'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('暂不切换'));
    await tester.pumpAndSettle();
    expect(deletes, 0);
    await tester.tap(find.text('继续当前上下文'));
    await tester.pumpAndSettle();
    settings.json.addAll({
      'modelGroupId': 'g',
      'modelGroupName': '开发组',
      'modelConfigSource': 'group',
    });
    final effort = next.copyWith(reasoningEffort: 'low');
    composer().onModelValueChanged!(effort);
    await tester.pumpAndSettle();
    final dialog = find
        .ancestor(
          of: find.text('移出模型分组？'),
          matching: find.byType(DesktopSurface),
        )
        .first;
    expect(tester.getSize(dialog).width, 448);
    expect(
      tester.widget<DesktopSurface>(dialog).elevation,
      DesktopElevation.l4,
    );
    expect(tester.widget<DesktopSurface>(dialog).radius, 16);
    expect(
      tester.widget<ModalBarrier>(find.byType(ModalBarrier).last).color,
      RcodexDesktopTokens.of(tester.element(dialog)).drawerScrim,
    );
    expect(find.textContaining('开发组'), findsOneWidget);
    await tester.tap(find.text('取消'));
    await tester.pumpAndSettle();
    expect(settings.writes, hasLength(1));
    expect(composer().reasoningEffort, 'high');
    composer().onModelValueChanged!(effort);
    await tester.pumpAndSettle();
    settings.json['modelGroupId'] = 'other';
    await tester.tap(find.text('仅移出分组并单独修改'));
    await tester.pumpAndSettle();
    expect(settings.writes, hasLength(1));
    expect(find.textContaining('模型配置已变更'), findsOneWidget);
    settings.fail = true;
    composer().onModelValueChanged!(effort);
    await tester.pumpAndSettle();
    await tester.tap(find.text('仅移出分组并单独修改'));
    await tester.pumpAndSettle();
    expect(settings.writes.last, {
      'reasoningEffort': 'low',
      'detachFromModelGroup': true,
    });
    expect(find.textContaining('切换模型失败'), findsOneWidget);
    expect(composer().reasoningEffort, 'high');
    expect(tester.widget<TextField>(input).controller!.text, '保留草稿');
    settings.fail = false;
    composer().onModelValueChanged!(effort);
    await tester.pumpAndSettle();
    await tester.tap(find.text('仅移出分组并单独修改'));
    await tester.pumpAndSettle();
    expect(composer().reasoningEffort, 'low');
    expect(find.textContaining('切换模型失败'), findsNothing);
    expect(find.text('继续当前上下文'), findsNothing);
    final writes = settings.writes.length;
    settings.json['providerConfigId'] = 'another';
    composer().onModelValueChanged!(next);
    await tester.pumpAndSettle();
    expect(find.textContaining('模型配置已变更'), findsOneWidget);
    expect(composer().providerConfigId, 'another');
    expect(settings.writes.length, writes);
    expect(tester.widget<TextField>(input).controller!.text, '保留草稿');
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('小助手缺失审批详情时显示同步条，到账后显示人工接管和原始理由', (tester) async {
    tester.view.physicalSize = const Size(1440, 960);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    var ready = false;
    final client = MockClient((request) async {
      final response = switch (request.url.path) {
        '/taskbots' => {
          'bots': [
            {'id': 'bot-1', 'name': '智能体', 'enabled': true},
          ],
        },
        '/taskbots/bot-1/chat' => {
          'thread': {
            'id': 'thread-1',
            'botId': 'bot-1',
            'status': 'waiting_approval',
            'messages': [],
            if (ready)
              'pendingApproval': {
                'approvalId': 'approval-1',
                'sessionId': 'session-1',
                'summary': '浏览器任务需要人工接管',
                'reason': '请完成页面确认',
              },
          },
          'activeTasks': [],
        },
        _ => {},
      };
      return http.Response(
        jsonEncode(response),
        200,
        headers: {'content-type': 'application/json'},
      );
    });
    addTearDown(client.close);
    final data = DesktopData(
      _config,
      api: GatewayApi(environment: _TestEnvironment(client)),
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: Scaffold(
          body: DesktopTaskBotsView(
            data: data,
            foreground: true,
            onInspect: (_) {},
            onSelect: (_) {},
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pump();
    expect(find.text('正在同步审批详情…'), findsOneWidget);
    ready = true;
    await tester.pump(const Duration(seconds: 5));
    await tester.pump();
    expect(find.text('正在同步审批详情…'), findsNothing);
    expect(find.text('请完成页面确认'), findsOneWidget);
    expect(find.text('同意并接管'), findsOneWidget);
    expect(find.text('本会话始终允许'), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('会话停留时轮询收到问题，失败保留标签草稿，切换快照保存并恢复', (tester) async {
    tester.view.physicalSize = const Size(1440, 960);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final question = _inputJson(
      id: 'ask-1',
      sessionId: 'session-1',
      questionText: '如何继续？',
      optionId: 'internal-id',
      optionLabel: '按计划继续',
    );
    var pending = false;
    var failLoad = false;
    var reads = 0;
    final submissions = <dynamic>[];
    final client = MockClient((request) async {
      http.Response reply(Object value, [int status = 200]) => http.Response(
        jsonEncode(value),
        status,
        headers: {'content-type': 'application/json'},
      );
      final path = request.url.path;
      if (path.endsWith('/input-requests')) {
        reads++;
        expect(request.url.queryParameters['status'], 'pending');
        if (failLoad) return reply({'message': '暂不可用'}, 503);
        return reply({
          'requests': [if (pending) question],
        });
      }
      if (path.endsWith('/ask-1/resolve')) {
        submissions.add(jsonDecode(request.body)['answers']);
        if (submissions.length == 1) return reply({'message': '答案已过时'}, 409);
        pending = false;
        return reply({
          'request': {...question, 'status': 'submitted'},
        });
      }
      return reply({
        'session': {
          'id': 'session-1',
          'title': '问答',
          'status': 'running',
          'activeTurnId': 't1',
        },
        'items': [],
        'events': [],
        'approvals': [],
      });
    });
    addTearDown(client.close);
    final data = DesktopData(
      _config,
      api: GatewayApi(environment: _TestEnvironment(client)),
    );
    DesktopSessionViewSnapshot? saved;
    Widget page() => MaterialApp(
      theme: rcodexDesktopTheme(Brightness.light),
      home: Scaffold(
        body: DesktopConversation(
          data: data,
          section: DesktopSection.sessions,
          entry: const DesktopEntry(id: 'session-1', title: '问答'),
          foreground: true,
          onInspect: (_) {},
          initialSnapshot:
              saved ?? const DesktopSessionViewSnapshot(messages: []),
          onSnapshotChanged: (_, snapshot) => saved = snapshot,
        ),
      ),
    );
    await tester.pumpWidget(page());
    await tester.pump();
    expect(find.byType(DesktopAskUserCard), findsNothing);
    pending = true;
    await tester.pump(const Duration(seconds: 5));
    await tester.pump();
    expect(reads, greaterThanOrEqualTo(2));
    expect(find.text('如何继续？'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
    expect(saved!.inputRequests.single.id, 'ask-1');
    failLoad = true;
    await tester.pumpWidget(page());
    await tester.pump();
    expect(find.text('如何继续？'), findsOneWidget);
    await tester.tap(find.text('按计划继续'));
    await tester.pump();
    await tester.tap(find.text('提交回答'));
    await tester.pump();
    await tester.pump();
    expect(find.textContaining('答案已过时'), findsOneWidget);
    failLoad = false;
    await tester.pump(const Duration(seconds: 5));
    await tester.pump();
    await tester.tap(find.text('提交回答'));
    await tester.pump();
    await tester.pump();
    expect(
      submissions,
      List.filled(2, {
        'q1': ['按计划继续'],
      }),
    );
    expect(find.byType(DesktopAskUserCard), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump(const Duration(seconds: 11));
  });

  test('协作群角标合并审批、待答和拍板，兼容仅提供 pendingAsk 的网关', () async {
    final client = MockClient(
      (request) async => http.Response(
        jsonEncode({
          'groups': [
            {
              'stats': {
                'pendingApprovalCount': 1,
                'pendingInputCount': 2,
                'pendingAskCount': 3,
                'pendingAsk': true,
              },
            },
            {
              'stats': {'queuedWorkerCount': 1, 'pendingAsk': true},
            },
          ],
        }),
        200,
      ),
    );
    addTearDown(client.close);
    final data = DesktopData(
      _config,
      api: GatewayApi(environment: _TestEnvironment(client)),
    );
    expect(await desktopGroupActivity(data), (pending: 7, running: true));
  });

  testWidgets(
    'DesktopTaskBotsView 渲染并提交 thread.pendingInput 与 activeTasks[].pendingInput（含去重与取消）',
    (tester) async {
      tester.view.physicalSize = const Size(1440, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      var phase = 1;
      final submittedRequests = <({String path, Map<String, dynamic> body})>[];

      final client = MockClient((request) async {
        final path = request.url.path;
        if (path == '/taskbots' && request.method == 'GET') {
          return http.Response(
            jsonEncode({
              'bots': [
                {
                  'id': 'bot-1',
                  'name': '全栈小助手',
                  'description': '自动执行任务',
                  'enabled': true,
                  'runtimeStatus': 'waiting_input',
                  'stats': {'pendingApprovalCount': 2, 'pendingInputCount': 1},
                },
              ],
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }

        if (path == '/taskbots/bot-1/chat' && request.method == 'GET') {
          final threadInput = phase == 1
              ? _inputJson(
                  id: 'req-thread',
                  sessionId: 'tb:bot-1',
                  questionText: '主对话需要选择部署策略？',
                  optionId: 'canary',
                  optionLabel: '灰度发布',
                )
              : null;
          // 第一阶段在 activeTasks 同时放入相同 id=req-thread 验证去重，只渲染一张卡片；
          // 第二阶段仅保留 task-9 的 pendingInput。
          final taskInput = phase == 1
              ? threadInput
              : _inputJson(
                  id: 'req-task',
                  sessionId: 'task:task-9',
                  questionText: '任务 9 是否允许写入目标目录？',
                  optionId: 'allow_dir',
                  optionLabel: '允许写入',
                );
          return http.Response(
            jsonEncode({
              'thread': {
                'id': 'thread-1',
                'botId': 'bot-1',
                'status': 'waiting_input',
                'messages': [
                  {
                    'id': 'm-user',
                    'role': 'user',
                    'content': '帮我执行上线检查',
                    'createdAt': '2026-12-14T10:00:00Z',
                  },
                ],
                'pendingApprovals': [],
                'pendingInput': threadInput,
              },
              'activeTasks': [
                {
                  'id': 'task-9',
                  'title': '目录权限检查',
                  'status': 'waiting_input',
                  'stage': 'execute',
                  'pendingInput': taskInput,
                },
              ],
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }

        if (path == '/taskbots/bot-1/chat/inputs/req-thread/resolve' &&
            request.method == 'POST') {
          final body = jsonDecode(request.body) as Map<String, dynamic>;
          submittedRequests.add((path: path, body: body));
          phase = 2;
          return http.Response(
            jsonEncode({
              'request': {
                'id': 'req-thread',
                'sessionId': 'tb:bot-1',
                'status': 'resolved',
                'summary': '已提交',
                'createdAt': '2026-12-14T10:00:00Z',
                'questions': [],
              },
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }

        if (path == '/taskbots/bot-1/tasks/task-9/inputs/req-task/resolve' &&
            request.method == 'POST') {
          final body = jsonDecode(request.body) as Map<String, dynamic>;
          submittedRequests.add((path: path, body: body));
          return http.Response(
            jsonEncode({
              'request': {
                'id': 'req-task',
                'sessionId': 'task:task-9',
                'status': 'cancelled',
                'summary': '已取消',
                'createdAt': '2026-12-14T10:00:00Z',
                'questions': [],
              },
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }

        return http.Response(
          '{}',
          200,
          headers: {'content-type': 'application/json'},
        );
      });
      addTearDown(client.close);

      final data = DesktopData(
        _config,
        api: GatewayApi(environment: _TestEnvironment(client)),
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.light),
          home: Scaffold(
            body: DesktopTaskBotsView(
              data: data,
              foreground: true,
              onInspect: (_) {},
              onSelect: (_) {},
            ),
          ),
        ),
      );

      // 等待首次列表 + 对话加载完成
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));
      await tester.pump(const Duration(milliseconds: 50));

      // thread 与 task 拥有相同 id=req-thread，应去重只展示 1 张 DesktopAskUserCard
      expect(find.byType(DesktopAskUserCard), findsOneWidget);
      expect(find.text('主对话需要选择部署策略？'), findsOneWidget);
      expect(find.text('灰度发布'), findsOneWidget);
      expect(find.text('对话'), findsOneWidget);
      expect(find.text('流水'), findsOneWidget);
      expect(tester.getSize(find.byType(DesktopPageHeader)).height, 52);
      expect(find.text('3'), findsOneWidget);

      await tester.tap(find.text('灰度发布'));
      await tester.pump();
      await tester.tap(find.text('提交回答'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));
      await tester.pump(const Duration(milliseconds: 50));

      expect(submittedRequests, hasLength(1));
      expect(
        submittedRequests.first.path,
        '/taskbots/bot-1/chat/inputs/req-thread/resolve',
      );
      expect(submittedRequests.first.body['answers'], {
        'q1': ['灰度发布'],
      });
      expect(submittedRequests.first.body.containsKey('cancel'), isFalse);

      // phase=2 刷新后应渲染 task-9 的 pendingInput，测试「暂不回答」走 task input 取消路径
      expect(find.byType(DesktopAskUserCard), findsOneWidget);
      expect(find.text('任务 9 是否允许写入目标目录？'), findsOneWidget);
      expect(find.text('允许写入'), findsOneWidget);

      await tester.tap(find.text('忽略提问'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));

      expect(submittedRequests, hasLength(2));
      expect(
        submittedRequests.last.path,
        '/taskbots/bot-1/tasks/task-9/inputs/req-task/resolve',
      );
      expect(submittedRequests.last.body['cancel'], isTrue);

      // 卸载页面以清理内置轮询与 WS 重连定时器
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    },
  );
}

final class _TestEnvironment extends GatewayApiEnvironment {
  _TestEnvironment(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}
