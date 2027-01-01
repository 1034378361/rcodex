import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:path/path.dart' as path;
import 'package:path_provider/path_provider.dart';
import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';
import 'package:rcodex_protocol/services/pure_dart_crypto_engine.dart';
import 'package:rcodex_protocol/services/rcodex_crypto_engine.dart';

import 'desktop_app.dart';
import 'gateway/desktop_gateway.dart';
import 'platform/desktop_window.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  setRcodexCryptoEngine(createPureDartCryptoEngine());
  LicenseRegistry.addLicense(() async* {
    for (final (font, file) in const [
      ('Geist', 'Geist-OFL.txt'),
      ('JetBrains Mono', 'JetBrainsMono-OFL.txt'),
    ]) {
      yield LicenseEntryWithLineBreaks(
        [font],
        await rootBundle.loadString(
          'packages/rcodex_ui_kit/assets/fonts/$file',
        ),
      );
    }
  });
  final support = await getApplicationSupportDirectory();
  final window = DesktopWindow(
    File(path.join(support.path, 'desktop-preferences.json')),
  );
  await window.initialize();
  final gateway = DesktopGateway(
    GatewaySupervisor(
      paths: GatewayWorkerPaths(
        Directory(path.join(support.path, 'Gateway')),
        // 双端（macOS / Windows）均与旧版套壳客户端隔离，杜绝双开争锁与数据串写。
        reuseLegacyData: false,
      ),
      distribution: _workerDistribution(),
    ),
    connectionStorage: File(path.join(support.path, 'desktop-connection.json')),
  );
  runApp(DesktopApp(window: window, gateway: gateway));
}

GatewayWorkerDistribution _workerDistribution() {
  const node = String.fromEnvironment('RCODEX_DESKTOP_NODE');
  const gateway = String.fromEnvironment('RCODEX_DESKTOP_GATEWAY');
  if (node.isNotEmpty && gateway.isNotEmpty) {
    return const GatewayWorkerDistribution(
      nodeExecutable: node,
      gatewayDirectory: gateway,
    );
  }
  return GatewayWorkerDistribution.bundled();
}
