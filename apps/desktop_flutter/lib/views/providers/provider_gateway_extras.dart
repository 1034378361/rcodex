import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';
import 'package:rcodex_protocol/services/gateway_endpoint.dart';

class DshUpstreamProviderModel {
  const DshUpstreamProviderModel({
    required this.routeId,
    required this.name,
    required this.protocol,
    required this.baseUrl,
    this.hasApiKey = false,
    this.models = const [],
  });

  final String routeId;
  final String name;
  final String protocol;
  final String baseUrl;
  final bool hasApiKey;
  final List<String> models;

  factory DshUpstreamProviderModel.fromJson(Map<String, dynamic> json) {
    final modelsRaw = json['models'];
    final models = <String>[];
    if (modelsRaw is List) {
      for (final item in modelsRaw) {
        if (item is String && item.trim().isNotEmpty) {
          models.add(item.trim());
        } else if (item is Map && item['id'] != null) {
          final id = item['id'].toString().trim();
          if (id.isNotEmpty) models.add(id);
        }
        if (models.length >= 256) break;
      }
    }
    return DshUpstreamProviderModel(
      routeId: (json['id'] ?? json['routeId'] ?? '').toString().trim(),
      name: (json['name'] ?? '').toString().trim(),
      protocol: (json['protocol'] ?? json['api'] ?? 'openai-completions')
          .toString()
          .trim(),
      baseUrl: (json['baseUrl'] ?? '').toString().trim(),
      hasApiKey: json['hasApiKey'] == true,
      models: List.unmodifiable(models),
    );
  }
}

class DshUpstreamProviderDraft {
  const DshUpstreamProviderDraft({
    required this.routeId,
    required this.name,
    required this.protocol,
    required this.baseUrl,
    this.apiKey = '',
    this.clearApiKey = false,
    this.models = const [],
  });

  final String routeId;
  final String name;
  final String protocol;
  final String baseUrl;
  final String apiKey;
  final bool clearApiKey;
  final List<String> models;

  Map<String, dynamic> toJson({required bool creating}) => {
    if (creating) 'id': routeId.trim(),
    'name': name.trim(),
    'protocol': protocol.trim(),
    'baseUrl': baseUrl.trim(),
    if (apiKey.trim().isNotEmpty) 'apiKey': apiKey.trim(),
    if (!creating && clearApiKey) 'clearApiKey': true,
    'models': models.take(256).toList(growable: false),
  };
}

class ProviderUsageMetricModel {
  const ProviderUsageMetricModel({
    this.totalTokens = 0,
    this.effectiveTokens = 0,
    this.modelBreakdown = const [],
  });

  final int totalTokens;
  final int effectiveTokens;
  final List<({String model, int tokens})> modelBreakdown;
}

/// 补齐 `rcodex_protocol` 暂未暴露的 Providers 扩展路由（DSH 上游、Codex 多账号、强制删除、按源隔离用量）。
class ProviderGatewayExtras {
  ProviderGatewayExtras({this.requestTimeout = const Duration(seconds: 15)});

  final Duration requestTimeout;

  Future<Map<String, dynamic>> _requestJson(
    AuthConfig endpoint,
    String method,
    String path, {
    Map<String, String>? query,
    Object? body,
  }) async {
    final uri = GatewayEndpoint.buildHttpUri(
      endpoint,
      path,
      queryParameters: query,
    );
    final client = HttpClient()..connectionTimeout = requestTimeout;
    try {
      final request = await client.openUrl(method, uri).timeout(requestTimeout);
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
      final response = await request.close().timeout(requestTimeout);
      final text = await response.transform(utf8.decoder).join().timeout(
        requestTimeout,
      );
      final decoded = text.trim().isEmpty
          ? const <String, dynamic>{}
          : jsonDecode(text);
      final map = decoded is Map
          ? decoded.cast<String, dynamic>()
          : const <String, dynamic>{};
      if (response.statusCode < 200 || response.statusCode >= 300) {
        final err = map['error'];
        final code = err is Map
            ? err['code']?.toString()
            : map['code']?.toString() ?? map['error']?.toString();
        final message = err is Map
            ? err['message']?.toString()
            : map['message']?.toString();
        throw GatewayApiException(
          statusCode: response.statusCode,
          code: code,
          message: (message != null && message.trim().isNotEmpty)
              ? message.trim()
              : '请求失败（HTTP ${response.statusCode}）',
        );
      }
      return map;
    } finally {
      client.close(force: true);
    }
  }

