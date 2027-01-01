import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import '../platform/windows_worker_job.dart';
import '../runtime/gateway_worker_paths.dart';

typedef ManagedGatewayProcessStarter =
    Future<ManagedGatewayProcess> Function({
      required GatewayWorkerDistribution distribution,
      required GatewayWorkerPaths paths,
      required int port,
      required String token,
      required String controlToken,
      required bool allowLanShare,
      String? authUsername,
      String? authPassword,
    });

abstract interface class ManagedGatewayProcess {
  static const dataInUseExitCode = 75;

  static Future<ManagedGatewayProcess> start({
    required GatewayWorkerDistribution distribution,
    required GatewayWorkerPaths paths,
    required int port,
    required String token,
    required String controlToken,
    bool allowLanShare = false,
    String? authUsername,
    String? authPassword,
  }) => _ManagedGatewayProcess.start(
    distribution: distribution,
    paths: paths,
    port: port,
    token: token,
    controlToken: controlToken,
    allowLanShare: allowLanShare,
    authUsername: authUsername,
    authPassword: authPassword,
  );

  Future<int> get exitCode;
  Future<bool> startAndWaitUntilReady(Duration timeout);
  Future<void> requestGracefulShutdown();
  Future<bool> waitForExit(Duration timeout);
  Future<void> forceStop();
}

final class _ManagedGatewayProcess implements ManagedGatewayProcess {
  _ManagedGatewayProcess(this._process, this._job, int port) {
    _ready = _waitForReadyLine(port);
    final errors = _process.stderr.listen((_) {});
    _process.stdin.done.ignore();
    exitCode = _process.exitCode.whenComplete(() {
      _job?.close();
      _ready.complete(false);
      _process.stdin.close().ignore();
      unawaited(_stdout.cancel());
      unawaited(errors.cancel());
    });
  }

  static const _maxReadyLineBytes = 8 * 1024;
  final Process _process;
  final WindowsWorkerJob? _job;
  late final StreamSubscription<List<int>> _stdout;
  late final _WorkerReadyLine _ready;
  @override
  late final Future<int> exitCode;

  static Future<ManagedGatewayProcess> start({
    required GatewayWorkerDistribution distribution,
    required GatewayWorkerPaths paths,
    required int port,
    required String token,
    required String controlToken,
    bool allowLanShare = false,
    String? authUsername,
    String? authPassword,
  }) async {
    final process = await Process.start(
      distribution.nodeExecutable,
      [distribution.launcher],
      workingDirectory: paths.config.path,
      environment: paths.childEnvironment(
        port: port,
        token: token,
        controlToken: controlToken,
        allowLanShare: allowLanShare,
        authUsername: authUsername,
        authPassword: authPassword,
      ),
      includeParentEnvironment: false,
    );
    try {
      return _ManagedGatewayProcess(
        process,
        WindowsWorkerJob.attach(process.pid),
        port,
      );
    } catch (_) {
      process.kill(ProcessSignal.sigkill);
      await process.exitCode;
      rethrow;
    }
  }

  _WorkerReadyLine _waitForReadyLine(int port) {
    final parser = _WorkerReadyLine(port, _maxReadyLineBytes);
    _stdout = _process.stdout.listen(
      parser.add,
      onDone: () => parser.complete(false),
    );
    return parser;
  }

  @override
  Future<bool> startAndWaitUntilReady(Duration timeout) async {
    await _command('start');
    return _ready.result.timeout(timeout, onTimeout: () => false);
  }

  @override
  Future<void> requestGracefulShutdown() => _command('stop');

  Future<void> _command(String command) async {
    try {
      _process.stdin.writeln(command);
      await _process.stdin.flush().timeout(const Duration(milliseconds: 250));
    } on TimeoutException {
      return;
    } on IOException {
      return;
    } on StateError {
      return;
    }
  }

  @override
  Future<bool> waitForExit(Duration timeout) =>
      exitCode.then((_) => true).timeout(timeout, onTimeout: () => false);

  @override
  Future<void> forceStop() async {
    final job = _job;
    if (job != null) {
      job.close();
      await exitCode.timeout(const Duration(seconds: 1));
      return;
    }
    await _command('kill');
    // 不单杀 macOS 哨兵，否则卡死 Worker 会失去清理其进程组的最后兜底。
    _process.stdin.close().ignore();
    await exitCode.timeout(const Duration(milliseconds: 1750));
  }
}

final class _WorkerReadyLine {
  _WorkerReadyLine(this._port, this._maxLineBytes);

  final int _port;
  final int _maxLineBytes;
  final _result = Completer<bool>();
  final _line = BytesBuilder();
  bool _skipLine = false;

  Future<bool> get result => _result.future;

  void complete(bool ready) {
    if (!_result.isCompleted) _result.complete(ready);
  }

  void add(List<int> bytes) {
    if (_result.isCompleted) return;
    for (final byte in bytes) {
      if (byte == 0x0a) {
        if (!_skipLine && _line.isNotEmpty) _checkLine();
        _line.clear();
        _skipLine = false;
        if (_result.isCompleted) return;
      } else if (!_skipLine) {
        if (_line.length == _maxLineBytes || (_line.isEmpty && byte != 0x7b)) {
          _skipLine = true;
          _line.clear();
        } else {
          _line.addByte(byte);
        }
      }
    }
  }

  void _checkLine() {
    try {
      final json = jsonDecode(utf8.decode(_line.takeBytes()));
      if (json is Map<String, dynamic> &&
          json['event'] == 'rcodex.gateway.ready' &&
          json['port'] == _port &&
          json['pid'] is int &&
          (json['pid'] as int) > 0) {
        complete(true);
      }
    } on FormatException {
      // 普通日志不构成握手，继续等待由本次子进程发出的有效就绪行。
    }
  }
}
