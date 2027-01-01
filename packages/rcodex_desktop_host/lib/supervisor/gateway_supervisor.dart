import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:rcodex_core/endpoints/gateway_endpoint_provider.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_endpoint.dart';

import '../runtime/gateway_worker_paths.dart';
import 'gateway_http_control.dart';
import 'gateway_worker_recovery.dart';
import 'managed_gateway_process.dart';

enum GatewayWorkerMode { managed, attached }

enum GatewayWorkerStatus { stopped, starting, running, stopping, failed }

final class GatewayWorkerSnapshot {
  const GatewayWorkerSnapshot(
    this.status, {
    this.mode,
    this.address,
    this.retryIn,
    this.circuitOpen = false,
    this.isRemote = false,
    this.lanShareEnabled = false,
  });

  final GatewayWorkerStatus status;
  final GatewayWorkerMode? mode;
  final Uri? address;
  final Duration? retryIn;
  final bool circuitOpen;
  final bool isRemote;
  final bool lanShareEnabled;
}

final class GatewayDataInUse extends StateError {
  GatewayDataInUse({this.address})
    : super('Stop or attach to the external Gateway before reusing its data.');

  final Uri? address;
}

final class GatewayPortInUse extends StateError {
  GatewayPortInUse(this.port, {this.address})
    : super('Fixed port $port is already in use.');

  final int port;
  final Uri? address;
}

final class GatewaySupervisor implements GatewayEndpointProvider {
  GatewaySupervisor({
    required this.paths,
    required this.distribution,
    Duration healthInterval = const Duration(seconds: 5),
    List<Duration> restartDelays = GatewayWorkerRecovery.defaultDelays,
    ManagedGatewayProcessStarter startWorker = ManagedGatewayProcess.start,
    Future<bool> Function(Uri uri)? checkGatewayHealth,
  }) : _healthInterval = healthInterval,
       _recovery = GatewayWorkerRecovery(delays: restartDelays),
       _startWorker = startWorker,
       _checkGatewayHealth = checkGatewayHealth;

  static const defaultPort = 8787;
  static const ephemeralPort = 0;
  static const _portAttempts = 12;
  static const _startupTimeout = Duration(seconds: 15);
  static const _shutdownGrace = Duration(seconds: 5);
  static const _probeFailureLimit = 3;

  final GatewayWorkerPaths paths;
  final GatewayWorkerDistribution distribution;
  final Duration _healthInterval;
  final GatewayWorkerRecovery _recovery;
  final ManagedGatewayProcessStarter _startWorker;
  final Future<bool> Function(Uri uri)? _checkGatewayHealth;
  final _http = GatewayHttpControl();

  Future<bool> _probeGateway(Uri uri) =>
      _checkGatewayHealth != null ? _checkGatewayHealth(uri) : _http.isGateway(uri);
  final _uptime = Stopwatch()..start();
  final _changes = StreamController<GatewayWorkerSnapshot>.broadcast();
  Future<void> _pending = Future<void>.value();
  GatewayWorkerSnapshot _snapshot = const GatewayWorkerSnapshot(
    GatewayWorkerStatus.stopped,
  );
  AuthConfig? _endpoint;
  AuthConfig? _attachedTarget;
  String? _controlToken;
  GatewayWorkerPaths? _managedPaths;
  GatewayWorkerLease? _lease;
  ManagedGatewayProcess? _worker;
  ManagedGatewayProcess? _retiringWorker;
  Timer? _healthTimer;
  Timer? _restartTimer;
  int _healthGeneration = 0;
  int _failedProbes = 0;
  bool _checkQueued = false;
  bool _disposed = false;

  GatewayWorkerSnapshot get snapshot => _snapshot;
  Stream<GatewayWorkerSnapshot> get changes => _changes.stream;

  @override
  Future<AuthConfig?> resolveEndpoint() async => _endpoint;

  /// 启动本机托管 Worker：默认 `preferredPort = 0` 使用系统高位随机环回端口；
  /// `preferredPort > 0` 时严格绑定固定端口（端口冲突直接抛出 [GatewayPortInUse] 绝不漂移）；
  /// `allowLanShare` 独立控制是否监听 `0.0.0.0`（默认为 `127.0.0.1`），`sharedToken` 在固定/非固定模式均可复用。
  Future<AuthConfig> startManaged({
    int preferredPort = ephemeralPort,
    bool allowLanShare = false,
    String? sharedToken,
    String? authUsername,
    String? authPassword,
  }) => _serial(() async {
    _ensureIdle();
    RangeError.checkValueInInterval(preferredPort, 0, 65535, 'preferredPort');
    _recovery.reset();
    _managedPaths = null;
    return _startManaged(
      preferredPort,
      allowLanShare: allowLanShare,
      sharedToken: sharedToken,
      authUsername: authUsername,
      authPassword: authPassword,
    );
  });

