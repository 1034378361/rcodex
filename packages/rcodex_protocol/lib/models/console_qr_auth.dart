import '../l10n/protocol_text.dart';
import '../services/gateway_endpoint.dart';

/// Console 局域网手机 App 扫码授权登录二维码负载（与配网码 `rcodex-gateway://login` 彻底隔离）。
class ConsoleQrAuthPayload {
  const ConsoleQrAuthPayload({
    required this.version,
    required this.challengeId,
    required this.gatewayInstanceId,
    required this.lanBaseUrl,
    this.relayGatewayId,
    this.gatewayName,
  });

  final String version;
  final String challengeId;
  final String gatewayInstanceId;
  final String lanBaseUrl;
  final String? relayGatewayId;
  final String? gatewayName;

  /// 确认单展示用目标网关名称兜底。
  String get displayTargetName {
    final trimmed = gatewayName?.trim() ?? '';
    if (trimmed.isNotEmpty) return trimmed;
    if (lanBaseUrl.isNotEmpty) {
      final uri = Uri.tryParse(lanBaseUrl);
      if (uri != null && uri.host.isNotEmpty) {
        return uri.hasPort ? '${uri.host}:${uri.port}' : uri.host;
      }
      return lanBaseUrl;
    }
    return relayGatewayId ?? '';
  }

  /// 快速判断原始二维码字符串是否属于 Console 扫码授权协议。
  static bool isConsoleAuthUri(String rawValue) {
    final uri = Uri.tryParse(rawValue.trim());
    if (uri == null) return false;
    return uri.scheme == 'rcodex-gateway' && uri.host == 'console-auth';
  }

  static ConsoleQrAuthPayload parse(String rawValue) {
    final value = rawValue.trim();
    if (value.isEmpty) {
      throw FormatException(ProtocolText.current('无法识别的二维码'));
    }

    final uri = Uri.tryParse(value);
    if (uri == null ||
        uri.scheme != 'rcodex-gateway' ||
        uri.host != 'console-auth') {
      throw FormatException(ProtocolText.current('无法识别的二维码'));
    }

    final version = uri.queryParameters['v']?.trim() ?? '';
    final challengeId = uri.queryParameters['cid']?.trim() ?? '';
    final gatewayInstanceId = uri.queryParameters['gid']?.trim() ?? '';
    final rawLan = uri.queryParameters['lan']?.trim() ?? '';
    final rawRid = uri.queryParameters['rid']?.trim() ?? '';

    if (version != '1' ||
        challengeId.isEmpty ||
        gatewayInstanceId.isEmpty ||
        (rawLan.isEmpty && rawRid.isEmpty)) {
      throw FormatException(ProtocolText.current('无法识别的二维码'));
    }

    var normalizedLan = '';
    if (rawLan.isNotEmpty) {
      normalizedLan = GatewayEndpoint.normalizeBaseUrl(rawLan);
      final lanUri = Uri.parse(normalizedLan);
      if (lanUri.scheme != 'http' && lanUri.scheme != 'https') {
        throw FormatException(ProtocolText.current('无法识别的二维码'));
      }
    }

    final gatewayName = uri.queryParameters['name']?.trim();

    return ConsoleQrAuthPayload(
      version: version,
      challengeId: challengeId,
      gatewayInstanceId: gatewayInstanceId,
      lanBaseUrl: normalizedLan,
      relayGatewayId: rawRid.isEmpty ? null : rawRid,
      gatewayName: gatewayName == null || gatewayName.isEmpty
          ? null
          : gatewayName,
    );
  }
}

class ConsoleQrChallengeDetails {
  const ConsoleQrChallengeDetails({
    required this.challengeId,
    required this.status,
    required this.gatewayName,
    required this.requesterIp,
    required this.requesterDevice,
    this.createdAt,
    this.expiresAt,
  });

  final String challengeId;
  final String status;
  final String gatewayName;
  final String requesterIp;
  final String requesterDevice;
  final DateTime? createdAt;
  final DateTime? expiresAt;

  /// 组合展示来源 IP 与设备摘要，忽略缺失字段避免输出 null/unknown。
  String get requesterSummary {
    final parts = <String>[
      if (requesterIp.trim().isNotEmpty &&
          requesterIp.trim().toLowerCase() != 'unknown')
        requesterIp.trim(),
      if (requesterDevice.trim().isNotEmpty &&
          requesterDevice.trim().toLowerCase() != 'unknown')
        requesterDevice.trim(),
    ];
    return parts.isEmpty ? 'Web' : parts.join(' · ');
  }

  factory ConsoleQrChallengeDetails.fromJson(Map<String, dynamic> json) {
    return ConsoleQrChallengeDetails(
      challengeId: json['challengeId']?.toString().trim() ?? '',
      status: json['status']?.toString().trim() ?? '',
      gatewayName: json['gatewayName']?.toString().trim() ?? '',
      requesterIp: json['requesterIp']?.toString().trim() ?? '',
      requesterDevice: json['requesterDevice']?.toString().trim() ?? '',
      createdAt: _parseTimestamp(json['createdAt']),
      expiresAt: _parseTimestamp(json['expiresAt']),
    );
  }
}

class ConsoleQrDecisionResult {
  const ConsoleQrDecisionResult({
    required this.challengeId,
    required this.status,
  });

  final String challengeId;
  final String status;

  factory ConsoleQrDecisionResult.fromJson(Map<String, dynamic> json) {
    return ConsoleQrDecisionResult(
      challengeId: json['challengeId']?.toString().trim() ?? '',
      status: json['status']?.toString().trim() ?? '',
    );
  }
}

class ConsoleQrAuthApiException implements Exception {
  const ConsoleQrAuthApiException({
    required this.statusCode,
    required this.code,
    this.message,
    this.retryAfterSec,
  });

  final int statusCode;
  final String code;
  final String? message;
  final int? retryAfterSec;

  bool get isUnauthorized => statusCode == 401;
  bool get isRateLimited => statusCode == 429;
  bool get isExpiredOrInvalid =>
      statusCode == 404 ||
      statusCode == 409 ||
      statusCode == 410 ||
      code == 'challenge_not_found' ||
      code == 'challenge_already_resolved' ||
      code == 'challenge_expired';

  @override
  String toString() =>
      'ConsoleQrAuthApiException(status=$statusCode, code=$code, retryAfterSec=$retryAfterSec)';
}

DateTime? _parseTimestamp(Object? raw) {
  if (raw == null) return null;
  if (raw is int && raw > 0) {
    final ms = raw > 1000000000000 ? raw : raw * 1000;
    return DateTime.fromMillisecondsSinceEpoch(ms);
  }
  if (raw is double && raw.isFinite && raw > 0) {
    final ms = raw > 1000000000000 ? raw.round() : (raw * 1000).round();
    return DateTime.fromMillisecondsSinceEpoch(ms);
  }
  final text = raw.toString().trim();
  if (text.isEmpty) return null;
  final numeric = num.tryParse(text);
  if (numeric != null && numeric.isFinite && numeric > 0) {
    final ms = numeric > 1000000000000
        ? numeric.round()
        : (numeric * 1000).round();
    return DateTime.fromMillisecondsSinceEpoch(ms);
  }
  return DateTime.tryParse(text);
}
