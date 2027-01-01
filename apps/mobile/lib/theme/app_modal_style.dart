import 'package:flutter/material.dart';

import 'app_wallpaper_probe.dart';
import 'app_floating_style.dart';
import 'app_settings_style.dart';
import 'app_theme_tokens.dart';

/// 弹层使用实体表面与双层柔和投影，不透出正文，也不采样或模糊长会话。
abstract final class AppModalStyle {
  static const popoverOuterRadius = 20.0;
  static const popoverItemRadius = 12.0;
  static const popoverPadding = EdgeInsets.all(6);
  static const popoverGap = 8.0;
  static const popoverSafeInset = 12.0;
  static const popoverMaxHeight = 360.0;

  static Color popoverSurface(AppThemeTokens t) => t.surfaceOverlay;

  static BoxDecoration popoverDecoration(
    AppThemeTokens t, {
    bool? wallpaper,
    bool downward = true,
    double radius = popoverOuterRadius,
  }) {
    final dark = isDark(t);
    final paper = wallpaper ?? hasWallpaper(dark);
    if (!paper) {
      return AppFloatingStyle.overlay(
        t,
        BorderRadius.circular(radius),
        downward: downward,
      );
    }
    const shadow = Colors.black;
    final (contact, diffuse, blur, offset) = dark
        ? (.40, .58, 28.0, 12.0)
        : (.10, .18, 24.0, 10.0);
    return BoxDecoration(
      color: popoverSurface(t),
      borderRadius: BorderRadius.circular(radius),
      border: Border.all(
        color: (dark ? Colors.white : t.shadow).withValues(
          alpha: dark ? .14 : .1,
        ),
      ),
      boxShadow: [
        BoxShadow(
          color: shadow.withValues(alpha: contact),
          blurRadius: dark ? 6 : 5,
          spreadRadius: -1,
          offset: const Offset(0, 2),
        ),
        BoxShadow(
          color: shadow.withValues(alpha: diffuse),
          blurRadius: blur,
          offset: Offset(0, downward ? offset : 8),
        ),
      ],
    );
  }

  static const double sheetOuterRadius = 24;
  static const double sheetSectionRadius = 16;
  static const double sheetHorizontalInset = 12;
  static const double sheetMaxWidth = 440;
  static const double sheetSectionGap = 10;
  static const double sheetDangerGap = 14;
  static const double sheetHandleWidth = 36;
  static const double sheetHandleTop = 10;
  static const double sheetHandleHeight = 4;
  static const double sheetContentTop = 28;

  static const double processSheetHorizontalInset = 12;
  static const double processSheetMaxWidth = 520;

  /// 三档内容自适应弹窗封顶高度比例（均无强制下限，短内容紧贴包裹，超限平滑内滚）。
  static const double lightMenuSheetMaxHeightRatio = 0.72;
  static const double liveDetailSheetMaxHeightRatio = 0.78;
  static const double formManagerSheetMaxHeightRatio = 0.85;

  static const double dialogOuterRadius = 26;
  static const double dialogHorizontalInset = 24;
  static const double dialogMinWidth = 280;
  static const double dialogMaxWidth = 380;

  static const double elevation = 3;

  static bool isDark(AppThemeTokens tokens) =>
      ThemeData.estimateBrightnessForColor(tokens.pageBackground) ==
      Brightness.dark;

  static bool hasWallpaper(bool dark) =>
      hasActiveAppWallpaper(dark ? Brightness.dark : Brightness.light);

  static Color shadowColor(AppThemeTokens tokens) =>
      tokens.shadow.withValues(alpha: 0.16);

  static Color surface(AppThemeTokens tokens) => tokens.surfaceOverlay;

  static Color iconPlateColor(AppThemeTokens tokens) =>
      isDark(tokens) ? Colors.white.withValues(alpha: 0.07) : tokens.surface;

  static Color statusPillColor(AppThemeTokens tokens) =>
      isDark(tokens) ? Colors.white.withValues(alpha: 0.08) : tokens.surface;

  static Color innerDividerColor(AppThemeTokens tokens) => isDark(tokens)
      ? Colors.white.withValues(alpha: 0.08)
      : tokens.border.withValues(alpha: 0.58);

