part of 'gateway_api.dart';

mixin _GatewayApiWorkspaceFiles on _GatewayApiBase {
  static final _pendingAttachments = <Object, Future<RemoteDocumentModel>>{};

  /// 附件大小可能未知或过期，按实际响应流限制内存，提前退出时取消订阅。
  Future<RemoteDocumentModel> fetchTaskBotAttachmentText(
    AuthConfig config, {
    String? namespaceId,
    bool group = false,
    required String botId,
    required String attachmentId,
    required String fileName,
    required int maxBytes,
  }) async {
    final key = (
      this,
      config.baseUrl,
      config.token,
      config.activeRemoteNodeId,
      namespaceId,
      group,
      botId,
      attachmentId,
      fileName,
      maxBytes,
    );
    final pending = _pendingAttachments[key];
    if (pending != null) return pending;
    Future<RemoteDocumentModel> load() async {
      final limit = maxBytes.clamp(0, 10 * 1024 * 1024);
      final path = group
          ? '/botgroups/${Uri.encodeComponent(botId)}/attachments/${Uri.encodeComponent(attachmentId)}'
          : '/taskbots/${Uri.encodeComponent(botId)}/attachments/${Uri.encodeComponent(attachmentId)}';
      const unavailable = SessionFilePreviewUnavailableException(
        '该文件无法作为文本预览。',
      );
      final cache = fileCache(
        config,
        namespaceId,
        group,
        botId,
        null,
        attachmentId,
      );
      final old = await cache?.read();
      RemoteDocumentModel decode(List<int> bytes) {
        if (bytes.length > limit || bytes.take(4096).contains(0))
          throw unavailable;
        try {
          return RemoteDocumentModel(
            title: fileName,
            markdown: utf8.decode(bytes),
            sourceUrl: '',
          );
        } on FormatException {
          throw unavailable;
        }
      }

      if (old != null) return decode(old.bytes);
      return _withResolvedConfig(config, (effective) async {
        final request =
            http.Request('GET', GatewayEndpoint.buildHttpUri(effective, path))
              ..followRedirects = false
              ..headers.addAll(_authHeaders(effective));
        final response = await _gatewayHttpClient.send(request);
        final status = response.statusCode;
        if (status != 200 || (response.contentLength ?? 0) > limit) {
          await response.stream.listen(null).cancel();
          if (status == 200 || const {413, 415, 422}.contains(status)) {
            throw unavailable;
          }
          throw GatewayApiException(
            statusCode: status,
            message: '${ProtocolText.current("无法打开该文件链接")} (HTTP $status)',
          );
        }
        final bytes = BytesBuilder(copy: false);
        await for (final chunk in response.stream.timeout(requestTimeout)) {
          if (bytes.length + chunk.length > limit) throw unavailable;
          if (bytes.length < 4096 &&
              chunk.take(4096 - bytes.length).contains(0)) {
            throw unavailable;
          }
          bytes.add(chunk);
        }
        final raw = bytes.takeBytes();
        final document = decode(raw);
        await cache?.write(raw, '', response.headers['content-type'] ?? '');
        return document;
      }, retryPrimaryOnFailure: false);
    }

    final job = load();
    _pendingAttachments[key] = job;
    try {
      return await job;
    } finally {
      _pendingAttachments.remove(key);
    }
  }

  /// 解析智能体消息中的文件链接（工作区 / 专属目录），不依赖会话 ID。
  Future<TaskBotResolvedFileModel> resolveTaskBotFileLink(
    AuthConfig config, {
    required String botId,
    required String href,
    String? messageId,
    String? threadId,
  }) async {
    final encoded = Uri.encodeComponent(botId);
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/taskbots/$encoded/workspace-files/resolve',
          queryParameters: {
            'href': href,
            if (messageId?.trim().isNotEmpty == true)
              'messageId': messageId!.trim(),
            if (threadId?.trim().isNotEmpty == true)
              'threadId': threadId!.trim(),
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '无法打开该文件链接'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['file'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的文件链接信息。'));
    }
    final file = TaskBotResolvedFileModel.fromJson(
      (json['file'] as Map).cast<String, dynamic>(),
    );
    if (file.relativePath.isEmpty) {
      throw Exception(ProtocolText.current('网关返回的文件路径为空。'));
    }
    return file;
  }

  /// 读取智能体工作区/专属目录文本文件内容（413/415/422 统一转为预览不可用异常以便降级下载）。
  Future<RemoteDocumentModel> fetchTaskBotTextFile(
    AuthConfig config, {
    String? namespaceId,
    required String botId,
    required TaskBotFileScope scope,
    required String path,
  }) async {
    final encoded = Uri.encodeComponent(botId);
    final cache = fileCache(
      config,
      namespaceId,
      false,
      botId,
      scope.wireValue,
      path,
    );
    final old = await cache?.read();
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/taskbots/$encoded/workspace-files/content',
          queryParameters: {'scope': scope.wireValue, 'path': path},
        ),
        headers: {
          ..._headers(effective),
          if (old != null) 'If-None-Match': old.etag,
        },
      ),
    );
    if (response.statusCode == 413 ||
        response.statusCode == 415 ||
        response.statusCode == 422) {
      throw SessionFilePreviewUnavailableException(
        _friendlyErrorMessage(response, '该文件无法作为文本预览。'),
      );
    }
    final unchanged = response.statusCode == 304 && old != null;
    if (!unchanged && response.statusCode != 200) {
      throw Exception(
        _friendlyErrorMessage(response, ProtocolText.current('加载智能体文件内容失败')),
      );
    }
    final bytes = unchanged ? old.bytes : response.bodyBytes;
    final etag = response.headers['etag'] ?? '';
    if (!unchanged && etag.isNotEmpty)
      await cache?.write(bytes, etag, response.headers['content-type'] ?? '');
    final normalizedPath = path.replaceAll('\\', '/');
    return RemoteDocumentModel(
      title: normalizedPath.split('/').last,
      markdown: utf8.decode(bytes),
      sourceUrl: 'taskbot://$botId/${scope.wireValue}/$normalizedPath',
    );
  }

  /// 流式下载智能体工作区/专属目录文件。
  Future<DownloadedSessionFile> downloadTaskBotWorkspaceFile(
    AuthConfig config, {
    String? namespaceId,
    required String botId,
    required TaskBotFileScope scope,
    required String path,
    String? fileName,
    SessionFileDownloadCancellation? cancellation,
    void Function(int received, int? total)? onProgress,
  }) {
    final encoded = Uri.encodeComponent(botId);
    final normalizedName = (fileName?.trim().isNotEmpty == true)
        ? fileName!.trim()
        : path.replaceAll('\\', '/').split('/').last;
    return _downloadGatewayBinary(
      config,
      cache: fileCache(
        config,
        namespaceId,
        false,
        botId,
        scope.wireValue,
        path,
      ),
      path: '/taskbots/$encoded/workspace-files/download',
      queryParameters: {'scope': scope.wireValue, 'path': path},
      fileName: normalizedName,
      cancellation: cancellation,
      onProgress: onProgress,
    );
  }

  Future<InlineVisualizationDocumentModel> fetchInlineVisualization(
    AuthConfig config, {
    required String sessionId,
    required String relativePath,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/visualizations',
          queryParameters: {'path': relativePath},
        ),
        headers: _authHeaders(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载可视化预览失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final visualization = json?['visualization'];
    if (visualization is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的可视化内容。'));
    }
    final document = InlineVisualizationDocumentModel.fromJson(
      visualization.cast<String, dynamic>(),
    );
    if (document.html.isEmpty) {
      throw Exception(ProtocolText.current('可视化内容为空。'));
    }
    return document;
  }

  Future<Map<String, dynamic>> fetchHistoricalContent(
    AuthConfig config,
    String sessionId,
    String contentRef,
    int offset,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/${Uri.encodeComponent(sessionId)}/content/${Uri.encodeComponent(contentRef)}',
          queryParameters: {'offset': '$offset', 'limit': '262144'},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200)
      throw Exception(_friendlyErrorMessage(response, '加载失败'));
    final json = _tryDecodeJsonObject(response.body);
    if (json?['content'] is! Map) throw Exception(ProtocolText.current('加载失败'));
    return (json!['content'] as Map).cast<String, dynamic>();
  }

  Future<WorkspaceRootsModel> fetchWorkspaceRoots(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/filesystem/roots'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      return _fetchWorkspaceRootsFromDiagnostics(config);
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      return _fetchWorkspaceRootsFromDiagnostics(config);
    }

    return WorkspaceRootsModel.fromJson(json);
  }

  Future<WorkspaceRootsModel> _fetchWorkspaceRootsFromDiagnostics(
    AuthConfig config,
  ) async {
    final diagnostics = await fetchDiagnostics(config);
    if (diagnostics.allowedFilesystemRoots.isEmpty) {
      return WorkspaceRootsModel.fallback();
    }
    return WorkspaceRootsModel.fromRoots(diagnostics.allowedFilesystemRoots);
  }

  Future<RemoteDocumentModel> fetchRenderedDocument(
    AuthConfig config, {
    required String url,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/documents/render'),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'url': url}),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载文档失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['document'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的文档内容。'));
    }

    return RemoteDocumentModel.fromJson(
      (json['document'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteDocumentModel> fetchWorkspaceFile(
    AuthConfig config, {
    required String workspacePath,
    required String path,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/filesystem/read',
          queryParameters: {'workspacePath': workspacePath, 'path': path},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载工作区文件失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['document'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的工作区文件内容。'));
    }

    return RemoteDocumentModel.fromJson(
      (json['document'] as Map).cast<String, dynamic>(),
    );
  }

  Future<SessionFileLinkModel> resolveSessionFileLink(
    AuthConfig config, {
    required String sessionId,
    required String href,
    String? messageId,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/files/resolve',
          queryParameters: {
            'href': href,
            if (messageId?.trim().isNotEmpty == true)
              'messageId': messageId!.trim(),
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '无法打开该文件链接'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['file'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的文件链接信息。'));
    }
    final file = SessionFileLinkModel.fromJson(
      (json['file'] as Map).cast<String, dynamic>(),
    );
    if (file.relativePath.isEmpty) {
      throw Exception(ProtocolText.current('网关返回的文件路径为空。'));
    }
    return file;
  }

  Future<RemoteDocumentModel> fetchSessionTextFile(
    AuthConfig config, {
    required String sessionId,
    required String path,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/files/content',
          queryParameters: {'path': path},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode == 413 || response.statusCode == 422) {
      throw SessionFilePreviewUnavailableException(
        _friendlyErrorMessage(response, '该文件无法作为文本预览。'),
      );
    }
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载文件内容失败'));
    }
    final normalizedPath = path.replaceAll('\\', '/');
    return RemoteDocumentModel(
      title: normalizedPath.split('/').last,
      markdown: utf8.decode(response.bodyBytes),
      sourceUrl: 'workspace://$normalizedPath',
    );
  }

  Future<DownloadedSessionFile> downloadSessionFile(
    AuthConfig config, {
    required String sessionId,
    required String path,
    SessionFileDownloadCancellation? cancellation,
    void Function(int received, int? total)? onProgress,
  }) {
    return _downloadGatewayBinary(
      config,
      path: '/sessions/$sessionId/files/download',
      queryParameters: {'path': path},
      fileName: path.replaceAll('\\', '/').split('/').last,
      cancellation: cancellation,
      onProgress: onProgress,
    );
  }

  /// 解析协作群消息中的文件链接（工作区 / 交付物 / 群附件），不依赖会话 ID。
  Future<BotGroupResolvedFileModel> resolveBotGroupFileLink(
    AuthConfig config, {
    required String groupId,
    required String href,
    int? messageSeq,
  }) async {
    final encoded = Uri.encodeComponent(groupId);
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/botgroups/$encoded/files/resolve',
          queryParameters: {
            'href': href,
            if (messageSeq != null && messageSeq > 0)
              'messageSeq': '$messageSeq',
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '无法打开该文件链接'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['file'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的文件链接信息。'));
    }
    final file = BotGroupResolvedFileModel.fromJson(
      (json['file'] as Map).cast<String, dynamic>(),
    );
    if (file.relativePath.isEmpty) {
      throw Exception(ProtocolText.current('网关返回的文件路径为空。'));
    }
    return file;
  }

  /// 读取协作群文本/代码文件内容（413/415/422 统一转为预览不可用异常以便降级下载）。
  Future<RemoteDocumentModel> fetchBotGroupTextFile(
    AuthConfig config, {
    String? namespaceId,
    required String groupId,
    required BotGroupFileScope scope,
    required String path,
  }) async {
    final encoded = Uri.encodeComponent(groupId);
    final cache = fileCache(
      config,
      namespaceId,
      true,
      groupId,
      scope.wireValue,
      path,
    );
    final old = await cache?.read();
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/botgroups/$encoded/files/content',
          queryParameters: {'scope': scope.wireValue, 'path': path},
        ),
        headers: {
          ..._headers(effectiveConfig),
          if (old != null) 'If-None-Match': old.etag,
        },
      ),
    );
    if (response.statusCode == 413 ||
        response.statusCode == 415 ||
        response.statusCode == 422) {
      throw SessionFilePreviewUnavailableException(
        _friendlyErrorMessage(response, '该文件无法作为文本预览。'),
      );
    }
    final unchanged = response.statusCode == 304 && old != null;
    if (!unchanged && response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载群文件内容失败'));
    }
    final bytes = unchanged ? old.bytes : response.bodyBytes;
    final etag = response.headers['etag'] ?? '';
    if (!unchanged && etag.isNotEmpty)
      await cache?.write(bytes, etag, response.headers['content-type'] ?? '');
    final normalizedPath = path.replaceAll('\\', '/');
    return RemoteDocumentModel(
      title: normalizedPath.split('/').last,
      markdown: utf8.decode(bytes),
      sourceUrl: 'botgroup://$groupId/${scope.wireValue}/$normalizedPath',
    );
  }

  /// 流式下载协作群文件（工作区 / 交付物 / 群附件）。
  Future<DownloadedSessionFile> downloadBotGroupFile(
    AuthConfig config, {
    String? namespaceId,
    required String groupId,
    required BotGroupFileScope scope,
    required String path,
    String? fileName,
    SessionFileDownloadCancellation? cancellation,
    void Function(int received, int? total)? onProgress,
  }) {
    final encoded = Uri.encodeComponent(groupId);
    final normalizedName = (fileName?.trim().isNotEmpty == true)
        ? fileName!.trim()
        : path.replaceAll('\\', '/').split('/').last;
    return _downloadGatewayBinary(
      config,
      cache: fileCache(
        config,
        namespaceId,
        true,
        groupId,
        scope.wireValue,
        path,
      ),
      path: '/botgroups/$encoded/files/download',
      queryParameters: {'scope': scope.wireValue, 'path': path},
      fileName: normalizedName,
      cancellation: cancellation,
      onProgress: onProgress,
    );
  }

  Future<DirectoryListing> listDirectory(
    AuthConfig config,
    String path, {
    bool directoriesOnly = false,
    bool allowOutsideRoots = false,
  }) => _listDirectory(
    config,
    path,
    directoriesOnly: directoriesOnly,
    allowOutsideRoots: allowOutsideRoots,
  );

  Future<({String path, WorkspaceRootsModel roots})> addWorkspaceRoot(
    AuthConfig config,
    String path, {
    String? label,
  }) => _addWorkspaceRoot(config, path, label: label);

  /// 获取服务端快捷目录列表（`GET /filesystem/places`）。
  Future<List<FilesystemPlaceModel>> fetchFilesystemPlaces(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/filesystem/places'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode == 404) return const [];
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode != 200 || json == null) {
      throw Exception(_friendlyErrorMessage(response, '加载快捷目录失败'));
    }
    final rawPlaces = json['places'] ?? json['items'];
    if (rawPlaces is! List) return const [];
    return rawPlaces
        .whereType<Map>()
        .map(
          (item) => FilesystemPlaceModel.fromJson(item.cast<String, dynamic>()),
        )
        .where((item) => item.path.isNotEmpty)
        .toList(growable: false);
  }

  /// 从授权目录列表中移除快捷入口（不删除磁盘文件，`DELETE /filesystem/roots`）。
  Future<WorkspaceRootsModel> removeWorkspaceRoot(
    AuthConfig config,
    String path,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/filesystem/roots',
          queryParameters: {'path': path},
        ),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
    );
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode != 200 || json == null) {
      throw Exception(_friendlyErrorMessage(response, '移除目录入口失败'));
    }
    return WorkspaceRootsModel.fromJson(json);
  }

  /// 分页与排序浏览授权根目录内容（`GET /filesystem/workspace/list`）。
  Future<WorkspaceDirectoryPageModel> listWorkspaceDirectoryPage(
    AuthConfig config, {
    required String workspacePath,
    String path = '',
    String sort = 'name',
    int offset = 0,
    int limit = 200,
    bool refresh = false,
  }) async {
    final safeOffset = offset < 0 ? 0 : offset;
    final safeLimit = limit.clamp(1, 500);
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/filesystem/workspace/list',
          queryParameters: {
            'workspacePath': workspacePath,
            'path': path,
            'sort': sort,
            'offset': '$safeOffset',
            'limit': '$safeLimit',
            if (refresh) 'refresh': '1',
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode == 404) {
      throw Exception(ProtocolText.current('工作区文件浏览接口不存在，请升级 gateway。'));
    }
    if (response.statusCode != 200 || json == null) {
      throw Exception(_friendlyErrorMessage(response, '加载工作区文件失败'));
    }
    return WorkspaceDirectoryPageModel.fromJson(
      json,
      fallbackPath: path,
      fallbackOffset: safeOffset,
      fallbackLimit: safeLimit,
      fallbackSort: sort,
    );
  }

  /// 流式下载本地工作区文件（`/filesystem/download`，兼容中继/E2EE）。
  Future<DownloadedSessionFile> downloadWorkspaceFile(
    AuthConfig config, {
    String? namespaceId,
    required String workspacePath,
    required String path,
    String? fileName,
    SessionFileDownloadCancellation? cancellation,
    void Function(int received, int? total)? onProgress,
  }) {
    final normalizedName = (fileName?.trim().isNotEmpty == true)
        ? fileName!.trim()
        : path.replaceAll('\\', '/').split('/').last;
    return _downloadGatewayBinary(
      config,
      cache: fileCache(
        config,
        namespaceId,
        false,
        workspacePath,
        'filesystem',
        path,
      ),
      path: '/filesystem/download',
      queryParameters: {'workspacePath': workspacePath, 'path': path},
      fileName: normalizedName,
      cancellation: cancellation,
      onProgress: onProgress,
    );
  }

  Future<({String path, String? parentPath, List<DirectoryEntryModel> entries})>
  listWorkspaceDirectory(
    AuthConfig config, {
    required String workspacePath,
    String path = '',
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/filesystem/workspace/list',
          queryParameters: {'workspacePath': workspacePath, 'path': path},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode == 404) {
      throw Exception(ProtocolText.current('工作区文件浏览接口不存在，请升级 gateway。'));
    }
    if (response.statusCode != 200 || json == null) {
      throw Exception(_friendlyErrorMessage(response, '加载工作区文件失败'));
    }

    return (
      path: json['path']?.toString() ?? path,
      parentPath: json['parentPath']?.toString(),
      entries: ((json['entries'] as List?) ?? const [])
          .map(
            (item) => DirectoryEntryModel.fromJson(
              (item as Map).cast<String, dynamic>(),
            ),
          )
          .toList(),
    );
  }

  Future<WorkspaceGitStatusModel> fetchWorkspaceGitStatus(
    AuthConfig config, {
    required String workspacePath,
    int offset = 0,
    int limit = 50,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/filesystem/workspace/git-status',
          queryParameters: {
            'workspacePath': workspacePath,
            'offset': offset.clamp(0, 2000).toString(),
            'limit': limit.clamp(1, 50).toString(),
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode == 404) {
      throw Exception(ProtocolText.current('Git 状态接口不存在，请升级 Gateway。'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode != 200 || json == null) {
      throw Exception(_friendlyErrorMessage(response, '读取 Git 状态失败'));
    }
    return WorkspaceGitStatusModel.fromJson(json);
  }

  Future<WorkspaceGitHistoryPage> fetchWorkspaceGitHistory(
    AuthConfig config, {
    required String workspacePath,
    String? cursor,
    int limit = 10,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/filesystem/workspace/git-history',
          queryParameters: {
            'workspacePath': workspacePath,
            'limit': limit.clamp(1, 20).toString(),
            if (cursor != null && cursor.isNotEmpty) 'cursor': cursor,
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode == 404) {
      throw Exception(ProtocolText.current('Git 提交记录接口不存在，请升级 Gateway。'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode != 200 || json == null) {
      throw Exception(_friendlyErrorMessage(response, '读取 Git 提交记录失败'));
    }
    return WorkspaceGitHistoryPage.fromJson(json);
  }

  Future<List<WorkspaceFileReferenceModel>> searchWorkspaceFiles(
    AuthConfig config, {
    required String workspacePath,
    required String query,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/filesystem/workspace/search',
          queryParameters: {'workspacePath': workspacePath, 'query': query},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode == 404) {
      throw Exception(ProtocolText.current('工作区文件搜索接口不存在，请升级 gateway。'));
    }
    if (response.statusCode != 200 || json == null) {
      throw Exception(_friendlyErrorMessage(response, '搜索工作区文件失败'));
    }

    return ((json['results'] as List?) ?? const [])
        .map(
          (item) => WorkspaceFileReferenceModel.fromJson(
            (item as Map).cast<String, dynamic>(),
          ),
        )
        .toList();
  }
}
