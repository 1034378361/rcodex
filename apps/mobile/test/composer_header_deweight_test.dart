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

    // L4 双层影与回底按钮均使用中性色，回底按钮保持轻量
    for (final (tokens, isDark) in [(light, false), (dark, true)]) {
      final surface = AppFloatingStyle.surface(tokens, focused: true);
      expect(surface.boxShadow?.length, 2);
      expect(surface.boxShadow!.last.blurRadius, isDark ? 32 : 28);
      for (final s in surface.boxShadow!) {
        final neutral = isDark ? Colors.black : tokens.shadow;
        expect(s.color.toARGB32() & 0xffffff, neutral.toARGB32() & 0xffffff);
      }
      final unreadJump = AppFloatingStyle.jumpBottom(tokens, hasUnread: true);
      final expectedNeutral = isDark ? Colors.black : tokens.shadow;
      for (final s in unreadJump.boxShadow ?? const <BoxShadow>[]) {
        expect(s.blurRadius, lessThanOrEqualTo(14));
        expect(
          s.color.toARGB32() & 0x00FFFFFF,
          equals(expectedNeutral.toARGB32() & 0x00FFFFFF),
        );
      }
      final neutralJump = AppFloatingStyle.jumpBottom(tokens, hasUnread: false);
      expect(neutralJump.boxShadow?.length, 1);
      expect(neutralJump.boxShadow!.first.blurRadius, lessThanOrEqualTo(14));
      final chip = AppFloatingStyle.floatingChip(tokens);
      expect(chip.boxShadow?.length, 1);
      expect(chip.boxShadow!.first.blurRadius, lessThanOrEqualTo(14));
    }
    // 彩色强调色场景显式验证 hasUnread 绝不使用 tokens.primary 染色阴影
    final blueLight = light.copyWith(primary: const Color(0xFF2563EB));
    for (final s in AppFloatingStyle.jumpBottom(blueLight, hasUnread: true).boxShadow ?? const <BoxShadow>[]) {
      expect(
        s.color.toARGB32() & 0x00FFFFFF,
        isNot(equals(const Color(0xFF2563EB).toARGB32() & 0x00FFFFFF)),
      );
    }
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
