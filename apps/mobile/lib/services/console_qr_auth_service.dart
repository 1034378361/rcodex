import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../models/auth_config.dart';
import '../models/console_qr_auth.dart';
import '../models/gateway_namespace.dart';
import 'gateway_connection_resolver.dart';
import 'gateway_endpoint.dart';
import 'relay_e2ee_http_client.dart';

/// 匹配到的本机已登录空间列表（首项为推荐默认空间，若当前活跃空间命中则优先排第一）。
class ConsoleQrMatchResult {
  const ConsoleQrMatchResult({
    required this.matches,
    required this.activeNamespaceId,
  });

  final List<GatewayNamespace> matches;
  final String? activeNamespaceId;

  bool get hasMatch => matches.isNotEmpty;
  GatewayNamespace get primary => matches.first;
  bool isCurrentActive(GatewayNamespace ns) =>
      activeNamespaceId != null && ns.id == activeNamespaceId;
}

/// Console 局域网扫码授权客户端：
/// 严守零凭据防窃取铁律——严禁向二维码 `lan` 地址发送任何空间 Token；
/// 仅对本机已保存空间自身地址发起无凭据 `/healthz` 核验 `gatewayInstanceId === qr.gid`。
class ConsoleQrAuthService {
  ConsoleQrAuthService({
    this.resolver = const GatewayConnectionResolver(),
    http.Client? healthClient,
    http.Client? authClient,
    this.healthTimeout = const Duration(milliseconds: 1500),
    this.requestTimeout = const Duration(seconds: 10),
  }) : _healthClient = healthClient ?? sharedRawGatewayHttpClient,
       _authClient = authClient ?? sharedRelayE2eeHttpClient;

  static const int maxCandidateSpaces = 20;

  final GatewayConnectionResolver resolver;
  final http.Client _healthClient;
  final http.Client _authClient;
  final Duration healthTimeout;
  final Duration requestTimeout;

  /// 按 3 梯队（Relay ID -> LAN/Base origin -> 其余兜底）筛选本机已登录空间，
  /// 并以无凭据 `GET /healthz` 核对 `gatewayInstanceId === qr.gatewayInstanceId`。
  Future<ConsoleQrMatchResult> matchNamespaces(
    ConsoleQrAuthPayload qr, {
    required List<GatewayNamespace> namespaces,
    required String? activeNamespaceId,
  }) async {
    final eligible = namespaces
        .where(
          (ns) => !ns.config.isDemo && ns.config.token.trim().isNotEmpty,
        )
        .take(maxCandidateSpaces)
        .toList(growable: false);
    if (eligible.isEmpty) {
      return ConsoleQrMatchResult(
        matches: const [],
        activeNamespaceId: activeNamespaceId,
      );
    }

    final qrLanOrigin = _normalizedOrigin(qr.lanBaseUrl);
    final tier1 = <GatewayNamespace>[];
    final tier2 = <GatewayNamespace>[];
    final tier3 = <GatewayNamespace>[];

    for (final ns in eligible) {
      final ridMatch =
          qr.relayGatewayId != null &&
          GatewayEndpoint.gatewayIdFromBaseUrl(ns.config.baseUrl) ==
              qr.relayGatewayId;
      if (ridMatch) {
        tier1.add(ns);
        continue;
      }
      final spaceLanOrigin = ns.config.hasLanBaseUrl
          ? _normalizedOrigin(ns.config.lanBaseUrl!)
          : null;
      final spaceBaseOrigin = _normalizedOrigin(ns.config.baseUrl);
      if (qrLanOrigin != null &&
          (spaceLanOrigin == qrLanOrigin || spaceBaseOrigin == qrLanOrigin)) {
        tier2.add(ns);
        continue;
      }
      tier3.add(ns);
    }

    final matched = <GatewayNamespace>[];
    final fastCandidates = <GatewayNamespace>[...tier1, ...tier2];
    if (fastCandidates.isNotEmpty) {
      matched.addAll(
        await _verifyCandidates(fastCandidates, qr.gatewayInstanceId),
      );
    }
    // 仅在 1/2 梯队未命中时启用第 3 梯队（兜底抗 DHCP 换 IP / 多网卡）。
    if (matched.isEmpty && tier3.isNotEmpty) {
      matched.addAll(await _verifyCandidates(tier3, qr.gatewayInstanceId));
    }

    if (matched.length > 1 && activeNamespaceId != null) {
      matched.sort((a, b) {
        if (a.id == activeNamespaceId) return -1;
        if (b.id == activeNamespaceId) return 1;
        return 0;
      });
    }

    return ConsoleQrMatchResult(
      matches: matched,
      activeNamespaceId: activeNamespaceId,
    );
  }

