import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/ui/session_input_status_line.dart';
import 'package:remote_vibecoding_mobile/theme/app_floating_style.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/running_mascot_indicator.dart';

void main() {
  test('AppFloatingStyle Tier 0 subtleMetaStrip/subtleChip 零阴影且未改动 floatingChip', () {
    final light = AppThemeFactory.warmPaper().extension<AppThemeTokens>()!;
    final dark = AppThemeFactory.warmCharcoal().extension<AppThemeTokens>()!;

    expect(AppFloatingStyle.subtleMetaStrip(light).boxShadow, isEmpty);
    expect(AppFloatingStyle.subtleMetaStrip(dark).boxShadow, isEmpty);
    expect(AppFloatingStyle.subtleChip(light).boxShadow, isEmpty);
    expect(
      AppFloatingStyle.subtleMetaStrip(dark, tintAccent: dark.primary).boxShadow,
      isEmpty,
    );
    expect(AppFloatingStyle.subtleChip(light).border, isNotNull);
    // 确保原 Tier 1 floatingChip 保留阴影未回归
    expect(AppFloatingStyle.floatingChip(light).boxShadow, isNotEmpty);
    expect(AppFloatingStyle.floatingChip(dark).boxShadow, isNotEmpty);
  });

  testWidgets('SessionInputStatusLine: idle 退场、活跃态淡入且文字统一使用 textPrimary、元信息零阴影', (
    tester,
  ) async {
    final theme = AppThemeFactory.warmPaper();
    final tokens = theme.extension<AppThemeTokens>()!;

    Widget wrap({
      required SessionMascotState mascotState,
      String? statusText,
      String metricText = '',
    }) {
      return MaterialApp(
        theme: theme,
        home: Scaffold(
          body: SessionInputStatusLine(
            statusText: statusText,
            metricText: metricText,
            mascotState: mascotState,
            compact: false,
            trailing: const Text('GPT-5'),
          ),
        ),
      );
    }

    // 1. idle 且无计时 → 左侧状态胶囊彻底退场
    await tester.pumpWidget(wrap(mascotState: SessionMascotState.idle));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('session-status-idle-hidden')), findsOneWidget);
    expect(find.byKey(const ValueKey('session-status-active-pill')), findsNothing);

    final metaBox = tester.widget<DecoratedBox>(
      find.byKey(const ValueKey('session-status-meta-strip')),
    );
    expect((metaBox.decoration as BoxDecoration).boxShadow, isEmpty);

    // 2. working / waiting / blocked → 淡入显示且零阴影，文字用 textPrimary
    for (final entry in <(SessionMascotState, String)>[
      (SessionMascotState.working, '生成中'),
      (SessionMascotState.waiting, '待确认'),
      (SessionMascotState.blocked, '已阻塞'),
    ]) {
      await tester.pumpWidget(wrap(mascotState: entry.$1, statusText: entry.$2));
      // SessionMascotIndicator 在 working 态含持续脉冲动画，显式推进过 180ms AnimatedSwitcher。
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 240));
      expect(find.byKey(const ValueKey('session-status-active-pill')), findsOneWidget);
      final pillBox = tester.widget<DecoratedBox>(
        find.byKey(const ValueKey('session-status-active-pill')),
      );
      expect((pillBox.decoration as BoxDecoration).boxShadow, isEmpty);
      final textWidget = tester.widget<Text>(find.text(entry.$2));
      expect(textWidget.style?.color, tokens.textPrimary);
    }
  });
}
