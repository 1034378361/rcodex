import 'package:flutter/material.dart';
import '../../theme/app_composer_theme.dart';
import '../../theme/app_contrast.dart';
import '../../theme/app_density_tokens.dart';
import '../../theme/app_radius_tokens.dart';
import '../../theme/app_theme_factory.dart';
import '../../theme/app_theme_tokens.dart';
import '../side_chat/transport.dart';
export '../../theme/app_contrast.dart' show contrast, readable;
part 'official.dart';

final _validHex = RegExp(r'^#(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{6})$');
Color? hex(Object? raw) {
  if (raw is! String || !_validHex.hasMatch(raw)) {
    return null;
  }
  final s = raw.substring(1);
  return Color(
    0xff000000 |
        int.parse(
          s.length == 3 ? s.split('').map((c) => c + c).join() : s,
          radix: 16,
        ),
  );
}

// 只在风格包切换时校准，二分寻找满足明度差的最小提亮量。
Color _lift(Color surface, Color background) {
  final target = background.computeLuminance() + .045;
  if (surface.computeLuminance() >= target) return surface;
  var low = 0.0, high = 1.0;
  for (var i = 0; i < 12; i++) {
    final mid = (low + high) / 2;
    if (Color.lerp(surface, Colors.white, mid)!.computeLuminance() < target) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return Color.lerp(surface, Colors.white, high)!;
}

// 始终从原始主题派生，避免连续切换时遗留上一套色板。
ThemeData applyPack(ThemeData base, Data pack) {
  final v = pack['schemaVersion'];
  final dark = base.brightness == Brightness.dark;
  final all = pack['tokens'];
  final m = all is Data ? all[dark ? 'dark' : 'light'] : null;
  final t = base.extension<AppThemeTokens>();
  if (pack['id'] == 'default' ||
      t == null ||
      m is! Data ||
      (v != 1 && v != 2)) {
    return base;
  }
  Color pick(String key, Color fallback) => hex(m[key]) ?? fallback;
  Color extra(String key, Color fallback) =>
      v == 2 ? pick(key, fallback) : fallback;
  final background = pick('background', t.pageBackground);
  final raw = pick('surface', t.surface);
  // 拒绝明暗反转或过亮的暗色输入，给 L3、L4 和正文对比度留出空间。
  final bg = dark && background.computeLuminance() > .07
      ? t.pageBackground
      : background;
  final s = dark
      ? _lift(raw.computeLuminance() > .12 ? t.surface : raw, bg)
      : raw;
  final low = Color.lerp(bg, s, .25)!;
  final sidebar = pick('sidebar', Color.lerp(bg, s, .35)!);
  final elevated = extra('surfaceElevated', s);
  final raised =
      dark &&
          (elevated.computeLuminance() <= s.computeLuminance() ||
              elevated.computeLuminance() > .15)
      ? Color.lerp(s, Colors.white, .055)!
      : elevated;
  final overlay = dark ? Color.lerp(raised, Colors.white, .03)! : s;
  final text = readable(
    pick('foreground', t.textPrimary),
    t.textPrimary,
    overlay,
  );
  Color safe(Color bg) => contrast(text, bg) >= 4.5 ? bg : s;
  final mutedSurface = safe(pick('surfaceMuted', t.surfaceSoft));
  final soft = mutedSurface == bg || mutedSurface == s
      ? Color.lerp(bg, dark ? s : Colors.black, dark ? .65 : .065)!
      : mutedSurface;
  final well = dark
      ? low
      : soft.computeLuminance() < bg.computeLuminance() &&
            soft.computeLuminance() < s.computeLuminance()
      ? Color.lerp(soft, Colors.black, .035)!
      : Color.lerp(
          bg.computeLuminance() < s.computeLuminance() ? bg : s,
          Colors.black,
          .045,
        )!;
  final alt = dark
      ? (sidebar.computeLuminance() >= low.computeLuminance() &&
                sidebar.computeLuminance() < s.computeLuminance()
            ? sidebar
            : Color.lerp(bg, s, .35)!)
      : pick('sidebar', Color.lerp(bg, soft, .5)!);
  final muted = readable(
    pick('foregroundMuted', t.textSecondary),
    t.textSecondary,
    s,
  );
  final p = pick('primary', t.primary), a = extra('accent', p);
  Color tint(Color c) => c.withValues(alpha: dark ? .16 : .11);
  final info = extra('info', t.info),
      success = extra('success', t.success),
      warning = extra('warning', t.warning),
      danger = extra('danger', t.danger);
  // 警告文字最终绘制在柔底上，按实际合成色校准；只在不达标时加深或提亮。
  final warningSoft = tint(warning);
  final warningBackground = Color.alphaBlend(warningSoft, s);
  final preferred = readable(warning, t.warningText, s);
  final warningText = readable(
    preferred,
    Color.lerp(preferred, text, .16)!,
    warningBackground,
  );
  final next = t.copyWith(
    packActive: true,
    pageBackground: safe(bg),
    pageBackgroundAlt: safe(alt),
    surface: s,
    surfaceSoft: soft,
    surfaceWell: safe(well),
    surfaceRaised: safe(raised),
    textPrimary: text,
    textSecondary: muted,
    textMuted: readable(Color.lerp(muted, s, .12)!, muted, s),
    primary: p,
    primarySoft: tint(p),
    onDarkAction: readable(
      pick('primaryForeground', Colors.white),
      AppThemeTokens.professionalLight.textPrimary,
      p,
    ),
    accent: a,
    accentSoft: tint(a),
    border: pick('border', t.border),
    info: info,
    infoSoft: tint(info),
    success: success,
    successSoft: tint(success),
    warning: warning,
    warningSoft: warningSoft,
    warningText: warningText,
    danger: danger,
    dangerSoft: tint(danger),
    dangerText: readable(danger, t.dangerText, s),
    userBubble: safe(extra('userBubble', Color.alphaBlend(tint(p), s))),
  );
  final theme = AppThemeFactory.fromTokens(next, base.brightness);
  final composer = safe(extra('composerSurface', s));
  final prior = base.extension<AppComposerTheme>();
  final radius = pack['radius'];
  final radii = AppRadiusTokens.fromPack(radius is String ? radius : null);
  final shape = BoxDecoration(color: composer, borderRadius: radii.xlRadius);

  return AppDensityTokens(
    pack['density'] == 'compact'
        ? AppDisplayDensity.compact
        : AppDisplayDensity.standard,
    packRadius: radius is String ? radius : 'default',
  ).apply(
    theme.copyWith(
      extensions: [
        ...theme.extensions.values,
        AppComposerTheme(
          idle:
              prior?.idle.copyWith(
                color: composer,
                borderRadius: radii.xlRadius,
              ) ??
              shape,
          focused: (prior?.focused ?? shape).copyWith(
            color: composer,
            borderRadius: radii.xlRadius,
            border: Border.all(color: p, width: 1.5),
          ),
        ),
      ],
    ),
  );
}
