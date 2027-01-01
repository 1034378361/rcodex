import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_conversation.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_outbound_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';

class _Environment extends GatewayApiEnvironment {
  _Environment(this.httpClient);
  @override
  final http.Client httpClient;
}

BotGroupMessageModel _message(
  String? id, {
  String group = 'g',
  String sender = 'user',
}) => BotGroupMessageModel.fromJson({
  'seq': 3296,
  'groupId': group,
  'kind': 'chat',
  'senderType': sender,
  'content': '合并了吗',
  'meta': {'clientMessageId': id},
});

void main() {
  testWidgets('群发送等待 60 秒，13.227 秒路由可正常完成，其他请求仍为 12 秒', (tester) async {
    const config = AuthConfig(
      baseUrl: 'http://127.0.0.1:8787',
      username: 'test',
      token: 'test',
    );
    var attempt = 0;
    final mock = MockClient((req) async {
      expectSync(req.url.path, '/botgroups/g/messages');
      final data = jsonDecode(req.body) as Map<String, dynamic>;
      expectSync(data['clientMessageId'], 'mob-key');
      await Future<void>.delayed(
        Duration(milliseconds: ++attempt == 1 ? 13227 : 61000),
      );
      return http.Response(
        jsonEncode({
          'userMessage': {
            'seq': 3296,
            'groupId': 'g',
            'senderType': 'user',
            'kind': 'chat',
            'meta': {'clientMessageId': data['clientMessageId']},
          },
        }),
        201,
      );
    });
    addTearDown(mock.close);
    final api = GatewayApi(environment: _Environment(mock)).forProvider('test');
    expect(api.requestTimeout, const Duration(seconds: 12));
    expect(api.botGroupSendTimeout, const Duration(seconds: 60));
    Future<BotGroupSendResult> send() => api.sendBotGroupMessage(
      config,
      'g',
      content: '合并了吗',
      clientMessageId: 'mob-key',
    );
    final first = send();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 13227));
    expect((await first).userMessage?.clientMessageId, 'mob-key');
    final second = expectLater(
      send(),
      throwsA(predicate((e) => e.toString().contains('网关响应超时'))),
    );
    await tester.pump();
    await tester.pump(const Duration(seconds: 60));
    await second;
    await tester.pump(const Duration(seconds: 1));
  });

  test('仅同群同 ID 的正式用户消息可消除失败气泡，迟到请求不影响下一条发送', () async {
    var current = true;
    final chat = BotGroupConversation(
      BotGroupModel.fromJson({'id': 'g'}),
      () => current,
    );
    final requests = <String>[];
    final gates = <Completer<BotGroupSendResult>>[];
    var receipts = 0;
    final c = BotGroupOutboundController(
      chat: chat,
      pick: (_, _) async => [],
      limitToast: (_) {},
      errorToast: fail,
      hasActivities: () => false,
      socketConnected: () => true,
      sync: () async {},
      scroll: () {},
      follow: () {},
      onSent: () => receipts++,
      saveCache: () {},
      readDraft: () => (
        content: '合并了吗',
        handles: <String>[],
        composing: false,
        canSteer: false,
      ),
      clearDraft: () {},
      restore: (_) {},
      upload: (_) async => [],
      send: (item, files) {
        requests.add(item.localId);
        final gate = Completer<BotGroupSendResult>();
        gates.add(gate);
        return gate.future;
      },
    );
    addTearDown(c.dispose);
    final first = c.sendMessage();
    final id = requests.single;
    gates.first.completeError(TimeoutException('timeout'));
    await first;
    expect(c.pendingOutbound.single.failed, isTrue);
    c.reconcileOutbound([
      _message(null),
      _message('other'),
      _message(id, group: 'other'),
      _message(id, sender: 'bot'),
    ]);
    expect(c.pendingOutbound, hasLength(1));
    current = false;
    c.reconcileOutbound([_message(id)]);
    expect(c.pendingOutbound, hasLength(1));
    current = true;
    c.reconcileOutbound([_message(id)]);
    expect(c.pendingOutbound, isEmpty);
    await c.retryPendingOutbound(id);
    expect(requests, hasLength(1));

    final second = c.sendMessage();
    final secondId = requests.last;
    expect(secondId, isNot(id));
    gates.last.completeError(TimeoutException('timeout'));
    await second;
    final retry = c.retryPendingOutbound(secondId);
    expect(requests.last, secondId);
    expect(c.sending, isTrue);
    c.reconcileOutbound([_message(secondId)]);
    expect(c.pendingOutbound, isEmpty);
    expect(c.sending, isFalse);
    final third = c.sendMessage();
    gates[2].completeError(TimeoutException('late'));
    await retry;
    expect(c.sending, isTrue);
    expect(c.pendingOutbound.single.failed, isFalse);
    c.reconcileOutbound([_message(requests.last)]);
    gates.last.complete(
      BotGroupSendResult(userMessage: _message(requests.last)),
    );
    await third;
    expect(receipts, 3);
    expect(c.pendingOutbound, isEmpty);
    expect(c.sending, isFalse);
  });
}
