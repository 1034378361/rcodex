/// 插件高危二次确认弹窗（权限审核与新增权限确认 / 版本回滚 / 卸载确认，W2B-P0-1）。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/user_plugin.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'plugin_helpers.dart';

enum PluginPermissionConfirmResult { cancel, confirm, rollback }

/// 1:1 复刻 Console `PluginPermissionAlertDialog`：
/// 展示声明权限或升级新增权限清单（标注高权限与出网域名白名单），确认后才授权并启用插件。
Future<PluginPermissionConfirmResult> showPluginPermissionAlertDialog(
  BuildContext context, {
  required UserPluginModel plugin,
}) async {
  final res = await showDialog<PluginPermissionConfirmResult>(
    context: context,
    barrierDismissible: true,
    builder: (ctx) => _PluginPermissionAlertDialog(plugin: plugin),
  );
  return res ?? PluginPermissionConfirmResult.cancel;
}

final class _PluginPermissionAlertDialog extends StatelessWidget {
  const _PluginPermissionAlertDialog({required this.plugin});

  final UserPluginModel plugin;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    final isEscalation = plugin.addedCapabilities.isNotEmpty;
    final declaredCaps = plugin.declaredCapabilities;
    final approvedCaps = plugin.approvedCapabilities;
    final addedCaps = plugin.addedCapabilities;
    final allowlist = plugin.networkEgressAllowlist;
    final isCommunity =
        (plugin.trustTier ?? (plugin.source == 'git' ? 'community' : '')) ==
        'community';
    final hookEvents = getPluginHookEvents(plugin);
    final skills = plugin.capabilities?.skills ?? const <String>[];
    final mcpServers = plugin.capabilities?.mcpServers ?? const <String>[];
    final fileViewers =
        plugin.capabilities?.fileViewers ??
        const <PluginFileViewerCapabilityModel>[];
    final canRollback =
        isEscalation &&
        (plugin.canRollback || (plugin.previousVersion?.isNotEmpty ?? false));

