import 'package:flutter/material.dart';

import 'app_radius_tokens.dart';
import 'app_theme_tokens.dart';
import 'app_wallpaper_probe.dart';

/// 悬浮操作层共用材质。只绘制静态填充和阴影，不对滚动正文做实时模糊。
abstract final class AppFloatingStyle {
  static const double toolbarHeight = 64;
  static const double controlHeight = 48;
  static const double navigationInset = 12;
  static const double groupGap = 8;
  // 悬浮操作入口和弹窗按钮共用胶囊轮廓，避免误用表单控件的小圆角。
  static const OutlinedBorder actionShape = StadiumBorder();

  static bool _isDark(AppThemeTokens tokens) =>
      ThemeData.estimateBrightnessForColor(tokens.pageBackground) ==
      Brightness.dark;

  static bool _hasWallpaper(bool isDark) =>
      hasActiveAppWallpaper(isDark ? Brightness.dark : Brightness.light);

  static Color _baseSurface(AppThemeTokens tokens, {required bool isDark}) {
    if (!isDark) return tokens.surface;
    if (tokens.surfaceRaised != tokens.surface) return tokens.surfaceRaised;
    return Color.lerp(tokens.surface, Colors.white, 0.055)!;
  }

  /// 无壁纸的浮层与底单共享同一组接触影和扩散影。
  static BoxDecoration overlay(
    AppThemeTokens t,
    BorderRadius radius, {
    bool downward = true,
  }) {
    final dark = _isDark(t);
    final ink = dark ? Colors.black : t.shadow;
    final sign = downward ? 1.0 : -1.0;
    return BoxDecoration(
      color: t.surfaceOverlay,
      borderRadius: radius,
      border: Border.all(
        color: (dark ? Colors.white : t.shadow).withValues(
          alpha: dark ? .14 : .08,
        ),
        width: dark ? 1 : .75,
      ),
      boxShadow: [
        BoxShadow(
          color: ink.withValues(alpha: dark ? .34 : .07),
          blurRadius: 8,
          spreadRadius: -1,
          offset: Offset(0, 2 * sign),
        ),
        BoxShadow(
          color: ink.withValues(alpha: dark ? .58 : .15),
          blurRadius: dark ? 32 : 28,
          spreadRadius: dark ? -8 : -6,
          offset: Offset(0, (dark ? 12 : 10) * sign),
        ),
      ],
    );
  }

  /// 主输入胶囊 / Tier B 弹层四组合质感（亮/暗 × 无壁纸/有壁纸），输入框预留 1.5dp 描边防聚焦跳动。
  static BoxDecoration surface(
    AppThemeTokens tokens, {
    bool circular = false,
    BorderRadius radius = const BorderRadius.all(Radius.circular(999)),
    bool focused = false,
    bool reserveFocusBorder = false,
    bool? wallpaperActive,
    bool showShadow = true,
  }) {
    final isDark = _isDark(tokens);
    final hasWallpaper = wallpaperActive ?? _hasWallpaper(isDark);
    final base = tokens.surfaceOverlay;
    if (!hasWallpaper) {
      final normal = overlay(tokens, radius);
      return BoxDecoration(
        color: base,
        shape: circular ? BoxShape.circle : BoxShape.rectangle,
        borderRadius: circular ? null : radius,
        border: focused || reserveFocusBorder
            ? Border.all(
                color: focused ? tokens.primary : normal.border!.top.color,
                width: 1.5,
              )
            : normal.border,
        boxShadow: showShadow ? normal.boxShadow : null,
      );
    }
    final double bgAlpha;
    final Color borderColor;
    final List<BoxShadow> shadows;
    if (!isDark) {
      bgAlpha = focused ? 1.00 : 0.985;
      borderColor = focused
          ? tokens.primary.withValues(alpha: 0.34)
          : tokens.shadow.withValues(alpha: 0.12);
      shadows = [
        BoxShadow(
          color: Colors.black.withValues(alpha: focused ? 0.09 : 0.07),
          blurRadius: focused ? 4 : 3,
          spreadRadius: -1,
          offset: const Offset(0, 1),
        ),
        BoxShadow(
          color: Colors.black.withValues(alpha: focused ? 0.13 : 0.10),
          blurRadius: focused ? 14 : 12,
          spreadRadius: -2,
          offset: Offset(0, focused ? 5 : 4),
        ),
      ];
    } else {
      bgAlpha = focused ? 0.995 : 0.98;
      borderColor = focused
          ? tokens.primary.withValues(alpha: 0.50)
          : Colors.white.withValues(alpha: 0.16);
      shadows = [
        BoxShadow(
          color: Colors.black.withValues(alpha: focused ? 0.34 : 0.30),
          blurRadius: focused ? 5 : 4,
          spreadRadius: -1,
          offset: const Offset(0, 1),
        ),
        BoxShadow(
          color: Colors.black.withValues(alpha: focused ? 0.44 : 0.38),
          blurRadius: focused ? 14 : 12,
          spreadRadius: -2,
          offset: Offset(0, focused ? 5 : 4),
        ),
      ];
    }

    return BoxDecoration(
      color: base.withValues(alpha: bgAlpha),
      shape: circular ? BoxShape.circle : BoxShape.rectangle,
      borderRadius: circular ? null : radius,
      border: Border.all(
        width: focused || reserveFocusBorder ? 1.5 : 1,
        color: focused ? tokens.primary : borderColor,
      ),
      boxShadow: showShadow ? shadows : null,
    );
  }