  static String _generateSecret() {
    final random = Random.secure();
    return base64Url
        .encode(List.generate(32, (_) => random.nextInt(256)))
        .replaceAll('=', '');
  }

  Future<AuthConfig> _startManaged(
    int preferredPort, {
    bool allowLanShare = false,
    String? sharedToken,
    String? authUsername,
    String? authPassword,
  }) async {
    _publish(
      GatewayWorkerStatus.starting,
      mode: GatewayWorkerMode.managed,
      lanShareEnabled: allowLanShare,
    );
    var canRetry = false;
    try {
      final resolved = _managedPaths ??= await paths.resolveData();
      final workerPaths = allowLanShare
          ? resolved.withListenHost('0.0.0.0')
          : resolved.withListenHost('127.0.0.1');
      // 先探测旧数据目录对应的外部 Gateway，避免未打包运行时或锁冲突掩盖真实占用提示。
      await _ensureLegacyIdle(workerPaths);
      await distribution.verify();
      _lease = await paths.lock();
      await workerPaths.prepare();
      final port = await _findPort(
        preferredPort,
        allowLanShare: allowLanShare,
      );
      final uri = Uri(scheme: 'http', host: '127.0.0.1', port: port);
      final explicitToken = sharedToken?.trim() ?? '';
      final token = explicitToken.isNotEmpty ? explicitToken : _generateSecret();
      var controlToken = _generateSecret();
      while (controlToken == token) {
        controlToken = _generateSecret();
      }
      _controlToken = controlToken;
      final normalizedUsername = authUsername?.trim() ?? '';
      final normalizedPassword = authPassword?.trim() ?? '';
      canRetry = true;
      final worker = _worker = await _startWorker(
        distribution: distribution,
        paths: workerPaths,
        port: port,
        token: token,
        controlToken: controlToken,
        allowLanShare: allowLanShare,
        authUsername: normalizedUsername.isEmpty ? null : normalizedUsername,
        authPassword: normalizedPassword.isEmpty ? null : normalizedPassword,
      );
      worker.exitCode
          .then(
            (_) => _serial(
              () => _handleUnexpectedExit(
                worker,
                preferredPort,
                allowLanShare: allowLanShare,
                sharedToken: sharedToken,
                authUsername: authUsername,
                authPassword: authPassword,
              ),
            ),
          )
          .ignore();
      if (!await worker.startAndWaitUntilReady(_startupTimeout)) {
        final exitCode = await worker.exitCode.timeout(
          const Duration(milliseconds: 150),
          onTimeout: () => -1,
        );
        if (exitCode == ManagedGatewayProcess.dataInUseExitCode) {
          throw GatewayDataInUse();
        }
        throw StateError('Managed Gateway did not report readiness.');
      }
      if (!await _probeGateway(uri)) {
        throw StateError('Managed Gateway did not pass its health check.');
      }
      final config = _endpoint = AuthConfig(
        baseUrl: uri.toString(),
        username: normalizedUsername,
        token: token,
        connectionMode: GatewayConnectionMode.primaryOnly,
      );
      _publish(
        GatewayWorkerStatus.running,
        mode: GatewayWorkerMode.managed,
        address: uri,
        lanShareEnabled: allowLanShare,
      );
      _monitor(
        uri,
        GatewayWorkerMode.managed,
        preferredPort: preferredPort,
        allowLanShare: allowLanShare,
        sharedToken: sharedToken,
        authUsername: authUsername,
        authPassword: authPassword,
      );
      return config;
    } catch (error) {
      try {
        await _stopWorker();
      } catch (_) {
        canRetry = false;
      }
      if (canRetry &&
          error is! GatewayDataInUse &&
          error is! GatewayPortInUse) {
        _scheduleRecovery(
          preferredPort,
          allowLanShare: allowLanShare,
          sharedToken: sharedToken,
          authUsername: authUsername,
          authPassword: authPassword,
        );
      } else {
        final conflictAddress = error is GatewayDataInUse
            ? error.address
            : (error is GatewayPortInUse ? error.address : null);
        _publish(
          GatewayWorkerStatus.failed,
          mode: GatewayWorkerMode.managed,
          address: conflictAddress,
          lanShareEnabled: allowLanShare,
        );
      }
      rethrow;
    }
  }

