part of 'gateway_api.dart';

/// 存储管理与托管工作区根目录 6 个接口（写请求禁用自动重试）。
extension SystemStorageGatewayApi on GatewayApi {
  Future<StorageDiskModel> fetchStorageDisk(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effective, '/console-api/system/storage/disk'),
        headers: _headers(effective),
      ),
      retryPrimaryOnFailure: true,
      timeout: const Duration(seconds: 8),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '获取磁盘容量信息失败');
    }
    final json = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    final diskRaw = json['disk'] is Map
        ? Map<String, dynamic>.from(json['disk'] as Map)
        : json;
    return StorageDiskModel.fromJson(diskRaw);
  }

  Future<StorageSummaryModel> fetchStorageSummary(
    AuthConfig config, {
    bool refresh = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/console-api/system/storage/summary',
          queryParameters: {'refresh': refresh ? '1' : '0'},
        ),
        headers: _headers(effective),
      ),
      retryPrimaryOnFailure: true,
      timeout: const Duration(seconds: 12),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '获取存储空间统计失败');
    }
    final json = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    return StorageSummaryModel.fromJson(json);
  }

  Future<StorageCleanupResponseModel> runStorageCleanup(
    AuthConfig config, {
    required String mode,
    required List<String> categoryIds,
    int? keepPluginVersions,
  }) async {
    final payload = <String, dynamic>{
      'mode': mode,
      'targets': [
        for (final id in categoryIds) {'categoryId': id},
      ],
      if (keepPluginVersions != null)
        'policyOverrides': {'keepPluginVersions': keepPluginVersions},
    };
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/console-api/system/storage/cleanup',
        ),
        headers: _headers(effective),
        body: jsonEncode(payload),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 30),
    );
    if (response.statusCode == 409) {
      throw const GatewayApiException(
        message: '已有清理任务正在执行，请稍后再试',
        statusCode: 409,
      );
    }
    if (response.statusCode != 200) {
      throw _responseException(
        response,
        mode == 'dry_run' ? '预览待清理项失败' : '执行存储清理失败',
      );
    }
    final json = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    return StorageCleanupResponseModel.fromJson(json);
  }

  Future<StoragePolicyModel> updateStoragePolicy(
    AuthConfig config,
    Map<String, dynamic> patch,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.patch(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/console-api/system/storage/policy',
        ),
        headers: _headers(effective),
        body: jsonEncode(patch),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 10),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '保存存储策略失败');
    }
    final json = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    final policyRaw = json['policy'] is Map
        ? Map<String, dynamic>.from(json['policy'] as Map)
        : json;
    return StoragePolicyModel.fromJson(policyRaw);
  }

  Future<ManagedWorkspaceRootSnapshotModel> fetchManagedWorkspaceRoot(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/console-api/system/managed-workspace-root',
        ),
        headers: _headers(effective),
      ),
      retryPrimaryOnFailure: true,
      timeout: const Duration(seconds: 8),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '获取托管工作区根目录失败');
    }
    final json = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    return ManagedWorkspaceRootSnapshotModel.fromJson(json);
  }

  Future<ManagedWorkspaceRootSnapshotModel> updateManagedWorkspaceRoot(
    AuthConfig config, {
    required String? path,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/console-api/system/managed-workspace-root',
        ),
        headers: _headers(effective),
        body: jsonEncode({'managedWorkspaceRoot': path}),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 12),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '保存托管工作区根目录失败');
    }
    final json = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    return ManagedWorkspaceRootSnapshotModel.fromJson(json);
  }
}
