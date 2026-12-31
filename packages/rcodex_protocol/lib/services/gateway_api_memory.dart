part of 'gateway_api.dart';

extension MemoryCenterGatewayApi on GatewayApi {
  Future<Map<String, dynamic>> _memoryRequest(
    AuthConfig config,
    String path, {
    String method = 'GET',
    Map<String, String>? query,
    Map<String, dynamic>? body,
    Duration? timeout,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) {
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
            body: jsonEncode(body ?? const <String, dynamic>{}),
          ),
          'PUT' => _gatewayHttpClient.put(
            uri,
            headers: headers,
            body: jsonEncode(body ?? const <String, dynamic>{}),
          ),
          'DELETE' => _gatewayHttpClient.delete(
            uri,
            headers: headers,
            body: body == null ? null : jsonEncode(body),
          ),
          _ => _gatewayHttpClient.get(uri, headers: headers),
        };
      },
      retryPrimaryOnFailure: method == 'GET',
      timeout: timeout,
    );

    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw _responseException(response, ProtocolText.current('记忆中心请求失败'));
    }

    final data = _tryDecodeJsonObject(response.body);
    if (data == null) {
      throw GatewayApiException(
        message: ProtocolText.current('网关返回的记忆数据格式异常。'),
      );
    }
    return data;
  }

  Future<MemoryGovernanceStatusModel> fetchMemoryGovernanceStatus(
    AuthConfig config,
  ) async {
    final data = await _memoryRequest(config, '/memory/v2/status');
    return MemoryGovernanceStatusModel.fromJson(data);
  }

  Future<MemoryGovernanceStatusModel> probeMemoryGovernanceHealth(
    AuthConfig config,
  ) async {
    final data = await _memoryRequest(
      config,
      '/memory/v2/health/probe',
      method: 'POST',
      timeout: const Duration(seconds: 20),
    );
    return MemoryGovernanceStatusModel.fromJson(data);
  }

  Future<MemoryEntryListPageModel> fetchMemoryEntries(
    AuthConfig config, {
    String scope = 'all',
    String? projectId,
    String status = 'active',
    String? query,
    String? cursor,
    int limit = 25,
  }) async {
    final data = await _memoryRequest(
      config,
      '/memory/v2/entries',
      query: {
        'scope': scope,
        'status': status,
        'limit': '$limit',
        if (projectId != null &&
            projectId.trim().isNotEmpty &&
            projectId != 'all')
          'projectId': projectId.trim(),
        if (query != null && query.trim().isNotEmpty) 'query': query.trim(),
        if (cursor != null && cursor.trim().isNotEmpty) 'cursor': cursor.trim(),
      },
    );
    return MemoryEntryListPageModel.fromJson(data);
  }

  Future<MemoryEntryContentModel> fetchMemoryEntryContent(
    AuthConfig config,
    String id, {
    String level = 'full',
  }) async {
    final encoded = Uri.encodeComponent(id);
    final data = await _memoryRequest(
      config,
      '/memory/v2/entries/$encoded/content',
      query: {'level': level},
    );
    return MemoryEntryContentModel.fromJson(data);
  }

  Future<MemoryEntrySummaryModel> createMemoryEntry(
    AuthConfig config, {
    required String title,
    required String content,
    required String scope,
    String kind = 'experience',
    String? projectId,
    bool pinned = false,
  }) async {
    final data = await _memoryRequest(
      config,
      '/memory/v2/entries',
      method: 'POST',
      body: {
        'title': title,
        'content': content,
        'scope': scope,
        'kind': kind,
        if (projectId != null && projectId.trim().isNotEmpty)
          'projectId': projectId.trim(),
        if (pinned) 'pinned': true,
      },
    );
    final rawEntry = data['entry'];
    if (rawEntry is! Map) {
      throw GatewayApiException(
        message: ProtocolText.current(
          data['conflictId'] != null ? '检测到冲突条目，请在工作台共治面板处理。' : '创建记忆条目前端解析失败。',
        ),
      );
    }
    return MemoryEntrySummaryModel.fromJson(rawEntry.cast<String, dynamic>());
  }

  Future<MemoryEntrySummaryModel> updateMemoryEntry(
    AuthConfig config,
    String id, {
    required int version,
    String? title,
    String? content,
    bool confirmPinned = true,
  }) async {
    final encoded = Uri.encodeComponent(id);
    final data = await _memoryRequest(
      config,
      '/memory/v2/entries/$encoded',
      method: 'PATCH',
      body: {
        'version': version,
        'title': ?title,
        'content': ?content,
        if (confirmPinned) 'confirmPinned': true,
      },
    );
    return MemoryEntrySummaryModel.fromJson(
      (data['entry'] as Map?)?.cast<String, dynamic>() ?? const {},
    );
  }

  Future<MemoryEntrySummaryModel> pinMemoryEntry(
    AuthConfig config,
    String id, {
    required bool pinned,
    required int version,
  }) async {
    final encoded = Uri.encodeComponent(id);
    final data = await _memoryRequest(
      config,
      '/memory/v2/entries/$encoded/pin',
      method: 'POST',
      body: {'pinned': pinned, 'version': version},
    );
    return MemoryEntrySummaryModel.fromJson(
      (data['entry'] as Map?)?.cast<String, dynamic>() ?? const {},
    );
  }

  Future<void> forgetMemoryEntry(
    AuthConfig config,
    String id, {
    required int version,
    bool confirmPinned = true,
  }) async {
    final encoded = Uri.encodeComponent(id);
    await _memoryRequest(
      config,
      '/memory/v2/entries/$encoded/forget',
      method: 'POST',
      body: {'version': version, 'confirmPinned': confirmPinned},
    );
  }

  Future<Map<String, dynamic>> triggerMemoryDistill(AuthConfig config) {
    return _memoryRequest(
      config,
      '/memory/distill',
      method: 'POST',
      timeout: const Duration(seconds: 45),
    );
  }

  Future<OpenVikingComponentSnapshotModel> fetchOpenVikingComponent(
    AuthConfig config, {
    bool probe = true,
  }) async {
    final data = await _memoryRequest(
      config,
      '/console-api/system/components',
      query: probe ? null : const {'probe': '0'},
      timeout: probe ? const Duration(seconds: 20) : null,
    );
    final components = data['components'];
    final openViking = components is Map ? components['openViking'] : null;
    if (openViking is! Map) {
      throw GatewayApiException(
        message: ProtocolText.current('网关未返回 OpenViking 组件状态。'),
      );
    }
    return OpenVikingComponentSnapshotModel.fromJson(
      openViking.cast<String, dynamic>(),
    );
  }

  Future<OpenVikingTestResultModel> testOpenVikingConnection(
    AuthConfig config,
  ) async {
    final data = await _memoryRequest(
      config,
      '/console-api/system/components/openviking/test',
      method: 'POST',
      timeout: const Duration(seconds: 20),
    );
    return OpenVikingTestResultModel.fromJson(data);
  }

  /// GET /memory/v2/hygiene/checkup（只读聚合陈旧/冲突/置顶建议，0 写盘）。
  Future<MemoryHygieneCheckupModel> fetchMemoryHygieneCheckup(
    AuthConfig config, {
    String? projectId,
    String? scope,
    int limitPerCategory = 50,
  }) async {
    final data = await _memoryRequest(
      config,
      '/memory/v2/hygiene/checkup',
      query: {
        'limitPerCategory': '${limitPerCategory.clamp(1, 50)}',
        if (projectId != null && projectId.trim().isNotEmpty)
          'projectId': projectId.trim(),
        if (scope != null && scope.trim().isNotEmpty) 'scope': scope.trim(),
      },
    );
    return MemoryHygieneCheckupModel.fromJson(data);
  }

  /// POST /memory/v2/entries/batch-pinned-action（上限 50 条，写请求禁用自动重试）。
  Future<MemoryBatchPinnedActionResultModel> batchPinnedMemoryAction(
    AuthConfig config, {
    required String action,
    required List<Map<String, dynamic>> items,
  }) async {
    if (items.isEmpty || items.length > 50) {
      throw const GatewayApiException(
        message: '单批操作条目数量须在 1~50 条之间',
        statusCode: 400,
      );
    }
    final data = await _memoryRequest(
      config,
      '/memory/v2/entries/batch-pinned-action',
      method: 'POST',
      body: {'action': action, 'items': items},
      timeout: const Duration(seconds: 25),
    );
    return MemoryBatchPinnedActionResultModel.fromJson(data);
  }

  /// GET /memory/v2/local-to-ov/preview
  Future<LocalToOvSyncPreviewModel> fetchLocalToOvPreview(
    AuthConfig config,
  ) async {
    final data = await _memoryRequest(config, '/memory/v2/local-to-ov/preview');
    return LocalToOvSyncPreviewModel.fromJson(data);
  }

  /// POST /memory/v2/local-to-ov/start
  Future<LocalToOvSyncJobModel> startLocalToOvSync(
    AuthConfig config, {
    bool retryFailedOnly = false,
  }) async {
    final data = await _memoryRequest(
      config,
      '/memory/v2/local-to-ov/start',
      method: 'POST',
      body: {'retryFailedOnly': retryFailedOnly},
      timeout: const Duration(seconds: 15),
    );
    return LocalToOvSyncJobModel.fromJson(data);
  }

  /// POST /memory/v2/local-to-ov/cancel
  Future<LocalToOvSyncJobModel> cancelLocalToOvSync(AuthConfig config) async {
    final data = await _memoryRequest(
      config,
      '/memory/v2/local-to-ov/cancel',
      method: 'POST',
      timeout: const Duration(seconds: 10),
    );
    return LocalToOvSyncJobModel.fromJson(data);
  }
}
