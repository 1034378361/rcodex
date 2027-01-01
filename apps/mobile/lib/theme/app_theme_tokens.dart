import 'package:flutter/material.dart';

import 'app_composer_theme.dart';
import 'app_motion_and_mascot_tokens.dart';
export 'app_motion_and_mascot_tokens.dart';

part 'drawer_palette.dart';

@immutable
class AppThemeTokens extends ThemeExtension<AppThemeTokens> {
  const AppThemeTokens({
    this.packActive = false,
    this.userBubble,
    this.accentPreset = AppAccentPreset.vermilion,
    required this.pageBackground,
    required this.pageBackgroundAlt,
    required this.surface,
    required this.surfaceSoft,
    this.surfaceWell = const Color(0xFFE2DED5),
    required this.surfaceRaised,
    required this.primary,
    required this.primarySoft,
    required this.accent,
    required this.accentSoft,
    this.info = const Color(0xFF1D4ED8),
    this.infoSoft = const Color(0xFFEFF6FF),
    this.infoBorder = const Color(0xFFBFDBFE),
    required this.warning,
    this.warningText = const Color(0xFFB45309),
    required this.warningSoft,
    required this.warningBorder,
    required this.success,
    required this.successSoft,
    this.successBorder = const Color(0xFFBBF7D0),
    required this.danger,
    this.dangerText = const Color(0xFFC23B32),
    required this.dangerSoft,
    required this.dangerBorder,
    required this.textPrimary,
    required this.textSecondary,
    required this.textMuted,
    required this.border,
    required this.shadow,
    required this.neutral,
    required this.neutralSoft,
    required this.commandGit,
    required this.commandShell,
    required this.commandDiff,
    required this.onDarkAction,
    required this.mascotIdle,
    required this.mascotWorking,
    required this.mascotWaiting,
    required this.mascotError,
    this.motion = AppMotionVisualTokens.professionalLight,
  });

  final bool packActive;
  final Color? userBubble;
  final AppAccentPreset accentPreset;
  final Color pageBackground;
  final Color pageBackgroundAlt;
  final Color surface;
  final Color surfaceSoft;

  /// 内嵌凹槽色：用于暗色输入框、分段轨、骨架底与次级槽位，严格低于 surface。
  final Color surfaceWell;
  final Color surfaceRaised;
  Color get surfaceOverlay {
    if (ThemeData.estimateBrightnessForColor(pageBackground) ==
        Brightness.light) {
      return surface;
    }
    if (surfaceRaised == warmCharcoal.surfaceRaised && !packActive) {
      return const Color(0xFF32322E);
    }
    if (surfaceRaised == developerDark.surfaceRaised && !packActive) {
      return const Color(0xFF21304E);
    }
    return Color.lerp(surfaceRaised, Colors.white, .03)!;
  }

  final Color primary;
  final Color primarySoft;
  final Color accent;
  final Color accentSoft;
  final Color info;
  final Color infoSoft;
  final Color infoBorder;
  final Color warning;

  /// 软底警告文字专用色（确保四套主题对比度 >= 4.5:1）。
  final Color warningText;
  final Color warningSoft;
  final Color warningBorder;
  final Color success;
  final Color successSoft;
  final Color successBorder;
  final Color danger;

  /// 软底危险文字专用色（确保四套主题对比度 >= 4.5:1）。
  final Color dangerText;
  final Color dangerSoft;
  final Color dangerBorder;
  final Color textPrimary;
  final Color textSecondary;
  final Color textMuted;
  final Color border;
  final Color shadow;
  final Color neutral;
  final Color neutralSoft;
  final Color commandGit, commandShell, commandDiff;
  final Color onDarkAction;
  final AppMascotTokens mascotIdle;
  final AppMascotTokens mascotWorking;
  final AppMascotTokens mascotWaiting;
  final AppMascotTokens mascotError;
  final AppMotionVisualTokens motion;

