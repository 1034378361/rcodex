import 'dart:convert';
import 'dart:io';

import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';

Future<void> main(List<String> args) async {
  final resources = Directory(args.single).absolute;
  final file = File('${resources.path}/gateway-runtime-manifest.json');
  final manifest =
      jsonDecode(await file.readAsString()) as Map<String, dynamic>;
  // 正式应用走与 main.dart 相同的路径解析，独立运行环境则直接从目录启动。
  final distribution = resources.path.endsWith('.app/Contents/Resources')
      ? GatewayWorkerDistribution.bundled(
          executable: '${resources.parent.path}/MacOS/rcodex_desktop',
        )
      : GatewayWorkerDistribution(
          nodeExecutable: '${resources.path}/gateway-runtime/bin/node',
          gatewayDirectory: '${resources.path}/gateway',
        );
  await distribution.verify();
  final workspace = await Directory.systemTemp.createTemp('gateway-check-');
  final supervisor = GatewaySupervisor(
    distribution: distribution,
    paths: GatewayWorkerPaths(workspace, reuseLegacyData: false),
  );
  final client = HttpClient()..findProxy = (_) => 'DIRECT';
  try {
    final config = await supervisor.startManaged();
    final uri = Uri.parse(config.baseUrl);
    if (uri.host != '127.0.0.1' || uri.port == 8787) {
      throw StateError('未使用隔离回环端口');
    }
    final request = await client.getUrl(uri.resolve('/healthz'));
    request.followRedirects = false;
    final response = await request.close().timeout(const Duration(seconds: 5));
    final body = await utf8.decoder
        .bind(response)
        .join()
        .timeout(const Duration(seconds: 5));
    final health = jsonDecode(body);
    if (response.statusCode != 200 ||
        health['ok'] != true ||
        health['gatewayVersion'] != manifest['gatewayVersion']) {
      throw StateError('包内 Gateway 健康检查或版本核对失败');
    }
    await supervisor.stop();
    final socket = await ServerSocket.bind(
      InternetAddress.loopbackIPv4,
      uri.port,
    );
    await socket.close();
    stdout.writeln(
      '包内 Gateway ${health['gatewayVersion']} 已独立启动，/healthz 200，端口 ${uri.port} 已释放',
    );
  } finally {
    client.close(force: true);
    await supervisor.dispose();
    await workspace.delete(recursive: true);
  }
}
