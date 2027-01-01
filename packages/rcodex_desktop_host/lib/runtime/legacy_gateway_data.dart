import 'dart:convert';
import 'dart:io';

import 'package:path/path.dart' as path;

final class LegacyGatewayData {
  const LegacyGatewayData(this.directory, this.ports, this.listenAddress);

  final Directory directory;
  final Set<int> ports;
  final InternetAddress? listenAddress;

  static Future<LegacyGatewayData?> discover(Map<String, String> env) async {
    final home = _userHome(env);
    if (home == null) return null;

    final configuredEnv = _userPath(env['RCODEX_GATEWAY_ENV'], home);
    final config =
        _userPath(env['RCODEX_GATEWAY_CONFIG_DIR'], home) ??
        (configuredEnv == null
            ? await _defaultConfig(env, home)
            : path.dirname(configuredEnv));
    final values = await _readDiscoveryFile(
      File(configuredEnv ?? path.join(config, 'gateway.env')),
    );
    final explicitData =
        _nonEmpty(env['GATEWAY_DATA_DIR']) ?? values['GATEWAY_DATA_DIR'];
    if (explicitData != null && !path.isAbsolute(explicitData)) {
      // CLI 按自己的工作目录解析此变量；Desktop 不猜测另一个进程的相对路径。
      return null;
    }
    final directory = Directory(
      explicitData ??
          _userPath(env['RCODEX_GATEWAY_DATA_DIR'], home) ??
          _userPath(values['RCODEX_GATEWAY_DATA_DIR'], home) ??
          path.join(config, 'data'),
    );
    if (!await directory.exists()) return null;
    final port = _parsePort(
      _nonEmpty(env['GATEWAY_PORT']) ?? values['GATEWAY_PORT'],
    );
    final servicePort = Platform.isWindows
        ? await _readServicePort(directory)
        : null;
    return LegacyGatewayData(
      Directory(await directory.resolveSymbolicLinks()),
      Set.unmodifiable({port ?? 8787, if (servicePort != null) servicePort}),
      InternetAddress.tryParse(
        _nonEmpty(env['GATEWAY_HOST']) ?? values['GATEWAY_HOST'] ?? '',
      ),
    );
  }

  static String? _userHome(Map<String, String> env) {
    final drive = env['HOMEDRIVE'];
    final homePath = env['HOMEPATH'];
    final systemRoot = _nonEmpty(env['SystemRoot'] ?? env['SYSTEMROOT']);
    for (final candidate in [
      if (Platform.isWindows) ...[
        env['USERPROFILE'],
        if (drive != null && homePath != null) '$drive$homePath',
      ],
      env['HOME'],
    ]) {
      final value = _nonEmpty(candidate);
      if (value == null || !path.isAbsolute(value)) continue;
      final normalized = path.normalize(value);
      if (Platform.isWindows && systemRoot != null) {
        final system = path.normalize(systemRoot).toLowerCase();
        final profile = normalized.toLowerCase();
        if (profile == system || path.isWithin(system, profile)) continue;
      }
      return normalized;
    }
    return null;
  }

  static Future<String> _defaultConfig(
    Map<String, String> env,
    String home,
  ) async {
    if (!Platform.isWindows) return path.join(home, '.rcodex', 'gateway');
    final installed = path.join(
      _nonEmpty(env['ProgramData'] ?? env['PROGRAMDATA']) ?? r'C:\ProgramData',
      'rCodex',
      'Gateway',
    );
    if (await File(path.join(installed, 'gateway.env')).exists()) {
      return installed;
    }
    final local =
        _userPath(env['LOCALAPPDATA'], home) ??
        path.join(home, 'AppData', 'Local');
    return path.join(local, 'rCodex', 'Gateway');
  }

  static Future<Map<String, String>> _readDiscoveryFile(File file) async {
    final content = await _readSmallFile(file);
    if (content == null) return const {};
    final values = <String, String>{};
    for (final line in const LineSplitter().convert(content)) {
      final separator = line.indexOf('=');
      if (separator <= 0) continue;
      final key = line.substring(0, separator).trim();
      if (const {
        'GATEWAY_PORT',
        'GATEWAY_HOST',
        'GATEWAY_DATA_DIR',
        'RCODEX_GATEWAY_DATA_DIR',
      }.contains(key)) {
        final value = _nonEmpty(line.substring(separator + 1));
        if (value != null) values[key] = value;
      }
    }
    return values;
  }

  static Future<int?> _readServicePort(Directory directory) async {
    final content = await _readSmallFile(
      File(path.join(directory.path, 'service-state.json')),
    );
    if (content == null) return null;
    try {
      final state = jsonDecode(content);
      return state is Map ? _parsePort(state['port']?.toString()) : null;
    } on FormatException {
      return null;
    }
  }

  static Future<String?> _readSmallFile(File file) async {
    if (!await file.exists()) return null;
    const limit = 64 * 1024;
    final handle = await file.open();
    try {
      final bytes = await handle.read(limit + 1);
      if (bytes.length > limit) {
        throw StateError('Gateway discovery file exceeds the size limit.');
      }
      return utf8.decode(bytes, allowMalformed: true);
    } finally {
      await handle.close();
    }
  }

  static String? _userPath(String? raw, String home) {
    final value = _nonEmpty(raw);
    if (value == null) return null;
    return path.normalize(
      path.isAbsolute(value) ? value : path.join(home, value),
    );
  }

  static String? _nonEmpty(String? raw) {
    final value = raw?.trim();
    return value == null || value.isEmpty ? null : value;
  }

  static int? _parsePort(String? value) {
    final port = int.tryParse(value ?? '');
    return port != null && port > 0 && port <= 65535 ? port : null;
  }
}