  static const professionalLight = AppThemeTokens(
    pageBackground: Color(0xFFEEF2F6),
    pageBackgroundAlt: Color(0xFFEDF2F7),
    surface: Color(0xFFFFFFFF),
    surfaceSoft: Color(0xFFE5EBF2),
    surfaceWell: Color(0xFFDFE6EF),
    surfaceRaised: Color(0xFFFFFFFF),
    primary: Color(0xFF2563EB),
    primarySoft: Color(0xFFEAF2FF),
    accent: Color(0xFF334155),
    accentSoft: Color(0xFFE8EEF6),
    info: Color(0xFF1D4ED8),
    infoSoft: Color(0xFFEFF6FF),
    infoBorder: Color(0xFFBFDBFE),
    warning: Color(0xFFD97706),
    warningText: Color(0xFFB45309),
    warningSoft: Color(0xFFFFF7ED),
    warningBorder: Color(0xFFFED7AA),
    success: Color(0xFF15803D),
    successSoft: Color(0xFFECFDF3),
    successBorder: Color(0xFFBBF7D0),
    danger: Color(0xFFDC2626),
    dangerText: Color(0xFFC23B32),
    dangerSoft: Color(0xFFFEF2F2),
    dangerBorder: Color(0xFFFECACA),
    textPrimary: Color(0xFF111827),
    textSecondary: Color(0xFF475569),
    textMuted: Color(0xFF556377),
    border: Color(0xFFD8E0EA),
    shadow: Color(0xFF111827),
    neutral: Color(0xFF556377),
    neutralSoft: Color(0xFFF1F5FA),
    commandGit: Color(0xFF2563EB),
    commandShell: Color(0xFF334155),
    commandDiff: Color(0xFF0891B2),
    onDarkAction: Color(0xFFFFFFFF),
    mascotIdle: AppMascotTokens(
      halo: Color(0xFFB8EAD8),
      start: Color(0xFFE8FFF5),
      middle: Color(0xFF9FE7C8),
      end: Color(0xFF3A9F7F),
      shadow: Color(0xFF2F7D66),
      badge: Color(0xFFD7F8C7),
      eye: Color(0xFF315D52),
    ),
    mascotWorking: AppMascotTokens(
      halo: Color(0xFFBFD3FF),
      start: Color(0xFFEAF1FF),
      middle: Color(0xFF3775FF),
      end: Color(0xFF2563EB),
      shadow: Color(0xFF1D4ED8),
      badge: Color(0xFFE8EEF7),
      eye: Color(0xFF111827),
    ),
    mascotWaiting: AppMascotTokens(
      halo: Color(0xFFFFC46B),
      start: Color(0xFFFFF2CC),
      middle: Color(0xFFF59E0B),
      end: Color(0xFFD97706),
      shadow: Color(0xFFB45309),
      badge: Color(0xFFFF8A65),
      eye: Color(0xFF6F3F00),
    ),
    mascotError: AppMascotTokens(
      halo: Color(0xFFDC2626),
      start: Color(0xFFFEF2F2),
      middle: Color(0xFFFB7185),
      end: Color(0xFFDC2626),
      shadow: Color(0xFFDC2626),
      badge: Color(0xFFFFD0CC),
      eye: Color(0xFF6B1A14),
    ),
    motion: AppMotionVisualTokens.professionalLight,
  );

