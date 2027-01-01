import 'dart:io';

import 'package:path/path.dart' as path;

import 'legacy_gateway_data.dart';

final class GatewayWorkerDistribution {
  const GatewayWorkerDistribution({
    required this.nodeExecutable,
    required this.gatewayDirectory,
  });

  factory GatewayWorkerDistribution.bundled({String? executable}) {
    final binaryDirectory = path.dirname(
      executable ?? Platform.resolvedExecutable,
    );
    final resources = Platform.isWindows
        ? path.join(binaryDirectory, 'data')
        : path.join(path.dirname(binaryDirectory), 'Resources');
    return GatewayWorkerDistribution(
      nodeExecutable: Platform.isWindows
          ? path.join(resources, 'gateway-runtime', 'node.exe')
          : path.join(resources, 'gateway-runtime', 'bin', 'node'),
      gatewayDirectory: path.join(resources, 'gateway'),
    );
  }

  final String nodeExecutable;
  final String gatewayDirectory;

  String get launcher =>
      path.join(gatewayDirectory, 'dist', 'desktop-worker-launcher.js');

  Future<void> verify() async {
    if (!path.isAbsolute(nodeExecutable) ||
        !path.isAbsolute(gatewayDirectory) ||
        !await File(nodeExecutable).exists() ||
        !await File(launcher).exists() ||
        !await File(path.join(gatewayDirectory, 'dist', 'index.js')).exists()) {
      throw StateError('Managed Gateway runtime is unavailable.');
    }
  }
}

final class GatewayWorkerPaths {
  GatewayWorkerPaths(
    Directory root, {
    this.reuseLegacyData = true,
    this.listenHost = '127.0.0.1',
    Map<String, String>? legacyEnvironment,
  }) : root = root.absolute,
       _legacyEnvironment = legacyEnvironment,
       _legacy = null;

  GatewayWorkerPaths._(
    this.root,
    this._legacyEnvironment,
    this._legacy, {
    this.listenHost = '127.0.0.1',
  }) : reuseLegacyData = true;

  final Directory root;
  final bool reuseLegacyData;
  final String listenHost;
  final Map<String, String>? _legacyEnvironment;
  final LegacyGatewayData? _legacy;

  GatewayWorkerPaths withListenHost(String host) {
    final normalized = host.trim().isEmpty ? '127.0.0.1' : host.trim();
    if (normalized == listenHost) return this;
    return _legacy == null
        ? GatewayWorkerPaths(
            root,
            reuseLegacyData: reuseLegacyData,
            listenHost: normalized,
            legacyEnvironment: _legacyEnvironment,
          )
        : GatewayWorkerPaths._(
            root,
            _legacyEnvironment,
            _legacy,
            listenHost: normalized,
          );
  }

  Directory get config => Directory(path.join(root.path, 'config'));
  Directory get data =>
      _legacy?.directory ?? Directory(path.join(root.path, 'data'));
  Directory get runtime => Directory(path.join(root.path, 'runtime'));
  Set<int> get legacyPorts => _legacy?.ports ?? const {};
  InternetAddress? get legacyListenAddress => _legacy?.listenAddress;

  Future<GatewayWorkerPaths> resolveData() async {
    if (!reuseLegacyData || _legacy != null || await data.exists()) return this;
    final legacy = await LegacyGatewayData.discover(
      _legacyEnvironment ?? Platform.environment,
    );
    return legacy == null
        ? this
        : GatewayWorkerPaths._(
            root,
            _legacyEnvironment,
            legacy,
            listenHost: listenHost,
          );
  }

  Future<GatewayWorkerLease> lock() async {
    await runtime.create(recursive: true);
    return GatewayWorkerLease.acquire(await runtime.resolveSymbolicLinks());
  }

  Future<void> prepare() async {
    if (_legacy != null && !await data.exists()) {
      throw StateError('The legacy Gateway data directory is unavailable.');
    }
    await config.create(recursive: true);
    await data.create(recursive: true);
  }

