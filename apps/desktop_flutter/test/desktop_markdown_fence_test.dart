import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_feed.dart';
import 'package:rcodex_desktop/views/desktop_media_preview.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

const endpoint = AuthConfig(
  baseUrl: 'http://127.0.0.1:1',
  username: 'qa',
  token: '',
);
void main() {
  Future<void> mount(WidgetTester tester, {required Widget child}) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: Scaffold(body: child),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, String text) async {
    final target = find.text(text).last;
    expect(target, findsOneWidget, reason: text);
    await tester.ensureVisible(target);
    await tester.pump(const Duration(milliseconds: 350));
    await tester.tap(target);
    for (var frame = 0; frame < 6; frame++) {
      await tester.pump(const Duration(milliseconds: 120));
    }
  }

  testWidgets('独立 Markdown 围栏代码块', (tester) async {
    await mount(
      tester,
      child: const DesktopRichMarkdown(
        content: '进展\n\n```dart\nprint(42);\n```',
      ),
    );
    expect(find.byType(DesktopCodeBlock), findsOneWidget);
    final block = tester.widget<DesktopCodeBlock>(
      find.byType(DesktopCodeBlock),
    );
    expect(block.language, 'dart');
    expect(block.code, 'print(42);');
    expect(tester.takeException(), isNull);
  });

  testWidgets('流式追加围栏、空代码块及连续代码块不重复渲染', (tester) async {
    for (final suffix in ['', '\n~~~']) {
      await mount(
        tester,
        child: DesktopRichMarkdown(
          content: '```\n```\n\n~~~dart\nprint(42);$suffix',
        ),
      );
      final blocks = tester.widgetList<DesktopCodeBlock>(
        find.byType(DesktopCodeBlock),
      );
      expect(blocks.map((block) => block.code), ['', 'print(42);']);
      expect(tester.takeException(), isNull);
    }
  });

  for (final code in [false, true]) {
    testWidgets('群聊过程徽标、会话目标、用户气泡，含代码块=$code', (tester) async {
      final controller = ScrollController();
      addTearDown(controller.dispose);
      String? opened;
      await mount(
        tester,
        child: DesktopBotGroupFeed(
          scrollController: controller,
          group: const BotGroupModel(id: 'g', name: 'QA'),
          messages: [
            BotGroupMessageModel(
              seq: 1,
              id: 'u',
              groupId: 'g',
              senderType: 'user',
              senderName: '用户',
              kind: 'chat',
              content: '气泡',
            ),
            BotGroupMessageModel(
              seq: 2,
              id: 'p',
              groupId: 'g',
              senderType: 'bot',
              senderName: '助手',
              senderBotId: 'qa',
              kind: 'bot_progress',
              content: code ? '进展\n\n```dart\nprint(42);\n```' : '进展',
            ),
          ],
          pendingMessages: const [],
          liveActivities: const [],
          endpoint: endpoint,
          processExpanded: true,
          hasMoreOlder: false,
          loadingOlder: false,
          showJumpToLatest: false,
          spotlightSeq: null,
          seqKeys: {},
          onLoadOlder: () {},
          onJumpToLatest: () {},
          onJumpToSeq: (_) {},
          onOpenSessionsForBot: (id) => opened = id,
          onSendDecision: (_) async => true,
          onPrefillInput: (_) {},
          onRetryPending: (_) {},
          onEditPending: (_) {},
          onRemovePending: (_) {},
          onRememberMessage: (_) {},
          onOpenFileLink: (_, _) {},
          onOpenHtmlPreview: (_, _) {},
        ),
      );
      expect(find.text('过程进展'), findsOneWidget);
      expect(tester.takeException(), isNull);
      expect(
        find.ancestor(
          of: find.byType(DesktopRichMarkdown),
          matching: find.byWidgetPredicate(
            (widget) =>
                widget is Container && widget.decoration is BoxDecoration,
          ),
        ),
        findsNothing,
      );
      expect(
        find.byType(DesktopCodeBlock),
        code ? findsOneWidget : findsNothing,
      );
      expect(
        find.ancestor(
          of: find.byType(DesktopMentionRichText),
          matching: find.byWidgetPredicate(
            (widget) =>
                widget is Container &&
                widget.decoration is BoxDecoration &&
                (widget.decoration as BoxDecoration).borderRadius ==
                    BorderRadius.circular(14),
          ),
        ),
        findsOneWidget,
      );
      await tap(tester, '查看会话');
      expect(opened, 'qa');
    });
  }
}