  static const developerDark = AppThemeTokens(
    pageBackground: Color(0xFF0B1020),
    pageBackgroundAlt: Color(0xFF101827),
    surface: Color(0xFF131C2E),
    surfaceSoft: Color(0xFF1C273B),
    surfaceWell: Color(0xFF0F1629),
    surfaceRaised: Color(0xFF1B2740),
    primary: Color(0xFF38BDF8),
    primarySoft: Color(0xFF102A3A),
    accent: Color(0xFF22D3EE),
    accentSoft: Color(0xFF123B49),
    info: Color(0xFF38BDF8),
    infoSoft: Color(0xFF102A3A),
    infoBorder: Color(0xFF1E4E68),
    warning: Color(0xFFF59E0B),
    warningText: Color(0xFFF59E0B),
    warningSoft: Color(0xFF3A2A10),
    warningBorder: Color(0xFF7C4A03),
    success: Color(0xFF34D399),
    successSoft: Color(0xFF123629),
    successBorder: Color(0xFF1B5E43),
    danger: Color(0xFFFB7185),
    dangerText: Color(0xFFFB7185),
    dangerSoft: Color(0xFF421820),
    dangerBorder: Color(0xFF7F1D1D),
    textPrimary: Color(0xFFE5EDF7),
    textSecondary: Color(0xFFCBD5E1),
    textMuted: Color(0xFF94A3B8),
    border: Color(0xFF263244),
    shadow: Color(0xFF000000),
    neutral: Color(0xFF94A3B8),
    neutralSoft: Color(0xFF1E293B),
    commandGit: Color(0xFF38BDF8),
    commandShell: Color(0xFF22D3EE),
    commandDiff: Color(0xFFA78BFA),
    onDarkAction: Color(0xFF0B1020),
    mascotIdle: AppMascotTokens(
      halo: Color(0xFF22C55E),
      start: Color(0xFF123629),
      middle: Color(0xFF34D399),
      end: Color(0xFF16A34A),
      shadow: Color(0xFF052E16),
      badge: Color(0xFF14532D),
      eye: Color(0xFFE5EDF7),
    ),
    mascotWorking: AppMascotTokens(
      halo: Color(0xFF22D3EE),
      start: Color(0xFF123B49),
      middle: Color(0xFF22D3EE),
      end: Color(0xFF0891B2),
      shadow: Color(0xFF083344),
      badge: Color(0xFF3A2A10),
      eye: Color(0xFFE5EDF7),
    ),
    mascotWaiting: AppMascotTokens(
      halo: Color(0xFFF59E0B),
      start: Color(0xFF3A2A10),
      middle: Color(0xFFF59E0B),
      end: Color(0xFFD97706),
      shadow: Color(0xFF451A03),
      badge: Color(0xFF421820),
      eye: Color(0xFFFFF7ED),
    ),
    mascotError: AppMascotTokens(
      halo: Color(0xFFFB7185),
      start: Color(0xFF421820),
      middle: Color(0xFFFB7185),
      end: Color(0xFFDC2626),
      shadow: Color(0xFF450A0A),
      badge: Color(0xFF7F1D1D),
      eye: Color(0xFFFFE4E6),
    ),
    motion: AppMotionVisualTokens.developerDark,
  );

  /// 暖炭深色：与 Console v2 暗色同源，严守 凹槽 < 画布 < 卡片 < 软底 < 浮层 递增光学海拔。
  static const warmCharcoal = AppThemeTokens(
    pageBackground: Color(0xFF10100F),
    pageBackgroundAlt: Color(0xFF181816),
    surface: Color(0xFF1F1F1D),
    surfaceSoft: Color(0xFF2B2B28),
    surfaceWell: Color(0xFF171715),
    surfaceRaised: Color(0xFF2A2A27),
    primary: Color(0xFFDC785A),
    primarySoft: Color(0xFF2E201C),
    accent: Color(0xFFB4B3AE),
    accentSoft: Color(0xFF262624),
    info: Color(0xFF60A5FA),
    infoSoft: Color(0x2460A5FA),
    infoBorder: Color(0x4760A5FA),
    warning: Color(0xFFFBBF24),
    warningText: Color(0xFFFBBF24),
    warningSoft: Color(0x26FBBF24),
    warningBorder: Color(0x57FBBF24),
    success: Color(0xFF4ADE80),
    successSoft: Color(0x244ADE80),
    successBorder: Color(0x474ADE80),
    danger: Color(0xFFF87171),
    dangerText: Color(0xFFF87171),
    dangerSoft: Color(0x26F87171),
    dangerBorder: Color(0x57F87171),
    textPrimary: Color(0xFFF2F2EF),
    textSecondary: Color(0xFFB4B3AE),
    textMuted: Color(0xFF93928D),
    border: Color(0xFF2C2C2A),
    shadow: Color(0xFF000000),
    neutral: Color(0xFF93928D),
    neutralSoft: Color(0xFF282825),
    commandGit: Color(0xFFB4B3AE),
    commandShell: Color(0xFFECECE8),
    commandDiff: Color(0xFF4ADE80),
    onDarkAction: Color(0xFF171210),
    mascotIdle: AppMascotTokens(
      halo: Color(0xFF2D4A3C),
      start: Color(0xFF1B2E24),
      middle: Color(0xFF4ADE80),
      end: Color(0xFF1F7A4D),
      shadow: Color(0xFF0F1E16),
      badge: Color(0xFF1F382B),
      eye: Color(0xFFF2F2EF),
    ),
    mascotWorking: AppMascotTokens(
      halo: Color(0xFF3A3A36),
      start: Color(0xFF2C2C29),
      middle: Color(0xFFB4B3AE),
      end: Color(0xFFECECE8),
      shadow: Color(0xFF141413),
      badge: Color(0xFF282825),
      eye: Color(0xFF181816),
    ),
    mascotWaiting: AppMascotTokens(
      halo: Color(0xFF6B4C16),
      start: Color(0xFF382B14),
      middle: Color(0xFFFBBF24),
      end: Color(0xFFD97706),
      shadow: Color(0xFF261A07),
      badge: Color(0xFF473312),
      eye: Color(0xFFFFFBEB),
    ),
    mascotError: AppMascotTokens(
      halo: Color(0xFF702828),
      start: Color(0xFF3B1A1A),
      middle: Color(0xFFF87171),
      end: Color(0xFFC23B32),
      shadow: Color(0xFF291010),
      badge: Color(0xFF522020),
      eye: Color(0xFFFEF2F2),
    ),
    motion: AppMotionVisualTokens.warmCharcoal,
  );

