import 'package:flutter/material.dart';
import '../features/sessions/state/needs_input.dart';
import '../theme/app_theme_tokens.dart';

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
    return Badge(backgroundColor: context.appThemeTokens.warning, child: icon);
  }
}
