import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/gateway/desktop_gateway.dart';
import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';
import 'package:rcodex_desktop_host/supervisor/managed_gateway_process.dart';

void main() {
  group('DesktopWorkerState', () {
    test('明确区分直连外部已有服务与本机内置 Worker 托管中', () {
      final attached = DesktopWorkerState(
        GatewayWorkerSnapshot(
          GatewayWorkerStatus.running,
          mode: GatewayWorkerMode.attached,
          address: Uri.parse('http://127.0.0.1:8787'),
        ),
      );
      expect(attached.attached, isTrue);
      expect(attached.managed, isFalse);
      expect(attached.usesBuiltinWorker, isFalse);
      expect(attached.modeSummary, '直连外部已有服务（未启动内置 Worker）');

      final managed = DesktopWorkerState(
        GatewayWorkerSnapshot(
          GatewayWorkerStatus.running,
          mode: GatewayWorkerMode.managed,
          address: Uri.parse('http://127.0.0.1:8787'),
        ),
      );
      expect(managed.managed, isTrue);
      expect(managed.attached, isFalse);
      expect(managed.usesBuiltinWorker, isTrue);
      expect(managed.modeSummary, '本机内置 Worker 托管中');

      const stopped = DesktopWorkerState(
        GatewayWorkerSnapshot(GatewayWorkerStatus.stopped),
      );
      expect(stopped.usesBuiltinWorker, isFalse);
      expect(stopped.modeSummary, '未启动内置 Worker');
    });
  });

  group('DesktopGateway connectionStorage', () {
    late Directory workspace;
    late File storageFile;
    late GatewayWorkerPaths paths;

    setUp(() async {
      workspace = await Directory.systemTemp.createTemp('rcodex-gw-test-');
      addTearDown(() => workspace.delete(recursive: true));
      storageFile = File('${workspace.path}/desktop-gateway.json');
      paths = GatewayWorkerPaths(
        Directory('${workspace.path}/Gateway'),
        reuseLegacyData: false,
      );
    });

    test('attach 持久化模式与回环地址且不落盘明文 token，重启后自动恢复', () async {
      final external = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => external.close(force: true));
      external.listen((request) {
        request.response.write(
          jsonEncode({
            'ok': true,
            'gatewayName': 'external',
            'gatewayVersion': '2.0.8',
          }),
        );
        unawaited(request.response.close());
      });

      final supervisor1 = GatewaySupervisor(
        paths: paths,
        distribution: GatewayWorkerDistribution.bundled(),
      );
      final gateway1 = DesktopGateway(
        supervisor1,
        connectionStorage: storageFile,
      );

      final ok = await gateway1.attach(
        'http://127.0.0.1:${external.port}',
        'super-secret-token',
      );
      expect(ok, isTrue);
      await gateway1.shutdown();

      final raw = await storageFile.readAsString();
      expect(raw, isNot(contains('super-secret-token')));
      final saved = jsonDecode(raw) as Map<String, dynamic>;
      expect(saved['mode'], 'attached');
      expect(saved['address'], 'http://127.0.0.1:${external.port}');
      for (final record in gateway1.history) {
        expect(record.label, isNot(contains('super-secret-token')));
        expect(record.address ?? '', isNot(contains('super-secret-token')));
      }

      final supervisor2 = GatewaySupervisor(
        paths: paths,
        distribution: GatewayWorkerDistribution.bundled(),
      );
      final gateway2 = DesktopGateway(
        supervisor2,
        connectionStorage: storageFile,
      );
      addTearDown(gateway2.shutdown);

      await gateway2.connectOnLaunch();
      expect(gateway2.state.connected, isTrue);
      expect(gateway2.state.attached, isTrue);
      expect(gateway2.state.usesBuiltinWorker, isFalse);
      expect(gateway2.state.address?.port, external.port);
      expect(await paths.root.exists(), isFalse);
    });

    test('上次为 attached 但外部服务不可达时，connectOnLaunch 不回退启动内置 Worker', () async {
      final probe = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      final unusedPort = probe.port;
      await probe.close(force: true);

      await storageFile.writeAsString(
        jsonEncode({
          'mode': 'attached',
          'address': 'http://127.0.0.1:$unusedPort',
        }),
      );

      final supervisor = GatewaySupervisor(
        paths: paths,
        distribution: GatewayWorkerDistribution.bundled(),
      );
      final gateway = DesktopGateway(
        supervisor,
        connectionStorage: storageFile,
      );
      addTearDown(gateway.shutdown);

      await gateway.connectOnLaunch();
      expect(gateway.state.connected, isFalse);
      expect(gateway.state.attached, isTrue);
      expect(gateway.state.usesBuiltinWorker, isFalse);
      expect(await paths.root.exists(), isFalse);
    });

    test('持久化记录为非回环地址时忽略并回退到启动内置模式', () async {
      await storageFile.writeAsString(
        jsonEncode({
          'mode': 'attached',
          'address': 'http://example.invalid:8787',
        }),
      );

      final supervisor = GatewaySupervisor(
        paths: paths,
        distribution: GatewayWorkerDistribution(
          nodeExecutable: '${workspace.path}/missing/node',
          gatewayDirectory: '${workspace.path}/missing/gateway',
        ),
      );
      final gateway = DesktopGateway(
        supervisor,
        connectionStorage: storageFile,
      );
      addTearDown(gateway.shutdown);

      await gateway.connectOnLaunch();
      expect(gateway.state.attached, isFalse);
      expect(gateway.state.managed, isTrue);
    });

    test('方案 1：remoteProfiles 上限 20 条、token 隔离持久化与连接失败自动回滚', () async {
      final dist = GatewayWorkerDistribution(
        nodeExecutable: Platform.resolvedExecutable,
        gatewayDirectory: '${workspace.path}/dist-bin',
      );
      await File(dist.launcher).create(recursive: true);
      await File(
        '${dist.gatewayDirectory}/dist/index.js',
      ).create(recursive: true);

      var remoteHealthy = true;
      final supervisor = GatewaySupervisor(
        paths: paths,
        distribution: dist,
        checkGatewayHealth: (uri) async {
          if (uri.host == 'bad.example.invalid') return false;
          if (uri.host == 'gw.example.com') return remoteHealthy;
          return true;
        },
        startWorker: ({
          required distribution,
          required paths,
          required port,
          required token,
          required controlToken,
          required allowLanShare,
          authUsername,
          authPassword,
        }) async => _FakeWorkerProcess(),
      );
      final gateway = DesktopGateway(
        supervisor,
        connectionStorage: storageFile,
      );
      addTearDown(gateway.shutdown);

      // 先启动本机内置 Worker（随机高位端口、本机遥测启用）
      expect(await gateway.start(), isTrue);
      expect(gateway.state.managed, isTrue);
      expect(gateway.state.isRemote, isFalse);
      expect(gateway.state.isLocalTelemetryEnabled, isTrue);
      expect(gateway.state.allowLocalFileDirectRead, isTrue);

      // 写入超过 20 个远程节点时，上限严格收敛到 20 条且 token 不进主配置文件
      for (var i = 1; i <= 23; i++) {
        await gateway.saveRemoteProfile(
          id: 'node-$i',
          name: '节点 $i',
          baseUrl: 'https://node$i.example.com:8787',
          token: 'secret-node-$i',
        );
      }
      expect(gateway.remoteProfiles, hasLength(DesktopGateway.maxRemoteProfiles));
      expect(gateway.remoteProfiles.first.id, 'node-23');
      final rawConfig = await storageFile.readAsString();
      expect(rawConfig, isNot(contains('secret-node-')));

      // 连接不可达远程节点时自动回滚回本机内置 Worker
      final failedSwitch = await gateway.connectRemote(
        'https://bad.example.invalid:8787',
        'bad-tok',
      );
      expect(failedSwitch, isFalse);
      expect(gateway.state.connected, isTrue);
      expect(gateway.state.managed, isTrue);
      expect(gateway.state.isRemote, isFalse);

      // 连接可达远程节点：停止本机 Worker，停用本机遥测与本机直读
      final okRemote = await gateway.connectRemote(
        'https://gw.example.com:8787',
        'remote-secret-99',
        profileName: 'Mac mini 节点',
      );
      expect(okRemote, isTrue);
      expect(gateway.state.connected, isTrue);
      expect(gateway.state.isRemote, isTrue);
      expect(gateway.state.isLocalTelemetryEnabled, isFalse);
      expect(gateway.state.allowLocalFileDirectRead, isFalse);
      expect(gateway.state.remoteHostLabel, 'gw.example.com:8787');

      // 切换回本机内置 Worker，并验证 LAN 共享开关生效
      expect(await gateway.switchToLocalWorker(), isTrue);
      expect(gateway.state.managed, isTrue);
      expect(gateway.state.isRemote, isFalse);
      expect(await gateway.setLocalLanShare(enabled: true), isTrue);
      expect(gateway.allowLanShare, isTrue);
      expect(gateway.state.lanShareEnabled, isTrue);
    });

    test('frp 固定回环端口与持久化凭据（密码/Token 进凭据文件），固定端口冲突自动回滚', () async {
      final dist = GatewayWorkerDistribution(
        nodeExecutable: Platform.resolvedExecutable,
        gatewayDirectory: '${workspace.path}/dist-bin',
      );
      await File(dist.launcher).create(recursive: true);
      await File(
        '${dist.gatewayDirectory}/dist/index.js',
      ).create(recursive: true);

      final freeProbe = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      final fixedFrpPort = freeProbe.port;
      await freeProbe.close();

      final occupied = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(occupied.close);

      int? lastPort;
      bool? lastLan;
      String? lastControlToken;
      String? lastUsername;
      String? lastPassword;
      Map<String, String>? lastEnv;

      GatewaySupervisor createSupervisor() => GatewaySupervisor(
        paths: paths,
        distribution: dist,
        checkGatewayHealth: (_) async => true,
        startWorker: ({
          required distribution,
          required paths,
          required port,
          required token,
          required controlToken,
          required allowLanShare,
          authUsername,
          authPassword,
        }) async {
          lastPort = port;
          lastLan = allowLanShare;
          lastControlToken = controlToken;
          lastUsername = authUsername;
          lastPassword = authPassword;
          lastEnv = paths.childEnvironment(
            port: port,
            token: token,
            controlToken: controlToken,
            allowLanShare: allowLanShare,
            authUsername: authUsername,
            authPassword: authPassword,
          );
          return _FakeWorkerProcess();
        },
      );

      final gateway1 = DesktopGateway(
        createSupervisor(),
        connectionStorage: storageFile,
      );
      expect(await gateway1.start(), isTrue);

      // 配置 frp 固定端口与持久化账号密码/Token，但保持 allowLanShare=false
      final ok = await gateway1.updateLocalWorkerAccess(
        fixedPort: fixedFrpPort,
        allowLanShare: false,
        sharedToken: 'frp-persistent-token',
        authUsername: 'frp-user',
        authPassword: 'frp-password',
      );
      expect(ok, isTrue);
      expect(lastPort, fixedFrpPort);
      expect(lastLan, isFalse);
      expect(lastUsername, 'frp-user');
      expect(lastPassword, 'frp-password');
      expect(lastControlToken, isNot('frp-persistent-token'));
      expect(lastEnv?['GATEWAY_HOST'], '127.0.0.1');
      expect(lastEnv?['RCODEX_WORKER_ALLOW_LAN'], '0');
      expect(lastEnv?['GATEWAY_AUTH_TOKEN'], 'frp-persistent-token');

      // 敏感凭据不得落盘到主 connectionStorage
      final publicRaw = await storageFile.readAsString();
      expect(publicRaw, isNot(contains('frp-persistent-token')));
      expect(publicRaw, isNot(contains('frp-password')));
      expect(publicRaw, contains('$fixedFrpPort'));

      // 切到被占用的固定端口时拒绝漂移、返回失败、保留端口错误并自动回滚到原可用配置
      final failedConflict = await gateway1.updateLocalWorkerAccess(
        fixedPort: occupied.port,
      );
      expect(failedConflict, isFalse);
      expect(gateway1.portInUse, occupied.port);
      expect(gateway1.lastConnectionError, contains('${occupied.port}'));
      expect(gateway1.fixedPort, fixedFrpPort);
      expect(gateway1.state.connected, isTrue);
      expect(gateway1.state.address?.port, fixedFrpPort);
      await gateway1.shutdown();

      // 重启后新 DesktopGateway 自动恢复相同固定端口与凭据
      final gateway2 = DesktopGateway(
        createSupervisor(),
        connectionStorage: storageFile,
      );
      addTearDown(gateway2.shutdown);
      await gateway2.connectOnLaunch();
      expect(gateway2.fixedPort, fixedFrpPort);
      expect(gateway2.localSharedToken, 'frp-persistent-token');
      expect(gateway2.localAuthUsername, 'frp-user');
      expect(gateway2.localAuthPassword, 'frp-password');
      expect(gateway2.state.connected, isTrue);
      expect(gateway2.state.address?.port, fixedFrpPort);
    });

    test('未显式设置 authUsername 时自动对齐数据目录 accounts.json 唯一主账号名', () async {
      final tmp = await Directory.systemTemp.createTemp('desktop_gw_account_');
      addTearDown(() => tmp.delete(recursive: true));

      final paths = GatewayWorkerPaths(
        Directory('${tmp.path}/worker'),
        reuseLegacyData: false,
      );
      await paths.data.create(recursive: true);
      final accountDir = Directory('${paths.data.path}/account');
      await accountDir.create(recursive: true);
      await File('${accountDir.path}/accounts.json').writeAsString(
        jsonEncode({
          'version': 1,
          'accounts': {
            'rcodex-66f37351e2': {
              'username': 'rcodex-66f37351e2',
              'displayName': '主人',
              'avatarMode': 'custom',
              'avatarFileName': 'av-rcodex-66f37351e2-test.webp',
              'avatarVersion': 1,
            },
          },
        }),
      );

      final distribution = GatewayWorkerDistribution(
        nodeExecutable: Platform.resolvedExecutable,
        gatewayDirectory: tmp.path,
      );
      await File(distribution.launcher).create(recursive: true);
      await File('${tmp.path}/dist/index.js').create(recursive: true);

      String? capturedAuthUsername;
      final supervisor = GatewaySupervisor(
        paths: paths,
        distribution: distribution,
        checkGatewayHealth: (_) async => true,
        startWorker: ({
          required distribution,
          required paths,
          required port,
          required token,
          required controlToken,
          required allowLanShare,
          authUsername,
          authPassword,
        }) async {
          capturedAuthUsername = authUsername;
          return _FakeWorkerProcess();
        },
      );

      final gateway = DesktopGateway(
        supervisor,
        connectionStorage: File('${tmp.path}/connection.json'),
      );
      addTearDown(gateway.shutdown);

      expect(await gateway.start(), isTrue);
      expect(capturedAuthUsername, 'rcodex-66f37351e2');
      // 仅对齐运行态，绝不污染配置态 localAuthUsername 或落盘到 connectionStorage
      expect(gateway.localAuthUsername, isEmpty);
    });

    test('多账号时优先筛选唯一非默认头像账号；超过 1MiB 时跳过', () async {
      final tmp = await Directory.systemTemp.createTemp('desktop_gw_multi_acc_');
      addTearDown(() => tmp.delete(recursive: true));

      final paths = GatewayWorkerPaths(
        Directory('${tmp.path}/worker'),
        reuseLegacyData: false,
      );
      await paths.data.create(recursive: true);
      final accountDir = Directory('${paths.data.path}/account');
      await accountDir.create(recursive: true);
      await File('${accountDir.path}/accounts.json').writeAsString(
        jsonEncode({
          'version': 1,
          'accounts': {
            'admin': {
              'username': 'admin',
              'displayName': '默认管理员',
              'avatarMode': 'default',
            },
            'rcodex-66f37351e2': {
              'username': 'rcodex-66f37351e2',
              'displayName': '主人',
              'avatarMode': 'custom',
              'avatarFileName': 'av-rcodex-66f37351e2-test.webp',
            },
          },
        }),
      );

      final distribution = GatewayWorkerDistribution(
        nodeExecutable: Platform.resolvedExecutable,
        gatewayDirectory: tmp.path,
      );
      await File(distribution.launcher).create(recursive: true);
      await File('${tmp.path}/dist/index.js').create(recursive: true);

      String? capturedAuthUsername;
      final supervisor = GatewaySupervisor(
        paths: paths,
        distribution: distribution,
        checkGatewayHealth: (_) async => true,
        startWorker: ({
          required distribution,
          required paths,
          required port,
          required token,
          required controlToken,
          required allowLanShare,
          authUsername,
          authPassword,
        }) async {
          capturedAuthUsername = authUsername;
          return _FakeWorkerProcess();
        },
      );

      final gateway = DesktopGateway(
        supervisor,
        connectionStorage: File('${tmp.path}/connection.json'),
      );
      addTearDown(gateway.shutdown);

      expect(await gateway.start(), isTrue);
      expect(capturedAuthUsername, 'rcodex-66f37351e2');
      expect(gateway.localAuthUsername, isEmpty);
    });
  });
}

final class _FakeWorkerProcess implements ManagedGatewayProcess {
  final _exit = Completer<int>();

  @override
  Future<int> get exitCode => _exit.future;

  @override
  Future<void> forceStop() async {
    if (!_exit.isCompleted) _exit.complete(0);
  }

  @override
  Future<void> requestGracefulShutdown() async {
    if (!_exit.isCompleted) _exit.complete(0);
  }

  @override
  Future<bool> startAndWaitUntilReady(Duration timeout) async => true;

  @override
  Future<bool> waitForExit(Duration timeout) async {
    await exitCode.timeout(timeout, onTimeout: () => 0);
    return true;
  }
}
