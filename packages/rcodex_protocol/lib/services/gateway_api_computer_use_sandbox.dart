part of 'gateway_api.dart';

/// 隔离浏览器沙箱与网站凭据 11 个接口（写请求严格禁用自动重试）。
extension ComputerUseSandboxGatewayApi on GatewayApi {
  Future<ComputerUseSettingsModel> fetchComputerUseSettings(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effective, '/computer-use/settings'),
        headers: _headers(effective),
      ),
      retryPrimaryOnFailure: true,
      timeout: const Duration(seconds: 8),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '获取沙箱浏览器配置失败');
    }
    final json = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    return ComputerUseSettingsModel.fromJson(json);
  }

  Future<ComputerUseSettingsModel> updateComputerUseSettings(
    AuthConfig config,
    Map<String, dynamic> patch,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.patch(
        GatewayEndpoint.buildHttpUri(effective, '/computer-use/settings'),
        headers: _headers(effective),
        body: jsonEncode(patch),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 12),
    );
    final decoded = _tryDecodeJsonObject(utf8.decode(response.bodyBytes));
    if (response.statusCode == 409) {
      final details = decoded?['details'] is Map
          ? Map<String, dynamic>.from(decoded!['details'] as Map)
          : const <String, dynamic>{};
      final count = details['activeSessionCount'] is num
          ? (details['activeSessionCount'] as num).round()
          : 1;
      throw ComputerUseBusyException(
        message: decoded?['message']?.toString().trim().isNotEmpty == true
            ? decoded!['message'].toString().trim()
            : '当前有 $count 个活跃的隔离浏览器会话。',
        activeSessionCount: count,
      );
    }
    if (response.statusCode != 200) {
      throw _responseException(response, '保存沙箱浏览器配置失败');
    }
    return ComputerUseSettingsModel.fromJson(decoded ?? const {});
  }

  Future<SandboxStatusViewModel> fetchSandboxStatus(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effective, '/computer-use/sandbox/status'),
        headers: _headers(effective),
      ),
      retryPrimaryOnFailure: true,
      timeout: const Duration(seconds: 10),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '获取沙箱环境体检状态失败');
    }
    final json = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    return SandboxStatusViewModel.fromJson(json);
  }

  Future<SandboxPullSnapshotModel> fetchSandboxImagePullStatus(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/computer-use/sandbox/image/pull',
        ),
        headers: _headers(effective),
      ),
      retryPrimaryOnFailure: true,
      timeout: const Duration(seconds: 6),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '读取镜像拉取进度失败');
    }
    final json = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    return SandboxPullSnapshotModel.fromJson(json);
  }

  Future<SandboxPullSnapshotModel> startSandboxImagePull(
    AuthConfig config, {
    Map<String, dynamic> body = const {},
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/computer-use/sandbox/image/pull',
        ),
        headers: _headers(effective),
        body: jsonEncode(body),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 12),
    );
    if (response.statusCode != 200 && response.statusCode != 202) {
      throw _responseException(response, '启动镜像拉取失败');
    }
    final json = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    return SandboxPullSnapshotModel.fromJson(json);
  }

  Future<SandboxPullSnapshotModel> cancelSandboxImagePull(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/computer-use/sandbox/image/pull/cancel',
        ),
        headers: _headers(effective),
        body: '{}',
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 10),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '取消镜像拉取失败');
    }
    final json = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    return SandboxPullSnapshotModel.fromJson(json);
  }

  Future<void> removeSandboxImage(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(effective, '/computer-use/sandbox/image'),
        headers: _headers(effective),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 15),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '删除本地沙箱镜像失败');
    }
  }

  Future<void> clearSandboxSharedProfile(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/computer-use/sandbox/shared-profile',
        ),
        headers: _headers(effective),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 12),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '清理共享浏览器配置失败');
    }
  }

  Future<List<BrowserSecretPublicItemModel>> fetchBrowserSecrets(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effective, '/computer-use/secrets'),
        headers: _headers(effective),
      ),
      retryPrimaryOnFailure: true,
      timeout: const Duration(seconds: 8),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '读取网站凭据列表失败');
    }
    final json = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    final items = json['items'];
    if (items is! List) return const [];
    return items
        .whereType<Map>()
        .map(
          (e) => BrowserSecretPublicItemModel.fromJson(
            Map<String, dynamic>.from(e),
          ),
        )
        .toList(growable: false);
  }

  Future<BrowserSecretPublicItemModel> createBrowserSecret(
    AuthConfig config, {
    required String label,
    required List<String> allowedOrigins,
    String? username,
    required String password,
    List<String> boundBotIds = const [],
  }) async {
    final payload = <String, dynamic>{
      'label': label.trim(),
      'allowedOrigins': allowedOrigins,
      if (username != null && username.trim().isNotEmpty)
        'username': username.trim(),
      'password': password,
      if (boundBotIds.isNotEmpty) 'boundBotIds': boundBotIds,
    };
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effective, '/computer-use/secrets'),
        headers: _headers(effective),
        body: jsonEncode(payload),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 10),
    );
    if (response.statusCode != 200 && response.statusCode != 201) {
      // 安全红线：抛错消息严禁包含任何请求体或密码片段。
      throw _responseException(response, '保存网站凭据失败');
    }
    final json = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    final item = json['item'] is Map
        ? Map<String, dynamic>.from(json['item'] as Map)
        : const <String, dynamic>{};
    return BrowserSecretPublicItemModel.fromJson(item);
  }

  Future<void> deleteBrowserSecret(AuthConfig config, String secretId) async {
    final trimmed = secretId.trim();
    if (trimmed.isEmpty) {
      throw const GatewayApiException(
        message: '凭据标识为空，无法删除',
        statusCode: 400,
      );
    }
    final encoded = Uri.encodeComponent(trimmed);
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(effective, '/computer-use/secrets/$encoded'),
        headers: _headers(effective),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 10),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '删除网站凭据失败');
    }
  }
}