  /// Tier A 轻量悬浮浮条 / 药丸材质：支持中性态与 `Color.alphaBlend` 语义高亮态（禁止低透明度透底字糊）。
  static BoxDecoration floatingStrip(
    AppThemeTokens tokens, {
    bool circular = false,
    BorderRadius radius = const BorderRadius.all(Radius.circular(14)),
    Color? tintAccent,
    double? tintAlpha,
    double? borderAlpha,
  }) {
    final isDark = _isDark(tokens);
    final hasWallpaper = _hasWallpaper(isDark);
    final baseOpaque = _baseSurface(tokens, isDark: isDark);

    final Color backgroundColor;
    final Color borderColor;
    if (tintAccent != null) {
      final effectiveTintAlpha = tintAlpha ?? (isDark ? 0.14 : 0.12);
      final bgAlpha = isDark ? 0.96 : (hasWallpaper ? 0.99 : 0.97);
      backgroundColor = Color.alphaBlend(
        tintAccent.withValues(alpha: effectiveTintAlpha),
        baseOpaque,
      ).withValues(alpha: bgAlpha);
      final effectiveBorderAlpha =
          borderAlpha ?? (isDark ? (hasWallpaper ? 0.45 : 0.40) : 0.35);
      borderColor = tintAccent.withValues(alpha: effectiveBorderAlpha);
    } else {
      final double bgAlpha;
      if (!isDark) {
        bgAlpha = hasWallpaper ? 0.97 : 0.94;
        borderColor = hasWallpaper
            ? tokens.shadow.withValues(alpha: borderAlpha ?? 0.10)
            : tokens.border.withValues(alpha: borderAlpha ?? 0.72);
      } else {
        bgAlpha = hasWallpaper ? 0.96 : 0.92;
        borderColor = Colors.white.withValues(
          alpha: borderAlpha ?? (hasWallpaper ? 0.14 : 0.10),
        );
      }
      backgroundColor = baseOpaque.withValues(alpha: bgAlpha);
    }

    final shadows = isDark
        ? [
            BoxShadow(
              color: Colors.black.withValues(alpha: hasWallpaper ? 0.32 : 0.24),
              blurRadius: hasWallpaper ? 8 : 6,
              spreadRadius: -1,
              offset: const Offset(0, 2),
            ),
          ]
        : [
            BoxShadow(
              color: (hasWallpaper ? Colors.black : tokens.shadow).withValues(
                alpha: hasWallpaper ? 0.09 : 0.055,
              ),
              blurRadius: hasWallpaper ? 8 : 6,
              spreadRadius: -1,
              offset: const Offset(0, 2),
            ),
          ];

    return BoxDecoration(
      color: backgroundColor,
      shape: circular ? BoxShape.circle : BoxShape.rectangle,
      borderRadius: circular ? null : radius,
      border: Border.all(width: 1.0, color: borderColor),
      boxShadow: shadows,
    );
  }

