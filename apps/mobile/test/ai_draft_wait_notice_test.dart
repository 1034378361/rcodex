import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/ai_draft_wait_notice.dart';

void main() {
  setUp(() => AppText.setLocalePreset(AppLocalePreset.zh));
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.system));

  testWidgets('生成满 8 秒展示温和等待提示与等宽秒数，取消后立即清零并停止计时', (tester) async {
    var active = true;
    late StateSetter setHostState;

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.developerDark(),
        home: Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) {
              setHostState = setState;
              return AiDraftWaitNotice(active: active);
            },
          ),
        ),
      ),
    );

    // 0~7 秒不打扰用户。
    await tester.pump(const Duration(seconds: 7));
    expect(find.byKey(const ValueKey('ai-draft-wait-notice')), findsNothing);

    // 第 8 秒显现并持续递增。
    await tester.pump(const Duration(seconds: 1));
    expect(find.byKey(const ValueKey('ai-draft-wait-notice')), findsOneWidget);
    expect(find.textContaining('8s'), findsOneWidget);
    expect(find.textContaining('深度思考可能需要 30~90 秒，可随时取消'), findsOneWidget);

    await tester.pump(const Duration(seconds: 4));
    expect(find.textContaining('12s'), findsOneWidget);

    // 状态结束后停止计时并隐藏，无残留定时任务。
    setHostState(() => active = false);
    await tester.pump();
    expect(find.byKey(const ValueKey('ai-draft-wait-notice')), findsNothing);
    await tester.pump(const Duration(seconds: 10));
    expect(tester.takeException(), isNull);
  });
}