  static Color handleColor(AppThemeTokens tokens) =>
      tokens.textPrimary.withValues(alpha: isDark(tokens) ? 0.20 : 0.16);

  static Color barrier(AppThemeTokens tokens) {
    final dark = isDark(tokens);
    final wall = hasWallpaper(dark);
    if (dark) {
      return Colors.black.withValues(alpha: wall ? 0.64 : 0.56);
    }
    return tokens.shadow.withValues(alpha: wall ? 0.32 : 0.26);
  }

  /// 亮/暗 × 默认/壁纸 四组合真悬浮弹层容器材质，遵守零外边框与无模糊铁律。
  static BoxDecoration sheetDecoration(
    AppThemeTokens tokens, {
    bool? isDark,
    bool? hasWallpaper,
    double radius = sheetOuterRadius,
    Color? backgroundColor,
  }) {
    final dark = isDark ?? AppModalStyle.isDark(tokens);
    final wall = hasWallpaper ?? AppModalStyle.hasWallpaper(dark);
    if (!wall) {
      return AppFloatingStyle.overlay(
        tokens,
        BorderRadius.circular(radius),
      ).copyWith(color: backgroundColor);
    }
    final border = Border.all(
      color: (dark ? Colors.white : tokens.shadow).withValues(
        alpha: dark ? .14 : .10,
      ),
    );
    final shadows = [
      BoxShadow(
        color: Colors.black.withValues(alpha: dark ? .42 : .12),
        blurRadius: 8,
        spreadRadius: -1,
        offset: const Offset(0, 2),
      ),
      BoxShadow(
        color: Colors.black.withValues(alpha: dark ? .62 : .20),
        blurRadius: dark ? 36 : 30,
        offset: Offset(0, dark ? 14 : 12),
      ),
    ];

    return BoxDecoration(
      color: backgroundColor ?? surface(tokens),
      borderRadius: BorderRadius.circular(radius),
      border: border,
      boxShadow: shadows,
    );
  }

  /// 方案 B 鲜明潮酷弹层入退场节奏；系统开启减弱动效时降级为 120ms 轻柔过渡。
  static AnimationStyle sheetAnimationStyle(
    BuildContext context, {
    Duration enterDuration = const Duration(milliseconds: 240),
    Duration exitDuration = const Duration(milliseconds: 180),
  }) {
    if (MediaQuery.disableAnimationsOf(context)) {
      return const AnimationStyle(
        duration: Duration(milliseconds: 120),
        reverseDuration: Duration(milliseconds: 120),
        curve: Curves.easeOut,
        reverseCurve: Curves.easeIn,
      );
    }
    return AnimationStyle(
      duration: enterDuration,
      reverseDuration: exitDuration,
      curve: Curves.easeOutCubic,
      reverseCurve: Curves.easeInCubic,
    );
  }

  static RoundedRectangleBorder shape(
    AppThemeTokens tokens, {
    bool menu = false,
  }) {
    final dark = isDark(tokens);
    final wall = hasWallpaper(dark);
    final BorderSide side;
    if (dark) {
      side = BorderSide(
        color: Colors.white.withValues(alpha: wall ? 0.14 : 0.10),
        width: 1,
      );
    } else if (wall) {
      side = BorderSide(color: tokens.shadow.withValues(alpha: 0.10), width: 1);
    } else {
      side = BorderSide.none;
    }
    return RoundedRectangleBorder(
      borderRadius: const BorderRadius.all(Radius.circular(sheetOuterRadius)),
      side: menu ? BorderSide.none : side,
    );
  }