  Future<void> forceDeleteProvider(AuthConfig endpoint, String id) async {
    await _requestJson(
      endpoint,
      'DELETE',
      '/providers/${Uri.encodeComponent(id)}',
      query: const {'force': '1'},
    );
  }

  Future<Map<String, dynamic>> mutateCodexAccount(
    AuthConfig endpoint,
    String providerId,
    String action, {
    Map<String, dynamic>? body,
  }) => _requestJson(
    endpoint,
    'POST',
    '/providers/${Uri.encodeComponent(providerId)}/codex-account/$action',
    body: body ?? const <String, dynamic>{},
  );

  Future<({List<DshUpstreamProviderModel> items, bool readOnly})>
  listDshUpstreamProviders(AuthConfig endpoint, String providerId) async {
    final data = await _requestJson(
      endpoint,
      'GET',
      '/providers/${Uri.encodeComponent(providerId)}/dsh-providers',
    );
    final rawList = (data['providers'] as List?) ?? const [];
    return (
      items: rawList
          .whereType<Map>()
          .take(128)
          .map(
            (item) => DshUpstreamProviderModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .where((item) => item.routeId.isNotEmpty)
          .toList(growable: false),
      readOnly: data['readOnly'] == true,
    );
  }

  Future<void> createDshUpstreamProvider(
    AuthConfig endpoint,
    String providerId,
    DshUpstreamProviderDraft draft,
  ) => _requestJson(
    endpoint,
    'POST',
    '/providers/${Uri.encodeComponent(providerId)}/dsh-providers',
    body: draft.toJson(creating: true),
  );

  Future<void> updateDshUpstreamProvider(
    AuthConfig endpoint,
    String providerId,
    DshUpstreamProviderDraft draft,
  ) => _requestJson(
    endpoint,
    'PUT',
    '/providers/${Uri.encodeComponent(providerId)}/dsh-providers/${Uri.encodeComponent(draft.routeId)}',
    body: draft.toJson(creating: false),
  );

  Future<void> deleteDshUpstreamProvider(
    AuthConfig endpoint,
    String providerId,
    String routeId,
  ) => _requestJson(
    endpoint,
    'DELETE',
    '/providers/${Uri.encodeComponent(providerId)}/dsh-providers/${Uri.encodeComponent(routeId)}',
  );

  Future<void> syncDshUpstreamProvider(
    AuthConfig endpoint,
    String providerId,
    String sourceProviderId,
  ) => _requestJson(
    endpoint,
    'POST',
    '/providers/${Uri.encodeComponent(providerId)}/dsh-providers/sync',
    body: {'sourceProviderId': sourceProviderId},
  );

  Future<ProviderUsageMetricModel> fetchProviderUsageAnalytics(
    AuthConfig endpoint, {
    required String providerId,
    String period = '30d',
  }) async {
    final data = await _requestJson(
      endpoint,
      'GET',
      '/console-api/usage-analytics',
      query: {'period': period},
    );
    int asInt(Object? v) =>
        v is int ? v : (v is num ? v.round() : int.tryParse('$v') ?? 0);

    var total = 0;
    var effective = 0;
    final byProvider = data['byProvider'];
    if (byProvider is List) {
      for (final item in byProvider.whereType<Map>()) {
        final pid = (item['providerConfigId'] ?? item['providerId'] ?? item['id'] ?? '')
            .toString()
            .trim();
        if (pid == providerId) {
          total = asInt(item['rawTokens'] ?? item['totalTokens']);
          effective = asInt(item['effectiveTokens'] ?? item['totalTokens']);
          break;
        }
      }
    }
    final models = <({String model, int tokens})>[];
    final byModel = data['byModel'];
    if (byModel is List) {
      for (final item in byModel.whereType<Map>()) {
        final pid = (item['providerConfigId'] ?? item['providerId'] ?? '')
            .toString()
            .trim();
        if (pid.isNotEmpty && pid != providerId) continue;
        final model = (item['model'] ?? item['label'] ?? '').toString().trim();
        if (model.isEmpty) continue;
        models.add((
          model: model,
          tokens: asInt(item['rawTokens'] ?? item['totalTokens']),
        ));
        if (models.length >= 12) break;
      }
    }
    return ProviderUsageMetricModel(
      totalTokens: total,
      effectiveTokens: effective,
      modelBreakdown: List.unmodifiable(models),
    );
  }
}