  /// Tier A 胶囊型药丸快捷材质（30~32dp 状态/模型/快捷提示小药丸）。
  static BoxDecoration floatingChip(
    AppThemeTokens tokens, {
    bool circular = false,
    Color? tintAccent,
    double? tintAlpha,
    double? borderAlpha,
  }) => floatingStrip(
    tokens,
    circular: circular,
    radius: const BorderRadius.all(Radius.circular(999)),
    tintAccent: tintAccent,
    tintAlpha: tintAlpha,
    borderAlpha: borderAlpha,
  );

  /// Tier C「回到底部 / 回到最新」动作药丸材质。
  static BoxDecoration jumpBottom(
    AppThemeTokens tokens, {
    required bool hasUnread,
  }) {
    final isDark = _isDark(tokens);
    final hasWallpaper = _hasWallpaper(isDark);
    if (hasUnread) {
      final List<BoxShadow> unreadShadows;
      if (!isDark && !hasWallpaper) {
        unreadShadows = [
          BoxShadow(
            color: tokens.shadow.withValues(alpha: 0.08),
            blurRadius: 3,
            spreadRadius: -1,
            offset: const Offset(0, 1),
          ),
          BoxShadow(
            color: tokens.shadow.withValues(alpha: 0.12),
            blurRadius: 9,
            spreadRadius: -2,
            offset: const Offset(0, 3),
          ),
        ];
      } else if (!isDark && hasWallpaper) {
        unreadShadows = [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.11),
            blurRadius: 3,
            spreadRadius: -1,
            offset: const Offset(0, 1),
          ),
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.16),
            blurRadius: 11,
            spreadRadius: -2,
            offset: const Offset(0, 4),
          ),
        ];
      } else if (isDark && !hasWallpaper) {
        unreadShadows = [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.28),
            blurRadius: 4,
            spreadRadius: -1,
            offset: const Offset(0, 1),
          ),
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.34),
            blurRadius: 10,
            spreadRadius: -2,
            offset: const Offset(0, 3),
          ),
        ];
      } else {
        unreadShadows = [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.34),
            blurRadius: 4,
            spreadRadius: -1,
            offset: const Offset(0, 1),
          ),
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.42),
            blurRadius: 12,
            spreadRadius: -2,
            offset: const Offset(0, 4),
          ),
        ];
      }
      return BoxDecoration(
        color: tokens.primary,
        borderRadius: BorderRadius.circular(999),
        boxShadow: unreadShadows,
      );
    }
    final base = _baseSurface(tokens, isDark: isDark);
    final double bgAlpha;
    final Color borderColor;
    final List<BoxShadow> shadows;
    if (!isDark && !hasWallpaper) {
      bgAlpha = 0.96;
      borderColor = tokens.border.withValues(alpha: 0.85);
      shadows = [
        BoxShadow(
          color: tokens.shadow.withValues(alpha: 0.065),
          blurRadius: 8,
          spreadRadius: -1,
          offset: const Offset(0, 2),
        ),
      ];
    } else if (!isDark && hasWallpaper) {
      bgAlpha = 0.99;
      borderColor = tokens.shadow.withValues(alpha: 0.14);
      shadows = [
        BoxShadow(
          color: Colors.black.withValues(alpha: 0.10),
          blurRadius: 10,
          spreadRadius: -1,
          offset: const Offset(0, 3),
        ),
      ];
    } else if (isDark && !hasWallpaper) {
      bgAlpha = 0.95;
      borderColor = Colors.white.withValues(alpha: 0.14);
      shadows = [
        BoxShadow(
          color: Colors.black.withValues(alpha: 0.26),
          blurRadius: 8,
          spreadRadius: -1,
          offset: const Offset(0, 2),
        ),
      ];
    } else {
      bgAlpha = 0.98;
      borderColor = Colors.white.withValues(alpha: 0.18);
      shadows = [
        BoxShadow(
          color: Colors.black.withValues(alpha: 0.34),
          blurRadius: 10,
          spreadRadius: -1,
          offset: const Offset(0, 3),
        ),
      ];
    }
    return BoxDecoration(
      color: base.withValues(alpha: bgAlpha),
      borderRadius: BorderRadius.circular(999),
      border: Border.all(width: 1.0, color: borderColor),
      boxShadow: shadows,
    );
  }

  static BoxDecoration edgeFade(
    AppThemeTokens tokens, {
    bool fromBottom = false,
    bool? wallpaperActive,
  }) {
    final isDark = _isDark(tokens);
    final hasWallpaper = wallpaperActive ?? _hasWallpaper(isDark);
    // 有壁纸时 wallpaper_layer 已自带顶/底保护带，此处降为轻量缓释避免叠加成死实双折痕。
    final double topAlpha = hasWallpaper ? 0.36 : 0.82;
    final double midAlpha = hasWallpaper ? 0.16 : 0.62;
    return BoxDecoration(
      gradient: LinearGradient(
        begin: fromBottom ? Alignment.bottomCenter : Alignment.topCenter,
        end: fromBottom ? Alignment.topCenter : Alignment.bottomCenter,
        stops: const [0, 0.28, 0.84, 1],
        colors: [
          tokens.pageBackground.withValues(alpha: topAlpha),
          tokens.pageBackground.withValues(alpha: midAlpha),
          tokens.pageBackground.withValues(alpha: 0),
          tokens.pageBackground.withValues(alpha: 0),
        ],
      ),
    );
  }

  static BoxDecoration panel(AppThemeTokens tokens, {AppRadiusTokens? radii}) =>
      surface(
        tokens,
        radius: radii?.xlRadius ?? AppRadiusTokens.standard.lgRadius,
      );

  /// Tier 0 轻透附属材质：零阴影、轻透底、极克制 0.5dp 轮廓，专供输入框上方元信息行与快捷轻签。
  static BoxDecoration subtleMetaStrip(
    AppThemeTokens tokens, {
    bool circular = false,
    BorderRadius radius = const BorderRadius.all(Radius.circular(999)),
    Color? tintAccent,
    bool interactiveHairline = false,
  }) {
    final isDark = _isDark(tokens);
    final hasWallpaper = _hasWallpaper(isDark);
    final Color fill;
    final Border? border;

    if (tintAccent != null) {
      final baseTint = Color.alphaBlend(
        tintAccent.withValues(alpha: isDark ? 0.14 : 0.10),
        isDark ? tokens.pageBackground : tokens.surface,
      );
      final double alpha = switch ((isDark, hasWallpaper)) {
        (false, false) => 0.78,
        (false, true) => 0.82,
        (true, false) => 0.72,
        (true, true) => 0.62,
      };
      fill = baseTint.withValues(alpha: alpha);
      border = Border.all(
        width: 0.5,
        color: tintAccent.withValues(alpha: isDark ? 0.22 : 0.18),
      );
    } else if (!isDark && !hasWallpaper) {
      fill = tokens.surface.withValues(
        alpha: interactiveHairline ? 0.72 : 0.64,
      );
      border = interactiveHairline
          ? Border.all(width: 0.5, color: tokens.border.withValues(alpha: 0.55))
          : null;
    } else if (!isDark && hasWallpaper) {
      fill = tokens.surface.withValues(alpha: 0.78);
      border = Border.all(
        width: 0.5,
        color: tokens.shadow.withValues(alpha: 0.08),
      );
    } else if (isDark && !hasWallpaper) {
      fill = tokens.surface.withValues(alpha: 0.64);
      border = interactiveHairline
          ? Border.all(width: 0.5, color: Colors.white.withValues(alpha: 0.06))
          : null;
    } else {
      // 暗色壁纸用 pageBackground 替代 surfaceRaised，告别 96% 黑砖并保留文字可读性。
      fill = tokens.pageBackground.withValues(alpha: 0.54);
      border = Border.all(
        width: 0.5,
        color: Colors.white.withValues(alpha: 0.08),
      );
    }

    return BoxDecoration(
      color: fill,
      shape: circular ? BoxShape.circle : BoxShape.rectangle,
      borderRadius: circular ? null : radius,
      border: border,
      boxShadow: const [],
    );
  }

  /// Tier 0 可交互轻签/圆钮快捷入口，零阴影、带 0.5dp 极细轮廓线。
  static BoxDecoration subtleChip(
    AppThemeTokens tokens, {
    bool circular = false,
    Color? tintAccent,
  }) => subtleMetaStrip(
    tokens,
    circular: circular,
    tintAccent: tintAccent,
    interactiveHairline: true,
  );
}
