/// 设置中心向后兼容薄入口（≤160 行，100% 保留旧 `DesktopSystemSection` 与 `DesktopAttachDialog` 导出）。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../gateway/desktop_data.dart';
import '../gateway/desktop_gateway.dart';
import '../platform/desktop_window.dart';
import 'settings/settings_registry.dart';
import 'settings/settings_shell_view.dart';

export 'system/desktop_attach_dialog.dart';

typedef DesktopGatewayActions = ({
  VoidCallback startStop,
  VoidCallback restart,
  VoidCallback attach,
  VoidCallback log,
  VoidCallback copy,
  VoidCallback console,
});

enum DesktopSystemSection {
  overview('运行概览', DesktopGlyph.activity),
  runtime('运行与更新', DesktopGlyph.slidersHorizontal),
  security('安全与权限', DesktopGlyph.shieldCheck),
  components('系统组件', DesktopGlyph.hardDrive),
  connection('连接与终端', DesktopGlyph.monitor),
  nodes('远程主机', DesktopGlyph.server);

  const DesktopSystemSection(this.label, this.icon);
  final String label;
  final DesktopGlyph icon;
}

/// 兼容旧版 6 栏外部入口的薄包装，内部完整委托给可搜索分组式 [SettingsShellView]。
final class DesktopSystem extends StatelessWidget {
  const DesktopSystem({
    super.key,
    required this.worker,
    required this.data,
    required this.busy,
    required this.actions,
    required this.theme,
    required this.onTheme,
    this.window,
    this.gateway,
    this.requestedSection,
    this.sectionNonce = 0,
    this.checkUpdateNonce = 0,
    this.onNavigateExternalView,
  });

  final DesktopWorkerState worker;
  final DesktopData? data;
  final DesktopGateway? gateway;
  final bool busy;
  final DesktopGatewayActions actions;
  final ThemeMode theme;
  final ValueChanged<ThemeMode> onTheme;
  final DesktopWindow? window;
  final DesktopSystemSection? requestedSection;
  final int sectionNonce;
  final int checkUpdateNonce;
  final ValueChanged<String>? onNavigateExternalView;

  @override
  Widget build(BuildContext context) {
    final mapped = requestedSection == null
        ? SettingsSectionId.status
        : mapLegacySystemSection(requestedSection!);
    return SettingsShellView(
      worker: worker,
      data: data,
      gateway: gateway,
      busy: busy,
      actions: actions,
      theme: theme,
      onTheme: onTheme,
      window: window,
      initialSection: mapped,
      sectionNonce: sectionNonce,
      checkUpdateNonce: checkUpdateNonce,
      onNavigateExternalView: onNavigateExternalView,
    );
  }
}