  /// 直连已有外部 Gateway；默认仅限回环地址，传 `allowRemote: true` 或调用 `connectRemote` 支持远程 IP/域名。
  Future<AuthConfig> attach(AuthConfig config, {bool allowRemote = false}) =>
      _serial(() => _attach(config, allowRemote: allowRemote));

  /// 连接远程 Gateway（支持 http/https IP 或域名与健康检测、断连恢复）。
  Future<AuthConfig> connectRemote(AuthConfig config) =>
      _serial(() => _attach(config, allowRemote: true));

  /// 探测指定 Gateway 地址 `/healthz` 连通性，不改变当前连接状态。
  Future<bool> probeHealth(String rawBaseUrl) async {
    try {
      final uri = GatewayEndpoint.normalizeBaseUri(rawBaseUrl);
      return await _probeGateway(uri);
    } catch (_) {
      return false;
    }
  }

  Future<AuthConfig> _attach(
    AuthConfig config, {
    required bool allowRemote,
  }) async {
    _ensureIdle();
    final previewUri = Uri.tryParse(config.baseUrl.trim());
    final previewRemote =
        allowRemote &&
        previewUri != null &&
        InternetAddress.tryParse(previewUri.host)?.isLoopback != true;
    _publish(
      GatewayWorkerStatus.starting,
      mode: GatewayWorkerMode.attached,
      isRemote: previewRemote,
    );
    try {
      final uri = GatewayEndpoint.normalizeBaseUri(config.baseUrl);
      final isLoopback = InternetAddress.tryParse(uri.host)?.isLoopback == true;
      if (!allowRemote && (!isLoopback || uri.path.isNotEmpty)) {
        throw ArgumentError(
          'Attached Gateway must use a loopback root address.',
        );
      }
      if (!await _probeGateway(uri)) {
        throw StateError('The external Gateway did not pass its health check.');
      }
      final isRemote = !isLoopback;
      final endpoint = _attachedTarget = _endpoint = config.copyWith(
        baseUrl: uri.toString(),
        lanBaseUrl: null,
        connectionMode: GatewayConnectionMode.primaryOnly,
      );
      _publish(
        GatewayWorkerStatus.running,
        mode: GatewayWorkerMode.attached,
        address: uri,
        isRemote: isRemote,
      );
      _monitor(uri, GatewayWorkerMode.attached, isRemote: isRemote);
      return endpoint;
    } catch (_) {
      _publish(
        GatewayWorkerStatus.failed,
        mode: GatewayWorkerMode.attached,
        isRemote: previewRemote,
      );
      rethrow;
    }
  }

  Future<void> stop() {
    _cancelMonitoring();
    _cancelRecovery();
    return _serial(_stop);
  }

  Future<void> dispose() {
    _cancelMonitoring();
    _cancelRecovery();
    return _serial(() async {
      if (_disposed) return;
      try {
        await _stop();
      } finally {
        _disposed = true;
        _http.close();
        unawaited(_changes.close());
      }
    });
  }

  Future<void> _stop() async {
    _cancelMonitoring();
    _cancelRecovery();
    final endpoint = _endpoint;
    _endpoint = null;
    _managedPaths = null;
    // Attached 没有进程所有权：只撤销连接，不请求关停，也不读取或写入其目录。
    _attachedTarget = null;
    if (_worker != null) {
      _publish(GatewayWorkerStatus.stopping, mode: GatewayWorkerMode.managed);
      try {
        await _stopWorker(graceful: true, endpoint: endpoint);
      } catch (_) {
        _publish(GatewayWorkerStatus.failed, mode: GatewayWorkerMode.managed);
        rethrow;
      }
    }
    _publish(GatewayWorkerStatus.stopped);
  }

  Future<void> _stopWorker({
    bool graceful = false,
    AuthConfig? endpoint,
  }) async {
    final worker = _worker;
    var reaped = worker == null;
    try {
      if (worker == null) return;
      try {
        if (graceful) {
          final elapsed = Stopwatch()..start();
          final requested =
              endpoint != null &&
              await _http.shutdown(
                Uri.parse(endpoint.baseUrl),
                _controlToken ?? endpoint.token,
              );
          if (!requested) await worker.requestGracefulShutdown();
          reaped = await worker.waitForExit(_shutdownGrace - elapsed.elapsed);
        }
      } finally {
        if (!reaped) {
          await worker.forceStop();
          reaped = true;
        }
      }
    } finally {
      await _releaseWorker(reaped: reaped);
    }
  }