  @override
  AppThemeTokens copyWith({
    bool? packActive,
    Color? userBubble,
    AppAccentPreset? accentPreset,
    Color? pageBackground,
    Color? pageBackgroundAlt,
    Color? surface,
    Color? surfaceSoft,
    Color? surfaceWell,
    Color? surfaceRaised,
    Color? primary,
    Color? primarySoft,
    Color? accent,
    Color? accentSoft,
    Color? info,
    Color? infoSoft,
    Color? infoBorder,
    Color? warning,
    Color? warningText,
    Color? warningSoft,
    Color? warningBorder,
    Color? success,
    Color? successSoft,
    Color? successBorder,
    Color? danger,
    Color? dangerText,
    Color? dangerSoft,
    Color? dangerBorder,
    Color? textPrimary,
    Color? textSecondary,
    Color? textMuted,
    Color? border,
    Color? shadow,
    Color? neutral,
    Color? neutralSoft,
    Color? commandGit,
    Color? commandShell,
    Color? commandDiff,
    Color? onDarkAction,
    AppMascotTokens? mascotIdle,
    AppMascotTokens? mascotWorking,
    AppMascotTokens? mascotWaiting,
    AppMascotTokens? mascotError,
    AppMotionVisualTokens? motion,
  }) {
    return AppThemeTokens(
      packActive: packActive ?? this.packActive,
      userBubble: userBubble ?? this.userBubble,
      accentPreset: accentPreset ?? this.accentPreset,
      pageBackground: pageBackground ?? this.pageBackground,
      pageBackgroundAlt: pageBackgroundAlt ?? this.pageBackgroundAlt,
      surface: surface ?? this.surface,
      surfaceSoft: surfaceSoft ?? this.surfaceSoft,
      surfaceWell: surfaceWell ?? this.surfaceWell,
      surfaceRaised: surfaceRaised ?? this.surfaceRaised,
      primary: primary ?? this.primary,
      primarySoft: primarySoft ?? this.primarySoft,
      accent: accent ?? this.accent,
      accentSoft: accentSoft ?? this.accentSoft,
      info: info ?? this.info,
      infoSoft: infoSoft ?? this.infoSoft,
      infoBorder: infoBorder ?? this.infoBorder,
      warning: warning ?? this.warning,
      warningText: warningText ?? this.warningText,
      warningSoft: warningSoft ?? this.warningSoft,
      warningBorder: warningBorder ?? this.warningBorder,
      success: success ?? this.success,
      successSoft: successSoft ?? this.successSoft,
      successBorder: successBorder ?? this.successBorder,
      danger: danger ?? this.danger,
      dangerText: dangerText ?? this.dangerText,
      dangerSoft: dangerSoft ?? this.dangerSoft,
      dangerBorder: dangerBorder ?? this.dangerBorder,
      textPrimary: textPrimary ?? this.textPrimary,
      textSecondary: textSecondary ?? this.textSecondary,
      textMuted: textMuted ?? this.textMuted,
      border: border ?? this.border,
      shadow: shadow ?? this.shadow,
      neutral: neutral ?? this.neutral,
      neutralSoft: neutralSoft ?? this.neutralSoft,
      commandGit: commandGit ?? this.commandGit,
      commandShell: commandShell ?? this.commandShell,
      commandDiff: commandDiff ?? this.commandDiff,
      onDarkAction: onDarkAction ?? this.onDarkAction,
      mascotIdle: mascotIdle ?? this.mascotIdle,
      mascotWorking: mascotWorking ?? this.mascotWorking,
      mascotWaiting: mascotWaiting ?? this.mascotWaiting,
      mascotError: mascotError ?? this.mascotError,
      motion: motion ?? this.motion,
    );
  }

