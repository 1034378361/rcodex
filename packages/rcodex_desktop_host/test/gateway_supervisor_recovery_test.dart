import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';
import 'package:rcodex_desktop_host/supervisor/gateway_worker_recovery.dart';
import 'package:rcodex_desktop_host/supervisor/managed_gateway_process.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:test/test.dart';

void main() {
  late Directory workspace;
  late GatewayWorkerPaths paths;
  late GatewayWorkerDistribution distribution;
  late int preferredPort;
  late List<_TestWorker> workers;

  setUp(() async {
    workspace = await Directory.systemTemp.createTemp('rcodex-recovery-');
    addTearDown(() => workspace.delete(recursive: true));
    paths = GatewayWorkerPaths(workspace, reuseLegacyData: false);
    distribution = GatewayWorkerDistribution(
      nodeExecutable: Platform.resolvedExecutable,
      gatewayDirectory: '${workspace.path}/distribution',
    );
    await File(distribution.launcher).create(recursive: true);
    await File('${distribution.gatewayDirectory}/dist/index.js').create();
    final reservation = await ServerSocket.bind(
      InternetAddress.loopbackIPv4,
      0,
    );
    preferredPort = reservation.port;
    await reservation.close();
    workers = [];
    addTearDown(() async {
      for (final worker in workers) {
        await worker.finish();
      }
    });
  });

  GatewaySupervisor supervisor({
    bool ready = true,
    bool forceTimesOut = false,
    List<Duration> delays = const [
      Duration.zero,
      Duration.zero,
      Duration.zero,
      Duration.zero,
    ],
  }) {
    final host = GatewaySupervisor(
      paths: paths,
      distribution: distribution,
      healthInterval: const Duration(milliseconds: 25),
      restartDelays: delays,
      startWorker:
          ({
            required int port,
            required String token,
            required String controlToken,
            required bool allowLanShare,
            String? authUsername,
            String? authPassword,
            required GatewayWorkerDistribution distribution,
            required GatewayWorkerPaths paths,
          }) async {
            final worker = await _TestWorker.start(
              port,
              ready: ready,
              forceTimesOut: forceTimesOut,
            );
            workers.add(worker);
            return worker;
          },
    );
    addTearDown(() async {
      for (final worker in workers) {
        worker.forceTimesOut = false;
      }
      await host.dispose();
    });
    return host;
  }

  test('启动失败且强制回收超时仍释放宿主锁，并禁止同实例重启', () async {
    final host = supervisor(ready: false, forceTimesOut: true);
    await expectLater(
      host.startManaged(preferredPort: preferredPort),
      throwsStateError,
    );
    expect(host.snapshot.status, GatewayWorkerStatus.failed);
    expect(host.snapshot.retryIn, isNull);
    expect(workers.single.forceRequests, 1);

    final lease = await paths.lock();
    await lease.close();
    await expectLater(
      host.startManaged(preferredPort: preferredPort),
      throwsStateError,
    );
    expect(workers, hasLength(1));
  });

  test('正常停止请求后强制回收超时也释放锁，确认退出后可重启', () async {
    final host = supervisor(forceTimesOut: true);
    await host.startManaged(preferredPort: preferredPort);
    await expectLater(host.stop(), throwsA(isA<TimeoutException>()));
    final first = workers.single;
    expect(first.shutdownRequests, 1);
    expect(first.forceRequests, 1);
    expect(await host.resolveEndpoint(), isNull);
    expect(host.snapshot.status, GatewayWorkerStatus.failed);

    final lease = await paths.lock();
    await lease.close();
    await expectLater(
      host.startManaged(preferredPort: preferredPort),
      throwsStateError,
    );
    await first.finish();
    await host.startManaged(preferredPort: preferredPort);
    expect(workers, hasLength(2));
  });

  test('连续三次健康失败才强制回收，并用新凭据接续', () async {
    final host = supervisor();
    final original = await host.startManaged(preferredPort: preferredPort);
    final first = workers.single;
    final recovered = waitForStatus(host, GatewayWorkerStatus.running);
    first.healthy = false;

    await recovered;
    expect(first.failedProbes, 3);
    expect(first.forceRequests, 1);
    expect(first.shutdownRequests, 0);
    expect(workers, hasLength(2));
    expect((await host.resolveEndpoint())?.token, isNot(original.token));
  });

  test('五次异常退出触发熔断，可显式重试', () async {
    final host = supervisor();
    final opened = host.changes
        .firstWhere((snapshot) => snapshot.circuitOpen)
        .timeout(const Duration(seconds: 5));
    await host.startManaged(preferredPort: preferredPort);
    for (var attempt = 0; attempt < 5; attempt++) {
      final restarted = attempt < 4
          ? waitForStatus(host, GatewayWorkerStatus.running)
          : null;
      await workers.last.finish();
      await restarted;
    }
    final failed = await opened;
    expect(failed.status, GatewayWorkerStatus.failed);
    expect(failed.retryIn, isNull);
    expect(workers, hasLength(5));

    await host.startManaged(preferredPort: preferredPort);
    expect(workers, hasLength(6));
    expect(host.snapshot.circuitOpen, isFalse);
  });

  test('停止托管后不执行待调度的重启', () async {
    final host = supervisor(delays: [const Duration(milliseconds: 100)]);
    await host.startManaged(preferredPort: preferredPort);
    final failed = waitForStatus(host, GatewayWorkerStatus.failed);
    await workers.single.finish();
    expect((await failed).retryIn, const Duration(milliseconds: 100));
    await host.stop();
    await Future<void>.delayed(const Duration(milliseconds: 150));
    expect(host.snapshot.status, GatewayWorkerStatus.stopped);
    expect(workers, hasLength(1));
  });

  test('Attached 失败后只恢复连接，不申请进程或发送停止请求', () async {
    final host = supervisor();
    final external = await _TestWorker.start(0);
    addTearDown(external.finish);
    await host.attach(
      AuthConfig(
        baseUrl: 'http://127.0.0.1:${external.server.port}',
        username: '',
        token: 'test-token',
      ),
    );

    final unavailable = waitForStatus(host, GatewayWorkerStatus.failed);
    external.healthy = false;
    expect((await unavailable).mode, GatewayWorkerMode.attached);
    expect(await host.resolveEndpoint(), isNull);
    await expectLater(
      host.startManaged(preferredPort: preferredPort),
      throwsStateError,
    );

    final reattached = waitForStatus(host, GatewayWorkerStatus.running);
    external.healthy = true;
    expect((await reattached).mode, GatewayWorkerMode.attached);
    expect((await host.resolveEndpoint())?.token, 'test-token');
    await host.stop();
    expect(external.shutdownRequests, 0);
    expect(workers, isEmpty);
  });

  test('退避按 60 秒滚动窗口淘汰历史故障', () {
    final recovery = GatewayWorkerRecovery();
    expect(recovery.registerFailure(Duration.zero), const Duration(seconds: 1));
    expect(
      recovery.registerFailure(const Duration(seconds: 1)),
      const Duration(seconds: 2),
    );
    expect(
      recovery.registerFailure(const Duration(seconds: 2)),
      const Duration(seconds: 5),
    );
    expect(
      recovery.registerFailure(const Duration(seconds: 3)),
      const Duration(seconds: 10),
    );
    expect(recovery.registerFailure(const Duration(seconds: 4)), isNull);
    expect(
      recovery.registerFailure(const Duration(seconds: 61)),
      const Duration(seconds: 5),
    );
  });
}

