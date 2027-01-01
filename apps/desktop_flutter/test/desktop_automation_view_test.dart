// ignore_for_file: depend_on_referenced_packages

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/views/automation/automation_channels_panel.dart';
import 'package:rcodex_desktop/views/automation/automation_detail_panel.dart';
import 'package:rcodex_desktop/views/automation/automation_run_detail_drawer.dart';
import 'package:rcodex_desktop/views/desktop_automation.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

const _endpoint = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'tok',
);

void main() {
  Widget wrap(Widget child) => MaterialApp(
    theme: rcodexDesktopTheme(Brightness.light),
    home: Scaffold(body: child),
  );

  testWidgets('DesktopAutomation 左栏列表、4 概览卡、5 列表、672px 抽屉与 run-once/删除全链路', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1440, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final calledActions = <String>[];
    var scheduleStatus = 'active';
    var deletedSchedule = false;
    var pluginInstalled = false;
    var pluginEnabled = false;

    final client = MockClient((req) async {
      final path = req.url.path;
      if (path == '/schedules' && req.method == 'GET') {
        return http.Response(
          jsonEncode({
            'ok': true,
            'items': deletedSchedule
                ? []
                : [
                    {
                      'id': 'sch-1',
                      'version': 4,
                      'name': '每日依赖与安全巡检',
                      'description': '自动扫包并生成群播报',
                      'status': scheduleStatus,
                      'executionMode': 'taskbot',
                      'targetBotId': 'bot-arch',
                      'targetBotName': '研发架构师',
                      'provider': 'anthropic',
                      'model': 'claude-sonnet-4-5',
                      'prompt': '检查仓库漏洞与单测覆盖情况',
                      'trigger': {'type': 'cron', 'expression': '0 9 * * *'},
                      'nextRunAt': '2026-12-13T01:00:00Z',
                    },
                  ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/schedule-runs') {
        return http.Response(
          jsonEncode({
            'ok': true,
            'items': [
              {
                'id': 'run-1',
                'scheduleId': 'sch-1',
                'createdAt': '2026-12-12T01:00:00Z',
                'status': 'failed',
                'model': 'claude-sonnet-4-5',
                'errorMessage': '依赖镜像超时',
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/schedule-runs/run-1/details') {
        calledActions.add('details');
        return http.Response(
          jsonEncode({
            'ok': true,
            'run': {
              'id': 'run-1',
              'scheduleId': 'sch-1',
              'status': 'failed',
              'resultSummary': '摘要内容',
              'errorMessage': '示例执行错误摘要',
            },
            'result': {
              'source': 'output',
              'truncated': false,
              'content': 'REAL_EXECUTION_OUTPUT_MARKDOWN',
            },
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/schedules/sch-1/run-once' && req.method == 'POST') {
        calledActions.add('run-once');
        return http.Response('{"ok":true}', 200);
      }
      if (path == '/schedules/sch-1/pause' && req.method == 'POST') {
        calledActions.add('pause');
        scheduleStatus = 'paused';
        return http.Response('{"ok":true}', 200);
      }
      if (path == '/schedules/sch-1' && req.method == 'DELETE') {
        calledActions.add('delete-schedule');
        deletedSchedule = true;
        return http.Response('{"ok":true}', 200);
      }
      if (path == '/notification-channels') {
        return http.Response(
          jsonEncode({
            'ok': true,
            'channels': [
              {
                'id': 'ch-1',
                'type': 'feishu',
                'name': '飞书研发播报群',
                'enabled': true,
                'status': '已连接',
                'recipientConfigured': true,
                'feishu': {
                  'botName': '巡检助手',
                  'appIdMasked': 'cli_a***99',
                  'adminCount': 2,
                },
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/notification-channels/ch-1/test') {
        calledActions.add('ch-test');
        return http.Response('{"ok":true}', 200);
      }
      if (path == '/channel-plugins') {
        return http.Response(
          jsonEncode({
            'ok': true,
            'plugins': [
              {
                'id': 'pl-feishu',
                'name': '飞书通知插件',
                'packageName': '@rcodex/plugin-feishu',
                'installed': pluginInstalled,
                'enabled': pluginEnabled,
                'workerStatus': pluginEnabled ? 'ready' : 'stopped',
                'recommendedVersion': '1.2.0',
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/channel-plugins/pl-feishu/install') {
        calledActions.add('pl-install');
        pluginInstalled = true;
        pluginEnabled = false;
        return http.Response('{"ok":true}', 200);
      }
      if (path == '/channel-plugins/pl-feishu/enable') {
        calledActions.add('pl-enable');
        pluginEnabled = true;
        return http.Response('{"ok":true}', 200);
      }
      if (path == '/channel-plugins/pl-feishu/disable') {
        calledActions.add('pl-disable');
        pluginEnabled = false;
        return http.Response('{"ok":true}', 200);
      }
      if (path == '/schedule-options') {
        return http.Response(
          jsonEncode({
            'ok': true,
            'taskbots': [
              {'id': 'bot-arch', 'name': '研发架构师', 'enabled': true},
            ],
            'botgroups': [
              {
                'id': 'grp-1',
                'name': '全栈交付群',
                'enabled': true,
                'memberCount': 4,
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/models') {
        return http.Response(
          jsonEncode({
            'providers': [
              {
                'provider': 'anthropic',
                'providerConfigId': 'cfg-1',
                'label': 'Anthropic',
                'enabled': true,
                'defaultModel': 'claude-sonnet-4-5',
                'models': [
                  {'id': 'claude-sonnet-4-5', 'label': 'Claude Sonnet 4.5'},
                ],
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/schedules' && req.method == 'POST') {
        calledActions.add('create');
        return http.Response(
          jsonEncode({
            'ok': true,
            'schedule': {
              'id': 'sch-new',
              'version': 1,
              'name': '新研发任务',
              'status': 'active',
              'prompt': '完成研发任务',
            },
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      return http.Response('{"ok":true}', 200);
    });
    addTearDown(client.close);

    final data = DesktopData(
      _endpoint,
      api: GatewayApi(environment: _FakeEnv(client)),
    );

    await tester.pumpWidget(wrap(DesktopAutomation(data: data)));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));

    // 左栏与右栏详情
    expect(find.text('定时任务 (1)'), findsOneWidget);
    expect(find.text('通知渠道与插件'), findsOneWidget);
    expect(find.text('1'), findsOneWidget);
    expect(find.byType(AutomationDetailPanel), findsOneWidget);
    expect(find.text('调度规则'), findsOneWidget);
    expect(find.text('下次计划执行'), findsOneWidget);
    expect(find.text('执行目标'), findsOneWidget);
    expect(find.text('执行模型'), findsOneWidget);
    expect(find.byType(DesktopModelBrandIcon), findsOneWidget);
    expect(find.text('最近执行记录（1）'), findsOneWidget);
    expect(find.text('失败'), findsOneWidget);

    // 打开 672px 执行记录详情抽屉，核对 result.content 与 errorMessage
    await tester.tap(find.text('查看'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
    expect(find.byType(AutomationRunDetailDrawer), findsOneWidget);
    expect(find.text('执行记录详情'), findsOneWidget);
    expect(find.textContaining('REAL_EXECUTION_OUTPUT_MARKDOWN'), findsOneWidget);
    expect(find.textContaining('示例执行错误摘要'), findsOneWidget);
    expect(calledActions, contains('details'));
    await tester.tap(find.byTooltip('关闭'));
    await tester.pump();

    // 立即执行调用 run-once（非 run-now）
    await tester.tap(find.text('立即执行'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
    expect(calledActions, contains('run-once'));

    // 暂停切换为恢复
    await tester.tap(find.text('暂停'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
    expect(calledActions, contains('pause'));
    expect(find.text('恢复'), findsOneWidget);

    // 新建定时任务 512px 弹窗：验证研发会话显示工作区+模型，通知渠道胶囊
    await tester.tap(find.byTooltip('新建定时任务'));
    await tester.pumpAndSettle();
    expect(find.text('新建定时任务'), findsOneWidget);
    await tester.tap(find.text('研发会话'));
    await tester.pump();
    expect(find.text('工作区目录'), findsOneWidget);
    expect(find.text('执行模型'), findsWidgets);
    expect(find.text('飞书研发播报群'), findsOneWidget);

    await tester.enterText(find.byType(TextField).at(0), '新研发任务');
    await tester.enterText(find.byType(TextField).at(2), '/data/workspace');
    await tester.enterText(find.byType(TextField).at(3), '完成研发任务');
    await tester.tap(find.text('飞书研发播报群'));
    await tester.pump();
    await tester.tap(find.text('创建任务'));
    await tester.pumpAndSettle();
    expect(calledActions, contains('create'));

    // 切至通知渠道与插件管理页
    await tester.tap(find.text('通知渠道与插件'));
    await tester.pump();
    expect(find.byType(AutomationChannelsPanel), findsOneWidget);
    expect(find.text('已配置渠道（1）'), findsOneWidget);
    expect(find.text('渠道插件管理'), findsOneWidget);

    await tester.tap(find.text('测试发送'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
    expect(calledActions, contains('ch-test'));

    await tester.tap(find.text('一键安装'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
    expect(calledActions, contains('pl-install'));

    // 已安装未启用 -> 启动调用 enable；运行中 -> 停止调用 disable（不发 start/stop）
    await tester.tap(find.text('启动'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
    expect(calledActions, contains('pl-enable'));

    await tester.tap(find.text('停止'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
    expect(calledActions, contains('pl-disable'));

    // 切回任务并验证删除二次确认与空态落位通知渠道页
    await tester.tap(find.text('每日依赖与安全巡检'));
    await tester.pump();
    await tester.tap(find.byTooltip('删除定时任务'));
    await tester.pumpAndSettle();
    expect(find.text('确认删除定时任务？'), findsOneWidget);
    await tester.tap(find.text('确认删除'));
    await tester.pumpAndSettle();
    expect(calledActions, contains('delete-schedule'));
    expect(find.byType(AutomationChannelsPanel), findsOneWidget);

    // 等待 DesktopToastHost 3s 自动关闭计时器自然完成
    await tester.pump(const Duration(seconds: 4));
  });

  testWidgets('DesktopAutomation 运行中任务触发 4 秒自动静默轮询并在销毁时清理', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1440, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    var listCalls = 0;
    final client = MockClient((req) async {
      if (req.url.path == '/schedules') {
        listCalls++;
        return http.Response(
          jsonEncode({
            'ok': true,
            'items': [
              {
                'id': 'sch-run',
                'version': 1,
                'name': '运行中构建监控',
                'status': 'active',
                'executionMode': 'assistant',
                'prompt': '监控构建状态',
                'activeRun': {
                  'id': 'run-live',
                  'scheduleId': 'sch-run',
                  'status': 'running',
                },
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (req.url.path == '/schedule-runs') {
        return http.Response(
          jsonEncode({'ok': true, 'items': []}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (req.url.path == '/notification-channels') {
        return http.Response(
          jsonEncode({'ok': true, 'channels': []}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (req.url.path == '/channel-plugins') {
        return http.Response(
          jsonEncode({'ok': true, 'plugins': []}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      return http.Response('{"ok":true}', 200);
    });
    addTearDown(client.close);

    final data = DesktopData(
      _endpoint,
      api: GatewayApi(environment: _FakeEnv(client)),
    );
    await tester.pumpWidget(wrap(DesktopAutomation(data: data)));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.text('运行中'), findsOneWidget);
    expect(find.text('正在执行中'), findsOneWidget);
    final initialCalls = listCalls;

    await tester.pump(const Duration(seconds: 4));
    await tester.pump(const Duration(milliseconds: 50));
    expect(listCalls, greaterThan(initialCalls));
  });
}

final class _FakeEnv extends GatewayApiEnvironment {
  _FakeEnv(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}
