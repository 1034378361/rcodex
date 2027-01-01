import 'dart:io';

import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';

Future<void> main(List<String> arguments) async {
  final supervisor = GatewaySupervisor(
    paths: GatewayWorkerPaths(Directory(arguments[0]), reuseLegacyData: false),
    distribution: GatewayWorkerDistribution(
      nodeExecutable: arguments[1],
      gatewayDirectory: arguments[2],
    ),
  );
  final config = await supervisor.startManaged(
    preferredPort: int.parse(arguments[3]),
  );
  stdout.writeln(config.baseUrl);
  await stdout.flush();
  await stdin.drain<void>();
  await supervisor.dispose();
}