  Map<String, String> childEnvironment({
    required int port,
    required String token,
    String? controlToken,
    bool? allowLanShare,
    String? authUsername,
    String? authPassword,
  }) {
    bool inherited(String key) {
      final normalized = key.toUpperCase();
      return !normalized.startsWith('GATEWAY_') &&
          !normalized.startsWith('RCODEX_GATEWAY_') &&
          !normalized.startsWith('RCODEX_WORKER_') &&
          normalized != 'NODE_OPTIONS' &&
          normalized != 'NODE_PATH';
    }

    final effectiveAllowLan = allowLanShare ?? (listenHost == '0.0.0.0');
    final trimmedControl = controlToken?.trim() ?? '';
    final trimmedUser = authUsername?.trim() ?? '';
    final trimmedPassword = authPassword?.trim() ?? '';

    // 不继承已有 Gateway 的端口、凭据和数据路径；保留用户的 PATH 供本地 CLI 使用。
    return {
      for (final entry in Platform.environment.entries)
        if (inherited(entry.key)) entry.key: entry.value,
      'RCODEX_WORKER_MANAGED': '1',
      'RCODEX_WORKER_WATCH_STDIN': '1',
      'RCODEX_WORKER_ALLOW_LAN': effectiveAllowLan ? '1' : '0',
      if (trimmedControl.isNotEmpty)
        'RCODEX_WORKER_CONTROL_TOKEN': trimmedControl,
      'RCODEX_GATEWAY_CONFIG_DIR': config.path,
      'RCODEX_GATEWAY_DATA_DIR': data.path,
      'GATEWAY_DATA_DIR': data.path,
      'GATEWAY_ASSISTANT_DATA_DIR': path.join(data.path, 'assistant-sessions'),
      'GATEWAY_APP_RELEASE_DIR': path.join(data.path, 'releases'),
      'GATEWAY_UPDATE_MANIFEST_FILE': path.join(data.path, 'version.json'),
      'GATEWAY_CODEX_RUNTIME_DIR': path.join(data.path, 'runtimes', 'codex'),
      'GATEWAY_CLAUDE_RUNTIME_DIR': path.join(
        data.path,
        'runtimes',
        'claude-code',
      ),
      'GATEWAY_PI_AGENT_RUNTIME_DIR': path.join(
        data.path,
        'runtimes',
        'pi-agent',
      ),
      'GATEWAY_ALLOWED_PATHS': data.path,
      'GATEWAY_HOST': listenHost,
      'GATEWAY_PORT': port.toString(),
      'GATEWAY_AUTH_TOKEN': token,
      if (trimmedUser.isNotEmpty) 'GATEWAY_AUTH_USERNAME': trimmedUser,
      if (trimmedPassword.isNotEmpty) 'GATEWAY_AUTH_PASSWORD': trimmedPassword,
    };
  }
}

final class GatewayWorkerLease {
  GatewayWorkerLease._(this._path, this._file);

  static final _held = <String>{};
  final String _path;
  final RandomAccessFile _file;

  static Future<GatewayWorkerLease> acquire(String directory) async {
    final lockPath = path.join(directory, 'worker.lock');
    if (!_held.add(lockPath)) {
      throw StateError('Managed Gateway is already owned.');
    }
    RandomAccessFile? file;
    try {
      file = await File(lockPath).open(mode: FileMode.append);
      await file.lock(FileLock.exclusive);
      // 异常退出会先释放 OS 锁；旧哨兵可能还在回收，避免此时并发写同一数据目录。
      if (await file.length() != 0) {
        await Future<void>.delayed(const Duration(seconds: 2));
      }
      await file.truncate(0);
      await file.writeByte(1);
      await file.flush();
      return GatewayWorkerLease._(lockPath, file);
    } catch (_) {
      try {
        await file?.close();
      } finally {
        _held.remove(lockPath);
      }
      rethrow;
    }
  }

  Future<void> close({bool clean = true}) async {
    // 保留同一个锁文件 inode；删除它会让另一个进程绕过当前文件上的锁。
    try {
      try {
        if (clean) {
          await _file.truncate(0);
          await _file.flush();
        }
      } finally {
        await _file.close();
      }
    } finally {
      _held.remove(_path);
    }
  }
}
