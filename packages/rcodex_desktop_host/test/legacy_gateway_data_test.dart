import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';
import 'package:test/test.dart';

void main() {
  late Directory workspace;
  late Directory legacyConfig;
  late Directory legacyData;
  late GatewayWorkerPaths paths;

  setUp(() async {
    workspace = await Directory.systemTemp.createTemp('rcodex-legacy-');
    addTearDown(() => workspace.delete(recursive: true));
    legacyConfig = Directory('${workspace.path}/CLI');
    legacyData = await Directory(
      '${legacyConfig.path}/data',
    ).create(recursive: true);
    paths = GatewayWorkerPaths(
      Directory('${workspace.path}/Desktop'),
      legacyEnvironment: {
        'HOME': workspace.path,
        'RCODEX_GATEWAY_CONFIG_DIR': legacyConfig.path,
      },
    );
  });

  test('禁用复用后首次启动及切换监听地址均使用独立数据目录', () async {
    final isolated = GatewayWorkerPaths(
      paths.root,
      reuseLegacyData: false,
      legacyEnvironment: {'RCODEX_GATEWAY_CONFIG_DIR': legacyConfig.path},
    );
    for (final candidate in [isolated, isolated.withListenHost('0.0.0.0')]) {
      final resolved = await candidate.resolveData();
      expect(resolved.data.path, paths.data.path);
      expect(resolved.legacyPorts, isEmpty);
    }
  });

  test('只复用既有数据目录，不继承外部监听参数与凭据', () async {
    await File('${legacyConfig.path}/gateway.env').writeAsString(
      'GATEWAY_PORT=30123\nGATEWAY_HOST=0.0.0.0\nGATEWAY_AUTH_TOKEN=old-test-token\n',
    );
    final resolved = await paths.resolveData();
    expect(resolved.data.path, await legacyData.resolveSymbolicLinks());
    expect(resolved.config.path, paths.config.path);
    expect(resolved.runtime.path, paths.runtime.path);
    expect(resolved.legacyPorts, {30123});
    final env = resolved.childEnvironment(
      port: 30124,
      token: 'new-test-token',
      controlToken: 'control-secret',
    );
    expect(env['GATEWAY_HOST'], '127.0.0.1');
    expect(env['RCODEX_WORKER_ALLOW_LAN'], '0');
    expect(env['RCODEX_WORKER_CONTROL_TOKEN'], 'control-secret');
    expect(env['GATEWAY_PORT'], '30124');
    expect(env['GATEWAY_AUTH_TOKEN'], 'new-test-token');
    expect(env['GATEWAY_DATA_DIR'], resolved.data.path);

    await paths.data.create(recursive: true);
    expect((await paths.resolveData()).data.path, paths.data.path);
  });

  test('旧配置端口仍有 Gateway 时不启动，也不更改其目录', () async {
    final external = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => external.close(force: true));
    var stopRequests = 0;
    external.listen((request) {
      if (request.method == 'POST') stopRequests++;
      request.response.write(
        jsonEncode({
          'ok': true,
          'gatewayName': 'legacy-gateway',
          'gatewayVersion': '2.0.8',
        }),
      );
      unawaited(request.response.close());
    });
    await File(
      '${legacyConfig.path}/gateway.env',
    ).writeAsString('GATEWAY_PORT=${external.port}\n');
    final distribution = GatewayWorkerDistribution(
      nodeExecutable: Platform.resolvedExecutable,
      gatewayDirectory: '${workspace.path}/distribution',
    );
    await File(distribution.launcher).create(recursive: true);
    await File('${distribution.gatewayDirectory}/dist/index.js').create();
    final supervisor = GatewaySupervisor(
      paths: paths,
      distribution: distribution,
    );
    addTearDown(supervisor.dispose);

    await expectLater(
      supervisor.startManaged(),
      throwsA(
        isA<GatewayDataInUse>().having(
          (error) => error.address?.port,
          'port',
          external.port,
        ),
      ),
    );
    expect(supervisor.snapshot.address?.port, external.port);
    expect(await legacyData.list().isEmpty, isTrue);
    expect(stopRequests, 0);
  });

  test('运行时缺失时仍优先探测旧配置端口占用并抛出 GatewayDataInUse', () async {
    final external = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => external.close(force: true));
    external.listen((request) {
      request.response.write(
        jsonEncode({
          'ok': true,
          'gatewayName': 'legacy-gateway',
          'gatewayVersion': '2.0.8',
        }),
      );
      unawaited(request.response.close());
    });
    await File(
      '${legacyConfig.path}/gateway.env',
    ).writeAsString('GATEWAY_PORT=${external.port}\n');
    final supervisor = GatewaySupervisor(
      paths: paths,
      distribution: GatewayWorkerDistribution(
        nodeExecutable: '${workspace.path}/missing/node',
        gatewayDirectory: '${workspace.path}/missing/gateway',
      ),
    );
    addTearDown(supervisor.dispose);

    await expectLater(
      supervisor.startManaged(),
      throwsA(
        isA<GatewayDataInUse>().having(
          (error) => error.address?.port,
          'port',
          external.port,
        ),
      ),
    );
    expect(supervisor.snapshot.address?.port, external.port);
  });
}
