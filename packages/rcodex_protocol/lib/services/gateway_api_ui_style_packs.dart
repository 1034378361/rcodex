part of 'gateway_api.dart';

extension UiStylePacksGatewayApi on GatewayApi {
  Future<UiStylePackListResponse> fetchUiStylePacks(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effective, '/ui-style-packs'),
        headers: _headers(effective),
      ),
      retryPrimaryOnFailure: true,
      timeout: const Duration(seconds: 8),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载风格包失败');
    }
    final json = _tryDecodeJsonObject(response.body) ?? const {};
    return UiStylePackListResponse.fromJson(json);
  }

  Future<UiStylePackImportResult> importUiStylePack(
    AuthConfig config,
    Map<String, dynamic> packJson,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effective, '/ui-style-packs/import'),
        headers: _headers(effective),
        body: jsonEncode({'pack': packJson}),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 12),
    );
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw _responseException(response, '导入风格包失败');
    }
    final json = _tryDecodeJsonObject(response.body) ?? const {};
    return UiStylePackImportResult.fromJson(json);
  }

  Future<String> setActiveUiStylePack(
    AuthConfig config,
    String packId,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(effective, '/ui-style-packs/active'),
        headers: _headers(effective),
        body: jsonEncode({'packId': packId.trim()}),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 10),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '切换风格包失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    return json?['activePackId']?.toString().trim() ?? packId.trim();
  }

  Future<String> deleteUiStylePack(AuthConfig config, String packId) async {
    final encoded = Uri.encodeComponent(packId.trim());
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(effective, '/ui-style-packs/$encoded'),
        headers: _headers(effective),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 10),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '删除风格包失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    return json?['activePackId']?.toString().trim() ?? 'default';
  }
}
