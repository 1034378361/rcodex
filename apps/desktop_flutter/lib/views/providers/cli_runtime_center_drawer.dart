import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/agent_provider_config.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/runtime_settings.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_view_parts.dart';

/// 1:1 复刻 Console `CLI 运行时` 抽屉：检查更新、一键更新全部/取消剩余、单项安装/更新与跳转配置。
final class CliRuntimeCenterDrawer extends StatefulWidget {
  const CliRuntimeCenterDrawer({
    super.key,
    required this.api,
    required this.endpoint,
    required this.runtimes,
    required this.providers,
    required this.checking,
    required this.onReloadRuntimes,
    required this.onJumpToProvider,
    required this.onClose,
  });

  final GatewayApi api;
  final AuthConfig endpoint;
  final List<ManagedRuntimeStatusModel> runtimes;
  final List<AgentProviderConfigModel> providers;
  final bool checking;
  final Future<void> Function({bool checkUpdate}) onReloadRuntimes;
  final ValueChanged<AgentProviderConfigModel> onJumpToProvider;
  final VoidCallback onClose;

  @override
  State<CliRuntimeCenterDrawer> createState() =>
      _CliRuntimeCenterDrawerState();
}

class _CliRuntimeCenterDrawerState extends State<CliRuntimeCenterDrawer> {
  String? _busyRuntimeId;
  bool _batchUpdating = false;
  bool _batchCancelRequested = false;
  int _batchIndex = 0;
  int _batchTotal = 0;
  DateTime? _lastCheckedAt;

  Future<bool> _confirmCodexRestartIfNeeded(
    ManagedRuntimeStatusModel runtime,
  ) async {
    if (!runtime.requiresCodexRestartConfirm) return true;
    final ok = await desktopConfirm(
      context,
      '需要重启 Gateway',
      '更新 Codex CLI 后需要重启工作区运行时才能加载新版本，继续并重启？',
      '继续并重启',
    );
    return ok;
  }

  Future<void> _installOrUpdate(ManagedRuntimeStatusModel runtime) async {
    if (_busyRuntimeId != null || _batchUpdating) return;
    if (!await _confirmCodexRestartIfNeeded(runtime)) return;
    setState(() => _busyRuntimeId = runtime.id);
    try {
      if (runtime.installed) {
        await widget.api.updateRuntime(widget.endpoint, runtime.id);
      } else {
        await widget.api.installRuntime(widget.endpoint, runtime.id);
      }
      if (runtime.requiresCodexRestartConfirm) {
        try {
          await widget.api.restartGatewayUpdate(widget.endpoint);
        } catch (_) {}
      }
      await widget.onReloadRuntimes(checkUpdate: false);
      if (mounted) {
        desktopToast(
          context,
          '${runtime.label} ${runtime.installed ? '已更新' : '安装完成'}',
          tone: DesktopTone.success,
        );
      }
    } catch (error) {
      if (mounted) desktopToast(context, '操作 ${runtime.label} 失败：$error');
    } finally {
      if (mounted) setState(() => _busyRuntimeId = null);
    }
  }

  Future<void> _updateAll(List<ManagedRuntimeStatusModel> targets) async {
    if (_batchUpdating || targets.isEmpty) return;
    if (targets.any((r) => r.requiresCodexRestartConfirm)) {
      final ok = await desktopConfirm(
        context,
        '需要重启 Gateway',
        '更新列表包含 Codex CLI，更新完成后将重启工作区运行时，继续并重启？',
        '继续并重启',
      );
      if (!ok) return;
    }
    setState(() {
      _batchUpdating = true;
      _batchCancelRequested = false;
      _batchIndex = 0;
      _batchTotal = targets.length;
    });
    var touchedCodex = false;
    try {
      for (var i = 0; i < targets.length; i++) {
        if (_batchCancelRequested || !mounted) break;
        setState(() => _batchIndex = i + 1);
        final item = targets[i];
        try {
          await widget.api.updateRuntime(widget.endpoint, item.id);
          if (item.requiresCodexRestartConfirm) touchedCodex = true;
        } catch (_) {}
      }
      if (touchedCodex) {
        try {
          await widget.api.restartGatewayUpdate(widget.endpoint);
        } catch (_) {}
      }
      await widget.onReloadRuntimes(checkUpdate: false);
    } finally {
      if (mounted) {
        setState(() {
          _batchUpdating = false;
          _batchCancelRequested = false;
        });
      }
    }
  }

