import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/automation.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

/// 1:1 复刻 Console `AutomationView`「通知渠道与插件」管理视图。
final class AutomationChannelsPanel extends StatelessWidget {
  const AutomationChannelsPanel({
    super.key,
    required this.channels,
    required this.plugins,
    required this.channelBusyId,
    required this.pluginBusyId,
    required this.onChannelAction,
    required this.onDeleteChannel,
    required this.onPluginAction,
  });

  final List<NotificationChannelModel> channels;
  final List<ChannelPluginModel> plugins;
  final String channelBusyId;
  final String pluginBusyId;
  final void Function(NotificationChannelModel channel, String action)
  onChannelAction;
  final ValueChanged<NotificationChannelModel> onDeleteChannel;
  final void Function(ChannelPluginModel plugin, String action) onPluginAction;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Column(
      children: [
        const DesktopPageHeader(
          title: Text('通知渠道与插件', style: DesktopType.title),
        ),
        Expanded(
          child: SingleChildScrollView(
            primary: false,
            padding: const EdgeInsets.all(24),
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 896),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    // 区块 A · 已配置渠道
                    Text(
                      '已配置渠道（${channels.length}）',
                      style: DesktopType.title.copyWith(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 12),
                    if (channels.isEmpty)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 32),
                        child: Column(
                          children: [
                            Container(
                              width: 40,
                              height: 40,
                              decoration: BoxDecoration(
                                color: tokens.muted,
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: Center(
                                child: DesktopIcon(
                                  DesktopGlyph.bell,
                                  size: 18,
                                  color: tokens.textMuted,
                                ),
                              ),
                            ),
                            const SizedBox(height: 10),
                            Text(
                              '尚未配置通知渠道',
                              style: DesktopType.body.copyWith(
                                fontSize: 14,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ],
                        ),
                      )
                    else
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          for (final ch in channels) ...[
                            _ChannelRow(
                              channel: ch,
                              busy: channelBusyId == ch.id,
                              locked: channelBusyId.isNotEmpty,
                              onAction: (act) => onChannelAction(ch, act),
                              onDelete: () => onDeleteChannel(ch),
                            ),
                            const SizedBox(height: 8),
                          ],
                        ],
                      ),

                    // 区块 B · 渠道插件管理
                    if (plugins.isNotEmpty) ...[
                      const SizedBox(height: 16),
                      Text(
                        '渠道插件管理',
                        style: DesktopType.title.copyWith(
                          fontSize: 14,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      const SizedBox(height: 12),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          for (final pl in plugins) ...[
                            _PluginRow(
                              plugin: pl,
                              busy: pluginBusyId == pl.id,
                              locked: pluginBusyId.isNotEmpty,
                              onAction: (act) => onPluginAction(pl, act),
                            ),
                            const SizedBox(height: 8),
                          ],
                        ],
                      ),
                    ],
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

final class _ChannelRow extends StatelessWidget {
  const _ChannelRow({
    required this.channel,
    required this.busy,
    required this.locked,
    required this.onAction,
    required this.onDelete,
  });

  final NotificationChannelModel channel;
  final bool busy;
  final bool locked;
  final ValueChanged<String> onAction;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final statusLabel = (channel.status?.trim() ?? '').isNotEmpty
        ? channel.status!.trim()
        : (channel.enabled ? '已启用' : '已停用');

    return DesktopSurface(
      elevation: DesktopElevation.l2,
      radius: DesktopRadius.xl,
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),

      child: Wrap(
        spacing: 16,
        runSpacing: 12,
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 220, maxWidth: 540),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Wrap(
                  spacing: 8,
                  runSpacing: 4,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(
                      channel.name,
                      style: DesktopType.body.copyWith(
                        fontSize: 14,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                    if (channel.type.isNotEmpty)
                      DesktopBadge(channel.type, outlined: true),
                    DesktopBadge(statusLabel, outlined: !channel.enabled),
                  ],
                ),
                if (channel.feishu != null) ...[
                  const SizedBox(height: 4),
                  Text(
                    '机器人：${_orDash(channel.feishu!.botName)} · AppID：${_orDash(channel.feishu!.appIdMasked)} · ${channel.feishu!.adminCount} 位管理员',
                    style: DesktopType.caption.copyWith(
                      fontSize: 12,
                      color: tokens.textMuted,
                    ),
                  ),
                ],
              ],
            ),
          ),
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              _CompactSecondaryBtn(
                disabled: locked || !channel.enabled,
                busy: busy,
                icon: DesktopGlyph.send,
                label: '测试发送',
                onPressed: () => onAction('test'),
              ),
              const SizedBox(width: 10),
              Semantics(
                label: '启用通知渠道 ${channel.name}',
                toggled: channel.enabled,
                child: DesktopSwitch(
                  value: channel.enabled,
                  onChanged: locked
                      ? null
                      : (next) => onAction(next ? 'enable' : 'disable'),
                ),
              ),
              const SizedBox(width: 6),
              _ChannelDeleteIconBtn(disabled: locked, onPressed: onDelete),
            ],
          ),
        ],
      ),
    );
  }
}

final class _PluginRow extends StatelessWidget {
  const _PluginRow({
    required this.plugin,
    required this.busy,
    required this.locked,
    required this.onAction,
  });

