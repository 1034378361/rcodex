import 'package:flutter/material.dart';

import '../theme/app_elevation_tokens.dart';
import '../theme/app_radius_tokens.dart';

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
    return AppSurfaceBox(
      radius: borderRadius ?? context.appRadiusTokens.lgRadius,
      color: color,
      padding: padding,
      child: child,
    );
  }
}
