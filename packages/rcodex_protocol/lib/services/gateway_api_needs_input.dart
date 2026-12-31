part of 'gateway_api.dart';

extension NeedsInputApi on GatewayApi {
  static String _generateClientRequestId() {
    final random = Random.secure();
    final buffer = StringBuffer();
    for (var i = 0; i < 16; i++) {
      buffer.write(random.nextInt(256).toRadixString(16).padLeft(2, '0'));
    }
    return buffer.toString();
  }

  Future<Map<String, dynamic>> fetchNeedsInput(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/needs-input',
          queryParameters: {'limit': '100'},
        ),
        headers: _headers(effective),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, ProtocolText.current('加载失败'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  /// 获取强类型全局「待我处理」汇总与明细（含 revision / byDomain / runningSummary）。
  Future<NeedsInputSummaryModel> fetchNeedsInputSummary(
    AuthConfig config,
  ) async {
    final json = await fetchNeedsInput(config);
    return NeedsInputSummaryModel.fromJson(json);
  }

  /// 强类型内联处理入口（默认严格校验 L3 禁止内联并自动补齐 32-hex 幂等 clientRequestId）。
  Future<bool> resolveNeedItem(
    AuthConfig config,
    NeedsInputItemModel item, {
    required int index,
    String decision = '',
    Map<String, dynamic>? reviewBody,
  }) => resolveNeed(
    config,
    item.toPayloadMap(),
    index: index,
    decision: decision,
    reviewBody: reviewBody,
  );

  // 仅拼接既有动作路由，禁止调用方传入任意 URL，写请求不自动切换线路重放。
  Future<bool> resolveNeed(
    AuthConfig config,
    Map<String, dynamic> item, {
    required int index,
    String decision = '',
    Map<String, dynamic>? reviewBody,
  }) async {
    final target = item['target'];
    if (target is! Map) throw StateError('Invalid target');
    final payload = item['inlinePayload'] as Map?;
    String id(String key) {
      final value = target[key]?.toString().trim() ?? '';
      if (value.isEmpty || value == '.' || value == '..') {
        throw StateError('Invalid target');
      }
      return Uri.encodeComponent(value);
    }

    final risk = (item['riskLevel']?.toString().trim() ?? '').toUpperCase();
    if (item['actionMode'] != 'inline_action' || risk == 'L3') {
      throw StateError('Invalid mode');
    }
    late String path;
    late Map<String, dynamic> body;
    switch (item['kind']) {
      case 'approval':
        if (risk.isNotEmpty && risk != 'L1' && risk != 'L2') {
          throw StateError('Invalid risk level');
        }
        if (!['approved', 'rejected'].contains(decision) &&
            !(decision == 'always' && payload?['allowAlways'] == true)) {
          throw StateError('Invalid decision');
        }
        path =
            '/sessions/${id('sessionId')}/approvals/${id('approvalId')}/resolve';
        body = {'decision': decision};
      case 'input_request':
        final questionId = payload?['questionId']?.toString().trim() ?? '';
        final options = payload?['options'];
        if (questionId.isEmpty ||
            options is! List ||
            index < 0 ||
            index >= options.length) {
          throw StateError('Invalid input request');
        }
        final label = options[index].toString();
        final thread = target['threadId'] == null
            ? 'chat'
            : 'chats/${id('threadId')}';
        path = item['domain'] == 'taskbot' && target['botId'] != null
            ? '/taskbots/${id('botId')}/$thread/inputs/${id('requestId')}/resolve'
            : '/sessions/${id('sessionId')}/input-requests/${id('requestId')}/resolve';
        body = {
          'answers': {
            questionId: [label],
          },
        };
      case 'botgroup_ask':
        final options = payload?['options'];
        final messageId = target['messageId']?.toString().trim() ?? '';
        final seq = target['seq'];
        if (options is! List ||
            options.length < 2 ||
            options.length > 6 ||
            index < 0 ||
            index >= options.length ||
            messageId.isEmpty ||
            seq == null) {
          throw StateError('Invalid botgroup ask');
        }
        final clientReqRaw =
            reviewBody?['clientRequestId']?.toString().trim() ?? '';
        final clientRequestId = RegExp(
          r'^[0-9a-fA-F]{32}$',
        ).hasMatch(clientReqRaw)
            ? clientReqRaw.toLowerCase()
            : _generateClientRequestId();
        path = '/botgroups/${id('groupId')}/messages';
        body = {
          'content': options[index],
          'replyToAskId': messageId,
          'replyToAskSeq': seq,
          'clientRequestId': clientRequestId,
        };
        if (payload?['review'] != null) {
          final review = payload!['review'];
          if (review is! Map || review['directEnabled'] != true) {
            throw StateError('Invalid review');
          }
          final expectedRevision = review['revision'];
          final reviewOptions = review['options'];
          if (expectedRevision is! int ||
              expectedRevision <= 0 ||
              reviewOptions is! List ||
              reviewOptions.isEmpty) {
            throw StateError('Invalid review');
          }
          final optionIds = <String>{};
          Map? matchedOpt;
          for (final rawOpt in reviewOptions) {
            if (rawOpt is! Map) throw StateError('Invalid review');
            final optIdx = rawOpt['optionIndex'];
            final optId = rawOpt['optionId']?.toString().trim() ?? '';
            final nextTarget = rawOpt['nextTargetName']?.toString().trim() ?? '';
            final nextPreview =
                rawOpt['nextTaskPreview']?.toString().trim() ?? '';
            if (optIdx is! int ||
                optIdx < 0 ||
                optIdx >= options.length ||
                optId.isEmpty ||
                nextTarget.isEmpty ||
                nextPreview.isEmpty) {
              throw StateError('Invalid review');
            }
            optionIds.add(optId);
            if (optIdx == index) matchedOpt = rawOpt;
          }
          final topOptionId = review['optionId']?.toString().trim() ?? '';
          if (topOptionId.isNotEmpty && !optionIds.contains(topOptionId)) {
            throw StateError('Invalid review');
          }
          final expectedOptId = matchedOpt?['optionId']?.toString().trim() ?? '';
          if (reviewBody == null ||
              reviewBody['reviewRevision'] != expectedRevision ||
              reviewBody['content'] != body['content'] ||
              expectedOptId.isEmpty ||
              reviewBody['optionId']?.toString().trim() != expectedOptId) {
            throw StateError('Invalid review');
          }
          body['optionId'] = expectedOptId;
          body['reviewRevision'] = expectedRevision;
        }
      default:
        throw StateError('Invalid kind');
    }
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effective, path),
        headers: _headers(effective),
        body: jsonEncode(body),
      ),
      retryPrimaryOnFailure: false,
    );
    if ([404, 409, 410].contains(response.statusCode)) return false;
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw _responseException(response, ProtocolText.current('提交失败'));
    }
    return _tryDecodeJsonObject(response.body)?['alreadyResolved'] != true;
  }
}