    return Dialog(
      backgroundColor: tokens.popover,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(DesktopRadius.xl),
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 500, maxHeight: 620),
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Wrap(
                spacing: 8,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  DesktopIcon(
                    DesktopGlyph.shieldAlert,
                    size: 16,
                    color: warning.foreground,
                  ),
                  Text(
                    isEscalation
                        ? '「${plugin.name}」新增权限确认'
                        : '启用「${plugin.name}」前请确认权限',
                    style: DesktopType.title.copyWith(fontSize: 15),
                  ),
                  if (isCommunity)
                    const DesktopBadge('社区来源', tone: DesktopTone.warning),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                isEscalation
                    ? '升级后的版本申请了新的访问能力，请确认安全后再恢复启用：'
                    : '该插件声明了以下运行能力，请确认来源可信后再启用：',
                style: DesktopType.caption.copyWith(
                  color: tokens.textSecondary,
                ),
              ),
              const SizedBox(height: 12),
              Flexible(
                child: SingleChildScrollView(
                  child: Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: tokens.muted.withValues(alpha: 0.35),
                      borderRadius: BorderRadius.circular(DesktopRadius.lg),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (isEscalation) ...[
                          Text(
                            '本次新增权限',
                            style: DesktopType.caption.copyWith(
                              color: warning.foreground,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          const SizedBox(height: 6),
                          for (final cap in addedCaps)
                            _CapabilityRow(
                              label: formatPluginCapabilityLabel(
                                cap,
                                allowlist,
                              ),
                              highRisk: isHighRiskPluginCapability(cap),
                              highlighted: true,
                            ),
                          if (approvedCaps.isNotEmpty) ...[
                            Divider(height: 16, color: tokens.drawerHairline),
                            Text(
                              '原有已授权权限',
                              style: DesktopType.micro.copyWith(
                                color: tokens.textMuted,
                              ),
                            ),
                            const SizedBox(height: 6),
                            Wrap(
                              spacing: 6,
                              runSpacing: 6,
                              children: [
                                for (final cap in approvedCaps)
                                  DesktopBadge(
                                    formatPluginCapabilityLabel(cap, allowlist),
                                  ),
                              ],
                            ),
                          ],
                        ] else if (declaredCaps.isNotEmpty) ...[
                          for (final cap in declaredCaps)
                            _CapabilityRow(
                              label: formatPluginCapabilityLabel(
                                cap,
                                allowlist,
                              ),
                              highRisk: isHighRiskPluginCapability(cap),
                            ),
                        ] else ...[
                          if (hookEvents.isNotEmpty)
                            _SummaryLine(
                              title: '事件处理：',
                              detail:
                                  '监听 ${hookEvents.map(formatPluginEventLabel).join('、')} 并执行扩展逻辑。',
                            ),
                          if (mcpServers.isNotEmpty)
                            _SummaryLine(
                              title: 'MCP 工具服务：',
                              detail: '连接或启动扩展工具服务（${mcpServers.join('、')}）。',
                            ),
                          if (skills.isNotEmpty)
                            _SummaryLine(
                              title: '扩展技能：',
                              detail: '提供 ${skills.length} 项预设技能说明。',
                            ),
                          if (fileViewers.isNotEmpty)
                            _SummaryLine(
                              title: '文件预览：',
                              detail: plugin.externalOrigins.isNotEmpty
                                  ? '打开文件时将把内容发送至 ${plugin.externalOrigins.join('、')} 进行渲染，请确认目标服务可信。'
                                  : '纯本地离线沙箱渲染（${fileViewers.expand((v) => v.extensions).join('、')}），不访问外部网络。',
                            ),
                          if (hookEvents.isEmpty &&
                              mcpServers.isEmpty &&
                              skills.isEmpty &&
                              fileViewers.isEmpty)
                            Text(
                              '未声明额外敏感能力。',
                              style: DesktopType.caption.copyWith(
                                color: tokens.textMuted,
                              ),
                            ),
                        ],
                        Divider(height: 16, color: tokens.drawerHairline),
                        Text(
                          '安全边界：扩展代码仅限声明的最小权限范围，运行异常或超时将自动暂停，不影响主对话。',
                          style: DesktopType.micro.copyWith(
                            color: tokens.textMuted,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 16),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                alignment: WrapAlignment.end,
                children: [
                  DesktopButton(
                    kind: DesktopButtonKind.ghost,
                    onPressed: () => Navigator.of(
                      context,
                    ).pop(PluginPermissionConfirmResult.cancel),
                    child: const Text('取消'),
                  ),
                  if (canRollback)
                    DesktopButton(
                      kind: DesktopButtonKind.secondary,
                      onPressed: () => Navigator.of(
                        context,
                      ).pop(PluginPermissionConfirmResult.rollback),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const DesktopIcon(DesktopGlyph.undo2, size: 13),
                          const SizedBox(width: 5),
                          Text(
                            plugin.previousVersion?.isNotEmpty == true
                                ? '回滚至 v${plugin.previousVersion}'
                                : '回滚至上一版本',
                          ),
                        ],
                      ),
                    ),
                  DesktopButton(
                    kind: DesktopButtonKind.primary,
                    onPressed: () => Navigator.of(
                      context,
                    ).pop(PluginPermissionConfirmResult.confirm),
                    child: Text(isEscalation ? '确认新权限并恢复' : '确认启用'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

final class _CapabilityRow extends StatelessWidget {
  const _CapabilityRow({
    required this.label,
    required this.highRisk,
    this.highlighted = false,
  });

  final String label;
  final bool highRisk;
  final bool highlighted;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    return Container(
      margin: const EdgeInsets.only(bottom: 6),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
      decoration: BoxDecoration(
        color: highlighted ? warning.soft : tokens.card,
        borderRadius: BorderRadius.circular(DesktopRadius.md),
        border: Border.all(
          color: highlighted ? warning.border : tokens.drawerHairline,
        ),
      ),
      child: Row(
        children: [
          Expanded(child: Text(label, style: DesktopType.caption)),
          if (highRisk) ...[
            const SizedBox(width: 8),
            const DesktopBadge('高权限', tone: DesktopTone.warning),
          ],
        ],
      ),
    );
  }
}

final class _SummaryLine extends StatelessWidget {
  const _SummaryLine({required this.title, required this.detail});

  final String title;
  final String detail;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Text.rich(
        TextSpan(
          children: [
            TextSpan(
              text: title,
              style: DesktopType.caption.copyWith(fontWeight: FontWeight.w600),
            ),
            TextSpan(
              text: detail,
              style: DesktopType.caption.copyWith(color: tokens.textSecondary),
            ),
          ],
        ),
      ),
    );
  }
}

/// 1:1 复刻 Console `PluginRollbackAlertDialog`：回滚插件至上一版本二次确认弹窗。
Future<bool> showPluginRollbackAlertDialog(
  BuildContext context, {
  required UserPluginModel plugin,
}) async {
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) {
      final tokens = RcodexDesktopTokens.of(ctx);
      return Dialog(
        backgroundColor: tokens.popover,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(DesktopRadius.xl),
        ),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: Padding(
            padding: const EdgeInsets.all(20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  '回滚「${plugin.name}」至上一版本？',
                  style: DesktopType.title.copyWith(fontSize: 15),
                ),
                const SizedBox(height: 8),
                Text(
                  plugin.previousVersion?.isNotEmpty == true
                      ? '将切回已缓存的 v${plugin.previousVersion} 版本与原有授权范围，立即生效。'
                      : '将切回升级前缓存的上一版本与原有授权范围，立即生效。',
                  style: DesktopType.caption.copyWith(
                    color: tokens.textSecondary,
                  ),
                ),
                const SizedBox(height: 16),
                Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    DesktopButton(
                      kind: DesktopButtonKind.ghost,
                      onPressed: () => Navigator.of(ctx).pop(false),
                      child: const Text('取消'),
                    ),
                    const SizedBox(width: 8),
                    DesktopButton(
                      kind: DesktopButtonKind.primary,
                      onPressed: () => Navigator.of(ctx).pop(true),
                      child: const Text('确认回滚'),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      );
    },
  );
  return ok == true;
}

/// 卸载插件二次确认弹窗（支持选择是否同时删除本地插件目录）。
Future<({bool confirmed, bool deleteFiles})> showPluginUninstallAlertDialog(
  BuildContext context, {
  required UserPluginModel plugin,
}) async {
  var deleteFiles = false;
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) {
      final tokens = RcodexDesktopTokens.of(ctx);
      return StatefulBuilder(
        builder: (ctx, setState) => Dialog(
          backgroundColor: tokens.popover,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(DesktopRadius.xl),
          ),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    '卸载插件「${plugin.name}」？',
                    style: DesktopType.title.copyWith(fontSize: 15),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    '卸载后将停用相关扩展功能与面板。',
                    style: DesktopType.caption.copyWith(
                      color: tokens.textSecondary,
                    ),
                  ),
                  if ((plugin.dirPath ?? plugin.pluginDir ?? '').isNotEmpty) ...[
                    const SizedBox(height: 12),
                    InkWell(
                      borderRadius: BorderRadius.circular(DesktopRadius.md),
                      onTap: () => setState(() => deleteFiles = !deleteFiles),
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 8,
                        ),
                        decoration: BoxDecoration(
                          color: tokens.muted.withValues(alpha: 0.35),
                          borderRadius: BorderRadius.circular(DesktopRadius.md),
                        ),
                        child: Row(
                          children: [
                            Checkbox(
                              value: deleteFiles,
                              onChanged: (v) =>
                                  setState(() => deleteFiles = v == true),
                            ),
                            const SizedBox(width: 4),
                            const Expanded(
                              child: Text(
                                '同时删除本地插件目录文件（不可恢复）',
                                style: DesktopType.caption,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                  const SizedBox(height: 16),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      DesktopButton(
                        kind: DesktopButtonKind.ghost,
                        onPressed: () => Navigator.of(ctx).pop(false),
                        child: const Text('取消'),
                      ),
                      const SizedBox(width: 8),
                      DesktopButton(
                        kind: DesktopButtonKind.danger,
                        onPressed: () => Navigator.of(ctx).pop(true),
                        child: Text(deleteFiles ? '卸载并删除文件' : '确认卸载'),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    },
  );
  return (confirmed: ok == true, deleteFiles: deleteFiles);
}
