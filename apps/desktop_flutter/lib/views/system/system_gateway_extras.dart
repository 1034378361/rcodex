import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/memory_center.dart'
    show OpenVikingTestResultModel;
import 'package:rcodex_protocol/services/gateway_api_exception.dart';
import 'package:rcodex_protocol/services/gateway_endpoint.dart';

class SystemOverviewSnapshot {
  const SystemOverviewSnapshot({
    this.totalSessions = 0,
    this.running = 0,
    this.pending = 0,
    this.healthStatus = 'healthy',
    this.healthLabel = '运行健康',
    this.sevenDayTokens = 0,
    this.totalTokens = 0,
  });

  final int totalSessions;
  final int running;
  final int pending;
  final String healthStatus;
  final String healthLabel;
  final int sevenDayTokens;
  final int totalTokens;

  factory SystemOverviewSnapshot.fromJson(Map<String, dynamic> json) {
    int asInt(Object? v) =>
        v is int ? v : (v is num ? v.round() : int.tryParse('$v') ?? 0);
    final counts = (json['counts'] as Map?)?.cast<String, dynamic>() ?? const {};
    final health = (json['health'] as Map?)?.cast<String, dynamic>() ?? const {};
    final usage =
        (json['usageLite'] as Map?)?.cast<String, dynamic>() ?? const {};
    return SystemOverviewSnapshot(
      totalSessions: asInt(counts['sessions']),
      running: asInt(counts['running']),
      pending: asInt(counts['pending']),
      healthStatus: health['status']?.toString() ?? 'healthy',
      healthLabel: health['label']?.toString() ?? '运行健康',
      sevenDayTokens: asInt(usage['sevenDayTokens']),
      totalTokens: asInt(usage['totalTokens']),
    );
  }
}

class SystemDiskSnapshot {
  const SystemDiskSnapshot({
    required this.path,
    this.label = '',
    this.totalBytes = 0,
    this.usedBytes = 0,
    this.usedPercent = 0,
  });

  final String path;
  final String label;
  final int totalBytes;
  final int usedBytes;
  final double usedPercent;
}

class SystemServerHealthSnapshot {
  const SystemServerHealthSnapshot({
    this.degraded = false,
    this.cpuModel = '',
    this.coreCount = 0,
    this.cpuUsagePercent = 0,
    this.loadOneMinute = 0,
    this.memTotalBytes = 0,
    this.memUsedBytes = 0,
    this.memUsedPercent = 0,
    this.rssBytes = 0,
    this.heapUsedBytes = 0,
    this.pid = 0,
    this.nodeVersion = '',
    this.platform = '',
    this.arch = '',
    this.processUptimeSeconds = 0,
    this.disks = const [],
  });

  final bool degraded;
  final String cpuModel;
  final int coreCount;
  final double cpuUsagePercent;
  final double loadOneMinute;
  final int memTotalBytes;
  final int memUsedBytes;
  final double memUsedPercent;
  final int rssBytes;
  final int heapUsedBytes;
  final int pid;
  final String nodeVersion;
  final String platform;
  final String arch;
  final int processUptimeSeconds;
  final List<SystemDiskSnapshot> disks;

