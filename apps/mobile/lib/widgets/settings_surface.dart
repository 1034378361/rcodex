import 'package:flutter/material.dart';

import '../theme/app_density_tokens.dart';
import '../theme/app_theme_tokens.dart';

/// 分组卡片 L2 光学海拔壳层：浅色采用极轻双层微影建立清晰边缘，暗色叠加顶缘 1px 极淡内高光（零硬框）。
class SettingsSurface extends StatelessWidget {
  const SettingsSurface({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(20),
    this.color,
    this.borderRadius,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final Color? color;
  final BorderRadius? borderRadius;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark =
        ThemeData.estimateBrightnessForColor(tokens.pageBackground) ==
        Brightness.dark;
    final radius =
        borderRadius ??
        BorderRadius.circular(context.appDensityTokens.panelRadius);

    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: radius,
        boxShadow: isDark
            ? [
                BoxShadow(
                  color: Colors.black.withValues(alpha: 0.24),
                  blurRadius: 10,
                  offset: const Offset(0, 3),
                ),
              ]
            : [
                BoxShadow(
                  color: tokens.shadow.withValues(alpha: 0.03),
                  blurRadius: 2,
                  offset: const Offset(0, 1),
                ),
                BoxShadow(
                  color: tokens.shadow.withValues(alpha: 0.045),
                  blurRadius: 10,
                  spreadRadius: -1,
                  offset: const Offset(0, 3),
                ),
              ],
      ),
      child: Material(
        color: color ?? tokens.surface,
        borderRadius: radius,
        clipBehavior: Clip.antiAlias,
        child: isDark
            ? DecoratedBox(
                position: DecorationPosition.foreground,
                decoration: BoxDecoration(
                  borderRadius: radius,
                  border: Border(
                    top: BorderSide(
                      color: Colors.white.withValues(alpha: 0.075),
                      width: 1,
                    ),
                  ),
                ),
                child: Padding(padding: padding, child: child),
              )
            : Padding(padding: padding, child: child),
      ),
    );
  }
}