  AgentProviderConfigModel? _findLinkedProvider(
    ManagedRuntimeStatusModel runtime,
  ) {
    final rid = runtime.id.trim().toLowerCase();
    for (final p in widget.providers) {
      if (p.type.wireValue == rid || p.sessionProvider == rid) {
        return p;
      }
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final installedCount = widget.runtimes.where((r) => r.installed).length;
    final updatable = widget.runtimes
        .where((r) => r.installed && r.hasAvailableUpdate && r.canUpdate)
        .toList(growable: false);

    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.escape): widget.onClose,
      },
      child: Focus(
        autofocus: true,
        child: DesktopFormDrawer(
          title: 'CLI 运行时',
          subtitle:
              '$installedCount/${widget.runtimes.length} 已安装 · ${updatable.isEmpty ? '全部最新' : '${updatable.length} 项可更新'}',
          width: 680,
          onClose: widget.onClose,
      actions: [
        DesktopButton(
          kind: DesktopButtonKind.secondary,
          onPressed: widget.checking || _batchUpdating
              ? null
              : () => unawaited(() async {
                  await widget.onReloadRuntimes(checkUpdate: true);
                  if (mounted) {
                    setState(() => _lastCheckedAt = DateTime.now());
                  }
                }()),
          child: Text(widget.checking ? '检查中…' : '检查更新'),
        ),
        if (updatable.isNotEmpty)
          DesktopButton(
            kind: DesktopButtonKind.primary,
            onPressed: _batchUpdating
                ? () => setState(() => _batchCancelRequested = true)
                : () => unawaited(_updateAll(updatable)),
            child: Text(
              _batchUpdating
                  ? '更新中 $_batchIndex/$_batchTotal（取消剩余）'
                  : '更新全部 (${updatable.length})',
            ),
          ),
        DesktopButton(onPressed: widget.onClose, child: const Text('关闭')),
      ],
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (_lastCheckedAt != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Text(
                '上次检查：${_lastCheckedAt!.hour.toString().padLeft(2, '0')}:${_lastCheckedAt!.minute.toString().padLeft(2, '0')}',
                style: DesktopType.micro.copyWith(color: tokens.textMuted),
              ),
            ),
          if (widget.runtimes.isEmpty)
            const DesktopEmpty('暂无受管 CLI 运行时信息')
          else
            for (final runtime in widget.runtimes) ...[
              _buildRuntimeRow(tokens, runtime),
              const SizedBox(height: 10),
            ],
        ],
      ),
        ),
      ),
    );
  }

  Widget _buildRuntimeRow(
    RcodexDesktopTokens tokens,
    ManagedRuntimeStatusModel runtime,
  ) {
    final linked = _findLinkedProvider(runtime);
    final busy = _busyRuntimeId == runtime.id;
    final hasUpdate = runtime.hasAvailableUpdate;
    final sourceLabel = switch (runtime.source) {
      'managed' => 'Gateway 托管',
      'bundled' => '内置',
      'system' || 'path' => '本机已装',
      'custom' => '自定义路径',
      _ => runtime.installed ? '本机已装' : '未安装',
    };

    return DesktopCard(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              DesktopModelBrandIcon(
                provider: runtime.id,
                providerLabel: runtime.label,
                size: 20,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Wrap(
                      spacing: 6,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(
                          runtime.label,
                          style: DesktopType.ui.copyWith(
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        DesktopBadge(sourceLabel, tone: DesktopTone.neutral),
                        DesktopBadge(
                          runtime.installed
                              ? (hasUpdate ? '可更新' : '已就绪')
                              : '未安装',
                          tone: runtime.installed
                              ? (hasUpdate
                                    ? DesktopTone.warning
                                    : DesktopTone.success)
                              : DesktopTone.neutral,
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      [
                        if (runtime.version != null) '当前 v${runtime.version}',
                        if (runtime.latestVersion != null && hasUpdate)
                          '最新 v${runtime.latestVersion}',
                        if (runtime.displayCommand.isNotEmpty)
                          runtime.displayCommand,
                      ].join(' · '),
                      style: DesktopType.code.copyWith(
                        fontSize: 11.5,
                        color: tokens.textMuted,
                      ),
                    ),
                  ],
                ),
              ),
              if (!runtime.installed && runtime.canInstall)
                DesktopButton(
                  height: 28,
                  kind: DesktopButtonKind.primary,
                  onPressed: busy || _batchUpdating
                      ? null
                      : () => _installOrUpdate(runtime),
                  child: Text(busy ? '安装中…' : '一键安装'),
                )
              else if (runtime.installed && hasUpdate && runtime.canUpdate)
                DesktopButton(
                  height: 28,
                  kind: DesktopButtonKind.primary,
                  onPressed: busy || _batchUpdating
                      ? null
                      : () => _installOrUpdate(runtime),
                  child: Text(busy ? '更新中…' : '更新'),
                )
              else if (runtime.installed && !runtime.canUpdate)
                DesktopBadge('本机维护', tone: DesktopTone.neutral),
            ],
          ),
          if (linked != null || (runtime.note?.isNotEmpty ?? false)) ...[
            const SizedBox(height: 8),
            Row(
              children: [
                if (runtime.note != null && runtime.note!.isNotEmpty)
                  Expanded(
                    child: Text(
                      runtime.note!,
                      style: DesktopType.caption.copyWith(
                        color: tokens.textMuted,
                      ),
                    ),
                  )
                else
                  const Spacer(),
                if (linked != null)
                  DesktopButton(
                    height: 26,
                    kind: DesktopButtonKind.secondary,
                    onPressed: () {
                      widget.onClose();
                      widget.onJumpToProvider(linked);
                    },
                    child: Text('配置「${linked.displayName}」'),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}