  Future<List<GatewayNamespace>> _verifyCandidates(
    List<GatewayNamespace> candidates,
    String expectedGid,
  ) async {
    final results = await Future.wait(
      candidates.map((ns) async {
        final ok = await _verifyGatewayInstanceId(ns.config, expectedGid);
        return ok ? ns : null;
      }),
    );
    return results.whereType<GatewayNamespace>().toList(growable: false);
  }

  Future<bool> _verifyGatewayInstanceId(
    AuthConfig config,
    String expectedGid,
  ) async {
    try {
      final resolved = await resolver.resolve(config);
      final healthUri = GatewayEndpoint.healthUri(resolved.baseUrl);
      // 严禁携带任何 Authorization 头，零凭据核验网关实例指纹。
      final response = await _healthClient
          .get(healthUri, headers: const {'Accept': 'application/json'})
          .timeout(healthTimeout);
      if (response.statusCode != 200) return false;
      final decoded = jsonDecode(response.body);
      if (decoded is! Map<String, dynamic>) return false;
      final gid = decoded['gatewayInstanceId']?.toString().trim() ?? '';
      return gid.isNotEmpty && gid == expectedGid;
    } catch (_) {
      return false;
    }
  }

  /// 使用匹配空间自身的 Token 拉取二次确认详情（后端会同步置 `scanned`）。
  Future<ConsoleQrChallengeDetails> inspectChallenge(
    AuthConfig config,
    String challengeId,
  ) async {
    final resolved = await resolver.resolve(config);
    final uri = GatewayEndpoint.buildHttpUriFromSegments(
      resolved,
      <String>['api', 'console-qr', 'challenges', challengeId],
    );
    final response = await _authClient
        .get(
          uri,
          headers: <String, String>{
            'Accept': 'application/json',
            'Authorization': 'Bearer ${config.token.trim()}',
          },
        )
        .timeout(requestTimeout);
    final json = _decodeJsonResponse(response);
    return ConsoleQrChallengeDetails.fromJson(json);
  }

  /// 使用匹配空间自身的 Token 提交批准或拒绝决策。
  Future<ConsoleQrDecisionResult> submitDecision(
    AuthConfig config,
    String challengeId, {
    required bool approve,
  }) async {
    final resolved = await resolver.resolve(config);
    final uri = GatewayEndpoint.buildHttpUriFromSegments(
      resolved,
      <String>['api', 'console-qr', 'challenges', challengeId, 'decision'],
    );
    final response = await _authClient
        .post(
          uri,
          headers: <String, String>{
            'Accept': 'application/json',
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ${config.token.trim()}',
          },
          body: jsonEncode(<String, String>{
            'action': approve ? 'approve' : 'reject',
          }),
        )
        .timeout(requestTimeout);
    final json = _decodeJsonResponse(response);
    return ConsoleQrDecisionResult.fromJson(json);
  }

  Map<String, dynamic> _decodeJsonResponse(http.Response response) {
    Map<String, dynamic> json = const {};
    if (response.body.trim().isNotEmpty) {
      try {
        final decoded = jsonDecode(response.body);
        if (decoded is Map<String, dynamic>) {
          json = decoded;
        }
      } catch (_) {}
    }

    if (response.statusCode >= 200 && response.statusCode < 300) {
      return json;
    }

    final code = json['error']?.toString().trim() ??
        json['code']?.toString().trim() ??
        'http_${response.statusCode}';
    final message = json['message']?.toString().trim();
    int? retryAfterSec;
    if (response.statusCode == 429) {
      final rawBody = json['retryAfterSec'];
      if (rawBody is num && rawBody.isFinite && rawBody > 0) {
        retryAfterSec = rawBody.ceil();
      } else {
        final header = response.headers['retry-after']?.trim();
        final parsedHeader = header == null ? null : int.tryParse(header);
        retryAfterSec = (parsedHeader != null && parsedHeader > 0)
            ? parsedHeader
            : 60;
      }
    }
    throw ConsoleQrAuthApiException(
      statusCode: response.statusCode,
      code: code,
      message: message,
      retryAfterSec: retryAfterSec,
    );
  }

  static String? _normalizedOrigin(String rawUrl) {
    try {
      final uri = Uri.parse(GatewayEndpoint.normalizeBaseUrl(rawUrl));
      if (uri.scheme != 'http' && uri.scheme != 'https') return null;
      final port = uri.hasPort ? uri.port : (uri.scheme == 'https' ? 443 : 80);
      return '${uri.scheme.toLowerCase()}://${uri.host.toLowerCase()}:$port';
    } catch (_) {
      return null;
    }
  }
}
