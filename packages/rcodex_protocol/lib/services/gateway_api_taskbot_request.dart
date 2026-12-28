part of 'gateway_api.dart';

extension _TaskBotTransport on GatewayApi {
  Future<Map<String, dynamic>> _taskBotRequest(
    AuthConfig config,
    String path, {
    String method = 'GET',
    Map<String, String>? query,
    Map<String, dynamic>? body,
    bool cacheGet = true,
  }) async {
    final http.Response response;
    if (method == 'GET' && cacheGet) {
      response = await _getWithEtagCache(
        config,
        path,
        queryParameters: query,
        persist: path == '/taskbots',
      );
    } else {
      response = await _withResolvedConfig(config, (effective) {
        final uri = GatewayEndpoint.buildHttpUri(
          effective,
          path,
          queryParameters: query,
        );
        final headers = _headers(effective);
        return switch (method) {
          'POST' => _gatewayHttpClient.post(
            uri,
            headers: headers,
            body: jsonEncode(body ?? const <String, dynamic>{}),
          ),
          'PATCH' => _gatewayHttpClient.patch(
            uri,
            headers: headers,
            body: jsonEncode(body),
          ),
          'PUT' => _gatewayHttpClient.put(
            uri,
            headers: headers,
            body: jsonEncode(body ?? const <String, dynamic>{}),
          ),
          'DELETE' => _gatewayHttpClient.delete(uri, headers: headers),
          _ => _gatewayHttpClient.get(uri, headers: headers),
        };
      }, retryPrimaryOnFailure: false);
    }

    if (response.statusCode < 200 || response.statusCode >= 300) {
      final decoded = _tryDecodeJsonObject(response.body);
      final errorCode = decoded?['error']?.toString();
      if (response.statusCode == 404 &&
          (errorCode == 'not_found' || errorCode == null)) {
        throw GatewayApiException(
          message: ProtocolText.current('当前 Gateway 暂不支持智能体功能，请先升级 Gateway。'),
          code: 'taskbot_unsupported',
          statusCode: 404,
        );
      }
      throw _responseException(
        response,
        ProtocolText.current('智能体请求失败，请稍后重试。'),
      );
    }

    final data = _tryDecodeJsonObject(response.body);
    if (data == null) {
      throw GatewayApiException(
        message: ProtocolText.current('网关返回的智能体数据格式异常，请稍后重试。'),
      );
    }
    return data;
  }
}