  @override
  AppThemeTokens lerp(ThemeExtension<AppThemeTokens>? other, double t) {
    if (other is! AppThemeTokens) {
      return this;
    }

    Color blend(Color a, Color b) => Color.lerp(a, b, t) ?? a;

    return AppThemeTokens(
      accentPreset: t < .5 ? accentPreset : other.accentPreset,
      packActive: t < .5 ? packActive : other.packActive,
      userBubble: Color.lerp(userBubble, other.userBubble, t),
      pageBackground: blend(pageBackground, other.pageBackground),
      pageBackgroundAlt: blend(pageBackgroundAlt, other.pageBackgroundAlt),
      surface: blend(surface, other.surface),
      surfaceSoft: blend(surfaceSoft, other.surfaceSoft),
      surfaceWell: blend(surfaceWell, other.surfaceWell),
      surfaceRaised: blend(surfaceRaised, other.surfaceRaised),
      primary: blend(primary, other.primary),
      primarySoft: blend(primarySoft, other.primarySoft),
      accent: blend(accent, other.accent),
      accentSoft: blend(accentSoft, other.accentSoft),
      info: blend(info, other.info),
      infoSoft: blend(infoSoft, other.infoSoft),
      infoBorder: blend(infoBorder, other.infoBorder),
      warning: blend(warning, other.warning),
      warningText: blend(warningText, other.warningText),
      warningSoft: blend(warningSoft, other.warningSoft),
      warningBorder: blend(warningBorder, other.warningBorder),
      success: blend(success, other.success),
      successSoft: blend(successSoft, other.successSoft),
      successBorder: blend(successBorder, other.successBorder),
      danger: blend(danger, other.danger),
      dangerText: blend(dangerText, other.dangerText),
      dangerSoft: blend(dangerSoft, other.dangerSoft),
      dangerBorder: blend(dangerBorder, other.dangerBorder),
      textPrimary: blend(textPrimary, other.textPrimary),
      textSecondary: blend(textSecondary, other.textSecondary),
      textMuted: blend(textMuted, other.textMuted),
      border: blend(border, other.border),
      shadow: blend(shadow, other.shadow),
      neutral: blend(neutral, other.neutral),
      neutralSoft: blend(neutralSoft, other.neutralSoft),
      commandGit: blend(commandGit, other.commandGit),
      commandShell: blend(commandShell, other.commandShell),
      commandDiff: blend(commandDiff, other.commandDiff),
      onDarkAction: blend(onDarkAction, other.onDarkAction),
      mascotIdle: mascotIdle.lerp(other.mascotIdle, t),
      mascotWorking: mascotWorking.lerp(other.mascotWorking, t),
      mascotWaiting: mascotWaiting.lerp(other.mascotWaiting, t),
      mascotError: mascotError.lerp(other.mascotError, t),
      motion: motion.lerp(other.motion, t),
    );
  }
}

extension AppThemeTokensContext on BuildContext {
  AppThemeTokens get appThemeTokens =>
      Theme.of(this).extension<AppThemeTokens>() ??
      AppThemeTokens.professionalLight;
}
