import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';
import 'package:rcodex_desktop_host/supervisor/managed_gateway_process.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:test/test.dart';

void main() {
  late Directory workspace;
  late GatewayWorkerPaths paths;

  setUp(() async {
    workspace = await Directory.systemTemp.createTemp('rcodex-host-test-');
    paths = GatewayWorkerPaths(
      Directory('${workspace.path}/Gateway'),
      reuseLegacyData: false,
    );
  });
  tearDown(() async => workspace.delete(recursive: true));

  test(
    'Attached stops only its local connection and creates no worker data',
    () async {
      final external = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => external.close(force: true));
      var shutdownRequests = 0;
      external.listen((request) {
        if (request.method == 'POST') shutdownRequests++;
        request.response.write(
          jsonEncode({
            'ok': true,
            'gatewayName': 'external',
            'gatewayVersion': '2.0.8',
          }),
        );
        unawaited(request.response.close());
      });
      final supervisor = GatewaySupervisor(
        paths: paths,
        distribution: GatewayWorkerDistribution.bundled(),
      );
      addTearDown(supervisor.dispose);
      final config = await supervisor.attach(
        AuthConfig(
          baseUrl: 'http://127.0.0.1:${external.port}',
          username: '',
          token: 'test-token',
        ),
      );
      expect(supervisor.snapshot.mode, GatewayWorkerMode.attached);
      expect(await supervisor.resolveEndpoint(), same(config));
      await supervisor.stop();
      final socket = await Socket.connect(
        InternetAddress.loopbackIPv4,
        external.port,
      );
      socket.destroy();
      expect(await supervisor.resolveEndpoint(), isNull);
      expect(shutdownRequests, 0);
      expect(await paths.root.exists(), isFalse);
    },
  );

  test(
    'Attached refuses non-loopback addresses without starting a worker',
    () async {
      final supervisor = GatewaySupervisor(
        paths: paths,
        distribution: GatewayWorkerDistribution.bundled(),
      );
      addTearDown(supervisor.dispose);
      await expectLater(
        supervisor.attach(
          const AuthConfig(
            baseUrl: 'http://example.invalid',
            username: '',
            token: 'test-token',
          ),
        ),
        throwsArgumentError,
      );
      expect(await supervisor.resolveEndpoint(), isNull);
      expect(supervisor.snapshot.status, GatewayWorkerStatus.failed);
      expect(await paths.root.exists(), isFalse);
    },
  );

  test('the isolated data directory cannot be leased twice', () async {
    final lease = await paths.lock();
    try {
      await expectLater(
        GatewayWorkerPaths(paths.root, reuseLegacyData: false).lock(),
        throwsStateError,
      );
    } finally {
      await lease.close();
    }
    final replacement = await paths.lock();
    await replacement.close();
  });

  group('方案 1：随机高位端口、共享开关与远程 Gateway 连接', () {
    Future<GatewayWorkerDistribution> fakeDist() async {
      final dist = GatewayWorkerDistribution(
        nodeExecutable: Platform.resolvedExecutable,
        gatewayDirectory: '${workspace.path}/dist-bin',
      );
      await File(dist.launcher).create(recursive: true);
      await File('${dist.gatewayDirectory}/dist/index.js').create(recursive: true);
      return dist;
    }

    test('startManaged 默认分配 OS 随机高位环回端口并监听 127.0.0.1 且隔离控制密钥', () async {
      final dist = await fakeDist();
      int? allocatedPort;
      String? capturedControlToken;
      String? capturedBusinessToken;
      Map<String, String>? spawnedEnv;
      final supervisor = GatewaySupervisor(
        paths: paths,
        distribution: dist,
        checkGatewayHealth: (uri) async => uri.host == '127.0.0.1',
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
          allocatedPort = port;
          capturedBusinessToken = token;
          capturedControlToken = controlToken;
          spawnedEnv = paths.childEnvironment(
            port: port,
            token: token,
            controlToken: controlToken,
            allowLanShare: allowLanShare,
            authUsername: authUsername,
            authPassword: authPassword,
          );
          return _FakeManagedWorker();
        },
      );
      addTearDown(supervisor.dispose);

      final auth = await supervisor.startManaged();
      expect(allocatedPort, isNotNull);
      expect(allocatedPort, greaterThan(1024));
      expect(Uri.parse(auth.baseUrl).port, allocatedPort);
      expect(spawnedEnv?['GATEWAY_HOST'], '127.0.0.1');
      expect(spawnedEnv?['RCODEX_WORKER_ALLOW_LAN'], '0');
      expect(capturedControlToken, isNotNull);
      expect(capturedControlToken, isNotEmpty);
      expect(capturedControlToken, isNot(capturedBusinessToken));
      expect(spawnedEnv?['RCODEX_WORKER_CONTROL_TOKEN'], capturedControlToken);
      expect(supervisor.snapshot.isRemote, isFalse);
      expect(supervisor.snapshot.lanShareEnabled, isFalse);
    });

    test('startManaged 仅设固定端口与持久化凭据（frp 模式）仍绑定 127.0.0.1 且注入账号密码', () async {
      final dist = await fakeDist();
      final freeProbe = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      final frpPort = freeProbe.port;
      await freeProbe.close();
      Map<String, String>? spawnedEnv;
      String? seenShutdownBearer;
      final fakeWorker = _FakeManagedWorker();
      final probeServer = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => probeServer.close(force: true));

      final supervisor = GatewaySupervisor(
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
          spawnedEnv = paths.childEnvironment(
            port: port,
            token: token,
            controlToken: controlToken,
            allowLanShare: allowLanShare,
            authUsername: authUsername,
            authPassword: authPassword,
          );
          seenShutdownBearer = controlToken;
          return fakeWorker;
        },
      );
      addTearDown(supervisor.dispose);

      final auth = await supervisor.startManaged(
        preferredPort: frpPort,
        allowLanShare: false,
        sharedToken: 'frp-fixed-token',
        authUsername: 'frp-admin',
        authPassword: 'frp-secret-password',
      );
      expect(Uri.parse(auth.baseUrl).port, frpPort);
      expect(auth.token, 'frp-fixed-token');
      expect(auth.username, 'frp-admin');
      expect(spawnedEnv?['GATEWAY_HOST'], '127.0.0.1');
      expect(spawnedEnv?['RCODEX_WORKER_ALLOW_LAN'], '0');
      expect(spawnedEnv?['GATEWAY_AUTH_TOKEN'], 'frp-fixed-token');
      expect(spawnedEnv?['GATEWAY_AUTH_USERNAME'], 'frp-admin');
      expect(spawnedEnv?['GATEWAY_AUTH_PASSWORD'], 'frp-secret-password');
      expect(spawnedEnv?['RCODEX_WORKER_CONTROL_TOKEN'], isNot('frp-fixed-token'));
      expect(seenShutdownBearer, isNot('frp-fixed-token'));
      expect(supervisor.snapshot.lanShareEnabled, isFalse);
    });

    test('startManaged 固定端口已被占用时严格抛出 GatewayPortInUse 绝不静默漂移', () async {
      final dist = await fakeDist();
      final occupied = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(occupied.close);
      var spawnCalled = false;
      final supervisor = GatewaySupervisor(
        paths: paths,
        distribution: dist,
        checkGatewayHealth: (_) async => false,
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
          spawnCalled = true;
          return _FakeManagedWorker();
        },
      );
      addTearDown(supervisor.dispose);

      await expectLater(
        supervisor.startManaged(preferredPort: occupied.port),
        throwsA(
          isA<GatewayPortInUse>().having(
            (e) => e.port,
            'port',
            occupied.port,
          ),
        ),
      );
      expect(spawnCalled, isFalse);
    });

    test('startManaged 开启 allowLanShare 且不传固定端口时分配随机端口并绑定 0.0.0.0', () async {
      final dist = await fakeDist();
      Map<String, String>? spawnedEnv;
      final supervisor = GatewaySupervisor(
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
          spawnedEnv = paths.childEnvironment(
            port: port,
            token: token,
            controlToken: controlToken,
            allowLanShare: allowLanShare,
            authUsername: authUsername,
            authPassword: authPassword,
          );
          return _FakeManagedWorker();
        },
      );
      addTearDown(supervisor.dispose);

      final auth = await supervisor.startManaged(
        allowLanShare: true,
        sharedToken: 'lan-pair-token',
      );
      expect(Uri.parse(auth.baseUrl).port, greaterThan(1024));
      expect(auth.token, 'lan-pair-token');
      expect(spawnedEnv?['GATEWAY_HOST'], '0.0.0.0');
      expect(spawnedEnv?['RCODEX_WORKER_ALLOW_LAN'], '1');
      expect(supervisor.snapshot.lanShareEnabled, isTrue);
    });

    test('connectRemote 解除回环限制支持远程 http/https 地址与 isRemote 标记', () async {
      Uri? probedUri;
      final supervisor = GatewaySupervisor(
        paths: paths,
        distribution: GatewayWorkerDistribution.bundled(),
        checkGatewayHealth: (uri) async {
          probedUri = uri;
          return true;
        },
      );
      addTearDown(supervisor.dispose);

      final remote = await supervisor.connectRemote(
        const AuthConfig(
          baseUrl: 'https://gw.example.com:9443/',
          username: 'abner',
          token: 'remote-tok',
        ),
      );
      expect(remote.baseUrl, 'https://gw.example.com:9443');
      expect(probedUri?.toString(), 'https://gw.example.com:9443');
      expect(supervisor.snapshot.mode, GatewayWorkerMode.attached);
      expect(supervisor.snapshot.isRemote, isTrue);
      expect(await paths.root.exists(), isFalse);
    });
  });
}

final class _FakeManagedWorker implements ManagedGatewayProcess {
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
