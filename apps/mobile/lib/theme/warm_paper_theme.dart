import 'app_radius_tokens.dart';
import 'package:flutter/material.dart';

import 'app_button_style.dart';
import 'app_composer_theme.dart';
import 'app_layout_tokens.dart';
import 'app_modal_style.dart';
import 'app_theme_tokens.dart';

/// 暖纸浅色：用温暖中性色建立层次，彩色仅承担语义状态。
abstract final class WarmPaperTheme {
  static final tokens = AppThemeTokens.professionalLight.copyWith(
    pageBackground: const Color(0xFFEFECE5),
    pageBackgroundAlt: const Color(0xFFECEBE5),
    surface: const Color(0xFFFFFFFF),
    surfaceSoft: const Color(0xFFE7E4DC),
    surfaceWell: const Color(0xFFE2DED5),
    surfaceRaised: const Color(0xFFFFFFFF),
    primary: const Color(0xFFB04E35),
    primarySoft: const Color(0xFFF6EBE7),
    onDarkAction: const Color(0xFFFFFDFB),
    accent: const Color(0xFF57554F),
    accentSoft: const Color(0xFFF2F0EB),
    textPrimary: const Color(0xFF20201E),
    textSecondary: const Color(0xFF5B5954),
    // 辅助文字在 surfaceWell (#E8E6DF) / pageBackground / surface 上均保持 >= 4.5:1 对比度。
    textMuted: const Color(0xFF63605A),
    border: const Color(0xFFE3E1DC),
    shadow: const Color(0xFF20201E),
    neutral: const Color(0xFF6B6862),
    neutralSoft: const Color(0xFFF0EFEB),
    info: const Color(0xFF1D4ED8),
    infoSoft: const Color(0xFFEFF6FF),
    infoBorder: const Color(0xFFBFDBFE),
    success: const Color(0xFF1F7A4D),
    successSoft: const Color(0xFFECFDF3),
    successBorder: const Color(0xFFBBF7D0),
    warning: const Color(0xFFB45309),
    warningSoft: const Color(0xFFFFFBEB),
    warningBorder: const Color(0xFFFDE68A),
    danger: const Color(0xFFC23B32),
    dangerSoft: const Color(0xFFFEF2F2),
    dangerBorder: const Color(0xFFFECACA),
    commandGit: const Color(0xFF57554F),
    commandShell: const Color(0xFF45433F),
    commandDiff: const Color(0xFF20744A),
    mascotWorking: const AppMascotTokens(
      halo: Color(0xFFE7E4DE),
      start: Color(0xFFF8F7F4),
      middle: Color(0xFFBDB9B0),
      end: Color(0xFF68655F),
      shadow: Color(0xFF2E2D2A),
      badge: Color(0xFFF0EFEB),
      eye: Color(0xFF20201E),
    ),
    motion: AppMotionVisualTokens.warmPaper,
  );

