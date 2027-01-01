import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/style_packs/palette.dart';
import 'package:remote_vibecoding_mobile/theme/app_density_tokens.dart';
import 'package:remote_vibecoding_mobile/theme/app_elevation_tokens.dart';
import 'package:remote_vibecoding_mobile/theme/app_floating_style.dart';
import 'package:remote_vibecoding_mobile/theme/app_modal_style.dart';
import 'package:remote_vibecoding_mobile/theme/app_radius_tokens.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/theme/app_wallpaper_probe.dart';
import 'package:remote_vibecoding_mobile/widgets/mobile_sheet_controls.dart';

void main() {
  final themes = [
    AppThemeFactory.professionalLight(),
    AppThemeFactory.warmPaper(),
    AppThemeFactory.developerDark(),
    AppThemeFactory.warmCharcoal(),
  ];
  test('四档圆角在主题、密度和风格包中一致，内层有下限', () {
    for (final base in themes) {
      expect(base.extension<AppRadiusTokens>(), AppRadiusTokens.standard);
      for (final entry in const {
        'sharp': [4, 6, 8, 12, 16, 20, 999],
        'default': [6, 8, 12, 16, 20, 24, 999],
        'soft': [8, 10, 14, 18, 22, 26, 999],
        'pill': [10, 12, 16, 20, 24, 28, 999],
      }.entries) {
        final theme = applyPack(base, {
          ...officialPacks[1],
          'radius': entry.key,
        });
        final r = theme.extension<AppRadiusTokens>()!;
        final d = theme.extension<AppDensityTokens>()!;
        expect([r.xs, r.sm, r.md, r.lg, r.xl, r.sheet, r.pill], entry.value);
        expect(
          [d.panelRadius, d.controlRadius, d.noticeRadius],
          [r.lg, r.md, r.md],
        );
        expect(r.concentric(r.lg, 4), r.md);
        expect(r.concentric(r.md, 100), r.xs);
        expect(r.sheet, greaterThanOrEqualTo(20));
      }
    }
    expect(AppRadiusTokens.fromPack('other'), AppRadiusTokens.standard);
  });
  test('官方风格包及同色、倒挂自定义主题均保留凹槽和明度梯度', () {
    for (final base in themes) {
      for (final pack in [
        ...officialPacks,
        {
          'schemaVersion': 2,
          'tokens': {
            'dark': {
              'background': '#222',
              'surface': '#222',
              'surfaceElevated': '#111',
              'sidebar': '#fff',
              'surfaceMuted': '#fff',
            },
          },
        },
      ]) {
        final t = applyPack(base, pack).extension<AppThemeTokens>()!;
        final l = [
          t.pageBackground,
          t.surfaceWell,
          t.pageBackgroundAlt,
          t.surface,
          t.surfaceRaised,
          t.surfaceOverlay,
        ].map((c) => c.computeLuminance()).toList();
        expect(l[1], lessThan(l[3]), reason: pack['id']?.toString());
        if (base.brightness == Brightness.dark) {
          expect(l[0], lessThan(l[1]));
          expect(l[1], lessThanOrEqualTo(l[2]));
          expect(l[2], lessThan(l[3]));
          expect(l[3], lessThan(l[4]));
          expect(l[4], lessThan(l[5]));
          if (t.packActive) expect(l[3] - l[0], greaterThanOrEqualTo(.045));
        } else {
          expect(l[1], lessThan(l[0]));
        }
        expect(
          contrast(t.textPrimary, t.surfaceOverlay),
          greaterThanOrEqualTo(4.5),
        );
      }
    }
    expect(AppThemeTokens.warmCharcoal.surfaceOverlay, const Color(0xff32322E));
  });
  testWidgets('逐层绘制圆角与统一描边，暗色 L2–L4 有独立前景高光', (tester) async {
    for (final theme in themes) {
      final t = theme.extension<AppThemeTokens>()!;
      final dark = theme.brightness == Brightness.dark;
      await tester.pumpWidget(
        MaterialApp(
          theme: theme,
          themeAnimationDuration: Duration.zero,
          home: Column(
            children: [
              for (final level in AppElevationLevel.values)
                AppSurfaceBox(
                  key: ValueKey(level),
                  level: level,
                  child: const SizedBox(width: 120, height: 48),
                ),
            ],
          ),
        ),
      );
      expect(tester.takeException(), isNull);
      for (final level in AppElevationLevel.values) {
        final root = find.byKey(ValueKey(level));
        final d =
            tester
                    .widget<DecoratedBox>(
                      find
                          .descendant(
                            of: root,
                            matching: find.byType(DecoratedBox),
                          )
                          .first,
                    )
                    .decoration
                as BoxDecoration;
        final blurs = dark
            ? const [
                [],
                [],
                [],
                [6],
                [16],
                [8, 32],
              ]
            : const [
                [],
                [],
                [],
                [3, 14],
                [4, 14],
                [8, 28],
              ];
        expect(
          d.boxShadow?.map((s) => s.blurRadius).toList() ?? [],
          blurs[level.index],
        );
        expect(d.border?.isUniform ?? true, isTrue);
        final glow = find.descendant(
          of: root,
          matching: find.byWidgetPredicate(
            // Material 自带轮廓画笔，仅检查直接包裹内容的高光。
            (w) =>
                w is CustomPaint &&
                w.child is Padding &&
                w.foregroundPainter != null,
          ),
        );
        expect(glow, dark && level.index >= 3 ? findsOneWidget : findsNothing);
      }
      expect(
        AppElevationTokens.decoration(t, AppElevationLevel.well).color,
        t.surfaceWell,
      );
    }
  });
  test('壁纸四象限按当前明暗槽分派，浮层及底单正文与极端底色对比达标', () {
    addTearDown(resetAppWallpaperProbe);
    for (final base in themes) {
      for (final pack in officialPacks) {
        final theme = applyPack(base, pack);
        final t = theme.extension<AppThemeTokens>()!;
        final r = theme.extension<AppRadiusTokens>()!;
        for (final wall in [false, true]) {
          configureAppWallpaperProbe(
            (mode) => mode == base.brightness ? wall : !wall,
          );
          for (final modal in [false, true]) {
            final d = AppElevationTokens.decoration(
              t,
              AppElevationLevel.l4,
              radii: r,
              modal: modal,
            );
            expect(
              d,
              modal
                  ? AppModalStyle.sheetDecoration(
                      t,
                      radius: r.sheet,
                      hasWallpaper: wall,
                    )
                  : AppFloatingStyle.surface(
                      t,
                      radius: r.xlRadius,
                      wallpaperActive: wall,
                    ),
            );
            expect(d.boxShadow, hasLength(2));
            for (final bg in [Colors.black, Colors.white]) {
              expect(
                contrast(t.textPrimary, Color.alphaBlend(d.color!, bg)),
                greaterThanOrEqualTo(4.5),
                reason:
                    '${pack["id"]} ${base.brightness} wall=$wall modal=$modal',
              );
            }
          }
        }
      }
    }
  });
  testWidgets('SoftPill 44dp 区域单次响应，禁用时无回调', (tester) async {
    var taps = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Center(
          child: SoftPill(
            onPressed: () {
              taps++;
            },
            child: const Text('确认'),
          ),
        ),
      ),
    );
    final pill = find.byType(SoftPill);
    expect(tester.getSize(pill).height, greaterThanOrEqualTo(44));
    await tester.tap(pill);
    await tester.tapAt(tester.getTopLeft(pill) + const Offset(1, 1));
    expect(taps, 2);
    await tester.pumpWidget(
      const MaterialApp(
        home: Center(child: SoftPill(onPressed: null, child: Text('确认'))),
      ),
    );
    await tester.tap(pill);
    expect(taps, 2);
  });
}
