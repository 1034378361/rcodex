import 'package:remote_vibecoding_mobile/widgets/native_form_controls.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/style_packs/palette.dart';
import 'package:remote_vibecoding_mobile/theme/app_contrast.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/compact_segment_bar.dart';

void main() {
  testWidgets('选中与普通胶囊的实际底色和文字在各风格包均可读', (tester) async {
    for (final base in [
      AppThemeFactory.warmPaper(),
      AppThemeFactory.warmCharcoal(),
      AppThemeFactory.professionalLight(),
      AppThemeFactory.developerDark(),
    ]) {
      for (final theme in [
        base,
        for (final pack in officialPacks) applyPack(base, pack),
      ]) {
        await tester.pumpWidget(
          MaterialApp(
            theme: theme,
            themeAnimationDuration: Duration.zero,
            home: Scaffold(
              body: Row(
                children: [
                  for (final active in [true, false])
                    SelectionPill(
                      label: Text('$active'),
                      selected: active,
                      onSelected: (_) {},
                    ),
                ],
              ),
            ),
          ),
        );
        for (final active in [true, false]) {
          final f = find.text('$active');
          final bg = tester
              .widget<Material>(
                find.ancestor(of: f, matching: find.byType(Material)).first,
              )
              .color!;
          final ink = DefaultTextStyle.of(tester.element(f)).style.color!;
          expect(contrast(ink, bg), greaterThanOrEqualTo(4.5));
          if (active) {
            expect(
              contrast(bg, theme.extension<AppThemeTokens>()!.surface),
              greaterThanOrEqualTo(2.2),
            );
          }
        }
      }
    }
  });

  test('四主题和官方风格包的滑块、文字及透明前景均按实际底色校验', () {
    for (final base in [
      AppThemeFactory.warmPaper(),
      AppThemeFactory.warmCharcoal(),
      AppThemeFactory.professionalLight(),
      AppThemeFactory.developerDark(),
    ]) {
      for (final theme in [
        base,
        for (final pack in officialPacks) applyPack(base, pack),
      ]) {
        final t = theme.extension<AppThemeTokens>()!;
        final c = SegmentColors(t);
        expect(
          {
            t.pageBackground,
            t.surfaceSoft,
            t.surfaceWell,
            t.surface,
          }.map((e) => e.toARGB32()).toSet(),
          hasLength(4),
          reason: t.pageBackground.toString(),
        );
        expect(contrast(c.selected, t.surface), greaterThanOrEqualTo(2.2));
        expect(
          contrast(c.selected, t.pageBackground),
          greaterThanOrEqualTo(2.2),
        );
        expect(contrast(c.selected, c.track), greaterThanOrEqualTo(3));
        expect(contrast(c.selectedInk, c.selected), greaterThanOrEqualTo(4.5));
        expect(contrast(c.idleInk, c.track), greaterThanOrEqualTo(4.5));
        expect(
          contrast(t.textPrimary.withValues(alpha: 0), c.track),
          closeTo(1, .001),
        );
      }
    }
  });
  testWidgets('保存期间锁定操作，选中项和未选项不被降亮度', (tester) async {
    final theme = AppThemeFactory.warmCharcoal();
    await tester.pumpWidget(
      MaterialApp(
        theme: theme,
        home: const Scaffold(
          body: CompactSegmentBar<int>(
            options: [
              (1, '小', 'small'),
              (2, '标准', 'normal'),
              (3, '大', 'large'),
            ],
            value: 1,
            onChanged: null,
          ),
        ),
      ),
    );
    final track = tester
        .widget<Material>(
          find
              .descendant(
                of: find.byType(CompactSegmentBar<int>),
                matching: find.byType(Material),
              )
              .first,
        )
        .color!;
    for (final key in ['small', 'normal', 'large']) {
      final f = find.byKey(ValueKey(key));
      expect(tester.getSize(f).height, greaterThanOrEqualTo(44));
      expect(tester.widget<InkWell>(f).onTap, isNull);
      final box =
          tester
                  .widget<Ink>(
                    find.descendant(of: f, matching: find.byType(Ink)),
                  )
                  .decoration!
              as BoxDecoration;
      final bg = Color.alphaBlend(box.color!, track);
      if (key == 'small') expect(contrast(bg, track), greaterThanOrEqualTo(3));
      final text = tester.widget<Text>(
        find.descendant(of: f, matching: find.byType(Text)),
      );
      expect(contrast(text.style!.color!, bg), greaterThanOrEqualTo(4.5));
    }
  });
}
