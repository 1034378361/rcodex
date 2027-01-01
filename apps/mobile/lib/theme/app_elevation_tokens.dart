import 'package:flutter/material.dart';
import 'app_floating_style.dart';
import 'app_modal_style.dart';
import 'app_radius_tokens.dart';
import 'app_theme_tokens.dart';

enum AppElevationLevel { l0, l1, well, l2, l3, l4 }

abstract final class AppElevationTokens {
  static BoxDecoration decoration(
    AppThemeTokens t,
    AppElevationLevel level, {
    AppRadiusTokens radii = AppRadiusTokens.standard,
    BorderRadius? radius,
    bool? wallpaperActive,
    bool modal = false,
    Color? color,
  }) {
    final dark = AppModalStyle.isDark(t);
    final r =
        radius ??
        switch (level) {
          AppElevationLevel.l0 || AppElevationLevel.l1 => BorderRadius.zero,
          AppElevationLevel.well => radii.mdRadius,
          AppElevationLevel.l2 => radii.lgRadius,
          AppElevationLevel.l3 => radii.xlRadius,
          AppElevationLevel.l4 => modal ? radii.sheetRadius : radii.xlRadius,
        };
    if (level == AppElevationLevel.l4) {
      final d = modal
          ? AppModalStyle.sheetDecoration(
              t,
              hasWallpaper: wallpaperActive,
              radius: radii.sheet,
            )
          : AppFloatingStyle.surface(
              t,
              radius: r,
              wallpaperActive: wallpaperActive,
            );
      return d.copyWith(borderRadius: r, color: color);
    }
    final ink = dark ? Colors.white : t.shadow;
    Border edge(Color c, double alpha, double width) => Border.all(
      color: c.withValues(alpha: alpha),
      width: width,
    );
    BoxShadow shadow(
      double alpha,
      double blur,
      double y, [
      double spread = 0,
    ]) => BoxShadow(
      color: (dark ? Colors.black : t.shadow).withValues(alpha: alpha),
      blurRadius: blur,
      spreadRadius: spread,
      offset: Offset(0, y),
    );
    return switch (level) {
      AppElevationLevel.l0 => BoxDecoration(
        color: color ?? t.pageBackground,
        borderRadius: r,
      ),
      AppElevationLevel.l1 => BoxDecoration(
        color: color ?? t.pageBackgroundAlt,
        borderRadius: r,
      ),
      AppElevationLevel.well => BoxDecoration(
        color: color ?? t.surfaceWell,
        borderRadius: r,
        border: edge(dark ? Colors.white : t.border, dark ? .05 : .45, .5),
      ),
      AppElevationLevel.l2 => BoxDecoration(
        color: color ?? t.surface,
        borderRadius: r,
        border: edge(ink, dark ? .085 : .095, .75),
        boxShadow: dark
            ? [shadow(.36, 6, 2)]
            : [shadow(.06, 3, 1), shadow(.08, 14, 5, -3)],
      ),
      AppElevationLevel.l3 => BoxDecoration(
        color: color ?? (dark ? t.surfaceRaised : t.surface),
        borderRadius: r,
        border: edge(ink, dark ? .11 : .13, dark ? .75 : .85),
        boxShadow: dark
            ? [shadow(.48, 16, 6, -4)]
            : [shadow(.08, 4, 1), shadow(.11, 14, 5, -2)],
      ),
      AppElevationLevel.l4 => throw StateError('L4'),
    };
  }
}

class AppSurfaceBox extends StatelessWidget {
  const AppSurfaceBox({
    super.key,
    required this.child,
    this.level = AppElevationLevel.l2,
    this.radius,
    this.color,
    this.onTap,
    this.modal = false,
    this.padding = EdgeInsets.zero,
  });
  final Widget child;
  final AppElevationLevel level;
  final BorderRadius? radius;
  final EdgeInsetsGeometry padding;
  final Color? color;
  final VoidCallback? onTap;
  final bool modal;
  @override
  Widget build(BuildContext context) {
    final d = AppElevationTokens.decoration(
      context.appThemeTokens,
      level,
      radii: context.appRadiusTokens,
      radius: radius,
      color: color,
      modal: modal,
    );
    final r = d.borderRadius!.resolve(Directionality.of(context));
    final body = Padding(padding: padding, child: child);
    return DecoratedBox(
      decoration: d,
      child: Material(
        type: MaterialType.transparency,
        borderRadius: r,
        clipBehavior: Clip.antiAlias,
        child: highlight(
          context,
          level,
          onTap == null
              ? body
              : InkWell(borderRadius: r, onTap: onTap, child: body),
        ),
      ),
    );
  }

  // 在已有圆角裁剪内绘制，避免单边 Border 与圆角组合触发断言。
  static Widget highlight(
    BuildContext context,
    AppElevationLevel level,
    Widget child, {
    BorderRadius? radius,
  }) {
    final alpha = switch (level) {
      AppElevationLevel.l2 => .12,
      AppElevationLevel.l3 => .16,
      AppElevationLevel.l4 => .20,
      _ => 0.0,
    };
    if (alpha == 0 || Theme.of(context).brightness != Brightness.dark) {
      return child;
    }
    final painted = CustomPaint(
      foregroundPainter: _TopLight(alpha),
      child: child,
    );
    return radius == null
        ? painted
        : ClipRRect(borderRadius: radius, child: painted);
  }
}

class _TopLight extends CustomPainter {
  const _TopLight(this.alpha);
  final double alpha;
  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    final line = Rect.fromLTWH(0, 0, size.width, 1);
    final clear = Colors.white.withValues(alpha: 0);
    canvas.drawRect(
      line,
      Paint()
        ..shader = LinearGradient(
          colors: [
            clear,
            Colors.white.withValues(alpha: alpha),
            clear,
          ],
        ).createShader(line),
    );
  }

  @override
  bool shouldRepaint(_TopLight oldDelegate) => alpha != oldDelegate.alpha;
}
