// ignore_for_file: depend_on_referenced_packages

import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/gateway/desktop_gateway.dart';
import 'package:rcodex_desktop/platform/desktop_window.dart';
import 'package:rcodex_desktop/shell/desktop_shell.dart';
import 'package:rcodex_desktop/shell/desktop_titlebar.dart';
import 'package:rcodex_desktop/views/desktop_file_preview.dart';
import 'package:rcodex_desktop/views/desktop_system.dart';
import 'package:rcodex_desktop/views/system/desktop_gateway_scope.dart';
import 'package:rcodex_desktop/views/system/system_remote_nodes_section.dart';
import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

DesktopGatewayActions _noopActions() => (
  startStop: () {},
  restart: () {},
  attach: () {},
  log: () {},
  copy: () {},
  console: () {},
);

Future<(Directory, DesktopGateway, DesktopWindow)> _createTestHarness(
  WidgetTester tester, {
  bool persistGateway = false,
}) async {
  late Directory tempDir;
  late DesktopGateway gateway;
  late DesktopWindow window;
  await tester.runAsync(() async {
    tempDir = await Directory.systemTemp.createTemp('rcodex-space-test-');
    final supervisor = GatewaySupervisor(
      paths: GatewayWorkerPaths(
        Directory('${tempDir.path}/gw'),
        reuseLegacyData: false,
      ),
      distribution: GatewayWorkerDistribution(
        nodeExecutable: '${tempDir.path}/node',
        gatewayDirectory: '${tempDir.path}/dist',
      ),
    );
    gateway = DesktopGateway(
      supervisor,
      connectionStorage: persistGateway ? File('${tempDir.path}/conn.json') : null,
    );
    window = DesktopWindow(File('${tempDir.path}/prefs.json'));
  });
  addTearDown(() async {
    await tester.runAsync(() async {
      window.dispose();
      await gateway.shutdown();
      if (await tempDir.exists()) {
        await tempDir.delete(recursive: true);
      }
    });
  });
  return (tempDir, gateway, window);
}

