// ignore_for_file: depend_on_referenced_packages

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/gateway/desktop_gateway.dart';
import 'package:rcodex_desktop/shell/desktop_shell.dart';
import 'package:rcodex_desktop/views/plugins/plugin_page_view.dart';
import 'package:rcodex_desktop/views/plugins/plugins_view.dart';
import 'package:rcodex_desktop/views/skills/skills_view.dart';
import 'package:rcodex_desktop/views/templates/templates_view.dart';
import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/user_plugin.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

const _endpoint = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'test-token',
);

void main() {
  Widget wrap(Widget child) => MaterialApp(
    theme: rcodexDesktopTheme(Brightness.dark, accent: DesktopAccent.graphite),
    home: Scaffold(body: child),
  );

  testWidgets('DesktopTemplatesView 渲染角色模板与团队蓝图双 Tab 并支持一键应用蓝图向导', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1440, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    var applied = false;
    Map<String, dynamic>? hiredPayload;
    final client = MockClient((request) async {
      final path = request.url.path;
      if (path == '/templates/roles') {
        return http.Response(
          jsonEncode({
            'counts': {'all': 1, 'builtin': 1, 'custom': 0},
            'roles': [
              {
                'id': 'role-arch',
                'source': 'builtin',
                'readonly': true,
                'name': '系统架构师',
                'description': '负责架构设计与技术评审',
                'category': 'engineering',
                'recommendedRole': 'lead',
                'avatar': {
                  'presetId': 'architect',
                  'mediaUrl': '/taskbots/avatars/preset-architect.webp',
                  'mediaKind': 'image',
                },
                'updatedAt': '2026-12-11T00:00:00Z',
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/templates/roles/role-arch') {
        return http.Response(
          jsonEncode({
            'role': {
              'id': 'role-arch',
              'source': 'builtin',
              'readonly': true,
              'name': '系统架构师',
              'description': '负责架构设计与技术评审',
              'category': 'engineering',
              'recommendedRole': 'lead',
              'recommendedSkills': ['archify'],
              'avatar': {
                'presetId': 'architect',
                'mediaUrl': '/taskbots/avatars/preset-architect.webp',
                'mediaKind': 'image',
              },
              'identity': 'ID-ARCH',
              'soul': 'SOUL-ARCH',
              'updatedAt': '2026-12-11T00:00:00Z',
            },
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/taskbots' && request.method == 'POST') {
        hiredPayload = jsonDecode(request.body) as Map<String, dynamic>;
        return http.Response(
          jsonEncode({
            'ok': true,
            'bot': {'id': 'bot-arch-1', 'name': '系统架构师'},
            'missingSkills': ['archify'],
          }),
          201,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/templates/blueprints') {
        return http.Response(
          jsonEncode({
            'counts': {'all': 1, 'builtin': 1, 'custom': 0},
            'blueprints': [
              {
                'id': 'bp-fullstack',
                'source': 'builtin',
                'readonly': true,
                'name': '全栈交付小队',
                'description': '架构师+研发+测试协同闭环',
                'category': 'engineering',
                'memberCount': 2,
                'requiresWorkspace': false,
                'updatedAt': '2026-12-11T00:00:00Z',
                'memberPreviews': [
                  {
                    'memberKey': 'm1',
                    'name': '架构师',
                    'role': 'lead',
                    'handle': 'arch',
                    'focus': '架构设计',
                    'avatar': {
                      'presetId': 'architect',
                      'mediaUrl': '/taskbots/avatars/preset-architect.webp',
                      'mediaKind': 'image',
                    },
                  },
                ],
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
                'label': 'Anthropic',
                'enabled': true,
                'defaultModel': 'claude-sonnet-4-5',
                'models': [
                  {'id': 'claude-sonnet-4-5', 'label': 'claude-sonnet-4-5'},
                ],
                'capabilities': {'runtimeConfig': <String, dynamic>{}},
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/templates/blueprints/bp-fullstack') {
        return http.Response(
          jsonEncode({
            'blueprint': {
              'id': 'bp-fullstack',
              'source': 'builtin',
              'name': '全栈交付小队',
              'description': '架构师+研发+测试协同闭环',
              'category': 'engineering',
              'updatedAt': '2026-12-11T00:00:00Z',
              'orchestration': {
                'autonomousEnabled': true,
                'maxAutonomousHops': 3,
                'guidelines': '先评审方案再提交测试验证。',
              },
              'members': [
                {
                  'memberKey': 'm1',
                  'name': '架构师',
                  'role': 'lead',
                  'handle': 'arch',
                  'focus': '架构设计',
                  'recommendedSkills': ['archify'],
                  'avatar': {
                    'presetId': 'architect',
                    'mediaUrl': '/taskbots/avatars/preset-architect.webp',
                    'mediaKind': 'image',
                  },
                  'identity': 'ID',
                  'soul': 'SOUL',
                },
              ],
            },
            'reusableBots': <String, dynamic>{},
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/templates/blueprints/bp-fullstack/apply') {
        applied = true;
        return http.Response(
          jsonEncode({
            'group': {
              'id': 'g-new',
              'name': '全栈交付小队',
              'workspacePath': '/repo',
              'worktreeMode': 'isolated',
              'members': const [],
            },
            'createdBots': const [],
            'reusedBots': const [],
            'missingSkills': const [],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      return http.Response('{}', 200);
    });
    addTearDown(client.close);

    final data = DesktopData(
      _endpoint,
      api: GatewayApi(environment: _TestEnvironment(client)),
    );

    await tester.pumpWidget(wrap(DesktopTemplatesView(data: data)));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 80));

    expect(find.text('人才市场'), findsOneWidget);
    expect(find.text('专家团队 1'), findsOneWidget);
    expect(find.text('专家角色 1'), findsOneWidget);
    expect(find.text('全部分类'), findsOneWidget);
    expect(find.text('官方'), findsWidgets);
    expect(find.text('全栈交付小队'), findsWidgets);
    expect(find.text('成员分工（1 位）'), findsOneWidget);
    expect(find.text('群协作规约'), findsOneWidget);
    final bpAvatars = tester
        .widgetList<DesktopBotAvatar>(find.byType(DesktopBotAvatar))
        .toList();
    expect(bpAvatars, isNotEmpty);
    for (final avatarWidget in bpAvatars) {
      expect(avatarWidget.imageHeaders, {'Authorization': 'Bearer test-token'});
      expect(
        avatarWidget.avatar?.mediaUrl,
        'http://127.0.0.1:8787/taskbots/avatars/preset-architect.webp',
      );
    }

    // 点击右栏吸底「一键组建」打开 1:1 组建团队弹窗
    await tester.tap(find.text('一键组建'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 80));
    expect(find.text('组建团队：全栈交付小队'), findsOneWidget);
    expect(find.text('默认模型'), findsOneWidget);
    expect(find.text('工作目录'), findsOneWidget);
    expect(find.text('浏览'), findsOneWidget);
    expect(find.text('协作规约与高级设置'), findsOneWidget);

    await tester.tap(find.text('一键组建').last);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(applied, isTrue);

    // 切换至「专家角色 1」Tab，验证右栏详情与「聘用为智能体」契约
    await tester.tap(find.text('专家角色 1'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 80));
    expect(find.text('系统架构师'), findsWidgets);
    expect(find.text('角色身份与职责'), findsOneWidget);
    expect(find.text('工作原则'), findsOneWidget);
    expect(find.text('负责人'), findsWidgets);
    final roleAvatars = tester
        .widgetList<DesktopBotAvatar>(find.byType(DesktopBotAvatar))
        .toList();
    expect(roleAvatars.length, greaterThanOrEqualTo(2));
    for (final avatarWidget in roleAvatars) {
      expect(avatarWidget.imageHeaders, {'Authorization': 'Bearer test-token'});
      expect(
        avatarWidget.avatar?.mediaUrl,
        'http://127.0.0.1:8787/taskbots/avatars/preset-architect.webp',
      );
    }

    await tester.tap(find.text('聘用为智能体'));
    await tester.pump();
    expect(find.text('确认聘用'), findsOneWidget);
    await tester.tap(find.text('确认聘用'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(hiredPayload, isNotNull);
    expect(hiredPayload!['roleTemplateId'], 'role-arch');
    expect(hiredPayload!['name'], '系统架构师');
    expect(hiredPayload!.containsKey('description'), isTrue);
    expect(hiredPayload!.containsKey('identity'), isTrue);
    expect(hiredPayload!.containsKey('soul'), isTrue);
    expect(hiredPayload!.containsKey('skills'), isFalse);
    expect(find.textContaining('缺失推荐技能：archify'), findsOneWidget);
    await tester.pump(const Duration(seconds: 4));
  });

  testWidgets('DesktopSkillsView 渲染统一技能库与 MCP 服务双 Tab 并支持连通测试', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1440, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    var tested = false;
    final client = MockClient((request) async {
      final path = request.url.path;
      if (path == '/skill-center/skills') {
        return http.Response(
          jsonEncode({
            'items': [
              {
                'id': 'sk1',
                'name': 'archify',
                'description': '生成架构图',
                'origin': 'custom',
                'enabled': true,
                'bindings': {'scope': 'global', 'runtimes': ['codex']},
                'projections': [
                  {'runtime': 'codex', 'mode': 'symlink', 'state': 'projected'},
                ],
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/skill-center/mcp-servers') {
        return http.Response(
          jsonEncode({
            'items': [
              {
                'id': 'mcp1',
                'name': 'context7',
                'transport': 'stdio',
                'command': 'npx',
                'args': ['-y', '@upstash/context7-mcp'],
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/skill-center/mcp-servers/mcp1/test') {
        tested = true;
        return http.Response(
          jsonEncode({'ok': true, 'toolCount': 2, 'latencyMs': 42}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      return http.Response('{}', 200);
    });
    addTearDown(client.close);

    final data = DesktopData(
      _endpoint,
      api: GatewayApi(environment: _TestEnvironment(client)),
    );

    await tester.pumpWidget(wrap(DesktopSkillsView(data: data)));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.text('技能'), findsNWidgets(2));
    expect(find.text('archify'), findsOneWidget);

    // 打开「绑定」抽屉，切换「按作用域绑定」并验证 4 维子 Tab
    await tester.tap(find.text('绑定'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    await tester.tap(find.text('按作用域绑定'));
    await tester.pump();
    expect(find.textContaining('项目 ('), findsOneWidget);
    expect(find.textContaining('智能体 ('), findsOneWidget);
    expect(find.textContaining('协作群 ('), findsOneWidget);
    expect(find.textContaining('会话 ('), findsOneWidget);
    await tester.tap(find.text('取消').last);
    await tester.pump();
    expect(find.text('放弃未保存更改？'), findsOneWidget);
    await tester.tap(find.text('放弃关闭'));
    await tester.pump();

    // 打开「发现本地技能」抽屉，验证双方式单选纳管卡片
    await tester.tap(find.byTooltip('更多操作'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('发现本地技能'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(find.text('移动并统一托管'), findsOneWidget);
    expect(find.text('保留原路径软链'), findsOneWidget);
    expect(find.text('本地暂未发现待纳管技能'), findsOneWidget);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pump();

    await tester.tap(find.text('MCP'));
    await tester.pump();
    expect(find.text('context7'), findsOneWidget);

    await tester.tap(find.text('测试连通'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(tested, isTrue);
    await tester.pump(const Duration(seconds: 4));
  });

  testWidgets('DesktopPluginsView 1:1 渲染已安装/权限确认/回滚/审计抽屉/执行日志与市场抽屉', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1440, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    var confirmedPermission = false;
    var rolledBack = false;
    var rescanned = false;

    final client = MockClient((request) async {
      final path = request.url.path;
      if (path == '/user-plugins') {
        return http.Response(
          jsonEncode({
            'pluginsDir': '/tmp/plugins',
            'plugins': [
              {
                'id': 'plg-1',
                'name': 'git-insights',
                'version': '1.1.0',
                'previousVersion': '1.0.0',
                'canRollback': true,
                'description': '提交趋势分析插件',
                'source': 'git',
                'trustTier': 'verified',
                'enabled': confirmedPermission,
                'needsPermissionConfirm': !confirmedPermission,
                'declaredCapabilities': ['workspace:read', 'network:egress'],
                'addedCapabilities': ['network:egress'],
                'approvedCapabilities': ['workspace:read'],
                'networkEgressAllowlist': ['api.github.com'],
                'hasUpdate': true,
                'availableUpdate': {'version': '1.2.0'},
                'capabilities': {
                  'panels': [
                    {'id': 'main', 'title': '洞察看板', 'location': 'page'},
                  ],
                  'commands': [
                    {'id': 'cmd-1', 'title': '分析提交'},
                  ],
                },
                'recentLogs': [
                  {
                    'event': 'session.start',
                    'status': 'success',
                    'durationMs': 18,
                    'timestamp': '2026-12-12 01:00:00',
                  },
                ],
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/user-plugins/plg-1/enable') {
        final body = jsonDecode(request.body) as Map<String, dynamic>;
        confirmedPermission = body['confirmPermissions'] == true;
        return http.Response(
          jsonEncode({'ok': true}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/user-plugins/plg-1/rollback') {
        rolledBack = true;
        return http.Response(
          jsonEncode({'ok': true}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/user-plugins/plg-1/audit') {
        return http.Response(
          jsonEncode({
            'entries': [
              {
                'action': 'enable',
                'status': 'ok',
                'capability': 'workspace:read',
                'timestamp': '01:00:00',
                'detail': '用户已确认权限',
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/user-plugins/rescan') {
        rescanned = true;
        return http.Response(
          jsonEncode({'pluginsDir': '/tmp/plugins', 'plugins': const []}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/user-plugins/marketplaces') {
        return http.Response(
          jsonEncode({
            'items': [
              {
                'id': 'official',
                'name': '官方市场',
                'url': 'https://github.com/rcodex/market.git',
                'builtin': true,
                'pluginCount': 1,
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/user-plugins/marketplaces/catalog') {
        return http.Response(
          jsonEncode({
            'items': [
              {
                'id': 'cat-1',
                'name': 'docker-monitor',
                'version': '0.2.0',
                'description': '容器监控插件',
                'author': 'rCodex Team',
                'marketId': 'official',
                'marketName': '官方市场',
                'verified': true,
                'capabilities': ['exec'],
                'contributesSummary': ['Panel 面板', 'Command 命令'],
                'repoUrl': 'https://example.com/docker-monitor.git',
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      return http.Response('{}', 200);
    });
    addTearDown(client.close);

    final data = DesktopData(
      _endpoint,
      api: GatewayApi(environment: _TestEnvironment(client)),
    );

    var openedSkills = 0;
    await tester.pumpWidget(
      wrap(
        DesktopPluginsView(
          data: data,
          onOpenSkills: () => openedSkills += 1,
          sandboxWebViewBuilder: (_, html, _) => Text('SANDBOX:$html'),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 80));

    expect(find.text('插件'), findsOneWidget);
    expect(find.text('共 1 个 · 已启用 0 个'), findsOneWidget);
    expect(find.text('仅看异常 (1)'), findsOneWidget);
    expect(find.text('前往技能中心'), findsOneWidget);
    expect(find.text('git-insights'), findsOneWidget);
    expect(find.text('官方认证'), findsOneWidget);
    expect(find.text('可更新 v1.2.0'), findsOneWidget);
    expect(find.text('新增权限待确认'), findsOneWidget);
    expect(find.text('面板 ×1'), findsOneWidget);
    expect(find.text('命令 ×1'), findsOneWidget);

    await tester.tap(find.text('前往技能中心'));
    expect(openedSkills, 1);

    // 1. W2B-P0-1：权限确认二次弹窗
    await tester.tap(find.text('审核权限'));
    await tester.pumpAndSettle();
    expect(find.textContaining('新增权限确认'), findsOneWidget);
    expect(find.text('高权限'), findsOneWidget);
    await tester.tap(find.text('确认新权限并恢复'));
    await tester.pumpAndSettle();
    expect(confirmedPermission, isTrue);

    // 2. PLG-P0-3：… 更多操作菜单内触发回滚
    await tester.tap(find.byTooltip('更多操作'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('回滚至 v1.0.0'));
    await tester.pumpAndSettle();
    expect(find.textContaining('回滚「git-insights」至上一版本'), findsOneWidget);
    await tester.tap(find.text('确认回滚'));
    await tester.pumpAndSettle();
    expect(rolledBack, isTrue);

    // 3. PLG-P0-3：… 菜单打开 440px 权限审计抽屉
    await tester.tap(find.byTooltip('更多操作'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('权限与审计'));
    await tester.pumpAndSettle();
    expect(find.textContaining('权限与审计 · git-insights'), findsOneWidget);
    expect(find.text('用户已确认权限'), findsOneWidget);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();

    // 4. PLG-P0-3：… 菜单打开 576px 执行日志弹窗
    await tester.tap(find.byTooltip('更多操作'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('查看日志'));
    await tester.pumpAndSettle();
    expect(find.textContaining('执行日志 · git-insights'), findsOneWidget);
    await tester.tap(find.byTooltip('关闭').last);
    await tester.pumpAndSettle();

    // 5. PLG-P0-4：+ 添加插件下拉菜单 -> 512px 添加插件 3 Tab（含空输入禁用与折叠高级选项）
    await tester.tap(find.text('添加插件'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('从 Git 安装'));
    await tester.pumpAndSettle();
    expect(find.text('从 Git 安装'), findsOneWidget);
    expect(find.text('本地导入'), findsOneWidget);
    expect(find.text('开发者模式'), findsOneWidget);
    expect(find.text('高级选项'), findsOneWidget);
    final installBtn = tester.widget<DesktopButton>(
      find.ancestor(
        of: find.text('安装'),
        matching: find.byType(DesktopButton),
      ),
    );
    expect(installBtn.onPressed, isNull);
    await tester.tap(find.text('本地导入'));
    await tester.pump();
    expect(find.text('/tmp/plugins'), findsWidgets);
    await tester.tap(find.text('扫描插件目录'));
    await tester.pumpAndSettle();
    expect(rescanned, isTrue);

    // 6. PLG-P0-1 / PLG-P1-1：插件市场 2 列栅格、管理市场源弹窗与 400px 详情抽屉
    await tester.tap(find.text('插件市场'));
    await tester.pumpAndSettle();
    expect(find.text('docker-monitor'), findsOneWidget);
    expect(find.text('查看详情'), findsOneWidget);
    await tester.tap(find.text('查看详情'));
    await tester.pumpAndSettle();
    expect(find.text('一键安装'), findsOneWidget);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(find.text('一键安装'), findsNothing);

    await tester.tap(find.text('管理市场源'));
    await tester.pumpAndSettle();
    expect(find.textContaining('管理市场源 (1)'), findsOneWidget);
    await tester.tap(find.text('完成'));
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 4));
  });

  testWidgets('DesktopPluginPageView 渲染沙箱页与不可用空态，DesktopShell 能力配置排序与徽章正确', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1440, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    var openPluginsCount = 0;
    await tester.pumpWidget(
      wrap(
        DesktopPluginPageView(
          data: null,
          plugin: null,
          panel: null,
          onOpenPlugins: () => openPluginsCount += 1,
        ),
      ),
    );
    expect(find.text('当前扩展页面不可用'), findsOneWidget);
    await tester.tap(find.text('前往插件管理'));
    expect(openPluginsCount, 1);

    final client = MockClient((request) async {
      final path = request.url.path;
      if (path == '/user-plugins') {
        return http.Response(
          jsonEncode({
            'plugins': [
              {
                'id': 'plg-page',
                'name': 'workspace-insights',
                'enabled': true,
                'needsPermissionConfirm': false,
                'capabilities': {
                  'panels': [
                    {'id': 'dash', 'title': '研发仪表盘', 'location': 'page'},
                  ],
                },
              },
              {
                'id': 'plg-warn',
                'name': 'warn-plugin',
                'enabled': false,
                'needsPermissionConfirm': true,
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/memory/v2/proposals') {
        return http.Response(
          jsonEncode({
            'items': [
              {'id': 'p1', 'title': '待审1', 'status': 'pending'},
              {'id': 'p2', 'title': '待审2', 'status': 'pending'},
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/user-plugins/plg-page/panels/dash/bundle') {
        return http.Response('<h1>Sandbox Body</h1>', 200);
      }
      return http.Response('{}', 200);
    });
    addTearDown(client.close);

    final data = DesktopData(
      _endpoint,
      api: GatewayApi(environment: _TestEnvironment(client)),
    );
    const plugin = UserPluginModel(
      id: 'plg-page',
      name: 'workspace-insights',
      enabled: true,
    );
    const panel = PluginPanelDefModel(
      id: 'dash',
      title: '研发仪表盘',
      location: 'page',
    );
    await tester.pumpWidget(
      wrap(
        DesktopPluginPageView(
          data: data,
          plugin: plugin,
          panel: panel,
          onOpenPlugins: () {},
          webViewBuilder: (_, html, _) => Text('SANDBOX:$html'),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(
      find.textContaining(r'\u003ch1\u003eSandbox Body\u003c/h1\u003e'),
      findsOneWidget,
    );
    expect(find.textContaining('rcodex-host-theme'), findsOneWidget);
    expect(find.textContaining('allow-scripts allow-forms'), findsOneWidget);

    // 验证 DesktopShell 能力配置严格排序：人才市场 → 技能 → 插件 → 定时任务 → 记忆 → 模型服务
    final worker = DesktopWorkerState(
      const GatewayWorkerSnapshot(GatewayWorkerStatus.stopped),
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: DesktopShell(
          data: data,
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
          onApprovalsChanged: (_) {},
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 80));

    final yTemplates = tester.getTopLeft(find.text('人才市场')).dy;
    final ySkills = tester.getTopLeft(find.text('技能')).dy;
    final yPlugins = tester.getTopLeft(find.text('插件')).dy;
    final yAutomation = tester.getTopLeft(find.text('定时任务')).dy;
    final yMemory = tester.getTopLeft(find.text('记忆')).dy;
    final yProviders = tester.getTopLeft(find.text('模型服务')).dy;
    expect(yTemplates < ySkills, isTrue);
    expect(ySkills < yPlugins, isTrue);
    expect(yPlugins < yAutomation, isTrue);
    expect(yAutomation < yMemory, isTrue);
    expect(yMemory < yProviders, isTrue);
    // 记忆待审提案数量徽章与扩展工具动态入口已接通
    expect(find.text('2'), findsOneWidget);
    expect(find.text('扩展工具'), findsOneWidget);
    expect(find.text('研发仪表盘'), findsOneWidget);
  });
}

final class _TestEnvironment extends GatewayApiEnvironment {
  _TestEnvironment(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}