  final ChannelPluginModel plugin;
  final bool busy;
  final bool locked;
  final ValueChanged<String> onAction;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final pkg = (plugin.packageName?.trim() ?? '').isNotEmpty
        ? plugin.packageName!.trim()
        : plugin.id;

    return DesktopSurface(
      elevation: DesktopElevation.l2,
      radius: DesktopRadius.xl,
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),

      child: Wrap(
        spacing: 16,
        runSpacing: 10,
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Wrap(
                spacing: 8,
                runSpacing: 4,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(
                    plugin.name,
                    style: DesktopType.body.copyWith(
                      fontSize: 14,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                  DesktopBadge(plugin.displayStatus),
                ],
              ),
              const SizedBox(height: 3),
              Text(
                '$pkg · v${plugin.displayVersion}',
                style: DesktopType.code.copyWith(
                  fontSize: 12,
                  color: tokens.textMuted,
                ),
              ),
            ],
          ),
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (!plugin.installed)
                DesktopButton(
                  kind: DesktopButtonKind.primary,
                  height: 26,
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                  onPressed: locked ? null : () => onAction('install'),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (busy)
                        DesktopSpinner(size: 12, color: tokens.onPrimary)
                      else
                        DesktopIcon(
                          DesktopGlyph.download,
                          size: 12,
                          color: tokens.onPrimary,
                        ),
                      const SizedBox(width: 5),
                      const Text('一键安装'),
                    ],
                  ),
                )
              else ...[
                if (plugin.isWorkerRunning || plugin.enabled)
                  DesktopButton(
                    height: 26,
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    onPressed: locked ? null : () => onAction('disable'),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        DesktopIcon(
                          DesktopGlyph.square,
                          size: 12,
                          color: tokens.textSecondary,
                        ),
                        const SizedBox(width: 4),
                        const Text('停止'),
                      ],
                    ),
                  )
                else
                  _CompactSecondaryBtn(
                    disabled: locked,
                    busy: false,
                    icon: DesktopGlyph.play,
                    label: '启动',
                    onPressed: () => onAction('enable'),
                  ),
                const SizedBox(width: 6),
                DesktopButton(
                  height: 26,
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  onPressed: locked ? null : () => onAction('update'),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      DesktopIcon(
                        DesktopGlyph.refresh,
                        size: 12,
                        color: tokens.textSecondary,
                      ),
                      const SizedBox(width: 4),
                      const Text('更新'),
                    ],
                  ),
                ),
              ],
            ],
          ),
        ],
      ),
    );
  }
}

final class _CompactSecondaryBtn extends StatefulWidget {
  const _CompactSecondaryBtn({
    required this.disabled,
    required this.busy,
    required this.icon,
    required this.label,
    required this.onPressed,
  });

  final bool disabled;
  final bool busy;
  final DesktopGlyph icon;
  final String label;
  final VoidCallback onPressed;

  @override
  State<_CompactSecondaryBtn> createState() => _CompactSecondaryBtnState();
}

final class _CompactSecondaryBtnState extends State<_CompactSecondaryBtn> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Opacity(
      opacity: widget.disabled ? 0.5 : 1,
      child: MouseRegion(
        cursor: widget.disabled
            ? SystemMouseCursors.basic
            : SystemMouseCursors.click,
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.disabled ? null : widget.onPressed,
          child: Container(
            height: 26,
            padding: const EdgeInsets.symmetric(horizontal: 10),
            decoration: BoxDecoration(
              color: _hovered && !widget.disabled
                  ? tokens.hover
                  : tokens.secondary,
              borderRadius: BorderRadius.circular(DesktopRadius.md),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (widget.busy)
                  DesktopSpinner(size: 12, color: tokens.textPrimary)
                else
                  DesktopIcon(widget.icon, size: 12, color: tokens.textPrimary),
                const SizedBox(width: 5),
                Text(
                  widget.label,
                  style: DesktopType.caption.copyWith(
                    fontSize: 12,
                    fontWeight: FontWeight.w500,
                    color: tokens.textPrimary,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

String _orDash(String? value) {
  final t = value?.trim() ?? '';
  return t.isEmpty ? '—' : t;
}

final class _ChannelDeleteIconBtn extends StatefulWidget {
  const _ChannelDeleteIconBtn({
    required this.disabled,
    required this.onPressed,
  });

  final bool disabled;
  final VoidCallback onPressed;

  @override
  State<_ChannelDeleteIconBtn> createState() => _ChannelDeleteIconBtnState();
}

final class _ChannelDeleteIconBtnState extends State<_ChannelDeleteIconBtn> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    return Tooltip(
      message: '删除渠道',
      child: MouseRegion(
        cursor: widget.disabled
            ? SystemMouseCursors.basic
            : SystemMouseCursors.click,
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.disabled ? null : widget.onPressed,
          child: Container(
            width: 26,
            height: 26,
            decoration: BoxDecoration(
              color: (_hovered && !widget.disabled)
                  ? danger.soft
                  : Colors.transparent,
              borderRadius: BorderRadius.circular(DesktopRadius.md),
            ),
            child: Center(
              child: DesktopIcon(
                DesktopGlyph.trash2,
                size: 13,
                color: widget.disabled
                    ? tokens.textMuted.withValues(alpha: 0.4)
                    : (_hovered ? danger.foreground : tokens.textMuted),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
