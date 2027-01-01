import 'package:flutter/material.dart';
import '../theme/app_contrast.dart';
import '../theme/app_elevation_tokens.dart';
import '../theme/app_radius_tokens.dart';
import '../utils/app_haptics.dart';
import '../theme/app_theme_tokens.dart';
import '../models/taskbot.dart';
import 'taskbots/taskbot_avatar.dart';

const figures = [FontFeature.tabularFigures()];
const sheetTitle = TextStyle(fontSize: 17, fontWeight: FontWeight.w700);

/// 外层容器已负责底色、焦点描边和高度，避免主题再给输入区套一层框。
InputDecoration bareInputDecoration(String hint, TextStyle hintStyle) =>
    InputDecoration(
      hintText: hint,
      hintStyle: hintStyle,
      isDense: true,
      isCollapsed: true,
      filled: false,
      fillColor: Colors.transparent,
      border: InputBorder.none,
      enabledBorder: InputBorder.none,
      focusedBorder: InputBorder.none,
      disabledBorder: InputBorder.none,
      errorBorder: InputBorder.none,
      focusedErrorBorder: InputBorder.none,
      contentPadding: EdgeInsets.zero,
      constraints: const BoxConstraints(),
    );

Widget softBox(
  Color color,
  Widget child, {
  double? radius,
  AppElevationLevel? level,
  bool flat = false,
  EdgeInsetsGeometry? padding,
  VoidCallback? tap,
  Key? key,
}) {
  if (level == null && (!flat || radius == null)) {
    return Builder(
      key: key,
      builder: (context) {
        final t = context.appThemeTokens;
        return softBox(
          color,
          child,
          radius: radius ?? context.appRadiusTokens.lg,
          tap: tap,
          padding: padding,
          flat: true,
          level: flat
              ? null
              : color == t.surfaceWell
              ? AppElevationLevel.well
              : color == t.surface
              ? AppElevationLevel.l2
              : null,
        );
      },
    );
  }
  if (level != null) {
    return AppSurfaceBox(
      key: key,
      level: level,
      radius: radius == null ? null : BorderRadius.circular(radius),
      color: color,
      onTap: tap,
      padding: padding ?? EdgeInsets.zero,
      child: child,
    );
  }
  final r = BorderRadius.circular(radius!);
  final body = Padding(padding: padding ?? EdgeInsets.zero, child: child);
  return Material(
    key: key,
    color: color,
    borderRadius: r,
    clipBehavior: Clip.antiAlias,
    child: tap == null
        ? body
        : InkWell(borderRadius: r, onTap: tap, child: body),
  );
}

Widget tag(Color bg, Color ink, String text) => softBox(
  bg,
  Text(
    text,
    maxLines: 1,
    overflow: TextOverflow.ellipsis,
    style: TextStyle(
      color: ink,
      fontSize: 11.5,
      fontWeight: FontWeight.w600,
      fontFeatures: figures,
    ),
  ),
  flat: true,
  radius: 999,
  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
);
Widget dot(Color c, [double size = 6]) => Container(
  width: size,
  height: size,
  decoration: BoxDecoration(color: c, shape: BoxShape.circle),
);
Widget divided(BuildContext c, {double indent = 56}) => Divider(
  height: .5,
  thickness: .5,
  indent: indent,
  endIndent: 16,
  color: c.appThemeTokens.border.withValues(alpha: .45),
);

