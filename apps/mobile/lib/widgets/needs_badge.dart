import 'package:flutter/material.dart';
import '../features/sessions/state/needs_input.dart';
import '../theme/app_theme_tokens.dart';
import '../theme/app_floating_style.dart';
import '../theme/app_motion.dart';

class NeedsBadgeScope extends InheritedNotifier<NeedsInput> {
  const NeedsBadgeScope({
    super.key,
    required super.notifier,
    required super.child,
  });
  static Widget wrap(BuildContext context, Widget icon) {
    final n = context
        .dependOnInheritedWidgetOfExactType<NeedsBadgeScope>()
        ?.notifier;
    if (n == null || n.total == 0) return icon;
    final tokens = context.appThemeTokens;
    // 菜单图标 20dp 居中于 44dp 热区，原点内缩 12dp。
    return Stack(
      clipBehavior: Clip.none,
      children: [
        icon,
        PositionedDirectional(
          top: -2,
          end: -2,
          child: IgnorePointer(
            child: AnimatedOpacity(
              opacity: n.floating ? 0 : 1,
              duration: AppMotion.resolve(context, AppMotion.fast),
              child: Container(
                key: const ValueKey('needs-menu-dot'),
                width: 7,
                height: 7,
                decoration: BoxDecoration(
                  color: tokens.brandAccent,
                  shape: BoxShape.circle,
                  boxShadow: [
                    BoxShadow(
                      color: AppFloatingStyle.surface(
                        tokens,
                      ).color!.withAlpha(255),
                      spreadRadius: 1.5,
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}
