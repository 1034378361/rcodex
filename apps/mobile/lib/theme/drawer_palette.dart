part of 'app_theme_tokens.dart';

enum AppAccentPreset {
  graphite(
    '极简石墨',
    0xFF32312E,
    0xFF8D94A1,
    0xFFB23718,
    0xFF232220,
    0xFF141413,
    .13,
    .16,
  ),
  blue(
    '品牌蓝',
    0xFF2563EB,
    0xFF5398FF,
    0xFF1D4ED8,
    0xFF2563EB,
    0xFF0E1726,
    .15,
    .20,
  ),
  emerald(
    '翡翠绿',
    0xFF008754,
    0xFF24BA82,
    0xFF007347,
    0xFF007F4E,
    0xFF072117,
    .15,
    .19,
  ),
  violet(
    '星云紫',
    0xFF6F4DDE,
    0xFF9E8CFF,
    0xFF5E3CC9,
    0xFF6F4DDE,
    0xFF18132B,
    .14,
    .20,
  ),
  amber(
    '暖琥珀',
    0xFFBD5B00,
    0xFFEF9D32,
    0xFF9E4B00,
    0xFFB45309,
    0xFF1F160A,
    .15,
    .19,
  );

  const AppAccentPreset(
    this.label,
    this.light,
    this.dark,
    this.text,
    this.solid,
    this.ink,
    this.glow,
    this.nightGlow,
  );
  final String label;
  final int light, dark, text, solid, ink;
  final double glow, nightGlow;
  Color swatch(bool night) => Color(night ? dark : light);

  ThemeData apply(ThemeData theme) => theme.copyWith(
    extensions: [
      for (final e in theme.extensions.values)
        e is AppThemeTokens ? e.copyWith(accentPreset: this) : e,
    ],
  );
}

extension DrawerPalette on AppThemeTokens {
  bool get night =>
      ThemeData.estimateBrightnessForColor(pageBackground) == Brightness.dark;
  bool get _graphite => accentPreset == AppAccentPreset.graphite;
  Color get brandAccent => _graphite
      ? Color(night ? 0xFFF06440 : 0xFFD94E2A)
      : accentPreset.swatch(night);
  Color get brandAccentText => night ? brandAccent : Color(accentPreset.text);
  Color get brandAccentSoft => brandAccent.withValues(
    alpha: night
        ? .16
        : accentPreset == AppAccentPreset.violet
        ? .10
        : .11,
  );
  Color get fabSolid => night
      ? (_graphite ? const Color(0xFFECEAE4) : brandAccent)
      : Color(accentPreset.solid);
  Color get onBrandAccent => night ? Color(accentPreset.ink) : Colors.white;
  Color get drawerEnd => Color(night ? 0xFF101113 : 0xFFECE9E2);
  Color get drawerGlass => night ? const Color(0xFF2C2E34) : Colors.white;
  Color get paper => night ? Color.lerp(surface, surfaceRaised, .5)! : surface;
  BoxDecoration drawerTile(bool selected, Color background) => BoxDecoration(
    color: selected ? paper : background,
    borderRadius: BorderRadius.circular(13),
    border: selected && night
        ? Border.all(color: Colors.white.withValues(alpha: .07), width: .8)
        : null,
    boxShadow: selected && !night
        ? [
            BoxShadow(
              color: shadow.withValues(alpha: .05),
              blurRadius: 3,
              offset: const Offset(0, 1),
            ),
            BoxShadow(
              color: shadow.withValues(alpha: .04),
              blurRadius: 10,
              offset: const Offset(0, 4),
            ),
          ]
        : null,
  );
  Widget drawerCanvas(Widget child) {
    final start = Color(night ? 0xFF141517 : 0xFFF2F0EB);
    return DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [start, drawerEnd],
        ),
      ),
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: RadialGradient(
            center: Alignment.topLeft,
            radius: 1.15,
            colors: [
              brandAccent.withValues(
                alpha: night ? accentPreset.nightGlow : accentPreset.glow,
              ),
              brandAccent.withValues(alpha: 0),
            ],
          ),
        ),
        child: child,
      ),
    );
  }
}