// 外层响应完整热区，内部保留紧凑的视觉尺寸。
class SoftPill extends StatelessWidget {
  const SoftPill({
    super.key,
    required this.onPressed,
    required this.child,
    this.color,
    this.primary = false,
    this.selected = false,
  });
  final VoidCallback? onPressed;
  final Widget child;
  final Color? color;
  final bool primary, selected;
  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final fill = selected
        ? SegmentColors(t).selected
        : color ?? (primary ? t.primary : t.surfaceSoft);
    final ink = readable(
      primary || selected ? t.onDarkAction : t.textPrimary,
      t.textPrimary,
      fill,
    );
    final press = onPressed == null
        ? null
        : () {
            AppHaptics.tick();
            onPressed!();
          };
    return Semantics(
      button: true,
      enabled: onPressed != null,
      child: GestureDetector(
        excludeFromSemantics: true,
        behavior: HitTestBehavior.opaque,
        onTap: press,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 44, minWidth: 44),
          child: Center(
            widthFactor: primary ? null : 1,
            heightFactor: 1,
            child: softBox(
              fill,
              ConstrainedBox(
                constraints: BoxConstraints(minHeight: primary ? 44 : 34),
                child: Center(
                  widthFactor: primary ? null : 1,
                  heightFactor: 1,
                  child: DefaultTextStyle(
                    style: TextStyle(
                      fontSize: primary ? 14 : 13,
                      fontWeight: FontWeight.w600,
                      color: ink,
                      fontFeatures: figures,
                    ),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    child: child,
                  ),
                ),
              ),
              flat: true,
              radius: context.appRadiusTokens.pill,
              tap: press,
              padding: const EdgeInsets.symmetric(horizontal: 12),
            ),
          ),
        ),
      ),
    );
  }
}

Widget roundKey(
  String label,
  IconData icon,
  Color bg,
  Color ink,
  VoidCallback? tap, {
  double size = 32,
}) => Tooltip(
  message: label,
  child: Semantics(
    button: true,
    enabled: tap != null,
    child: GestureDetector(
      onTap: tap,
      behavior: HitTestBehavior.opaque,
      child: SizedBox.square(
        dimension: 44,
        child: Center(
          child: Container(
            width: size,
            height: size,
            decoration: BoxDecoration(shape: BoxShape.circle, color: bg),
            child: Icon(icon, size: 17, color: ink),
          ),
        ),
      ),
    ),
  ),
);
Widget botFace(
  BuildContext context,
  String id,
  double size, {
  TaskBotAvatarConfig? direct,
}) => TaskBotAvatar(
  size: size,
  circular: true,
  showAccessory: false,
  avatar:
      TaskBotAvatarScope.resolveAvatar(context, botId: id, direct: direct) ??
      const TaskBotAvatarConfig(),
);

class SheetRow extends StatelessWidget {
  const SheetRow({
    super.key,
    required this.title,
    this.subtitle,
    this.leading,
    this.trailing,
    this.onTap,
    this.selected = false,
    this.selectedColor,
    this.height = 54,
    this.verticalPadding = 4,
  });
  final Widget title;
  final Widget? subtitle, leading, trailing;
  final VoidCallback? onTap;
  final Color? selectedColor;
  final bool selected;
  final double height, verticalPadding;
  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    // 普通行透出外层凹槽，避免每一行再画一层表面。
    final bg = selected
        ? Color.alphaBlend(selectedColor ?? t.primarySoft, t.surfaceWell)
        : t.surfaceWell;
    return softBox(
      selected ? bg : Colors.transparent,
      ConstrainedBox(
        constraints: BoxConstraints(minHeight: height),
        child: Row(
          children: [
            if (leading != null) ...[leading!, const SizedBox(width: 10)],
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  DefaultTextStyle(
                    style: TextStyle(
                      fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                      color: readable(t.textPrimary, t.textSecondary, bg),
                      fontSize: 14,
                      fontFeatures: figures,
                    ),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    child: title,
                  ),
                  if (subtitle != null)
                    DefaultTextStyle(
                      style: TextStyle(
                        color: readable(t.textMuted, t.textPrimary, bg),
                        fontSize: 12,
                        fontFeatures: figures,
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      child: subtitle!,
                    ),
                ],
              ),
            ),
            ?trailing,
            if (selected)
              Icon(
                Icons.check_rounded,
                size: 18,
                color: readable(t.primary, t.textPrimary, bg),
              ),
          ],
        ),
      ),
      flat: true,
      radius: 0,
      padding: EdgeInsets.symmetric(horizontal: 12, vertical: verticalPadding),
      tap: onTap,
    );
  }
}