  Future<void> _handleUnexpectedExit(
    ManagedGatewayProcess worker,
    int preferredPort, {
    bool allowLanShare = false,
    String? sharedToken,
    String? authUsername,
    String? authPassword,
  }) async {
    if (!identical(_worker, worker)) return;
    _cancelMonitoring();
    _endpoint = null;
    try {
      await _releaseWorker(reaped: true);
    } catch (_) {
      _publish(
        GatewayWorkerStatus.failed,
        mode: GatewayWorkerMode.managed,
        lanShareEnabled: allowLanShare,
      );
      return;
    }
    _scheduleRecovery(
      preferredPort,
      allowLanShare: allowLanShare,
      sharedToken: sharedToken,
      authUsername: authUsername,
      authPassword: authPassword,
    );
  }

  Future<void> _releaseWorker({required bool reaped}) async {
    final worker = _worker;
    _worker = null;
    _controlToken = null;
    final lease = _lease;
    _lease = null;
    if (!reaped && worker != null) {
      // 同一 Supervisor 仍禁止重启；宿主锁可以释放，真正的数据写入互斥由
      // Gateway 进程持有的 SQLite 租约继续兜底，避免强制回收超时永久卡住目录。
      _retiringWorker = worker;
      worker.exitCode.then((_) async {
        if (!identical(_retiringWorker, worker)) return;
        _retiringWorker = null;
      }).ignore();
    }
    await lease?.close(clean: reaped);
  }

  void _monitor(
    Uri uri,
    GatewayWorkerMode mode, {
    int? preferredPort,
    bool isRemote = false,
    bool allowLanShare = false,
    String? sharedToken,
    String? authUsername,
    String? authPassword,
  }) {
    _cancelMonitoring();
    final generation = _healthGeneration;
    _healthTimer = Timer.periodic(_healthInterval, (_) {
      if (_checkQueued) return;
      _checkQueued = true;
      _serial(() async {
        if (generation != _healthGeneration) return;
        final healthy = await _probeGateway(uri);
        if (generation != _healthGeneration) return;
        if (healthy) {
          _failedProbes = 0;
          if (mode == GatewayWorkerMode.attached && _endpoint == null) {
            _endpoint = _attachedTarget;
            _publish(
              GatewayWorkerStatus.running,
              mode: mode,
              address: uri,
              isRemote: isRemote,
            );
          }
          return;
        }
        if (_failedProbes < _probeFailureLimit) _failedProbes++;
        if (_failedProbes < _probeFailureLimit || _endpoint == null) return;
        _endpoint = null;
        if (mode == GatewayWorkerMode.attached) {
          _publish(
            GatewayWorkerStatus.failed,
            mode: mode,
            address: uri,
            isRemote: isRemote,
          );
          return;
        }

        _cancelMonitoring();
        try {
          await _stopWorker();
        } catch (_) {
          _publish(
            GatewayWorkerStatus.failed,
            mode: mode,
            lanShareEnabled: allowLanShare,
          );
          return;
        }
        _scheduleRecovery(
          preferredPort!,
          allowLanShare: allowLanShare,
          sharedToken: sharedToken,
          authUsername: authUsername,
          authPassword: authPassword,
        );
      }).whenComplete(() => _checkQueued = false).ignore();
    });
  }

  void _cancelMonitoring() {
    _healthGeneration++;
    _healthTimer?.cancel();
    _healthTimer = null;
    _failedProbes = 0;
  }

  void _scheduleRecovery(
    int preferredPort, {
    bool allowLanShare = false,
    String? sharedToken,
    String? authUsername,
    String? authPassword,
  }) {
    final delay = _recovery.registerFailure(_uptime.elapsed);
    _publish(
      GatewayWorkerStatus.failed,
      mode: GatewayWorkerMode.managed,
      retryIn: delay,
      circuitOpen: delay == null,
      lanShareEnabled: allowLanShare,
    );
    if (delay == null) return;
    late final Timer timer;
    timer = Timer(
      delay,
      () => _serial(() async {
        if (!identical(_restartTimer, timer)) return;
        _restartTimer = null;
        await _startManaged(
          preferredPort,
          allowLanShare: allowLanShare,
          sharedToken: sharedToken,
          authUsername: authUsername,
          authPassword: authPassword,
        );
      }).ignore(),
    );
    _restartTimer = timer;
  }