  static ButtonStyle dialogDangerButtonStyle(AppThemeTokens tokens) =>
      ButtonStyle(
        minimumSize: const WidgetStatePropertyAll(Size(88, 46)),
        padding: const WidgetStatePropertyAll(
          EdgeInsets.symmetric(horizontal: 18, vertical: 12),
        ),
        shape: const WidgetStatePropertyAll<OutlinedBorder>(StadiumBorder()),
        elevation: const WidgetStatePropertyAll(0),
        backgroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.disabled)
              ? tokens.motion.stopActionBg.withValues(alpha: 0.45)
              : tokens.motion.stopActionBg,
        ),
        foregroundColor: WidgetStatePropertyAll(tokens.motion.stopActionFg),
      );

  static ButtonStyle dialogCancelButtonStyle(AppThemeTokens tokens) =>
      ButtonStyle(
        minimumSize: const WidgetStatePropertyAll(Size(88, 46)),
        padding: const WidgetStatePropertyAll(
          EdgeInsets.symmetric(horizontal: 18, vertical: 12),
        ),
        shape: const WidgetStatePropertyAll<OutlinedBorder>(StadiumBorder()),
        elevation: const WidgetStatePropertyAll(0),
        backgroundColor: WidgetStatePropertyAll(tokens.surfaceSoft),
        foregroundColor: WidgetStateProperty.resolveWith(
          (states) => tokens.textPrimary.withValues(
            alpha: states.contains(WidgetState.disabled) ? 0.40 : 1,
          ),
        ),
      );

  static DialogThemeData dialogTheme(AppThemeTokens tokens) => DialogThemeData(
    backgroundColor: surface(tokens),
    surfaceTintColor: Colors.transparent,
    shadowColor: shadowColor(tokens),
    barrierColor: barrier(tokens),
    elevation: elevation,
    shape: shape(tokens),
    insetPadding: const EdgeInsets.symmetric(
      horizontal: dialogHorizontalInset,
      vertical: 20,
    ),
    constraints: const BoxConstraints(
      minWidth: dialogMinWidth,
      maxWidth: dialogMaxWidth,
    ),
    clipBehavior: Clip.antiAlias,
    titleTextStyle: TextStyle(
      fontFamily: 'AlibabaPuHuiTi',
      fontSize: 17.5,
      fontWeight: FontWeight.w700,
      color: tokens.textPrimary,
    ),
    contentTextStyle: TextStyle(
      fontFamily: 'AlibabaPuHuiTi',
      fontSize: 14,
      height: 1.55,
      color: tokens.textSecondary,
    ),
  );

  static PopupMenuThemeData popupMenuTheme(AppThemeTokens tokens) =>
      PopupMenuThemeData(
        color: surface(tokens),
        surfaceTintColor: Colors.transparent,
        shadowColor: tokens.shadow.withValues(alpha: 0.12),
        elevation: elevation,
        shape: shape(tokens, menu: true),
      );

  static BoxDecoration menuDecoration(AppThemeTokens tokens) =>
      AppFloatingStyle.panel(tokens).copyWith(
        color: surface(tokens),
        borderRadius: const BorderRadius.all(Radius.circular(sheetOuterRadius)),
      );

  /// 弹层内表单与设置共用圆角层级，不影响页面消息和编辑器密度。
  static ThemeData contentTheme(ThemeData base, AppThemeTokens tokens) {
    base = AppSettingsStyle.theme(base, tokens);
    const size = WidgetStatePropertyAll(Size(88, 44));
    const padding = WidgetStatePropertyAll(
      EdgeInsets.symmetric(horizontal: 16),
    );
    const pillShape = WidgetStatePropertyAll<OutlinedBorder>(
      AppFloatingStyle.actionShape,
    );
    ButtonStyle buttons(ButtonStyle? original) =>
        (original ?? const ButtonStyle()).copyWith(
          minimumSize: size,
          padding: padding,
          shape: pillShape,
          elevation: const WidgetStatePropertyAll(0),
        );
    return base.copyWith(
      dialogTheme: dialogTheme(tokens),
      listTileTheme: base.listTileTheme.copyWith(
        shape: const RoundedRectangleBorder(
          borderRadius: AppSettingsStyle.controlRadius,
        ),
      ),
      textTheme: base.textTheme.copyWith(
        titleLarge: base.textTheme.titleLarge?.copyWith(
          fontSize: 18,
          fontWeight: FontWeight.w600,
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: buttons(base.filledButtonTheme.style),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: buttons(base.outlinedButtonTheme.style),
      ),
      textButtonTheme: TextButtonThemeData(
        style: buttons(base.textButtonTheme.style).copyWith(
          foregroundColor: WidgetStateProperty.resolveWith(
            (states) => tokens.textPrimary.withValues(
              alpha: states.contains(WidgetState.disabled) ? 0.38 : 1,
            ),
          ),
          backgroundColor: WidgetStatePropertyAll(tokens.surfaceSoft),
        ),
      ),
    );
  }
}