Future<GatewayWorkerSnapshot> waitForStatus(
  GatewaySupervisor host,
  GatewayWorkerStatus status,
) => host.changes
    .firstWhere((snapshot) => snapshot.status == status)
    .timeout(const Duration(seconds: 5));

final class _TestWorker implements ManagedGatewayProcess {
  _TestWorker(this.server, this.ready, this.forceTimesOut) {
    server.listen((request) {
      if (request.method == 'POST') {
        shutdownRequests++;
        request.response.statusCode = HttpStatus.accepted;
      } else if (!healthy) {
        failedProbes++;
        request.response.statusCode = HttpStatus.serviceUnavailable;
      } else {
        request.response.write(
          jsonEncode({
            'ok': true,
            'gatewayName': 'test-gateway',
            'gatewayVersion': '2.0.8',
          }),
        );
      }
      unawaited(request.response.close());
    });
  }

  static Future<_TestWorker> start(
    int port, {
    bool ready = true,
    bool forceTimesOut = false,
  }) async => _TestWorker(
    await HttpServer.bind(InternetAddress.loopbackIPv4, port),
    ready,
    forceTimesOut,
  );

  final HttpServer server;
  final bool ready;
  final _exit = Completer<int>();
  bool forceTimesOut;
  bool healthy = true;
  int failedProbes = 0;
  int forceRequests = 0;
  int shutdownRequests = 0;

  @override
  Future<int> get exitCode => _exit.future;

  @override
  Future<bool> startAndWaitUntilReady(Duration timeout) async => ready;

  @override
  Future<void> requestGracefulShutdown() async => shutdownRequests++;

  @override
  Future<bool> waitForExit(Duration timeout) async => _exit.isCompleted;

  @override
  Future<void> forceStop() async {
    forceRequests++;
    if (forceTimesOut) throw TimeoutException('Test process has not exited.');
    await finish();
  }

  Future<void> finish() async {
    if (_exit.isCompleted) return;
    await server.close(force: true);
    _exit.complete(1);
  }
}
