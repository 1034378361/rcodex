import 'package:flutter/services.dart';
import 'package:remote_vibecoding_mobile/widgets/motion/agent_avatar_badge.dart';
import 'package:flutter/material.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/ui/botgroup_hit_targets.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/ui/botgroup_message_actions_sheet.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_outbound_models.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/ui/botgroup_feed.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/ui/botgroup_message_card.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';

ChatMessageEntry entry(
  int seq, {
  String type = 'bot',
  String id = 'a',
  String time = '2026-12-28T12:00:00',
  String model = 'm',
  String effort = 'high',
  String kind = 'chat',
  bool dispatch = false,
  bool quoted = false,
}) => ChatMessageEntry(
  BotGroupMessageModel.fromJson({
    'id': 'm$seq',
    'seq': seq,
    'senderType': type,
    'senderBotId': id,
    'senderName': '同名成员',
    'senderModel': model,
    'senderReasoningEffort': effort,
    'kind': kind,
    'content': '消息$seq',
    'createdAt': time,
    'meta': {
      if (quoted)
        'quote': {
          'messageId': 'm1',
          'seq': 1,
          'senderRole': 'bot',
          'excerpt': '原消息',
        },
      if (seq == 2) 'usage': {'totalTokens': 1234, 'tokensPerSecond': 49.7},
      if (type == 'user') 'steeredBotIds': ['长昵称测试成员一', '长昵称测试成员二', '成员三'],
      if (dispatch)
        'dispatchedFrom': {'sourceBotId': 'x', 'sourceThreadId': 'y'},
    },
  }),
);

