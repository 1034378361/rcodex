// ignore_for_file: depend_on_referenced_packages

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/views/launcher/unified_launcher_model.dart';
import 'package:rcodex_desktop/views/sessions/session_cold_start_guide.dart';
import 'package:rcodex_desktop/views/sessions/session_followup_queue_bar.dart';
import 'package:rcodex_desktop/views/sessions/session_followup_queue_model.dart';
import 'package:rcodex_desktop/views/shared/composer_url_parser.dart';
import 'package:rcodex_desktop/views/shared/composer_url_strip.dart';
import 'package:rcodex_desktop/views/shared/message_quote_widgets.dart';
import 'package:rcodex_desktop/views/shared/message_reedit_controller.dart';
import 'package:rcodex_protocol/models/message_quote_ref.dart';
import 'package:rcodex_protocol/models/session_followup_queue.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

Widget _wrap(Widget child, {bool disableAnimations = false}) {
  final tokens = const RcodexDesktopTokens(brightness: Brightness.dark);
  return MediaQuery(
    data: MediaQueryData(disableAnimations: disableAnimations),
    child: MaterialApp(
      theme: ThemeData(brightness: Brightness.dark, extensions: [tokens]),
      home: Scaffold(body: Center(child: child)),
    ),
  );
}

void main() {
  group('composer_url_parser', () {
    test('仅放行 http/https 且非空主机名，彻底拦截危险协议', () {
      const text = '''
安全: https://example.com/docs/a(b))。
重复: https://example.com/docs/a(b)
HTTP: http://localhost:3000/api?x=1，
拦截1: file:///etc/passwd
拦截2: javascript:alert(1)
拦截3: data:text/html,<script>alert(1)</script>
拦截4: smb://10.0.0.1/share
拦截5: https:///missing-host
''';
      final urls = extractComposerUrls(text);
      expect(urls, [
        'https://example.com/docs/a(b)',
        'http://localhost:3000/api?x=1',
      ]);
      expect(parseSafeExternalWebUrl('file:///etc/passwd'), isNull);
      expect(parseSafeExternalWebUrl('javascript:alert(1)'), isNull);
      expect(parseSafeExternalWebUrl('data:text/html,hi'), isNull);
      expect(formatComposerUrlLabel('https://example.com:443/path/to'), 'example.com/path/to');
      expect(formatComposerUrlLabel('http://localhost:3000/api'), 'localhost:3000/api');
    });

    test('扫描预算硬截断 8000 字符且最多提取 5 条去重链接', () {
      final padding = 'a' * (kMaxComposerUrlScanChars + 20);
      final lateUrl = 'https://too-late.example.com/hidden';
      expect(extractComposerUrls('$padding $lateUrl'), isEmpty);

      final many = [
        for (var i = 0; i < 8; i++) 'https://s$i.example.com/p',
      ].join(' ');
      final extracted = extractComposerUrls(many);
      expect(extracted.length, 5);
      expect(extracted.first, 'https://s0.example.com/p');
      expect(extracted.last, 'https://s4.example.com/p');
    });
  });

  group('SessionFollowUpQueueController', () {
    QueuedInputSummary item(String id, String preview, {String? clientId}) =>
        QueuedInputSummary(
          queueId: id,
          promptPreview: preview,
          clientUserMessageId: clientId,
        );

    test('游标去重防回滚、会话隔离、上限 10 条与防重入锁', () {
      final controller = SessionFollowUpQueueController();

      // seq=5 先到达
      expect(
        controller.applySnapshot(
          SessionFollowUpQueueSnapshot(
            sessionId: 's1',
            items: [item('q1', 'first')],
          ),
          eventSeq: 5,
        ),
        isTrue,
      );
      // 历史旧快照 seq=4 被丢弃，不会回滚 s1 队列
      expect(
        controller.applySnapshot(
          SessionFollowUpQueueSnapshot(
            sessionId: 's1',
            items: [item('q0', 'stale')],
          ),
          eventSeq: 4,
        ),
        isFalse,
      );
      expect(controller.stateFor('s1').items.map((e) => e.queueId), ['q1']);

      // 会话 s2 严格隔离
      expect(controller.stateFor('s2').isEmpty, isTrue);

      // 相同指纹重复投递被忽略
      expect(
        controller.applySnapshot(
          SessionFollowUpQueueSnapshot(
            sessionId: 's1',
            items: [item('q1', 'first')],
          ),
        ),
        isFalse,
      );

      // 防重入锁
      expect(controller.tryLock('s1', 'q1'), isTrue);
      expect(controller.tryLock('s1', 'q1'), isFalse);
      expect(controller.stateFor('s1').isBusy, isTrue);
      controller.releaseLock('s1', 'q1');
      expect(controller.stateFor('s1').isBusy, isFalse);

      // 乐观追加上限 10 条与 clientUserMessageId 去重
      for (var i = 0; i < 12; i++) {
        controller.appendOptimistic('s2', item('item-$i', 'msg $i', clientId: 'c-$i'));
      }
      controller.appendOptimistic('s2', item('dup-id', 'msg dup', clientId: 'c-11'));
      final s2Items = controller.stateFor('s2').items;
      expect(s2Items.length, kMaxSessionFollowUpQueueItems);
      expect(s2Items.last.queueId, 'dup-id');

      // replaceFromReceipt 后重放同样指纹不会覆盖
      controller.replaceFromReceipt('s1', const []);
      expect(
        controller.applySnapshot(
          const SessionFollowUpQueueSnapshot(sessionId: 's1', items: []),
        ),
        isFalse,
      );
    });

    test('clientUserMessageId 唯一且符合前缀规范', () {
      final a = generateClientUserMessageId();
      final b = generateClientUserMessageId();
      expect(a, startsWith('cli-'));
      expect(a, isNot(equals(b)));
    });
  });

  group('MessageReeditController', () {
    test('非空异稿必先确认；取消不覆盖；中止失败保留原草稿', () async {
      final ctrl = MessageReeditController();
      String? applied;

      final cancelled = await ctrl.beginReedit(
        messageId: 'm1',
        targetText: 'new text',
        currentDraft: 'unsaved draft',
        running: false,
        onConfirmReplace: (_) async => false,
        onApplyText: (v) => applied = v,
      );
      expect(cancelled, MessageReeditOutcome.cancelledByUser);
      expect(applied, isNull);
      expect(ctrl.isActive, isFalse);

      final stopFail = await ctrl.beginReedit(
        messageId: 'm1',
        targetText: 'new text',
        currentDraft: 'unsaved draft',
        running: true,
        onConfirmReplace: (_) async => true,
        onStop: () async => throw Exception('stop failed'),
        onApplyText: (v) => applied = v,
      );
      expect(stopFail, MessageReeditOutcome.stopFailed);
      expect(applied, isNull);
      expect(ctrl.errorMessage, isNotNull);
      expect(ctrl.isActive, isFalse);

      // 仅错误态点击「× 取消」或按 Esc 时，只清错误提示，严禁误清空保留草稿
      var clearedDraft = false;
      ctrl.cancel(onClearText: () => clearedDraft = true);
      expect(ctrl.errorMessage, isNull);
      expect(clearedDraft, isFalse);
    });

    test('运行态异步中止晚到且 revision 已变化时丢弃旧覆盖', () async {
      final ctrl = MessageReeditController();
      final stopCompleter = Completer<void>();
      String? applied;

      final future = ctrl.beginReedit(
        messageId: 'm1',
        targetText: 'old target',
        currentDraft: '',
        running: true,
        onConfirmReplace: (_) async => true,
        onStop: () => stopCompleter.future,
        onApplyText: (v) => applied = v,
      );
      expect(ctrl.busy, isTrue);

      // 模拟用户在中止期间切会话或键入新草稿
      ctrl.bumpRevision();
      stopCompleter.complete();
      final outcome = await future;
      expect(outcome, MessageReeditOutcome.discardedStaleRevision);
      expect(applied, isNull);
      expect(ctrl.busy, isFalse);

      // 正常空草稿直接应用 + 清空退出
      final ok = await ctrl.beginReedit(
        messageId: 'm2',
        targetText: 'hello',
        currentDraft: '',
        running: false,
        onConfirmReplace: (_) async => false,
        onApplyText: (v) => applied = v,
      );
      expect(ok, MessageReeditOutcome.applied);
      expect(applied, 'hello');
      expect(ctrl.isActive, isTrue);
      ctrl.clearIfDraftEmpty('');
      expect(ctrl.isActive, isFalse);
    });
  });

  group('Wave 2 Round 3 Widgets', () {
    testWidgets('SessionFollowUpQueueBar 暂停态用 warning.foreground 并支持展开与减动效', (tester) async {
      const tokens = RcodexDesktopTokens(brightness: Brightness.dark);
      await tester.pumpWidget(
        _wrap(
          SessionFollowUpQueueBar(
            items: const [
              QueuedInputSummary(queueId: 'q1', promptPreview: '追问一'),
              QueuedInputSummary(queueId: 'q2', promptPreview: '追问二'),
            ],
            pausedOnError: true,
            onSendNow: (_) async {},
            onCancelItem: (_) async {},
            onCancelAll: () async {},
          ),
          disableAnimations: true,
        ),
      );
      await tester.pumpAndSettle();

      final statusText = tester.widget<Text>(find.text('上一轮未完成，已暂停'));
      expect(statusText.style?.color, tokens.semantic(DesktopTone.warning).foreground);
      expect(find.text('立即发送'), findsOneWidget);
      expect(find.text('清空'), findsOneWidget);

      await tester.tap(find.text('上一轮未完成，已暂停'));
      await tester.pumpAndSettle();
      expect(find.text('1.'), findsOneWidget);
      expect(find.text('2.'), findsOneWidget);
      expect(find.text('追问二'), findsOneWidget);
    });

    testWidgets('MessageQuoteDraftBar / BubbleBlock（含已删降级） / ComposerUrlStrip / ColdStartGuide 正常渲染', (tester) async {
      const quote = MessageQuoteRef(
        messageId: 'm1',
        seq: 12,
        senderRole: 'assistant',
        senderName: '助手',
        excerpt: '这是一段被引用的消息内容',
      );
      var tapped = false;
      await tester.pumpWidget(
        _wrap(
          Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              MessageQuoteDraftBar(quote: quote, onCancel: () {}),
              MessageQuoteBubbleBlock(
                quote: quote,
                variant: MessageQuoteBubbleVariant.surface,
                onTap: () => tapped = true,
              ),
              const MessageQuoteBubbleBlock(
                quote: quote,
                deleted: true,
              ),
              const ComposerUrlStrip(
                urls: [
                  'https://example.com/a',
                  'file:///blocked',
                ],
              ),
              SessionColdStartGuide.compact(onConfigureModels: () {}),
            ],
          ),
          disableAnimations: true,
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('#12'), findsOneWidget);
      expect(find.text('原消息已删除'), findsOneWidget);
      expect(find.text('example.com/a'), findsOneWidget);
      expect(find.textContaining('blocked'), findsNothing);
      expect(find.text('去配置模型'), findsOneWidget);

      await tester.tap(find.text('助手 #12'));
      expect(tapped, isTrue);
    });
  });

  group('LauncherDraftDebouncer', () {
    test('300ms 内合并多次输入，flush/dispose 立即落盘且 discard 取消待写', () async {
      final committed = <String>[];
      final debouncer = LauncherDraftDebouncer(
        delay: const Duration(milliseconds: 80),
        onCommit: (draft) => committed.add(draft.prompt),
      );

      debouncer.schedule(const LauncherDraft(prompt: 'a'));
      debouncer.schedule(const LauncherDraft(prompt: 'ab'));
      debouncer.schedule(const LauncherDraft(prompt: 'abc'));
      expect(committed, isEmpty);
      expect(debouncer.hasPending, isTrue);

      debouncer.flush();
      expect(committed, ['abc']);
      expect(debouncer.hasPending, isFalse);

      debouncer.schedule(const LauncherDraft(prompt: 'discard-me'));
      debouncer.discard();
      await Future<void>.delayed(const Duration(milliseconds: 110));
      expect(committed, ['abc']);

      debouncer.schedule(const LauncherDraft(prompt: 'final'));
      debouncer.dispose();
      expect(committed, ['abc', 'final']);

      // takePending 供 dispose/didUpdateWidget 延迟异步提交，取出后原定时器不再重复落盘
      debouncer.schedule(const LauncherDraft(prompt: 'deferred'));
      final taken = debouncer.takePending();
      expect(taken?.prompt, 'deferred');
      expect(debouncer.hasPending, isFalse);
      await Future<void>.delayed(const Duration(milliseconds: 110));
      expect(committed, ['abc', 'final']);
    });
  });
}
