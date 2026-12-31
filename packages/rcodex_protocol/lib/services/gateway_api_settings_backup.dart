part of 'gateway_api.dart';

/// 团队配置包备份 3 个接口（导出 / 校验预览 / 确认应用，写请求禁用自动重试）。
extension SettingsBackupGatewayApi on GatewayApi {
  Future<OfficePackExportResultModel> exportSettingsPack(
    AuthConfig config, {
    required String mode,
    String? passphrase,
  }) async {
    final payload = <String, dynamic>{
      'mode': mode == 'full' ? 'full' : 'assets_only',
      if (passphrase != null && passphrase.isNotEmpty) 'passphrase': passphrase,
    };
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effective, '/office/pack/export'),
        headers: _headers(effective),
        body: jsonEncode(payload),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 25),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '导出配置包失败');
    }
    final json = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    return OfficePackExportResultModel.fromJson(json);
  }

  Future<OfficePackInspectResultModel> inspectSettingsPack(
    AuthConfig config, {
    required String packData,
    String? passphrase,
  }) async {
    final payload = <String, dynamic>{
      'packData': packData.trim(),
      if (passphrase != null && passphrase.isNotEmpty) 'passphrase': passphrase,
    };
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effective, '/office/pack/inspect'),
        headers: _headers(effective),
        body: jsonEncode(payload),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 20),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '校验配置包失败');
    }
    final json = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    return OfficePackInspectResultModel.fromJson(json);
  }

  Future<OfficePackApplyResultModel> applySettingsPack(
    AuthConfig config, {
    required String previewToken,
    bool overwriteCredentials = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effective, '/office/pack/apply'),
        headers: _headers(effective),
        body: jsonEncode({
          'previewToken': previewToken.trim(),
          'overwriteCredentials': overwriteCredentials,
        }),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 25),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '应用配置包失败');
    }
    final json = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    return OfficePackApplyResultModel.fromJson(json);
  }
}
