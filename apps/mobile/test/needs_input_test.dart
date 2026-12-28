import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/needs_input.dart';
import 'package:remote_vibecoding_mobile/features/sessions/ui/needs_sheet.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';

NeedsInput inbox() => NeedsInput(
  const GatewayApi(),
  const AuthConfig(baseUrl: 'https://example.invalid', username: '', token: ''),
  (_) => false,
);
Need item(String id, String kind) => {
  'id': id,
  'kind': kind,
  'actionMode': 'inline_action',
  'sourceTitle': '会话 $id',
  'title': '卡片 $id',
  'target': <String, dynamic>{'sessionId': 's', 'approvalId': 'a'},
};
void main() {
  test('接管、高危和不完整拍板不能原地提交', () {
    final s = inbox();
    expect(s.canSubmit(item('1', 'computer_use_takeover')), isFalse);
    expect(s.canSubmit({...item('2', 'approval'), 'riskLevel': 'L3'}), isFalse);
    expect(
      s.canSubmit({...item('3', 'approval'), 'actionMode': 'jump_only'}),
      isFalse,
    );
    expect(s.canSubmit(item('4', 'botgroup_ask')), isFalse);
    s.dispose();
  });
  for (final width in [320, 375]) {
    testWidgets('窄屏 $width 新卡到达保留当前卡，跨端移除后顺位展开', (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = Size(width.toDouble(), 720);
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final s = inbox()
        ..loaded = true
        ..total = 3
        ..items = [
          item('a', 'approval'),
          item('b', 'computer_use_takeover'),
          item('c', 'approval'),
        ];
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData(
            extensions: [
              width == 320
                  ? AppThemeTokens.warmCharcoal
                  : AppThemeTokens.professionalLight,
            ],
          ),
          home: Scaffold(
            body: Padding(
              padding: const EdgeInsets.all(16),
              child: NeedsSheet(state: s),
            ),
          ),
        ),
      );
      expect(find.text('允许一次'), findsOneWidget);
      expect(find.text('全部 3'), findsNothing);
      await tester.tap(find.text('卡片 b'));
      await tester.pumpAndSettle();
      expect(find.text('前往接管'), findsOneWidget);
      s.items.insert(0, item('d', 'approval'));
      s.total++;
      s.emit();
      await tester.pumpAndSettle();
      expect(find.text('全部 4'), findsOneWidget);
      expect(find.text('前往接管'), findsOneWidget);
      s.items.removeWhere((n) => n['id'] == 'b');
      s.total--;
      s.emit();
      await tester.pumpAndSettle();
      expect(find.text('允许一次'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      s.dispose();
    });
  }
}
