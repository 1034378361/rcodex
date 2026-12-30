import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_protocol/models/message_quote_ref.dart';
import 'package:rcodex_protocol/models/session_followup_queue.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/message_quote_widgets.dart';
import 'package:remote_vibecoding_mobile/widgets/session_followup_queue_bar.dart';

void main() {
  group('PATROL-60 MessageQuoteRef 契约与归一化', () {
    test('normalizeExcerpt 拍平换行、硬截断 240 字并兜底图片/文件占位', () {
      expect(
        MessageQuoteRef.normalizeExcerpt('第一行\n  第二行\t第三行'),
        '第一行 第二行 第三行',
      );
      final longText = '甲' * 300;
      final truncated = MessageQuoteRef.normalizeExcerpt(longText);
      expect(truncated.length, 240);
      expect(truncated.endsWith('…'), isTrue);

      expect(
        MessageQuoteRef.normalizeExcerpt('   ', hasImageAttachment: true),
        '[图片]',
      );
      expect(
        MessageQuoteRef.normalizeExcerpt('', firstAttachmentName: 'spec.pdf'),
        '[文件] spec.pdf',
      );
      expect(MessageQuoteRef.normalizeExcerpt('   '), '[消息]');
    });

    test('BotGroupMessageModel 与 TaskBotChatMessage 正确反序列化 quote', () {
      final groupMsg = BotGroupMessageModel.fromJson({
        'seq': 18,
        'id': 'bg-18',
        'kind': 'chat',
        'senderType': 'user',
        'senderName': '水牛',
        'content': '同意这个方案',
        'meta': {
          'quote': {
            'messageId': 'bg-12',
            'seq': 12,
            'senderRole': 'bot',
            'senderName': '架构师',
            'excerpt': '建议采用轻量化方案',
          },
        },
      });
      expect(groupMsg.quote, isNotNull);
      expect(groupMsg.quote!.seq, 12);
      expect(groupMsg.quote!.senderName, '架构师');
      expect(groupMsg.quote!.excerpt, '建议采用轻量化方案');

      final botMsg = TaskBotChatMessage.fromJson({
        'id': 'tb-2',
        'role': 'user',
        'content': '按这个继续',
        'quote': {
          'messageId': 'tb-1',
          'senderRole': 'bot',
          'senderName': '研发助手',
          'excerpt': '已完成第一阶段',
        },
      });
      expect(botMsg.quote, isNotNull);
      expect(botMsg.quote!.messageId, 'tb-1');
      expect(botMsg.quote!.excerpt, '已完成第一阶段');
    });
  });

  group('PATROL-60 MessageQuoteDraftStore 三场景隔离', () {
    test('按 (targetKind, targetId) 严格隔离，切会话/智能体/协作群不串线', () {
      final store = MessageQuoteDraftStore();
      const qSession = MessageQuoteRef(
        messageId: 's-1',
        senderRole: 'assistant',
        senderName: '助手',
        excerpt: '会话摘要',
      );
      const qBot = MessageQuoteRef(
        messageId: 'b-1',
        senderRole: 'bot',
        senderName: 'PM',
        excerpt: '单聊摘要',
      );
      const qGroup = MessageQuoteRef(
        messageId: 'g-9',
        seq: 9,
        senderRole: 'bot',
        senderName: 'QA',
        excerpt: '群聊摘要',
      );

      store.set('session', 'id-1', qSession);
      store.set('taskbot', 'id-1', qBot);
      store.set('botgroup', 'id-1', qGroup);

      expect(store.get('session', 'id-1')?.messageId, 's-1');
      expect(store.get('taskbot', 'id-1')?.messageId, 'b-1');
      expect(store.get('botgroup', 'id-1')?.seq, 9);

      store.clear('session', 'id-1');
      expect(store.get('session', 'id-1'), isNull);
      expect(store.get('taskbot', 'id-1')?.messageId, 'b-1');
      expect(store.get('botgroup', 'id-1')?.seq, 9);
    });
  });

  group('PATROL-60 Widget 渲染与 PATROL-78 排队条共存', () {
    testWidgets('MessageQuoteDraftBar 与 SessionFollowUpQueueBar 分层共存并支持取消', (
      tester,
    ) async {
      var cancelled = false;
      const quote = MessageQuoteRef(
        messageId: 'm-10',
        senderRole: 'assistant',
        senderName: '助手',
        excerpt: '这是被引用的关键结论',
      );
      const queue = SessionFollowUpQueueSnapshot(
        sessionId: 'sess-1',
        items: [
          QueuedInputSummary(
            queueId: 'q-1',
            promptPreview: '排队的追问消息',
            attachmentCount: 0,
            createdAt: '2026-12-26T10:00:00Z',
          ),
        ],
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                SessionFollowUpQueueBar(
                  snapshot: queue,
                  busy: false,
                  onCancelItem: (_) async {},
                  onInterruptAndSend: (_) async {},
                  onClearAll: () async {},
                ),
                MessageQuoteDraftBar(
                  quote: quote,
                  onCancel: () => cancelled = true,
                ),
              ],
            ),
          ),
        ),
      );

      expect(find.textContaining('排队的追问消息'), findsOneWidget);
      expect(find.textContaining('这是被引用的关键结论'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('message-quote-draft-cancel')));
      await tester.pump();
      expect(cancelled, isTrue);
    });

    testWidgets('MessageQuoteBubbleBlock 渲染并响应点击回跳', (tester) async {
      var tapped = false;
      const quote = MessageQuoteRef(
        messageId: 'm-2',
        seq: 2,
        senderRole: 'user',
        senderName: '水牛',
        excerpt: '请帮我核对这一段',
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmCharcoal(),
          home: Scaffold(
            body: MessageQuoteBubbleBlock(
              quote: quote,
              onSolidBubble: true,
              onTap: () => tapped = true,
            ),
          ),
        ),
      );

      expect(find.textContaining('水牛'), findsOneWidget);
      expect(find.text('请帮我核对这一段'), findsOneWidget);

      // 未显式传入 onBubbleColor 时必须使用 textPrimary/textSecondary，严禁回退到暗色近黑 onDarkAction。
      final darkTokens = AppThemeFactory.warmCharcoal()
          .extension<AppThemeTokens>()!;
      final quoteBody = tester.widget<Text>(find.text('请帮我核对这一段'));
      expect(quoteBody.style?.color, darkTokens.textSecondary);
      final quoteSender = tester.widget<Text>(find.textContaining('水牛'));
      expect(quoteSender.style?.color, darkTokens.textPrimary);

      await tester.tap(find.byType(MessageQuoteBubbleBlock));
      await tester.pump();
      expect(tapped, isTrue);

      // 已删除原消息优雅降级不崩溃
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: const Scaffold(
            body: MessageQuoteBubbleBlock(
              quote: quote,
              onSolidBubble: false,
              deleted: true,
            ),
          ),
        ),
      );
      expect(find.textContaining('已删除'), findsOneWidget);
    });
  });
}
