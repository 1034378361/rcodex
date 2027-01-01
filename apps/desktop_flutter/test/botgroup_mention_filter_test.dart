import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_mention_composer.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  testWidgets('提及按中文角色、职责及广播筛选，弹框贴合偏移后的输入框', (tester) async {
    final controller = TextEditingController();
    final focus = FocusNode();
    addTearDown(controller.dispose);
    addTearDown(focus.dispose);
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: Scaffold(
          body: Padding(
            padding: const EdgeInsets.only(left: 180, bottom: 120),
            child: DesktopBotGroupComposer(
              controller: controller,
              focusNode: focus,
              members: const [
                BotGroupMemberModel(
                  botId: 'b1',
                  canWriteFiles: true,
                  handle: 'alice',
                  name: '小明',
                  focus: '性能优化',
                  model: 'gpt-6.3-astra-extended',
                ),
                BotGroupMemberModel(
                  botId: 'b2',
                  isLead: true,
                  handle: 'bob',
                  name: '小林',
                  model:
                      'gpt-6.3-astra-long-context-with-an-extra-long-name-that-must-truncate',
                ),
              ],
              liveActivities: const [],
              endpoint: const AuthConfig(
                baseUrl: 'http://localhost',
                username: 'test',
                token: 'test',
              ),
              enabled: true,
              sending: false,
              onInterruptAll: () => fail('不应打断'),
              onSend:
                  ({
                    required content,
                    required attachments,
                    required preferQueue,
                    required forceInterrupt,
                  }) async => fail('不应发送'),
            ),
          ),
        ),
      ),
    );
    final field = find.byType(EditableText);
    final popup = find.byKey(const ValueKey('group-mention-popup'));
    for (final query in ['性能', '可写', 'ALICE']) {
      await tester.enterText(field, '@$query');
      await tester.pumpAndSettle();
      expect(find.text('小明'), findsOneWidget, reason: query);
      final model = find.text('gpt-6.3-astra-extended');
      final modelBox = tester.renderObject<RenderBox>(model);
      expect(
        modelBox.size.width,
        greaterThanOrEqualTo(
          modelBox.getMaxIntrinsicWidth(double.infinity) - 1,
        ),
      );
      expect(tester.widget<Text>(find.text('小明')).style?.height, 1.25);
      final shell = tester.getRect(find.byType(DesktopComposerShell));
      expect(
        tester.getRect(popup).bottomLeft,
        shell.topLeft - const Offset(0, 6),
      );
    }
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(popup, findsNothing);
    expect(controller.text, '@ALICE');
    await tester.enterText(field, '@bob');
    await tester.pumpAndSettle();
    expect(tester.getSize(popup).width, 420);
    expect(find.text('负责人'), findsOneWidget);
    final longModel = find.textContaining('gpt-6.3-astra-long-context');
    expect(tester.widget<Text>(longModel).overflow, TextOverflow.ellipsis);
    expect(
      tester.getTopRight(longModel).dx,
      lessThan(tester.getTopRight(popup).dx),
    );
    await tester.enterText(field, '@研发');
    await tester.pumpAndSettle();
    await tester.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
    await tester.pumpAndSettle();
    expect(controller.text.trim(), '@研发');
    await tester.enterText(field, '@广播');
    await tester.pumpAndSettle();
    expect(find.text('广播通知'), findsOneWidget);
    expect(tester.getSize(popup).width, 260);
    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.pumpAndSettle();
    expect(controller.text.trim(), '@全体成员');
    expect(popup, findsNothing);
  });
}