  static ThemeData apply(ThemeData base) {
    const panelShape = RoundedRectangleBorder(
      borderRadius: AppLayoutTokens.panelRadius,
    );
    final scheme = base.colorScheme.copyWith(
      onPrimary: tokens.onDarkAction,
      primaryContainer: tokens.primarySoft,
      onPrimaryContainer: tokens.primary,
      onSecondary: Colors.white,
      secondaryContainer: tokens.accentSoft,
      onSecondaryContainer: tokens.accent,
      tertiary: tokens.accent,
      onTertiary: Colors.white,
      tertiaryContainer: tokens.neutralSoft,
      onTertiaryContainer: tokens.textPrimary,
      errorContainer: tokens.dangerSoft,
      onErrorContainer: tokens.danger,
      onError: Colors.white,
      surfaceDim: const Color(0xFFE5E3DE),
      surfaceBright: Colors.white,
      surfaceContainerLowest: Colors.white,
      surfaceContainerLow: const Color(0xFFFAF9F6),
      surfaceContainer: tokens.surfaceSoft,
      surfaceContainerHigh: tokens.surfaceWell,
      surfaceContainerHighest: const Color(0xFFE4E2DA),
      surfaceTint: Colors.transparent,
      inverseSurface: tokens.primary,
      onInverseSurface: tokens.onDarkAction,
      inversePrimary: const Color(0xFFE7E5E0),
      shadow: tokens.shadow,
    );
    BoxDecoration composer({
      required Color border,
      required double opacity,
      required double blurRadius,
      required Offset offset,
    }) => BoxDecoration(
      color: tokens.surface,
      borderRadius: const BorderRadius.all(
        Radius.circular(AppLayoutTokens.radiusSheet),
      ),
      border: Border.all(width: 1.0, color: border),
      boxShadow: [
        BoxShadow(
          color: tokens.shadow.withValues(alpha: opacity),
          blurRadius: blurRadius,
          spreadRadius: -2,
          offset: offset,
        ),
      ],
    );

    return base.copyWith(
      colorScheme: scheme,
      textTheme: base.textTheme.copyWith(
        headlineMedium: base.textTheme.headlineMedium?.copyWith(
          fontWeight: FontWeight.w600,
          letterSpacing: -0.5,
        ),
        headlineSmall: base.textTheme.headlineSmall?.copyWith(
          fontWeight: FontWeight.w600,
        ),
        titleLarge: base.textTheme.titleLarge?.copyWith(
          fontWeight: FontWeight.w600,
          letterSpacing: -0.3,
        ),
        labelLarge: base.textTheme.labelLarge?.copyWith(
          fontWeight: FontWeight.w500,
        ),
      ),
      extensions: [
        AppRadiusTokens.standard,
        tokens,
        AppComposerTheme(
          idle: composer(
            border: tokens.border.withValues(alpha: 0.72),
            opacity: 0.045,
            blurRadius: 8,
            offset: const Offset(0, 2),
          ),
          focused: composer(
            border: tokens.primary.withValues(alpha: 0.24),
            opacity: 0.075,
            blurRadius: 10,
            offset: const Offset(0, 3),
          ),
        ),
      ],
      cardTheme: base.cardTheme.copyWith(
        color: tokens.surface,
        surfaceTintColor: Colors.transparent,
        shadowColor: Colors.transparent,
        elevation: 0,
        clipBehavior: Clip.antiAlias,
        shape: panelShape,
      ),
      dialogTheme: AppModalStyle.dialogTheme(tokens),
      filledButtonTheme: FilledButtonThemeData(
        style: AppButtonStyle.action.merge(
          FilledButton.styleFrom(
            backgroundColor: tokens.primary,
            foregroundColor: tokens.onDarkAction,
            elevation: 0,
          ),
        ),
      ),
      inputDecorationTheme: base.inputDecorationTheme.copyWith(
        // 明暗不对称输入底：浅色清亮白底 + 0.5dp 轻微边，消除灰闷感。
        fillColor: tokens.surface,
        hintStyle: TextStyle(color: tokens.textMuted),
        border: OutlineInputBorder(
          borderRadius: AppLayoutTokens.controlRadius,
          borderSide: BorderSide(
            color: tokens.border.withValues(alpha: 0.78),
            width: 0.5,
          ),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: AppLayoutTokens.controlRadius,
          borderSide: BorderSide(
            color: tokens.border.withValues(alpha: 0.78),
            width: 0.5,
          ),
        ),
        disabledBorder: OutlineInputBorder(
          borderRadius: AppLayoutTokens.controlRadius,
          borderSide: BorderSide(
            color: tokens.border.withValues(alpha: 0.78),
            width: 0.5,
          ),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: AppLayoutTokens.controlRadius,
          borderSide: BorderSide(color: tokens.primary.withValues(alpha: 0.42)),
        ),
      ),
      textSelectionTheme: TextSelectionThemeData(
        cursorColor: tokens.primary,
        selectionColor: tokens.primary.withValues(alpha: 0.12),
        selectionHandleColor: tokens.primary,
      ),
      popupMenuTheme: AppModalStyle.popupMenuTheme(tokens),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: tokens.surface,
        surfaceTintColor: Colors.transparent,
        indicatorColor: tokens.primarySoft,
        elevation: 0,
      ),
      dividerTheme: DividerThemeData(
        color: tokens.border.withValues(alpha: 0.62),
      ),
    );
  }
}
