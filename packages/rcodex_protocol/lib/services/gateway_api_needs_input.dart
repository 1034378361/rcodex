part of 'gateway_api.dart';

extension NeedsInputApi on GatewayApi {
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

  // 仅拼接既有动作路由，禁止调用方传入任意 URL，写请求不自动切换线路重放。
  Future<bool> resolveNeed(
    AuthConfig config,
    Map<String, dynamic> item, {
    required int index,
    String decision = '',
    Map<String, dynamic>? reviewBody,
  }) async {
    final target = item['target'] as Map;
    final payload = item['inlinePayload'] as Map?;
    String id(String key) {
      final value = target[key] as String;
      if (value.isEmpty || value == '.' || value == '..') {
        throw StateError('Invalid target');
      }
      return Uri.encodeComponent(value);
    }

    if (item['actionMode'] != 'inline_action' || item['riskLevel'] == 'L3') {
      throw StateError('Invalid mode');
    }
    late String path;
    late Map<String, dynamic> body;
    switch (item['kind']) {
      case 'approval':
        if (!['approved', 'rejected'].contains(decision) &&
            !(decision == 'always' && payload?['allowAlways'] == true)) {
          throw StateError('Invalid decision');
        }
        path =
            '/sessions/${id('sessionId')}/approvals/${id('approvalId')}/resolve';
        body = {'decision': decision};
      case 'input_request':
        final questionId = payload!['questionId'] as String;
        final label = (payload['options'] as List)[index] as String;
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
        path = '/botgroups/${id('groupId')}/messages';
        body = {
          'content': (payload!['options'] as List)[index],
          'replyToAskId': target['messageId'],
          'replyToAskSeq': target['seq'],
        };
        if (payload['review'] != null) {
          if (reviewBody == null ||
              reviewBody['reviewRevision'] !=
                  (payload['review'] as Map)['revision'] ||
              reviewBody['content'] != body['content']) {
            throw StateError('Invalid review');
          }
          for (final key in ['optionId', 'reviewRevision', 'clientRequestId']) {
            body[key] = reviewBody[key];
          }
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
