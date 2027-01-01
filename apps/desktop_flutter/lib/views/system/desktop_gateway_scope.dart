import 'package:flutter/widgets.dart';

import '../../gateway/desktop_gateway.dart';

/// 在不修改 `desktop_shell.dart` 的前提下，为系统管理、顶栏与弹窗提供 `DesktopGateway` 能力。
final class DesktopGatewayScope extends InheritedNotifier<DesktopGateway> {
  const DesktopGatewayScope({
    super.key,
    required DesktopGateway gateway,
    required super.child,
  }) : super(notifier: gateway);

  static DesktopGateway? maybeOf(BuildContext context) {
    return context
        .dependOnInheritedWidgetOfExactType<DesktopGatewayScope>()
        ?.notifier;
  }
}