  factory SystemServerHealthSnapshot.fromJson(Map<String, dynamic> json) {
    int asInt(Object? v) =>
        v is int ? v : (v is num ? v.round() : int.tryParse('$v') ?? 0);
    double asDouble(Object? v) =>
        v is num ? v.toDouble() : (double.tryParse('$v') ?? 0);

    final cpu = (json['cpu'] as Map?)?.cast<String, dynamic>() ?? const {};
    final load =
        (cpu['loadAverage'] as Map?)?.cast<String, dynamic>() ?? const {};
    final mem = (json['memory'] as Map?)?.cast<String, dynamic>() ?? const {};
    final procMem =
        (mem['process'] as Map?)?.cast<String, dynamic>() ?? const {};
    final runtime =
        (json['runtime'] as Map?)?.cast<String, dynamic>() ?? const {};
    final rawDisks = (json['disks'] as List?) ?? const [];

    return SystemServerHealthSnapshot(
      degraded: json['degraded'] == true,
      cpuModel: cpu['model']?.toString() ?? '',
      coreCount: asInt(cpu['coreCount']),
      cpuUsagePercent: asDouble(cpu['usagePercent']),
      loadOneMinute: asDouble(load['oneMinute']),
      memTotalBytes: asInt(mem['totalBytes']),
      memUsedBytes: asInt(mem['usedBytes']),
      memUsedPercent: asDouble(mem['usedPercent']),
      rssBytes: asInt(procMem['rssBytes']),
      heapUsedBytes: asInt(procMem['heapUsedBytes']),
      pid: asInt(runtime['pid']),
      nodeVersion: runtime['nodeVersion']?.toString() ?? '',
      platform: runtime['platform']?.toString() ?? '',
      arch: runtime['arch']?.toString() ?? '',
      processUptimeSeconds: asInt(runtime['processUptimeSeconds']),
      disks: rawDisks
          .whereType<Map>()
          .take(2)
          .map((d) {
            final map = d.cast<String, dynamic>();
            return SystemDiskSnapshot(
              path: map['path']?.toString() ?? '',
              label: map['label']?.toString() ?? '',
              totalBytes: asInt(map['totalBytes']),
              usedBytes: asInt(map['usedBytes']),
              usedPercent: asDouble(map['usedPercent']),
            );
          })
          .toList(growable: false),
    );
  }
}

class SystemBotGroupConcurrencySnapshot {
  const SystemBotGroupConcurrencySnapshot({
    this.maxPerBotConcurrency = 3,
    this.maxGlobalConcurrency = 4,
    this.autoRouteProviderConfigId,
    this.autoRouteModel,
    this.autoRouteReasoningEffort,
  });

  final int maxPerBotConcurrency;
  final int maxGlobalConcurrency;
  final String? autoRouteProviderConfigId;
  final String? autoRouteModel;
  final String? autoRouteReasoningEffort;

  factory SystemBotGroupConcurrencySnapshot.fromJson(
    Map<String, dynamic> json,
  ) {
    final s = (json['settings'] as Map?)?.cast<String, dynamic>() ?? json;
    int asInt(Object? v, int fallback) =>
        v is int ? v : (v is num ? v.round() : int.tryParse('$v') ?? fallback);
    final pid = s['autoRouteProviderConfigId']?.toString().trim();
    final mod = s['autoRouteModel']?.toString().trim();
    final effort = s['autoRouteReasoningEffort']?.toString().trim();
    return SystemBotGroupConcurrencySnapshot(
      maxPerBotConcurrency: asInt(s['maxPerBotConcurrency'], 3),
      maxGlobalConcurrency: asInt(s['maxGlobalConcurrency'], 4),
      autoRouteProviderConfigId: (pid == null || pid.isEmpty) ? null : pid,
      autoRouteModel: (mod == null || mod.isEmpty) ? null : mod,
      autoRouteReasoningEffort: (effort == null || effort.isEmpty) ? null : effort,
    );
  }
}

class SystemConnectionSnapshot {
  const SystemConnectionSnapshot({
    this.localUrl,
    this.lanUrls = const [],
    this.androidApkUrl,
    this.iosIpaUrl,
    this.gatewayConnectSvg,
    this.androidApkSvg,
    this.iosIpaSvg,
    this.e2eeEnabled = false,
    this.safetyNumber,
  });

  final String? localUrl;
  final List<String> lanUrls;
  final String? androidApkUrl;
  final String? iosIpaUrl;
  final String? gatewayConnectSvg;
  final String? androidApkSvg;
  final String? iosIpaSvg;
  final bool e2eeEnabled;
  final String? safetyNumber;

