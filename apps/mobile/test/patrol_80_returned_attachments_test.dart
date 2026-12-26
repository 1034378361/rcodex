import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_protocol/models/session_returned_attachment.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/services/session_mapper/session_lifecycle_handler.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/session_returned_attachments_card.dart';

void main() {
  group('PATROL-80 SessionReturnedAttachment 契约与安全校验', () {
    test('拦截路径穿越、绝对路径、反斜杠与盘符，支持去重与 12 条上限', () {
      expect(
        SessionReturnedAttachment.sanitizeRelativePath('outputs/demo.pptx'),
        'outputs/demo.pptx',
      );
      expect(
        SessionReturnedAttachment.sanitizeRelativePath('../etc/passwd'),
        isNull,
      );
      expect(
        SessionReturnedAttachment.sanitizeRelativePath('/etc/passwd'),
        isNull,
      );
      expect(
        SessionReturnedAttachment.sanitizeRelativePath(r'C:\Windows\win.ini'),
        isNull,
      );
      expect(
        SessionReturnedAttachment.sanitizeRelativePath('a/../../b'),
        isNull,
      );

      final raw = [
        {
          'id': 'bad',
          'name': 'secret',
          'relativePath': '../secret.txt',
          'scope': 'workspace',
          'mimeType': 'text/plain',
          'sizeBytes': 12,
          'kind': 'file',
          'previewable': false,
        },
        for (var i = 0; i < 15; i++)
          {
            'id': 'f-$i',
            'name': 'doc-$i.pdf',
            'relativePath': 'outputs/doc-$i.pdf',
            'scope': 'taskbot_output',
            'mimeType': 'application/pdf',
            'sizeBytes': 2048,
            'kind': 'document',
            'previewable': true,
          },
      ];
      final parsed = SessionReturnedAttachment.parseList(raw);
      expect(parsed.length, 12);
      expect(parsed.first.name, 'doc-0.pdf');
    });

    test('session-returned-attachments 生命周期事件正确挂载到助手消息，老格式兼容', () {
      final map = <String, ChatMessageModel>{};
      final ordered = <ChatMessageModel>[
        const ChatMessageModel(
          id: 'a-1',
          type: 'assistant',
          text: '已完成报告生成',
          timestamp: '2026-12-26T15:00:00Z',
          isComplete: true,
          turnId: 'turn-1',
        ),
      ];
      map['a-1'] = ordered.first;

      handleSessionLifecycle(
        GatewayEvent.fromJson({
          'type': 'session-returned-attachments',
          'timestamp': '2026-12-26T15:00:01Z',
          'payload': {
            'sessionId': 's-1',
            'turnId': 'turn-1',
            'truncatedCount': 1,
            'attachments': [
              {
                'id': 'att-1',
                'name': 'deck.pptx',
                'relativePath': 'outputs/deck.pptx',
                'scope': 'taskbot_output',
                'mimeType': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                'sizeBytes': 102400,
                'kind': 'presentation',
                'previewable': true,
              },
            ],
          },
        }),
        map,
        ordered,
      );

      expect(ordered.length, 1);
      expect(ordered.first.returnedAttachments.length, 1);
      expect(ordered.first.returnedAttachments.first.name, 'deck.pptx');
      expect(ordered.first.returnedAttachmentsTruncatedCount, 1);

      // TaskBotChatMessage 兼容老格式（无 returnedAttachments 字段）与新格式
      final legacyBotMsg = TaskBotChatMessage.fromJson({
        'id': 'tb-old',
        'role': 'assistant',
        'content': '老消息',
      });
      expect(legacyBotMsg.returnedAttachments, isEmpty);
    });
  });

  group('PATROL-80 SessionReturnedAttachmentsCard UI 渲染与折叠', () {
    SessionReturnedAttachment makeAtt(int i) => SessionReturnedAttachment(
          id: 'id-$i',
          name: 'report-$i.md',
          relativePath: 'outputs/report-$i.md',
          scope: 'taskbot_output',
          mimeType: 'text/markdown',
          sizeBytes: 2048,
          kind: 'document',
          previewable: true,
        );

    testWidgets('无附件零占位；<=3 直接展平并响应鉴权预览/下载回调', (tester) async {
      SessionReturnedAttachment? previewed;
      SessionReturnedAttachment? downloaded;

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: const Scaffold(
            body: SessionReturnedAttachmentsCard(attachments: []),
          ),
        ),
      );
      expect(find.byType(InkWell), findsNothing);

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: SessionReturnedAttachmentsCard(
              attachments: [makeAtt(1), makeAtt(2)],
              onPreview: (a) => previewed = a,
              onDownload: (a) => downloaded = a,
            ),
          ),
        ),
      );

      expect(find.byKey(const ValueKey('returned-attachments-collapse-chip')), findsNothing);
      expect(find.text('report-1.md'), findsOneWidget);
      expect(find.text('report-2.md'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('returned-attachment-tile-id-1')));
      await tester.pump();
      expect(previewed?.id, 'id-1');

      await tester.tap(find.byKey(const ValueKey('returned-attachment-download-id-2')));
      await tester.pump();
      expect(downloaded?.id, 'id-2');
    });

    testWidgets('>3 个文件默认折叠为聚合芯片，点击可展开全部', (tester) async {
      final fourFiles = [makeAtt(1), makeAtt(2), makeAtt(3), makeAtt(4)];
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmCharcoal(),
          home: Scaffold(
            body: SessionReturnedAttachmentsCard(
              attachments: fourFiles,
              truncatedCount: 2,
            ),
          ),
        ),
      );

      expect(find.text('本轮产出 6 个文件'), findsOneWidget);
      expect(find.text('report-1.md'), findsNothing);

      await tester.tap(find.byKey(const ValueKey('returned-attachments-collapse-chip')));
      await tester.pump();
      expect(find.text('report-1.md'), findsOneWidget);
      expect(find.text('report-4.md'), findsOneWidget);
    });
  });
}
