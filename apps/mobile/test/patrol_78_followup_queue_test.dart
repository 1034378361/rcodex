import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/gateway_event.dart';
import 'package:rcodex_protocol/models/remote_session.dart';
import 'package:rcodex_protocol/models/session_followup_queue.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/session_followup_queue_bar.dart';

final class _TestGatewayEnv extends GatewayApiEnvironment {
  _TestGatewayEnv(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}

void main() {
  const config = AuthConfig(
    baseUrl: 'http://127.0.0.1:8787',
    token: 'tok-test',
    username: 'alice',
  );

  group('PATROL-78 Protocol + Mobile 排队追问', () {
    test('RemoteSessionModel 解析 midTurnInputMode，steerWithReceipt 与 cancelQueuedSessionInput 协议对齐', () async {
      String? lastMethod;
      String? lastPath;
      Map<String, dynamic>? lastBody;
      final api = GatewayApi(
        environment: _TestGatewayEnv(
          MockClient((req) async {
            lastMethod = req.method;
            lastPath = req.url.path;
            if (req.body.isNotEmpty) {
              lastBody = jsonDecode(req.body) as Map<String, dynamic>;
            }
            if (req.method == 'POST' && req.url.path == '/sessions/s1/steer') {
              return http.Response.bytes(
                utf8.encode(
                  jsonEncode({
                    'session': {
                      'id': 's1',
                      'provider': 'agy',
                      'midTurnInputMode': 'queue_default',
                      'title': 't',
                      'workspacePath': '/tmp',
                      'status': 'running',
                      'command': '',
                      'args': const [],
                      'prompt': 'p',
                      'createdAt': '',
                      'lastUpdatedAt': '',
                    },
                    'queuedInput': {
                      'queueId': 'q-101',
                      'position': 1,
                      'createdAt': '2026-12-26T12:00:00Z',
                    },
                  }),
                ),
                200,
                headers: const {'content-type': 'application/json; charset=utf-8'},
              );
            }
            if (req.method == 'DELETE' &&
                req.url.path == '/sessions/s1/queued-inputs/q-101') {
              return http.Response.bytes(
                utf8.encode(jsonEncode({'cancelled': true, 'queue': const []})),
                200,
                headers: const {'content-type': 'application/json; charset=utf-8'},
              );
            }
            return http.Response('not found', 404);
          }),
        ),
      );

      final res = await api.steerSessionWithReceipt(
        config,
        sessionId: 's1',
        prompt: '跑完顺便补单测',
        deliveryMode: 'followUp',
      );
      expect(lastMethod, 'POST');
      expect(lastPath, '/sessions/s1/steer');
      expect(lastBody?['deliveryMode'], 'followUp');
      expect(res.session.isQueueDefaultMidTurn, isTrue);
      expect(res.queuedInput?.queueId, 'q-101');
      expect(res.queuedInput?.promptPreview, '跑完顺便补单测');

      final cancelled = await api.cancelQueuedSessionInput(
        config,
        sessionId: 's1',
        queueId: 'q-101',
      );
      expect(lastMethod, 'DELETE');
      expect(lastPath, '/sessions/s1/queued-inputs/q-101');
      expect(cancelled.cancelled, isTrue);
      expect(cancelled.queue, isEmpty);
    });

    test('回归 P0：sendQueuedSessionInputNow 原子走 POST /send-now，不调 DELETE 或 /steer', () async {
      final calls = <String>[];
      final api = GatewayApi(
        environment: _TestGatewayEnv(
          MockClient((req) async {
            calls.add('${req.method} ${req.url.path}');
            if (req.method == 'POST' &&
                req.url.path == '/sessions/s1/queued-inputs/q-201/send-now') {
              return http.Response.bytes(
                utf8.encode(
                  jsonEncode({
                    'session': {
                      'id': 's1',
                      'provider': 'agy',
                      'midTurnInputMode': 'queue_default',
                      'title': 't',
                      'workspacePath': '/tmp',
                      'status': 'running',
                      'command': '',
                      'args': const [],
                      'prompt': 'full original prompt',
                      'createdAt': '',
                      'lastUpdatedAt': '',
                    },
                    'queue': [
                      {
                        'queueId': 'q-202',
                        'promptPreview': '第二条',
                        'attachmentCount': 2,
                        'createdAt': '2026-12-26T12:01:00Z',
                      },
                    ],
                  }),
                ),
                200,
                headers: const {'content-type': 'application/json; charset=utf-8'},
              );
            }
            return http.Response('err', 500);
          }),
        ),
      );

      final result = await api.sendQueuedSessionInputNow(
        config,
        sessionId: 's1',
        queueId: 'q-201',
      );
      expect(calls, ['POST /sessions/s1/queued-inputs/q-201/send-now']);
      expect(result.session.status, 'running');
      expect(result.queue.single.queueId, 'q-202');
      expect(result.queue.single.attachmentCount, 2);
    });

    test('SessionFollowUpQueueSnapshot.fromEvent 解析并按 sessionId 区分', () {
      final event = GatewayEvent(
        sessionId: 's1',
        type: 'session-followup-queue',
        timestamp: '2026-12-26T12:00:00Z',
        payload: {
          'sessionId': 's1',
          'reason': 'paused_on_error',
          'items': [
            {
              'queueId': 'q1',
              'promptPreview': '检查日志',
              'attachmentCount': 0,
              'createdAt': '2026-12-26T12:00:00Z',
            },
          ],
        },
      );
      final snap = SessionFollowUpQueueSnapshot.fromEvent(event);
      expect(snap, isNotNull);
      expect(snap!.sessionId, 's1');
      expect(snap.isPausedOnError, isTrue);
      expect(snap.items.single.queueId, 'q1');

      final session = RemoteSessionModel.fromJson({
        'id': 's1',
        'provider': 'agy',
        'midTurnInputMode': 'queue_default',
        'title': 't',
        'workspacePath': '/tmp',
        'status': 'running',
        'command': '',
        'args': const [],
        'prompt': '',
        'createdAt': '',
        'lastUpdatedAt': '',
      });
      expect(session.isQueueDefaultMidTurn, isTrue);
    });

    for (final dark in [false, true]) {
      testWidgets('SessionFollowUpQueueBar 排队取消、二次确认打断与报错暂停态 dark=$dark', (
        tester,
      ) async {
        String? cancelledId;
        QueuedInputSummary? interruptedItem;
        var cleared = false;

        final runningSnapshot = const SessionFollowUpQueueSnapshot(
          sessionId: 's1',
          reason: 'enqueued',
          items: [
            QueuedInputSummary(queueId: 'q1', promptPreview: '补齐回归单测'),
          ],
        );

        await tester.pumpWidget(
          MaterialApp(
            theme: dark
                ? AppThemeFactory.warmCharcoal()
                : AppThemeFactory.warmPaper(),
            home: Scaffold(
              body: SessionFollowUpQueueBar(
                snapshot: runningSnapshot,
                busy: false,
                onCancelItem: (id) async => cancelledId = id,
                onInterruptAndSend: (item) async => interruptedItem = item,
                onClearAll: () async => cleared = true,
              ),
            ),
          ),
        );
        expect(find.text('运行中 · 本轮结束后自动发送'), findsOneWidget);
        expect(find.text('补齐回归单测'), findsOneWidget);

        // 点击「立即打断」弹出二次确认，点「继续等待」不触发打断
        await tester.tap(find.byKey(const ValueKey('session-queue-interrupt-btn')));
        await tester.pumpAndSettle();
        expect(find.text('中断当前任务？'), findsOneWidget);
        await tester.tap(find.text('继续等待'));
        await tester.pumpAndSettle();
        expect(interruptedItem, isNull);

        // 再次点击并确认「中断并发送」
        await tester.tap(find.byKey(const ValueKey('session-queue-interrupt-btn')));
        await tester.pumpAndSettle();
        await tester.tap(find.text('中断并发送'));
        await tester.pumpAndSettle();
        expect(interruptedItem?.queueId, 'q1');

        // 取消单条排队
        await tester.tap(find.byKey(const ValueKey('session-queue-cancel-q1')));
        await tester.pumpAndSettle();
        expect(cancelledId, 'q1');

        // paused_on_error 暂停态展示「立即发送」与「清空」
        final pausedSnapshot = const SessionFollowUpQueueSnapshot(
          sessionId: 's1',
          reason: 'paused_on_error',
          items: [
            QueuedInputSummary(queueId: 'q1', promptPreview: '第一条'),
            QueuedInputSummary(queueId: 'q2', promptPreview: '第二条'),
          ],
        );
        await tester.pumpWidget(
          MaterialApp(
            theme: dark
                ? AppThemeFactory.warmCharcoal()
                : AppThemeFactory.warmPaper(),
            home: Scaffold(
              body: SessionFollowUpQueueBar(
                snapshot: pausedSnapshot,
                busy: false,
                onCancelItem: (_) async {},
                onInterruptAndSend: (_) async {},
                onClearAll: () async => cleared = true,
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.text('上一轮未完成，待发消息已暂停'), findsOneWidget);
        await tester.tap(find.byKey(const ValueKey('session-queue-clear-btn')));
        await tester.pumpAndSettle();
        expect(cleared, isTrue);
      });
    }
  });
}
