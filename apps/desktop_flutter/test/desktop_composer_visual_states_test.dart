import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_feed.dart';
import 'package:rcodex_desktop/views/desktop_composer.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  for (final brightness in Brightness.values) {
    for (final sessionControls in [true, false]) {
      testWidgets('${sessionControls ? '单聊' : '智能体'}附件前景色及打断发送切换 $brightness', (
        tester,
      ) async {
        var interrupts = 0;
        await tester.pumpWidget(
          MaterialApp(
            theme: rcodexDesktopTheme(brightness),
            home: Scaffold(
              body: DesktopComposer(
                running: true,
                showSessionControls: sessionControls,
                onSend: (_, _) async => fail('不应走普通发送'),
                onInterruptAndSend: (text, _) async {
                  expect(text, '新任务');
                  interrupts++;
                },
              ),
            ),
          ),
        );
        final tokens = RcodexDesktopTokens.of(
          tester.element(find.byType(DesktopComposer)),
        );
        Finder glyph(DesktopGlyph value) => find.byWidgetPredicate(
          (widget) => widget is DesktopIcon && widget.glyph == value,
        );
        final clip = glyph(DesktopGlyph.paperclip);
        expect(tester.widget<DesktopIcon>(clip).color, tokens.textMuted);
        expect(tester.getSize(clip), const Size.square(12));
        expect(
          tester.getSize(
            find.ancestor(of: clip, matching: find.byType(InkWell)).first,
          ),
          const Size.square(24),
        );
        expect(
          tester.getSize(glyph(DesktopGlyph.square)),
          const Size.square(16),
        );
        await tester.enterText(
          find.byKey(const ValueKey('message-input')),
          '新任务',
        );
        await tester.pumpAndSettle();
        final button = find.byKey(const ValueKey('interrupt-send-button'));
        final square = glyph(DesktopGlyph.squareFilled);
        expect(tester.getSize(square), const Size.square(12));
        expect(glyph(DesktopGlyph.square), findsNothing);
        await tester.tap(button);
        await tester.pumpAndSettle();
        expect(interrupts, 1);
        expect(square, findsNothing);
        expect(glyph(DesktopGlyph.square), findsOneWidget);
      });
    }
  }

  testWidgets('群消息模型标识跟随整行悬停，移出后恢复折叠透明度', (tester) async {
    final scroll = ScrollController();
    addTearDown(scroll.dispose);
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.dark),
        home: Scaffold(
          body: DesktopBotGroupFeed(
            scrollController: scroll,
            group: const BotGroupModel(
              id: 'g',
              name: '测试',
              workspacePath: '/test',
            ),
            messages: [
              BotGroupMessageModel.fromJson({
                'id': 'm',
                'seq': 1,
                'groupId': 'g',
                'senderType': 'bot',
                'senderName': '研发助手',
                'senderModel': 'gpt-6.3-astra',
                'createdAt': '2026-12-15T09:17:00',
                'content': '完成',
              }),
            ],
            pendingMessages: const [],
            liveActivities: const [],
            endpoint: const AuthConfig(
              baseUrl: 'http://localhost',
              username: 'qa',
              token: 'test',
            ),
            processExpanded: false,
            hasMoreOlder: false,
            loadingOlder: false,
            showJumpToLatest: false,
            spotlightSeq: null,
            seqKeys: {},
            onLoadOlder: () {},
            onJumpToLatest: () {},
            onJumpToSeq: (_) {},
            onOpenSessionsForBot: (_) {},
            onSendDecision: (_) async => true,
            onPrefillInput: (_) {},
            onRetryPending: (_) {},
            onEditPending: (_) {},
            onRemovePending: (_) {},
            onRememberMessage: (_) {},
            onOpenFileLink: (_, _) {},
            onOpenHtmlPreview: (_, _) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final brand = find.byType(DesktopModelBrandIcon);
    final tokens = RcodexDesktopTokens.of(tester.element(brand));
    expect(
      tester.widget<Text>(find.text('gpt-6.3-astra')).style?.color,
      tokens.textMuted.withValues(alpha: 0.85),
    );
    expect(
      tester.widget<Text>(find.text('09:17')).style?.color,
      tokens.textMuted.withValues(alpha: 0.70),
    );
    expect(find.byTooltip('复制全文'), findsOneWidget);
    double opacity() => tester
        .widget<Opacity>(
          find.ancestor(of: brand, matching: find.byType(Opacity)).first,
        )
        .opacity;
    expect(tester.getSize(brand), const Size.square(12));
    expect(opacity(), .75);
    final pointer = await tester.createGesture(kind: PointerDeviceKind.mouse);
    await pointer.addPointer(location: const Offset(1, 1));
    await pointer.moveTo(tester.getCenter(find.text('研发助手')));
    await tester.pumpAndSettle();
    expect(opacity(), 1);
    await pointer.removePointer();
    await tester.pumpAndSettle();
    expect(opacity(), .75);
  });
}
