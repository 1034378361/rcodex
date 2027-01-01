import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';
import 'package:test/test.dart';

void main() {
  final node = Platform.environment['RCODEX_DESKTOP_TEST_NODE'];
  final gateway = Platform.environment['RCODEX_DESKTOP_TEST_GATEWAY_DIR'];
  final skip = node == null || gateway == null
      ? 'Requires an explicit Node executable and built Gateway.'
      : false;

  test(
    'Managed 严格拒绝已占用固定端口，并在随机端口上隔离控制密钥',
    () async {
      final workspace = await Directory.systemTemp.createTemp(
        'rcodex-managed-',
      );
      addTearDown(() => workspace.delete(recursive: true));
      final occupied = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(occupied.close);
      final paths = GatewayWorkerPaths(workspace, reuseLegacyData: false);
      final supervisor = GatewaySupervisor(
        paths: paths,
        distribution: GatewayWorkerDistribution(
          nodeExecutable: node!,
          gatewayDirectory: gateway!,
        ),
      );
      addTearDown(supervisor.dispose);

      await expectLater(
        supervisor.startManaged(preferredPort: occupied.port),
        throwsA(isA<GatewayPortInUse>()),
      );

      final config = await supervisor.startManaged();
      final address = Uri.parse(config.baseUrl);
      expect(address.host, '127.0.0.1');
      expect(address.port, isNot(occupied.port));
      expect(await paths.data.exists(), isTrue);
      expect(config.token.length, greaterThanOrEqualTo(40));

      final client = HttpClient();
      addTearDown(() => client.close(force: true));
      // 业务访问 token 不能触发 /internal/worker-shutdown（须由独立控制密钥鉴权）
      final shutdownReq = await client.postUrl(
        address.replace(path: '/internal/worker-shutdown'),
      );
      shutdownReq.headers.set('Authorization', 'Bearer ${config.token}');
      final denied = await shutdownReq.close();
      expect(denied.statusCode, HttpStatus.forbidden);
      await denied.drain<void>();
      final probe = await (await client.getUrl(
        address.replace(path: '/healthz'),
      )).close();
      expect(probe.statusCode, HttpStatus.ok);
      await probe.drain<void>();

      await supervisor.stop();
      expect(await supervisor.resolveEndpoint(), isNull);
      expect(supervisor.snapshot.status, GatewayWorkerStatus.stopped);
      expect(
        await _waitForPortRelease(address),
        lessThan(const Duration(seconds: 2)),
      );
    },
    skip: skip,
  );

  test(
    'Managed releases its port within two seconds of desktop force exit',
    () async {
      final workspace = await Directory.systemTemp.createTemp(
        'rcodex-abnormal-',
      );
      addTearDown(() => workspace.delete(recursive: true));
      final socket = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      final preferredPort = socket.port;
      await socket.close();
      final owner = await Process.start(Platform.resolvedExecutable, [
        'test/fixtures/desktop_owner.dart',
        workspace.path,
        node!,
        gateway!,
        '$preferredPort',
      ]);
      addTearDown(() async {
        owner.kill(ProcessSignal.sigkill);
        await owner.exitCode;
      });
      owner.stderr.transform(utf8.decoder).listen(stderr.write);
      final endpoint = await owner.stdout
          .transform(utf8.decoder)
          .transform(const LineSplitter())
          .first
          .timeout(const Duration(seconds: 20));
      expect(owner.kill(ProcessSignal.sigkill), isTrue);
      final elapsed = await _waitForPortRelease(Uri.parse(endpoint));
      expect(elapsed, lessThan(const Duration(seconds: 2)));
      stdout.writeln(
        'Managed worker port released after ${elapsed.inMilliseconds} ms.',
      );
    },
    skip: skip,
  );

  test('两个托管宿主即使使用不同配置和端口也不能同时写入同一个旧目录', () async {
    final workspace = await Directory.systemTemp.createTemp(
      'rcodex-reused-data-',
    );
    addTearDown(() => workspace.delete(recursive: true));
    final legacyConfig = '${workspace.path}/legacy';
    final legacyData = await Directory(
      '$legacyConfig/data',
    ).create(recursive: true);
    final discoveryPort = await _reservePort();
    final firstPort = await _reservePort();
    final secondPort = await _reservePort();

    GatewaySupervisor host(String name) {
      final supervisor = GatewaySupervisor(
        paths: GatewayWorkerPaths(
          Directory('${workspace.path}/$name'),
          legacyEnvironment: {
            'HOME': workspace.path,
            'RCODEX_GATEWAY_CONFIG_DIR': legacyConfig,
            'GATEWAY_PORT': '$discoveryPort',
          },
        ),
        distribution: GatewayWorkerDistribution(
          nodeExecutable: node!,
          gatewayDirectory: gateway!,
        ),
      );
      addTearDown(supervisor.dispose);
      return supervisor;
    }

    final owner = host('owner');
    final contender = host('contender');
    final endpoint = await owner.startManaged(preferredPort: firstPort);
    await expectLater(
      contender.startManaged(preferredPort: secondPort),
      throwsA(
        isA<GatewayDataInUse>().having(
          (error) => error.address,
          'address',
          isNull,
        ),
      ),
    );
    expect(contender.snapshot.retryIn, isNull);

    final address = Uri.parse(endpoint.baseUrl);
    final client = HttpClient();
    addTearDown(() => client.close(force: true));
    final probe = await (await client.getUrl(
      address.replace(path: '/healthz'),
    )).close();
    expect(probe.statusCode, HttpStatus.ok);
    await probe.drain<void>();
    expect(
      await File('${legacyData.path}/.rcodex-data-owner.sqlite').exists(),
      isTrue,
    );

    await owner.stop();
    await contender.startManaged(preferredPort: secondPort);
    expect(contender.snapshot.status, GatewayWorkerStatus.running);
  }, skip: skip);
}

Future<int> _reservePort() async {
  final socket = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
  final port = socket.port;
  await socket.close();
  return port;
}

Future<Duration> _waitForPortRelease(Uri address) async {
  final elapsed = Stopwatch()..start();
  while (elapsed.elapsed < const Duration(seconds: 2)) {
    try {
      final socket = await Socket.connect(
        address.host,
        address.port,
        timeout: const Duration(milliseconds: 100),
      );
      socket.destroy();
    } on SocketException {
      break;
    }
    await Future<void>.delayed(const Duration(milliseconds: 25));
  }
  return elapsed.elapsed;
}
