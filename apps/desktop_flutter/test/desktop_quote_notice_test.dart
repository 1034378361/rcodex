import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/views/sessions/session_queue_actions.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  testWidgets('引用目标不可见时通过浮层提示，连续点击延长显示且不会叠加', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.dark),
        home: const SizedBox(key: ValueKey('body')),
      ),
    );
    final target = tester.element(find.byKey(const ValueKey('body')));
    final notice = find.text('原消息已删除或不在当前视图中');
    for (var i = 0; i < 2; i++) {
      showQuoteTargetMissingSnack(target);
      await tester.pump();
      expect(notice, findsOneWidget);
      await tester.pump(const Duration(milliseconds: 1200));
      expect(notice, findsOneWidget);
    }
    await tester.pump(const Duration(milliseconds: 900));
    expect(notice, findsNothing);
  });
}