void main() {
  testWidgets('复制写入全文并复位，引用保留消息标识', (tester) async {
    var fail = false;
    String? copied;
    String? quoted;
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') {
        if (fail) throw PlatformException(code: 'failed');
        copied = (call.arguments as Map)['text'] as String;
      }
      return null;
    });
    addTearDown(
      () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: BotGroupMessageCard(
            message: entry(1).message,
            onQuote: (ref) => quoted = ref.messageId,
          ),
        ),
      ),
    );
    final copy = tester.getRect(find.byIcon(Icons.copy_rounded));
    final quote = tester.getRect(find.byIcon(Icons.format_quote_rounded));
    expect(copy.left, 44.5);
    expect(quote.center.dx - copy.center.dx, 30);
    expect(copy.size, const Size.square(13));
    expect(quote.size, const Size.square(13));
    await tester.tap(find.byIcon(Icons.copy_rounded));
    await tester.pump();
    expect(copied, '消息1');
    expect(
      find.descendant(
        of: find.byKey(const ValueKey('botgroup-msg-copy-1')),
        matching: find.byIcon(Icons.check_rounded),
      ),
      findsOneWidget,
    );
    expect(
      tester.getRect(
        find.descendant(
          of: find.byKey(const ValueKey('botgroup-msg-copy-1')),
          matching: find.byIcon(Icons.check_rounded),
        ),
      ),
      copy,
    );
    await tester.pump(const Duration(milliseconds: 1400));
    expect(find.byIcon(Icons.copy_rounded), findsOneWidget);
    await tester.tap(find.byIcon(Icons.format_quote_rounded));
    expect(quoted, 'm1');
    fail = true;
    await tester.tap(find.byIcon(Icons.copy_rounded));
    await tester.pumpAndSettle();
    expect(find.text('复制失败，请重试'), findsOneWidget);
    expect(find.byIcon(Icons.copy_rounded), findsOneWidget);
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();
  });

  testWidgets('无元信息纯文件仅可引用，事件不显示操作', (tester) async {
    String? excerpt;
    final msg = BotGroupMessageModel.fromJson({
      'id': 'm9',
      'seq': 9,
      'senderType': 'user',
      'kind': 'chat',
      'content': '  ',
      'attachments': [
        {
          'id': 'att_1111222233334444',
          'originalName': 'report.pdf',
          'kind': 'file',
          'relativePath': 'attachments/report.pdf',
          'size': 2048,
          'mimeType': 'application/pdf',
        },
      ],
    });
    expect(hasMessageMenu(msg, null, canTransfer: true), isFalse);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Column(
            children: [
              BotGroupMessageCard(
                message: msg,
                onQuote: (ref) => excerpt = ref.excerpt,
              ),
              BotGroupMessageCard(
                message: entry(3, kind: 'stage_event').message,
                onQuote: (_) {},
                onLongPressMessage: () {},
              ),
            ],
          ),
        ),
      ),
    );
    expect(find.byIcon(Icons.copy_rounded), findsNothing);
    expect(find.byIcon(Icons.more_horiz_rounded), findsNothing);
    await tester.tap(find.byIcon(Icons.format_quote_rounded));
    expect(excerpt, contains('report.pdf'));
  });

  test('仅连续同人同模型五分钟内同日合并，事件与接手条断组', () {
    final first = entry(1);
    expect(
      continuesGroup(first, entry(2, time: '2026-12-28T12:05:00')),
      isTrue,
    );
    for (final other in <TimelineEntry>[
      entry(2, time: '2026-12-28T12:05:01'),
      entry(2, time: 'bad'),
      entry(2, id: 'b'),
      entry(2, model: 'other'),
      entry(2, effort: 'low'),
      entry(2, kind: 'stage_event'),
      entry(2, type: 'user'),
      const ClaimMessageEntry(
        userMessageSeq: 1,
        userCreatedAt: null,
        claim: BotGroupClaimItem(botId: 'a'),
        claimsCount: 1,
        isLatestUserTurn: true,
      ),
    ]) {
      expect(continuesGroup(first, other), isFalse);
    }
    expect(
      continuesGroup(
        entry(1, time: '2026-12-28T23:59:00'),
        entry(2, time: '2026-12-29T00:00:00'),
      ),
      isFalse,
    );
    final user = entry(1, type: 'user');
    expect(
      continuesGroup(user, entry(2, type: 'user', dispatch: true)),
      isFalse,
    );
    expect(
      continuesGroup(
        user,
        const PendingMessageEntry(
          PendingOutboundMessage(
            localId: 'p',
            content: '发送',
            mentions: [],
            createdAt: '2026-12-28T12:01:00',
          ),
        ),
      ),
      isTrue,
    );
  });
  testWidgets('连发引用首行优先响应跳转，不触发上一条菜单', (tester) async {
    int? jumped;
    var opens = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: MessageHitScope(
            child: ListView(
              reverse: true,
              children: [
                BotGroupMessageCard(
                  message: entry(2, quoted: true).message,
                  continuation: true,
                  onJumpToReply: (seq) {
                    jumped = seq;
                  },
                ),
                const SizedBox(height: 4),
                BotGroupMessageCard(
                  message: entry(1).message,
                  onLongPressMessage: () => opens++,
                ),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final point =
        tester.getTopLeft(
          find.byKey(const ValueKey('message-quote-block-m1')),
        ) +
        const Offset(10, 8);
    expect(
      tester
          .getRect(find.byKey(const ValueKey('botgroup-msg-copy-1')))
          .contains(point),
      isTrue,
    );
    await tester.tapAt(point);
    await tester.pumpAndSettle();
    expect(opens, 0);
    expect(jumped, 1);
  });

  testWidgets('空白区可点至44dp，滚动裁掉按钮后缓存项不截获点击', (tester) async {
    final scroll = ScrollController();
    addTearDown(scroll.dispose);
    var opens = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: MessageHitScope(
            child: ListView(
              controller: scroll,
              children: [
                BotGroupMessageCard(
                  message: entry(1).message,
                  onLongPressMessage: () => opens++,
                ),
                const SizedBox(height: 1200),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final button = find.byKey(
      const ValueKey('botgroup-msg-actions-1'),
      skipOffstage: false,
    );
    final top = tester.getTopLeft(button);
    const tail = Offset(8, 43);
    await tester.tapAt(top + tail);
    await tester.pump();
    expect(opens, 1);
    for (final offset in [8.0, 25.0]) {
      scroll.jumpTo(top.dy + offset);
      await tester.pumpAndSettle();
      expect(button, findsOneWidget);
      final point = tester.getTopLeft(button) + tail;
      expect(point.dy, greaterThan(0));
      await tester.tapAt(point);
      await tester.pump();
      expect(opens, 1);
    }
    scroll.jumpTo(0);
    await tester.pumpAndSettle();
    await tester.dragFrom(top + tail, const Offset(0, -70));
    await tester.pumpAndSettle();
    expect(scroll.offset, greaterThan(0));
    expect(opens, 1);
  });

  for (final width in [320.0, 360.0, 390.0]) {
    for (final dark in [false, true]) {
      testWidgets('${width}dp 首条与续发对齐、双方底部菜单、待发右对齐 dark=$dark', (tester) async {
        tester.view.physicalSize =
            Size(width, 740) * tester.view.devicePixelRatio;
        addTearDown(tester.view.resetPhysicalSize);
        var mentions = 0;
        Widget card(BotGroupMessageModel message) => Builder(
          builder: (context) => BotGroupMessageCard(
            message: message,
            onQuote: (_) {},
            onMentionAvatar: () => mentions++,
            continuation: message.seq == 2 || message.seq == 3,
            onLongPressMessage: () => showMessageLongPressMenu(
              context,
              message,
              onTransfer: () {},
              tick: () {},
              task: null,
              returnReply: (_, _) async {},
              current: () => true,
            ),
          ),
        );
        await tester.pumpWidget(
          MaterialApp(
            theme: dark
                ? AppThemeFactory.warmCharcoal()
                : AppThemeFactory.warmPaper(),
            home: Scaffold(
              body: MessageHitScope(
                child: ListView(
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  children: [
                    for (final i in [1, 2, 3]) ...[
                      if (i > 1) const SizedBox(height: 4),
                      card(entry(i).message),
                    ],
                    const SizedBox(height: 14),
                    card(entry(4, type: 'user').message),
                    const BotGroupPendingUserMessageCard(
                      localId: 'p',
                      senderName: '用户',
                      content: '发送',
                      createdAt: '2026-12-28T12:01:00',
                      members: [],
                      continuation: true,
                      hasLiveActivities: true,
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.text('同名成员'), findsOneWidget);
        expect(find.byIcon(Icons.more_horiz_rounded), findsNWidgets(4));
        final avatar = tester.getRect(find.byType(AgentAvatarBadge));
        expect(avatar.width, 38.5);
        await tester.longPressAt(avatar.center - const Offset(21, 0));
        await tester.pumpAndSettle();
        expect(mentions, 1);
        final areas = find.byType(SelectionArea);
        expect(MediaQuery.sizeOf(tester.element(areas.first)).width, width);
        for (final i in [0, 1, 2]) {
          expect(tester.getTopLeft(areas.at(i)).dx, 56.5);
          // 短消息不一定撑满整列，按正文所在列的实际右缘验收。
          final column = find
              .ancestor(of: areas.at(i), matching: find.byType(Column))
              .first;
          expect(width - tester.getTopRight(column).dx, width <= 360 ? 22 : 32);
        }
        Finder button(int seq) =>
            find.byKey(ValueKey('botgroup-msg-actions-$seq'));
        for (final seq in [1, 2, 3, 4]) {
          final target = tester.getRect(button(seq));
          final copy = tester.getRect(
            find.byKey(ValueKey('botgroup-msg-copy-$seq')),
          );
          final quote = tester.getRect(
            find.byKey(ValueKey('botgroup-msg-quote-$seq')),
          );
          expect(copy.size, const Size.square(44));
          expect(quote.size, const Size.square(44));
          expect(copy.right, quote.left);
          expect(quote.right, target.left);
          expect(target.width, greaterThanOrEqualTo(44));
          expect(target.height, greaterThanOrEqualTo(44));
          expect(
            target.top,
            greaterThanOrEqualTo(tester.getBottomLeft(areas.at(seq - 1)).dy),
          );
          final slots = [copy, quote, target];
          final icons = [
            for (final id in ['copy', 'quote', 'actions'])
              tester.getRect(
                find.descendant(
                  of: find.byKey(ValueKey('botgroup-msg-$id-$seq')),
                  matching: find.byType(Icon),
                ),
              ),
          ];
          for (final (i, icon) in icons.indexed) {
            expect(slots[i].size, const Size.square(44));
            expect(icon.size, const Size.square(13));
            expect(icon.center.dy, target.top + 11);
            expect(icon.intersect(slots[i]), icon);
            expect(icon.left, icons.first.left + i * 30);
          }
          expect(
            seq == 4 ? icons.last.right : icons.first.left,
            seq == 4 ? width - 53 : 56.5,
          );
        }
        expect(
          tester.getCenter(find.textContaining('1.2k tok')).dy,
          tester.getTopLeft(button(2)).dy + 11,
        );
        final statuses = find.byKey(const ValueKey('botgroup-delivery-badges'));
        expect(
          tester.getCenter(statuses).dy,
          tester.getTopLeft(button(4)).dy + 11,
        );
        expect(tester.getSize(statuses).height, lessThanOrEqualTo(22));
        for (final seq in [2, 4]) {
          if (seq == 2) {
            await tester.tapAt(
              tester.getTopLeft(button(seq)) + const Offset(8, 24),
            );
          } else {
            await tester.tap(
              find.descendant(
                of: button(seq),
                matching: find.byIcon(Icons.more_horiz_rounded),
              ),
            );
          }
          await tester.pumpAndSettle();
          final sheet = find.byKey(ValueKey('botgroup-msg-menu-$seq'));
          expect(sheet, findsOneWidget);
          expect(find.text('复制全文'), findsNothing);
          expect(find.text('引用'), findsNothing);
          expect(find.text('转交他群'), findsOneWidget);
          expect(find.textContaining('2026-12-28'), findsOneWidget);
          Navigator.of(tester.element(sheet)).pop();
          await tester.pumpAndSettle();
        }
        // 续发正文首行与上条按钮的向下扩展区重叠，长按仍须划词。
        await tester.longPressAt(
          tester.getTopLeft(areas.at(2)) + const Offset(8, 8),
        );
        await tester.pumpAndSettle();
        expect(find.byType(AdaptiveTextSelectionToolbar), findsOneWidget);
        expect(find.byKey(const ValueKey('botgroup-msg-menu-2')), findsNothing);
        await tester.tapAt(const Offset(290, 700));
        await tester.pumpAndSettle();
        await tester.longPress(areas.at(3));
        await tester.pumpAndSettle();
        expect(find.byKey(const ValueKey('botgroup-msg-menu-4')), findsNothing);
        expect(find.byType(AdaptiveTextSelectionToolbar), findsOneWidget);
        if (find.byIcon(Icons.more_vert).hitTestable().evaluate().isNotEmpty) {
          await tester.tap(find.byIcon(Icons.more_vert));
          await tester.pumpAndSettle();
        }
        await tester.tap(find.text('更多操作'));
        await tester.pumpAndSettle();
        expect(
          find.byKey(const ValueKey('botgroup-msg-menu-4')),
          findsOneWidget,
        );
        expect(tester.getTopRight(areas.at(3)).dx, width - 65);
        expect(
          tester
              .getTopRight(find.byKey(const ValueKey('botgroup-pending-msg-p')))
              .dx,
          width - 53,
        );
        expect(tester.takeException(), isNull);
      });
    }
  }
}
