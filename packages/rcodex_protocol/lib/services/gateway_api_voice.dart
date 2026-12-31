part of 'gateway_api.dart';

/// 办公语音 5 个现网接口封装（直连 HTTP/HTTPS 与 Relay E2EE 全通道透明兼容）。
extension GatewayApiVoice on GatewayApi {
  static const Duration voiceTranscribeTimeout = Duration(seconds: 45);
  static const Duration voiceDispatchTimeout = Duration(seconds: 4);
  static const Duration voiceTtsSegmentTimeout = Duration(seconds: 20);

  Future<OfficeVoiceConfigSnapshot> fetchOfficeVoiceConfig(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effective, '/office/voice/config'),
        headers: _headers(effective),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '获取语音配置失败');
    }
    final decoded = _tryDecodeJsonObject(utf8.decode(response.bodyBytes));
    final raw = decoded?['config'] is Map
        ? Map<String, dynamic>.from(decoded!['config'] as Map)
        : (decoded ?? const <String, dynamic>{});
    return OfficeVoiceConfigSnapshot.fromJson(raw);
  }

  Future<OfficeVoiceTranscribeResult> transcribeOfficeVoice(
    AuthConfig config, {
    required String audioBase64,
    String mimeType = 'audio/wav',
    Duration timeout = voiceTranscribeTimeout,
    Future<void>? abortTrigger,
  }) async {
    final body = jsonEncode(<String, dynamic>{
      'audioBase64': audioBase64,
      'mimeType': mimeType,
    });
    try {
      final response = await _sendVoicePost(
        config,
        '/office/voice/transcribe',
        body: body,
        timeout: timeout,
        abortTrigger: abortTrigger,
      );
      final decoded = _tryDecodeJsonObject(utf8.decode(response.bodyBytes));
      if (response.statusCode == 200 && decoded != null) {
        return OfficeVoiceTranscribeResult.fromJson(
          decoded,
          httpStatus: response.statusCode,
        );
      }
      return OfficeVoiceTranscribeResult(
        ok: false,
        httpStatus: response.statusCode,
        errorCode: (decoded?['error'] as String?) ??
            (decoded?['errorCode'] as String?) ??
            '',
        userMessage: (decoded?['userMessage'] as String?) ??
            (decoded?['message'] as String?) ??
            '',
      );
    } on TimeoutException {
      return const OfficeVoiceTranscribeResult(
        ok: false,
        errorCode: 'VOICE_PROVIDER_TIMEOUT',
      );
    } on http.RequestAbortedException {
      return const OfficeVoiceTranscribeResult(
        ok: false,
        errorCode: 'ABORTED',
      );
    } catch (_) {
      return const OfficeVoiceTranscribeResult(
        ok: false,
        errorCode: 'NETWORK_ERROR',
      );
    }
  }

  Future<OfficeVoiceDispatchResult?> dispatchOfficeVoice(
    AuthConfig config, {
    required String rawTranscript,
    String contextMode = 'chat_local',
    Duration timeout = voiceDispatchTimeout,
    Future<void>? abortTrigger,
  }) async {
    final body = jsonEncode(<String, dynamic>{
      'rawTranscript': rawTranscript,
      'contextMode': contextMode,
      'attachedArtifactIds': const <String>[],
    });
    try {
      final response = await _sendVoicePost(
        config,
        '/office/voice/dispatch',
        body: body,
        timeout: timeout,
        abortTrigger: abortTrigger,
      );
      if (response.statusCode != 200) return null;
      final decoded = _tryDecodeJsonObject(utf8.decode(response.bodyBytes));
      if (decoded == null) return null;
      return OfficeVoiceDispatchResult.fromJson(decoded);
    } catch (_) {
      return null;
    }
  }

  Future<OfficeVoiceSummaryScriptResult?> buildOfficeSummaryScript(
    AuthConfig config, {
    required String text,
    String? voiceId,
    double? speed,
  }) async {
    final payload = <String, dynamic>{
      'text': text,
      if (voiceId != null && voiceId.trim().isNotEmpty) 'voiceId': voiceId.trim(),
      if (speed != null) 'speed': speed,
    };
    try {
      final response = await _sendVoicePost(
        config,
        '/office/voice/summary-script',
        body: jsonEncode(payload),
        timeout: requestTimeout,
      );
      if (response.statusCode != 200) return null;
      final decoded = _tryDecodeJsonObject(utf8.decode(response.bodyBytes));
      if (decoded == null) return null;
      final parsed = OfficeVoiceSummaryScriptResult.fromJson(decoded);
      if (parsed.points.isEmpty && parsed.segments.isEmpty) return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  /// 拉取单段朗读音频字节（校验非 JSON/HTML 错误包），严禁直接交给原生播放器绕过 E2EE 鉴权。
  Future<Uint8List?> fetchOfficeTtsSegmentBytes(
    AuthConfig config, {
    required String audioHash,
    String? spokenText,
    Duration timeout = voiceTtsSegmentTimeout,
    Future<void>? abortTrigger,
  }) async {
    try {
      final response = await _withResolvedConfig(config, (effective) async {
        final uri = GatewayEndpoint.buildHttpUri(
          effective,
          '/office/voice/tts-segment/${Uri.encodeComponent(audioHash)}',
          queryParameters:
              spokenText != null && spokenText.trim().isNotEmpty
                  ? {'text': spokenText.trim()}
                  : null,
        );
        final req = abortTrigger == null
            ? http.Request('GET', uri)
            : http.AbortableRequest('GET', uri, abortTrigger: abortTrigger);
        req.headers.addAll({
          ..._authHeaders(effective),
          'Accept': 'audio/mpeg, audio/wav, audio/*;q=0.9, */*;q=0.5',
        });
        final streamed = await _gatewayHttpClient.send(req).timeout(timeout);
        return http.Response.fromStream(streamed).timeout(timeout);
      }, retryPrimaryOnFailure: false);
      if (response.statusCode != 200 || response.bodyBytes.isEmpty) return null;
      final contentType = (response.headers['content-type'] ?? '').toLowerCase();
      if (contentType.contains('application/json') ||
          contentType.contains('text/html') ||
          contentType.contains('text/plain')) {
        return null;
      }
      // 防御无 Content-Type 时返回 JSON/HTML 错误体
      final head = response.bodyBytes.take(16).toList(growable: false);
      if (head.isNotEmpty && (head.first == 0x7b || head.first == 0x3c)) {
        return null;
      }
      return response.bodyBytes;
    } catch (_) {
      return null;
    }
  }

  Future<http.Response> _sendVoicePost(
    AuthConfig config,
    String path, {
    required String body,
    required Duration timeout,
    Future<void>? abortTrigger,
  }) {
    return _withResolvedConfig(config, (effective) async {
      final uri = GatewayEndpoint.buildHttpUri(effective, path);
      final req = abortTrigger == null
          ? http.Request('POST', uri)
          : http.AbortableRequest('POST', uri, abortTrigger: abortTrigger);
      req.headers.addAll(_headers(effective));
      req.body = body;
      final streamed = await _gatewayHttpClient.send(req).timeout(timeout);
      return http.Response.fromStream(streamed).timeout(timeout);
    }, retryPrimaryOnFailure: false);
  }

  /// 更新办公云语音配置（PUT /office/voice/config）。
  Future<OfficeVoiceConfigSnapshot> updateOfficeVoiceConfig(
    AuthConfig config,
    Map<String, dynamic> patch,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(effective, '/office/voice/config'),
        headers: _headers(effective),
        body: jsonEncode(patch),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 10),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '保存语音配置失败');
    }
    final decoded = _tryDecodeJsonObject(utf8.decode(response.bodyBytes));
    final raw = decoded?['config'] is Map
        ? Map<String, dynamic>.from(decoded!['config'] as Map)
        : (decoded ?? const <String, dynamic>{});
    return OfficeVoiceConfigSnapshot.fromJson(raw);
  }

  /// 获取本地语音组件快照（若服务端未启用则返回 null，供面板只读降级）。
  Future<LocalVoiceComponentSnapshotModel?> fetchLocalVoiceComponent(
    AuthConfig config, {
    bool probe = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/console-api/system/components',
          queryParameters: {'probe': probe ? '1' : '0'},
        ),
        headers: _headers(effective),
      ),
      retryPrimaryOnFailure: true,
      timeout: const Duration(seconds: 8),
    );
    if (response.statusCode != 200) return null;
    final decoded = _tryDecodeJsonObject(utf8.decode(response.bodyBytes));
    final comps = decoded?['components'];
    if (comps is! Map || comps['localVoice'] is! Map) return null;
    return LocalVoiceComponentSnapshotModel.fromJson(
      Map<String, dynamic>.from(comps['localVoice'] as Map),
    );
  }

  Future<LocalVoiceInstallPresetsModel?> fetchLocalVoiceInstallPresets(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/console-api/system/components/local-voice/install-presets',
        ),
        headers: _headers(effective),
      ),
      retryPrimaryOnFailure: true,
      timeout: const Duration(seconds: 8),
    );
    if (response.statusCode != 200) return null;
    final decoded = _tryDecodeJsonObject(utf8.decode(response.bodyBytes));
    if (decoded == null) return null;
    return LocalVoiceInstallPresetsModel.fromJson(decoded);
  }

  Future<LocalVoiceTestResultModel> testLocalVoiceComponent(
    AuthConfig config,
    Map<String, dynamic> payload,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/console-api/system/components/local-voice/test',
        ),
        headers: _headers(effective),
        body: jsonEncode(payload),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 12),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '检测本地语音服务失败');
    }
    final decoded = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    return LocalVoiceTestResultModel.fromJson(decoded);
  }

  Future<LocalVoiceComponentSnapshotModel> updateLocalVoiceComponent(
    AuthConfig config,
    Map<String, dynamic> payload,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/console-api/system/components/local-voice',
        ),
        headers: _headers(effective),
        body: jsonEncode(payload),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 12),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '保存本地语音配置失败');
    }
    final decoded = _tryDecodeJsonObject(utf8.decode(response.bodyBytes)) ?? const {};
    final comp = decoded['component'] is Map
        ? Map<String, dynamic>.from(decoded['component'] as Map)
        : decoded;
    return LocalVoiceComponentSnapshotModel.fromJson(comp);
  }
}