  factory SystemConnectionSnapshot.fromJson(Map<String, dynamic> json) {
    final urls = (json['urls'] as Map?)?.cast<String, dynamic>() ?? const {};
    final downloads =
        (json['downloads'] as Map?)?.cast<String, dynamic>() ?? const {};
    final qr = (json['qr'] as Map?)?.cast<String, dynamic>() ?? const {};
    final e2ee =
        (json['relayE2ee'] as Map?)?.cast<String, dynamic>() ?? const {};
    return SystemConnectionSnapshot(
      localUrl: urls['local']?.toString(),
      lanUrls: ((urls['lan'] as List?) ?? const [])
          .whereType<String>()
          .take(16)
          .toList(growable: false),
      androidApkUrl: downloads['androidApkUrl']?.toString(),
      iosIpaUrl: downloads['iosIpaUrl']?.toString(),
      gatewayConnectSvg: sanitizeSystemSvg(qr['gatewayConnectSvg']?.toString()),
      androidApkSvg: sanitizeSystemSvg(qr['androidApkSvg']?.toString()),
      iosIpaSvg: sanitizeSystemSvg(qr['iosIpaSvg']?.toString()),
      e2eeEnabled: e2ee['enabled'] == true,
      safetyNumber: e2ee['safetyNumber']?.toString(),
    );
  }
}

class SystemRelaySnapshot {
  const SystemRelaySnapshot({
    this.configured = false,
    this.enabled = false,
    this.connectionState = 'disconnected',
    this.publicBaseUrl,
    this.e2eeEnabled = false,
    this.e2eeSafetyNumber,
  });

  final bool configured;
  final bool enabled;
  final String connectionState;
  final String? publicBaseUrl;
  final bool e2eeEnabled;
  final String? e2eeSafetyNumber;

  factory SystemRelaySnapshot.fromJson(Map<String, dynamic> json) =>
      SystemRelaySnapshot(
        configured: json['configured'] == true,
        enabled: json['enabled'] == true,
        connectionState: json['connectionState']?.toString() ?? 'disconnected',
        publicBaseUrl: json['publicBaseUrl']?.toString(),
        e2eeEnabled: json['e2eeEnabled'] == true,
        e2eeSafetyNumber: json['e2eeSafetyNumber']?.toString(),
      );
}

class SystemBoardDevice {
  const SystemBoardDevice({
    required this.boardId,
    this.name = '',
    this.boardUrl = '',
  });

  final String boardId;
  final String name;
  final String boardUrl;

  factory SystemBoardDevice.fromJson(Map<String, dynamic> json) =>
      SystemBoardDevice(
        boardId: (json['boardId'] ?? json['id'] ?? '').toString().trim(),
        name: json['name']?.toString().trim() ?? '',
        boardUrl: json['boardUrl']?.toString().trim() ?? '',
      );
}

/// 参照 Console `safeSvgToDataUrl` 对服务端下发 SVG 做体积上限（64KB）与危险标签过滤。
String? sanitizeSystemSvg(String? raw) {
  if (raw == null) return null;
  final trimmed = raw.trim();
  if (trimmed.isEmpty || trimmed.length > 64 * 1024) return null;
  final lower = trimmed.toLowerCase();
  if (!lower.contains('<svg') ||
      lower.contains('<script') ||
      lower.contains('javascript:') ||
      RegExp(r'\son[a-z]+\s*=').hasMatch(lower)) {
    return null;
  }
  return trimmed;
}

class SystemGatewayExtras {
  SystemGatewayExtras({this.requestTimeout = const Duration(seconds: 15)});

  final Duration requestTimeout;