void main() {
  testWidgets('DesktopWindow 缩放范围校验 80%~130% 与持久化', (tester) async {
    final (tempDir, _, window) = await _createTestHarness(tester);
    expect(window.zoomFactor, 1.0);
    expect(window.zoomPercent, 100);

    window.setZoomFactor(0.5);
    expect(window.zoomFactor, 0.80);
    expect(window.zoomPercent, 80);

    window.setZoomFactor(2.0);
    expect(window.zoomFactor, 1.30);
    expect(window.zoomPercent, 130);

    window.resetZoom();
    expect(window.zoomFactor, 1.0);

    window.zoomIn();
    expect(window.zoomPercent, 110);

    await tester.runAsync(() => window.flush());
    final raw = await tester.runAsync(
      () => File('${tempDir.path}/prefs.json').readAsString(),
    );
    final saved = jsonDecode(raw!) as Map<String, dynamic>;
    expect(saved['zoomFactor'], closeTo(1.1, 0.001));
  });

  test('isDesktopLocalEndpoint 代理远程主机时严格禁止本机直读', () {
    const localDirect = AuthConfig(
      baseUrl: 'http://127.0.0.1:59123',
      username: 'local',
      token: 'tok',
    );
    expect(isDesktopLocalEndpoint(localDirect), isTrue);
    expect(
      isDesktopLocalEndpoint(localDirect.copyWith(activeRemoteNodeId: 'local')),
      isTrue,
    );
    expect(
      isDesktopLocalEndpoint(
        localDirect.copyWith(activeRemoteNodeId: 'node-ssh-1'),
      ),
      isFalse,
    );
    expect(
      isDesktopLocalEndpoint(
        const AuthConfig(
          baseUrl: 'https://studio.example.com:8787',
          username: 'u',
          token: 't',
        ),
      ),
      isFalse,
    );
  });

  testWidgets('DesktopTitlebar 空间切换器三分区、非关闭缩放控制与管理空间弹窗联动', (tester) async {
    tester.view.physicalSize = const Size(1440, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final (_, gateway, window) = await _createTestHarness(tester);
    await tester.runAsync(
      () => gateway.saveRemoteProfile(
        id: 'node-studio',
        name: 'Studio Gateway',
        baseUrl: 'https://studio.example.com:8787',
        token: 'tok-1',
      ),
    );

    var reloaded = 0;
    var checkedUpdates = 0;
    var quitCount = 0;
    final worker = DesktopWorkerState(
      const GatewayWorkerSnapshot(
        GatewayWorkerStatus.running,
        mode: GatewayWorkerMode.managed,
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: DesktopGatewayScope(
          gateway: gateway,
          child: Scaffold(
            body: DesktopTitlebar(
              window: window,
              worker: worker,
              approvals: 0,
              busy: false,
              appVersion: '2.1.0',
              openSystem: () {},
              onReload: () => reloaded++,
              onCheckUpdates: () => checkedUpdates++,
              onQuit: () => quitCount++,
              close: () {},
              gatewayActions: _noopActions(),
            ),
          ),
        ),
      ),
    );

    expect(find.text('本机工作区'), findsOneWidget);
    expect(find.text('· 本机'), findsOneWidget);

    // 打开空间切换器下拉菜单
    await tester.tap(find.text('本机工作区'));
    await tester.pumpAndSettle();

    final local = tester.widget<Text>(find.textContaining('内置工作区 · '));
    expect(local.style?.fontFamily, isNot(DesktopType.code.fontFamily));
    final remote = tester.widget<Text>(find.text('https://studio.example.com:8787'));
    expect(remote.style?.fontFamily, DesktopType.code.fontFamily);
    expect(find.text('Studio Gateway'), findsOneWidget);
    expect(find.text('新增空间'), findsOneWidget);
    expect(find.text('管理空间…'), findsOneWidget);
    expect(find.text('重新加载'), findsOneWidget);
    expect(find.text('缩放'), findsOneWidget);
    expect(find.text('100%'), findsOneWidget);
    expect(find.text('检查更新'), findsOneWidget);
    expect(find.text('v2.1.0'), findsOneWidget);
    expect(find.text('退出 $desktopAppName'), findsOneWidget);

    // 点击 + / % 重置不关闭弹出菜单
    await tester.tap(find.text('+'));
    await tester.pump();
    expect(find.text('110%'), findsOneWidget);
    expect(find.text('退出 $desktopAppName'), findsOneWidget);

    await tester.tap(find.text('110%'));
    await tester.pump();
    expect(find.text('100%'), findsOneWidget);
    expect(find.text('退出 $desktopAppName'), findsOneWidget);

    // 触发菜单项回调
    await tester.tap(find.text('重新加载'));
    await tester.pumpAndSettle();
    expect(reloaded, 1);

    await tester.tap(find.text('本机工作区'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('检查更新'));
    await tester.pumpAndSettle();
    expect(checkedUpdates, 1);

    await tester.tap(find.text('本机工作区'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('退出 $desktopAppName'));
    await tester.pumpAndSettle();
    expect(quitCount, 1);

    // 打开管理空间弹窗，验证本机改名与远程空间二次确认删除
    await tester.tap(find.text('本机工作区'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('管理空间…'));
    await tester.pumpAndSettle();
    expect(find.text('管理空间'), findsOneWidget);
    expect(find.text('1 / 20'), findsOneWidget);
    expect(find.text('内置'), findsOneWidget);
    expect(find.text('内置工作区 · 仅本机'), findsOneWidget);

    await tester.enterText(find.byType(TextField).first, '我的工作室长名称测试溢出校验单行省略');
    await tester.tap(find.text('保存名称'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 20));
    expect(gateway.localSpaceDisplayName, '我的工作室长名称测试溢出校验单行省略');

    await tester.enterText(find.byType(TextField).first, '我的工作室');
    await tester.tap(find.text('保存名称'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 20));
    expect(gateway.localSpaceDisplayName, '我的工作室');

    await tester.tap(find.text('Studio Gateway'));
    await tester.pump();
    await tester.tap(find.text('删除空间'));
    await tester.pump();
    final confirmDelete = find.text('长按确认删除');
    expect(confirmDelete, findsOneWidget);
    final hold = await tester.startGesture(tester.getCenter(confirmDelete));
    await tester.pump(const Duration(milliseconds: 200));
    expect(gateway.remoteProfiles, isNotEmpty);
    await tester.pump(const Duration(milliseconds: 1300));
    await tester.pump();
    await hold.up();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 20));
    expect(gateway.remoteProfiles, isEmpty);

    await tester.tap(find.byTooltip('关闭'));
    await tester.pumpAndSettle();
    expect(find.text('我的工作室'), findsOneWidget);
  });

  testWidgets('SystemRemoteNodesSection SSH 探测/连接/切换主机与 DesktopShell 顶部横幅切回本机', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1440, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final (_, gateway, window) = await _createTestHarness(tester);
    var nodeStatus = 'disconnected';
    var connectCalls = 0;

    Map<String, dynamic> nodeJson() => {
      'id': 'node-studio',
      'name': 'Mac Studio',
      'sshHost': 'studio.local',
      'hostname': '192.168.10.22',
      'port': 22,
      'user': 'abner',
      'remotePort': 8787,
      'autoStartRemoteGateway': true,
      'hasRemoteToken': true,
      'status': nodeStatus,
      'remoteVersion': nodeStatus == 'connected' ? '2.0.12' : null,
      'latencyMs': nodeStatus == 'connected' ? 14 : null,
    };

    final client = MockClient((request) async {
      final path = request.url.path;
      if (path == '/nodes' && request.method == 'GET') {
        return http.Response(
          jsonEncode([nodeJson()]),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/nodes/ssh-candidates') {
        return http.Response(
          jsonEncode([
            {
              'alias': 'build-box',
              'hostname': '10.0.0.9',
              'alreadyImported': false,
            },
          ]),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/nodes/node-studio/probe') {
        return http.Response(
          jsonEncode({
            'sshReachable': true,
            'nodeVersion': 'v22.12.0',
            'gatewayRunning': true,
            'remoteHealthOk': true,
            'diagnostics': [
              'remote_node_ssh_reachable',
              'remote_node_gateway_ready',
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/nodes/node-studio/connect') {
        connectCalls++;
        nodeStatus = 'connected';
        return http.Response(
          jsonEncode(nodeJson()),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/nodes/node-studio/disconnect') {
        nodeStatus = 'disconnected';
        return http.Response(
          jsonEncode(nodeJson()),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/sessions' ||
          path == '/user-plugins' ||
          path == '/memory/v2/proposals' ||
          path == '/system/diagnostics') {
        return http.Response(
          jsonEncode({
            'sessions': [],
            'plugins': [],
            'items': [],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      return http.Response('{}', 200);
    });
    addTearDown(client.close);

    const baseEndpoint = AuthConfig(
      baseUrl: 'http://127.0.0.1:8787',
      username: 'tester',
      token: 'tok',
    );
    final data = DesktopData(
      baseEndpoint,
      api: GatewayApi(environment: _FakeGatewayEnv(client)),
    );
    final worker = DesktopWorkerState(
      const GatewayWorkerSnapshot(
        GatewayWorkerStatus.running,
        mode: GatewayWorkerMode.managed,
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: DesktopGatewayScope(
          gateway: gateway,
          child: Scaffold(
            body: DesktopShell(
              data: data,
              worker: worker,
              busy: false,
              history: const [],
              actions: _noopActions(),
              closeWindow: () {},
              quit: () {},
              theme: ThemeMode.light,
              onTheme: (_) {},
              onApprovalsChanged: (_) {},
              window: window,
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));

    // 导航到 设置 → 远程主机
    await tester.tap(find.text('设置'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    await tester.tap(find.text('远程主机'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 80));

    expect(find.byType(SystemRemoteNodesSection), findsOneWidget);
    expect(find.text('Mac Studio'), findsOneWidget);
    expect(find.text('未连接'), findsOneWidget);
    final sshAddr = tester.widget<Text>(find.text('studio.local:8787'));
    expect(sshAddr.maxLines, 1);
    expect(sshAddr.overflow, TextOverflow.ellipsis);
    final removeBtn = tester.widget<DesktopButton>(
      find.widgetWithText(DesktopButton, '移除'),
    );
    expect(removeBtn.kind, DesktopButtonKind.ghost);

    // 环境探测中文诊断卡片
    await tester.tap(find.text('探测环境'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(find.text('SSH 连接正常'), findsOneWidget);
    expect(find.text('远端 Gateway 已就绪'), findsOneWidget);

    // 连接并切换至该远程主机
    await tester.tap(find.text('连接'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(connectCalls, 1);
    expect(find.text('已连接'), findsOneWidget);

    await tester.tap(find.text('切换到此主机'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(gateway.isUsingRemoteNode, isTrue);
    expect(gateway.activeRemoteNodeId, 'node-studio');
    expect(find.text('远程 · Mac Studio'), findsOneWidget);
    expect(tester.getSize(find.text('远程 · Mac Studio')).width, greaterThan(600));
    expect(find.text('切回本机'), findsOneWidget);

    // 顶部横幅一键切回本机
    await tester.tap(find.text('切回本机'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(gateway.isUsingRemoteNode, isFalse);
    expect(gateway.activeRemoteNodeId, isNull);
    expect(find.text('远程 · Mac Studio'), findsNothing);
  });
}

final class _FakeGatewayEnv extends GatewayApiEnvironment {
  _FakeGatewayEnv(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}
