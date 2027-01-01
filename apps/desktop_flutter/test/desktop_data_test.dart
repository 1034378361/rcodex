// 当前桌面 app 通过 rcodex_protocol 间接提供测试 HTTP 客户端，根 pubspec 已冻结。
// ignore_for_file: depend_on_referenced_packages

import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';

import 'package:rcodex_desktop/gateway/desktop_botgroup_feed_cache.dart';
import 'package:rcodex_desktop/gateway/desktop_chat_models.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_protocol/models/botgroup.dart';

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
);

void main() {
  test('群内部会话不计入桌面列表与审批角标', () async {
    final client = MockClient((request) async => http.Response(
      jsonEncode({
        'hasMore': false,
        'items': [
          {'id': 'normal', 'status': 'running'},
          {'id': 'private', 'status': 'waiting-approval', 'internalOrigin': 'botgroup'},
        ],
      }),
      200,
    ));
    addTearDown(client.close);
    final data = DesktopData(_config, api: GatewayApi(environment: _TestEnvironment(client)));
    final page = await data.directory(DesktopSection.sessions);
    expect(page.entries.single.id, 'normal');
    expect(page.approvals, 0);
  });

  test('群审批绑定群、会话及审批标识', () async {
    final client = MockClient((request) async {
      expect(request.method, 'POST');
      expect(request.url.path, '/botgroups/g/sessions/s/approvals/a/resolve');
      expect(jsonDecode(request.body), {'decision': 'approved'});
      return http.Response('{"ok":true}', 200);
    });
    addTearDown(client.close);
    final data = DesktopData(_config, api: GatewayApi(environment: _TestEnvironment(client)));
    await data.resolveBotGroupApproval('g', 's', 'a', 'approved');
  });

  test('DesktopData 对 bots 做 50 条分页并限制总目录上限 500', () async {
    final client = MockClient((request) async {
      expect(request.url.path, '/taskbots');
      return http.Response(
        jsonEncode({
          'bots': [
            for (var i = 0; i < 600; i++) {'id': 'bot-$i', 'name': 'Bot $i'},
          ],
        }),
        200,
        headers: {'content-type': 'application/json'},
      );
    });
    addTearDown(client.close);
    final api = GatewayApi(environment: _TestEnvironment(client));
    final data = DesktopData(_config, api: api);

    expect(identical(data.api, api), isTrue);

    final first = await data.directory(DesktopSection.bots);
    final last = await data.directory(DesktopSection.bots, cursor: '450');

    expect(first.entries, hasLength(DesktopData.pageSize));
    expect(first.entries.first.id, 'bot-0');
    expect(first.next, '50');
    expect(last.entries, hasLength(50));
    expect(last.entries.last.id, 'bot-499');
    expect(last.next, isNull);
  });

  test('DesktopData 对 groups 拒绝越过 500 条上限', () async {
    final client = MockClient((request) async {
      expect(request.url.path, '/botgroups');
      return http.Response(
        jsonEncode({
          'groups': [
            for (var i = 0; i < 700; i++)
              {'id': 'group-$i', 'name': 'Group $i', 'members': []},
          ],
        }),
        200,
        headers: {'content-type': 'application/json'},
      );
    });
    addTearDown(client.close);
    final data = DesktopData(
      _config,
      api: GatewayApi(environment: _TestEnvironment(client)),
    );

    final page = await data.directory(DesktopSection.groups, cursor: '500');

    expect(page.entries, isEmpty);
    expect(page.next, isNull);
  });

  test('sessionHistoryRich 保留 Trace 单步、错误卡与回合改动文件', () async {
    final client = MockClient((request) async {
      expect(request.url.path, '/sessions/s1/timeline');
      return http.Response(
        jsonEncode({
          'items': [
            {
              'itemId': 'u1',
              'sessionId': 's1',
              'kind': 'user-message',
              'turnId': 't1',
              'createdAt': '2026-12-11T07:00:00Z',
              'text': '请修复构建',
            },
            {
              'itemId': 'r1',
              'sessionId': 's1',
              'kind': 'reasoning',
              'turnId': 't1',
              'status': 'completed',
              'createdAt': '2026-12-11T07:00:01Z',
              'title': '分析错误日志',
              'text': '检查依赖版本',
            },
            {
              'itemId': 'c1',
              'sessionId': 's1',
              'kind': 'command',
              'turnId': 't1',
              'status': 'completed',
              'createdAt': '2026-12-11T07:00:02Z',
              'title': 'flutter test',
            },
            {
              'itemId': 'a1',
              'sessionId': 's1',
              'kind': 'assistant-message',
              'turnId': 't1',
              'createdAt': '2026-12-11T07:00:05Z',
              'text': '已修复',
            },
            {
              'itemId': 'e1',
              'sessionId': 's1',
              'kind': 'error',
              'turnId': 't2',
              'status': 'E_TIMEOUT',
              'createdAt': '2026-12-11T07:01:00Z',
              'message': '请求超时',
            },
          ],
          'turnFileCounts': {'t1': 1},
          'turnFileChanges': {
            't1': {
              'turnId': 't1',
              'files': [
                {
                  'path': 'lib/main.dart',
                  'status': 'M',
                  'additions': 3,
                  'deletions': 1,
                },
              ],
            },
          },
          'latestSequence': 5,
        }),
        200,
        headers: {'content-type': 'application/json'},
      );
    });
    addTearDown(client.close);
    final data = DesktopData(
      _config,
      api: GatewayApi(environment: _TestEnvironment(client)),
    );

    final snapshot = await data.sessionHistoryRich('s1');
    expect(snapshot.messages, hasLength(4));
    expect(snapshot.messages[0].isUser, isTrue);
    expect(snapshot.messages[1].isTrace, isTrue);
    expect(snapshot.messages[1].traceSteps, hasLength(2));
    expect(
      snapshot.messages[1].traceSteps.first.kind,
      DesktopChatTraceStepKind.reasoning,
    );
    expect(
      snapshot.messages[1].traceSteps.last.kind,
      DesktopChatTraceStepKind.command,
    );
    expect(snapshot.messages[2].turnFileChanges?.files.first.path, 'lib/main.dart');
    expect(snapshot.messages[3].errorCard?.summary, '请求超时');
    expect(snapshot.messages[3].errorCard?.errorCode, 'E_TIMEOUT');
  });

  test('botGroupHistoryRich 完整保留群字段并更新 BotGroupFeedCache 边界', () async {
    final client = MockClient((request) async {
      expect(request.url.path, '/botgroups/g1/timeline');
      return http.Response(
        jsonEncode({
          'group': {'id': 'g1', 'name': '核心群'},
          'latestSeq': 2,
          'hasMore': false,
          'messages': [
            {
              'seq': 2,
              'id': 'm2',
              'groupId': 'g1',
              'senderType': 'bot',
              'senderBotId': 'b1',
              'senderName': '战马',
              'senderRole': 'dev',
              'senderModel': 'gpt-5.4',
              'senderReasoningEffort': 'high',
              'kind': 'chat',
              'content': '请拍板',
              'meta': {
                'askUser': true,
                'askUserQuestion': '选哪个？',
                'askUserOptions': ['方案A', '方案B'],
                'usage': {'inputTokens': 100, 'outputTokens': 50, 'totalTokens': 150},
              },
            },
          ],
          'liveActivities': [
            {
              'botId': 'b1',
              'botName': '战马',
              'status': 'running',
              'label': '编码中',
            },
          ],
        }),
        200,
        headers: {'content-type': 'application/json'},
      );
    });
    addTearDown(client.close);
    final data = DesktopData(
      _config,
      api: GatewayApi(environment: _TestEnvironment(client)),
    );

    final snapshot = await data.botGroupHistoryRich('g1');
    expect(snapshot.messages, hasLength(1));
    final msg = snapshot.messages.first.botGroupMessage;
    expect(msg?.askUser, isTrue);
    expect(msg?.askUserOptions, ['方案A', '方案B']);
    expect(msg?.usage?.totalTokens, 150);
    expect(snapshot.liveActivities, hasLength(1));
    expect(data.botGroupFeedCache.get('g1')?.latestSeq, 2);

    // 验证 LRU 10 群上限与 160 条上限
    final cache = BotGroupFeedCache();
    for (var g = 0; g < 12; g++) {
      cache.putTimeline(
        BotGroupTimelineResponse(
          group: BotGroupModel(id: 'grp-$g', name: 'G$g'),
          messages: [
            for (var s = 1; s <= 170; s++)
              BotGroupMessageModel(
                seq: s,
                id: 'm-$g-$s',
                groupId: 'grp-$g',
                senderType: 'user',
                senderName: 'U',
                kind: 'chat',
                content: 'msg $s',
              ),
          ],
          latestSeq: 170,
          hasMore: false,
        ),
      );
    }
    expect(cache.length, BotGroupFeedCache.maxGroups);
    expect(cache.get('grp-0'), isNull);
    final latestEntry = cache.get('grp-11');
    expect(latestEntry?.messages, hasLength(BotGroupFeedCache.maxMessagesPerGroup));
    expect(latestEntry?.messages.first.seq, 11);
    expect(cache.hasSeqGap('grp-11', 175), isTrue);
    expect(cache.hasSeqGap('grp-11', 171), isFalse);
  });
}

final class _TestEnvironment extends GatewayApiEnvironment {
  _TestEnvironment(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}
