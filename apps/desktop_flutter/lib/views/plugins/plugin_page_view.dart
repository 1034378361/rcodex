/// 独立扩展页面视图（1:1 复刻 Console `PluginPageView`：顶栏操作 + 沙箱宿主 + 审计/日志/回滚弹窗闭环 + 不可用空态兜底）。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/user_plugin.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_media_preview.dart';
import '../desktop_view_parts.dart';
import 'plugin_confirm_dialogs.dart';
import 'plugin_dialogs.dart';
import 'plugin_panel_sandbox.dart';

/// 独立扩展页宿主视图：承载声明 `location == "page"` 的插件沙箱页面。
final class DesktopPluginPageView extends StatefulWidget {
  const DesktopPluginPageView({
    super.key,
    required this.data,
    required this.plugin,
    required this.panel,
    required this.onOpenPlugins,
    this.onPluginsMutated,
    this.webViewBuilder,
  });

  final DesktopData? data;
  final UserPluginModel? plugin;
  final PluginPanelDefModel? panel;
  final VoidCallback onOpenPlugins;
  final VoidCallback? onPluginsMutated;
  final DesktopHtmlWebViewBuilder? webViewBuilder;

  @override
  State<DesktopPluginPageView> createState() => _DesktopPluginPageViewState();
}

final class _DesktopPluginPageViewState extends State<DesktopPluginPageView> {
  int _reloadSignal = 0;
  UserPluginModel? _auditPlugin;
  bool _rollingBack = false;

  Future<void> _handleRollback(UserPluginModel target) async {
    final data = widget.data;
    if (data == null || _rollingBack) return;
    final ok = await showPluginRollbackAlertDialog(context, plugin: target);
    if (!ok || !mounted) return;
    setState(() => _rollingBack = true);
    try {
      await desktopSharedApi(data).rollbackPlugin(data.endpoint, target.id);
      if (!mounted) return;
      desktopToast(context, '已将「${target.name}」回滚至上一版本');
      widget.onPluginsMutated?.call();
      setState(() => _reloadSignal += 1);
    } catch (err) {
      if (mounted) desktopToast(context, '回滚失败：$err');
    } finally {
      if (mounted) setState(() => _rollingBack = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final data = widget.data;
    final plugin = widget.plugin;
    final panel = widget.panel;
    final unavailable =
        data == null ||
        plugin == null ||
        panel == null ||
        !plugin.enabled ||
        plugin.needsPermissionConfirm ||
        (plugin.manifestError?.trim().isNotEmpty ?? false);

    if (unavailable) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            height: 48,
            padding: const EdgeInsets.symmetric(horizontal: 20),
            decoration: BoxDecoration(
              color: tokens.canvas,
              border: Border(bottom: BorderSide(color: tokens.drawerHairline)),
            ),
            child: const Row(
              children: [
                DesktopIcon(DesktopGlyph.puzzle, size: 16),
                SizedBox(width: 8),
                Text('扩展工具', style: DesktopType.title),
              ],
            ),
          ),
          Expanded(
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 448),
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 24,
                    vertical: 32,
                  ),
                  decoration: BoxDecoration(
                    color: tokens.muted.withValues(alpha: 0.15),
                    borderRadius: BorderRadius.circular(DesktopRadius.xl),
                  ),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      DesktopIcon(
                        DesktopGlyph.puzzle,
                        size: 28,
                        color: tokens.textMuted,
                      ),
                      const SizedBox(height: 10),
                      const Text('当前扩展页面不可用', style: DesktopType.title),
                      const SizedBox(height: 6),
                      Text(
                        '对应插件可能已停用、卸载或正在等待权限确认。',
                        textAlign: TextAlign.center,
                        style: DesktopType.caption.copyWith(
                          color: tokens.textMuted,
                        ),
                      ),
                      const SizedBox(height: 16),
                      DesktopButton(
                        kind: DesktopButtonKind.primary,
                        onPressed: widget.onOpenPlugins,
                        child: const Text('前往插件管理'),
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

    final canRollback =
        plugin.canRollback || (plugin.previousVersion?.isNotEmpty ?? false);

    return Stack(
      children: [
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Container(
              height: 48,
              padding: const EdgeInsets.symmetric(horizontal: 20),
              decoration: BoxDecoration(
                color: tokens.canvas,
                border: Border(bottom: BorderSide(color: tokens.drawerHairline)),
              ),
              child: Row(
                children: [
                  const DesktopIcon(DesktopGlyph.puzzle, size: 16),
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      panel.title.isEmpty ? plugin.name : panel.title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: DesktopType.title.copyWith(fontSize: 15),
                    ),
                  ),
                  const SizedBox(width: 8),
                  DesktopBadge(plugin.name),
                  const Spacer(),
                  DesktopButton(
                    kind: DesktopButtonKind.secondary,
                    height: 28,
                    onPressed: () => setState(() => _reloadSignal += 1),
                    child: const Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        DesktopIcon(DesktopGlyph.refresh, size: 13),
                        SizedBox(width: 5),
                        Text('刷新'),
                      ],
                    ),
                  ),
                  const SizedBox(width: 6),
                  DesktopButton(
                    kind: DesktopButtonKind.secondary,
                    height: 28,
                    onPressed: () => setState(() => _auditPlugin = plugin),
                    child: const Text('权限审计'),
                  ),
                  const SizedBox(width: 6),
                  DesktopButton(
                    kind: DesktopButtonKind.secondary,
                    height: 28,
                    onPressed: () => showPluginLogsDialog(
                      context,
                      data: data,
                      plugin: plugin,
                      onRefresh: widget.onPluginsMutated,
                    ),
                    child: const Text('执行日志'),
                  ),
                  if (canRollback) ...[
                    const SizedBox(width: 6),
                    DesktopButton(
                      kind: DesktopButtonKind.secondary,
                      height: 28,
                      onPressed: _rollingBack
                          ? null
                          : () => unawaited(_handleRollback(plugin)),
                      child: const Text('回滚'),
                    ),
                  ],
                  const SizedBox(width: 6),
                  DesktopButton(
                    kind: DesktopButtonKind.ghost,
                    height: 28,
                    onPressed: widget.onOpenPlugins,
                    child: const Text('插件管理'),
                  ),
                ],
              ),
            ),
            Expanded(
              child: DesktopPluginPanelSandbox(
                data: data,
                plugin: plugin,
                panel: panel,
                reloadSignal: _reloadSignal,
                onOpenAudit: () => setState(() => _auditPlugin = plugin),
                onOpenLogs: () => showPluginLogsDialog(
                  context,
                  data: data,
                  plugin: plugin,
                  onRefresh: widget.onPluginsMutated,
                ),
                onRequestRollback: canRollback
                    ? () => unawaited(_handleRollback(plugin))
                    : null,
                onDisabled: widget.onPluginsMutated,
                webViewBuilder: widget.webViewBuilder,
              ),
            ),
          ],
        ),
        if (_auditPlugin != null)
          PluginAuditDrawerOverlay(
            data: data,
            plugin: _auditPlugin!,
            onClose: () => setState(() => _auditPlugin = null),
          ),
      ],
    );
  }
}