  void _cancelRecovery() {
    _restartTimer?.cancel();
    _restartTimer = null;
  }

  void _ensureIdle() {
    if (_disposed ||
        _worker != null ||
        _retiringWorker != null ||
        _attachedTarget != null ||
        _restartTimer != null) {
      throw StateError('Stop the current Gateway before changing its mode.');
    }
  }

  Future<T> _serial<T>(Future<T> Function() action) {
    final result = _pending.then((_) => action());
    _pending = result.then<void>((_) {}, onError: (Object _, StackTrace _) {});
    return result;
  }

  void _publish(
    GatewayWorkerStatus status, {
    GatewayWorkerMode? mode,
    Uri? address,
    Duration? retryIn,
    bool circuitOpen = false,
    bool isRemote = false,
    bool lanShareEnabled = false,
  }) {
    _snapshot = GatewayWorkerSnapshot(
      status,
      mode: mode,
      address: address,
      retryIn: retryIn,
      circuitOpen: circuitOpen,
      isRemote: isRemote,
      lanShareEnabled: lanShareEnabled,
    );
    if (!_changes.isClosed) _changes.add(_snapshot);
  }

  Future<void> _ensureLegacyIdle(GatewayWorkerPaths selected) async {
    for (final port in selected.legacyPorts) {
      // macOS 的通配地址可与更具体的绑定共存，不能只试 0.0.0.0 / ::。
      for (final address in {
        InternetAddress.loopbackIPv4,
        InternetAddress.loopbackIPv6,
        InternetAddress.anyIPv4,
        InternetAddress.anyIPv6,
        ?selected.legacyListenAddress,
      }) {
        try {
          final socket = await ServerSocket.bind(
            address,
            port,
            v6Only: address.type == InternetAddressType.IPv6,
          );
          await socket.close();
        } on SocketException catch (error) {
          const unsupportedFamily = {43, 47, 93, 97, 10043, 10047};
          if (address.type == InternetAddressType.IPv6 &&
              unsupportedFamily.contains(error.osError?.errorCode)) {
            continue;
          }
          final loopback = address.type == InternetAddressType.IPv6
              ? '::1'
              : '127.0.0.1';
          final uri = Uri(scheme: 'http', host: loopback, port: port);
          // 非 Gateway 进程只占用端口，让后续候选端口逻辑避让；健康的外部
          // Gateway 则必须明确阻止托管，防止两个进程写同一份旧数据。
          if (await _probeGateway(uri)) {
            throw GatewayDataInUse(address: uri);
          }
          break;
        }
      }
    }
  }

  Future<int> _findPort(int preferred, {required bool allowLanShare}) async {
    if (preferred == 0) {
      final probeAddress = allowLanShare
          ? InternetAddress.anyIPv4
          : InternetAddress.loopbackIPv4;
      for (var attempt = 0; attempt < _portAttempts; attempt++) {
        try {
          final candidate = await ServerSocket.bind(probeAddress, 0);
          final allocated = candidate.port;
          await candidate.close();
          if (allocated > 0) return allocated;
        } on SocketException {
          continue;
        }
      }
      throw StateError('No loopback port available for Managed Gateway.');
    }

    // 固定端口严格校验可用性，绝不静默漂移偏移端口。
    final uri = Uri(scheme: 'http', host: '127.0.0.1', port: preferred);
    try {
      final loopbackProbe = await ServerSocket.bind(
        InternetAddress.loopbackIPv4,
        preferred,
      );
      await loopbackProbe.close();
      if (allowLanShare) {
        final anyProbe = await ServerSocket.bind(
          InternetAddress.anyIPv4,
          preferred,
        );
        await anyProbe.close();
      } else {
        // macOS 上 0.0.0.0:port 可能与 127.0.0.1:port 并存；若回环已有外部监听器，需拒绝覆盖。
        try {
          final existing = await Socket.connect(
            InternetAddress.loopbackIPv4,
            preferred,
            timeout: const Duration(milliseconds: 120),
          );
          existing.destroy();
          final isGateway = await _probeGateway(uri);
          throw GatewayPortInUse(preferred, address: isGateway ? uri : null);
        } on SocketException {
          // 回环未监听，固定端口可安全占用。
        }
      }
      return preferred;
    } on GatewayPortInUse {
      rethrow;
    } on SocketException {
      final isGateway = await _probeGateway(uri);
      throw GatewayPortInUse(preferred, address: isGateway ? uri : null);
    }
  }
}