  Future<Map<String, dynamic>> _requestJson(
    AuthConfig endpoint,
    String method,
    String path, {
    Object? body,
    Duration? timeout,
  }) async {
    final effectiveTimeout = timeout ?? requestTimeout;
    final uri = GatewayEndpoint.buildHttpUri(endpoint, path);
    final client = HttpClient()..connectionTimeout = effectiveTimeout;
    try {
      final request = await client
          .openUrl(method, uri)
          .timeout(effectiveTimeout);
      final token = endpoint.token.trim();
      if (token.isNotEmpty) {
        request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
      }
      request.headers.set(HttpHeaders.acceptHeader, 'application/json');
      if (body != null) {
        final encoded = utf8.encode(jsonEncode(body));
        request.headers.set(
          HttpHeaders.contentTypeHeader,
          'application/json; charset=utf-8',
        );
        request.add(encoded);
      }
      final response = await request.close().timeout(effectiveTimeout);
      final text = await response.transform(utf8.decoder).join().timeout(
        effectiveTimeout,
      );
      final decoded = text.trim().isEmpty
          ? const <String, dynamic>{}
          : jsonDecode(text);
      final map = decoded is Map
          ? decoded.cast<String, dynamic>()
          : const <String, dynamic>{};
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw GatewayApiException(
          statusCode: response.statusCode,
          code: map['error']?.toString() ?? map['code']?.toString(),
          message: map['message']?.toString() ?? '请求失败（HTTP ${response.statusCode}）',
        );
      }
      return map;
    } finally {
      client.close(force: true);
    }
  }

  Future<SystemOverviewSnapshot> fetchOverview(AuthConfig endpoint) async =>
      SystemOverviewSnapshot.fromJson(
        await _requestJson(endpoint, 'GET', '/console-api/overview'),
      );

  Future<SystemServerHealthSnapshot> fetchServerHealth(
    AuthConfig endpoint,
  ) async => SystemServerHealthSnapshot.fromJson(
    await _requestJson(endpoint, 'GET', '/console-api/server-health'),
  );

  Future<SystemBotGroupConcurrencySnapshot> fetchBotGroupConcurrency(
    AuthConfig endpoint,
  ) async => SystemBotGroupConcurrencySnapshot.fromJson(
    await _requestJson(endpoint, 'GET', '/botgroups/settings'),
  );

  Future<SystemBotGroupConcurrencySnapshot> updateBotGroupConcurrency(
    AuthConfig endpoint,
    Map<String, dynamic> patch,
  ) async => SystemBotGroupConcurrencySnapshot.fromJson(
    await _requestJson(endpoint, 'PUT', '/botgroups/settings', body: patch),
  );

  Future<void> updateOpenViking(
    AuthConfig endpoint,
    Map<String, dynamic> input,
  ) => _requestJson(
    endpoint,
    'PUT',
    '/console-api/system/components/openviking',
    body: input,
    timeout: const Duration(seconds: 20),
  );

  Future<OpenVikingTestResultModel> testOpenVikingDraft(
    AuthConfig endpoint,
    Map<String, dynamic> input,
  ) async => OpenVikingTestResultModel.fromJson(
    await _requestJson(
      endpoint,
      'POST',
      '/console-api/system/components/openviking/test',
      body: input,
      timeout: const Duration(seconds: 20),
    ),
  );

  Future<SystemConnectionSnapshot> fetchConnection(
    AuthConfig endpoint,
  ) async => SystemConnectionSnapshot.fromJson(
    await _requestJson(endpoint, 'GET', '/console-api/connection'),
  );

  Future<SystemRelaySnapshot> fetchRelay(AuthConfig endpoint) async =>
      SystemRelaySnapshot.fromJson(
        await _requestJson(endpoint, 'GET', '/console-api/relay'),
      );

  Future<SystemRelaySnapshot> updateRelay(
    AuthConfig endpoint,
    bool enabled,
  ) async => SystemRelaySnapshot.fromJson(
    await _requestJson(
      endpoint,
      'PUT',
      '/console-api/relay',
      body: {'enabled': enabled},
    ),
  );

  Future<List<SystemBoardDevice>> listBoards(AuthConfig endpoint) async {
    final res = await _requestJson(endpoint, 'GET', '/boards');
    return ((res['devices'] as List?) ?? const [])
        .whereType<Map>()
        .take(64)
        .map((e) => SystemBoardDevice.fromJson(e.cast<String, dynamic>()))
        .where((b) => b.boardId.isNotEmpty)
        .toList(growable: false);
  }

  Future<void> revokeBoard(AuthConfig endpoint, String boardId) => _requestJson(
    endpoint,
    'DELETE',
    '/boards/${Uri.encodeComponent(boardId)}',
  );
}
