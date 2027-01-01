/// 40px 极简桌面顶栏：左 Brand（圆角底框 Logo + 字标）+ 中间拖拽区 + 右 1:1 空间切换器胶囊与三分区菜单。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'package:window_manager/window_manager.dart';

import '../gateway/desktop_gateway.dart';
import '../platform/desktop_window.dart';
import '../views/desktop_system.dart';
import '../views/desktop_view_parts.dart';
import '../views/system/desktop_gateway_scope.dart';
import 'desktop_space_dialogs.dart';

final class DesktopTitlebar extends StatelessWidget {
  const DesktopTitlebar({
    super.key,
    required this.window,
    required this.worker,
    required this.approvals,
    required this.busy,
    required this.openSystem,
    required this.close,
    required this.gatewayActions,
    this.appVersion = '2.0.12',
    this.onReload,
    this.onCheckUpdates,
    this.onQuit,
  });

  final DesktopWindow? window;
  final DesktopWorkerState worker;
  final int approvals;
  final bool busy;
  final VoidCallback openSystem;
  final VoidCallback close;
  final DesktopGatewayActions gatewayActions;
  final String appVersion;
  final VoidCallback? onReload;
  final VoidCallback? onCheckUpdates;
  final VoidCallback? onQuit;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final mac = Theme.of(context).platform == TargetPlatform.macOS;
    final nativeWindow = window;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: tokens.surfaceL1,
        border: Border(bottom: BorderSide(color: tokens.drawerHairline)),
      ),
      child: SizedBox(
        height: DesktopMetrics.titlebar,
        child: Stack(
          fit: StackFit.expand,
          children: [
            if (nativeWindow != null)
              const DragToMoveArea(child: SizedBox.expand()),
            Row(
              children: [
                SizedBox(width: mac && nativeWindow != null ? 84 : 12),
                IgnorePointer(
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      DesktopSurface(
                        elevation: DesktopElevation.l2,
                        radius: 5,
                        padding: const EdgeInsets.all(2.5),
                        child: SizedBox(
                          width: 13,
                          height: 13,
                          child: CustomPaint(
                            size: const Size.square(13),
                            painter: _BranchMark(
                              tokens.textPrimary,
                              tokens.brandDot,
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 6),
                      Text(
                        desktopAppName,
                        style: TextStyle(
                          fontFamily: DesktopType.uiFamily,
                          fontFamilyFallback: DesktopType.sansFallback,
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                          letterSpacing: -0.12,
                          height: 1.2,
                          color: tokens.textPrimary,
                        ),
                      ),
                    ],
                  ),
                ),
                const Spacer(),
                _SpacePillMenu(
                  window: window,
                  worker: worker,
                  approvals: approvals,
                  busy: busy,
                  appVersion: appVersion,
                  openSystem: openSystem,
                  onReload: onReload,
                  onCheckUpdates: onCheckUpdates,
                  onQuit: onQuit,
                ),
                const SizedBox(width: 10),
                if (!mac && nativeWindow != null)
                  Row(
                    children: [
                      WindowCaptionButton.minimize(
                        brightness: tokens.brightness,
                        onPressed: windowManager.minimize,
                      ),
                      if (nativeWindow.maximized)
                        WindowCaptionButton.unmaximize(
                          brightness: tokens.brightness,
                          onPressed: nativeWindow.toggleMaximized,
                        )
                      else
                        WindowCaptionButton.maximize(
                          brightness: tokens.brightness,
                          onPressed: nativeWindow.toggleMaximized,
                        ),
                      WindowCaptionButton.close(
                        brightness: tokens.brightness,
                        onPressed: close,
                      ),
                    ],
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

final class _SpacePillMenu extends StatefulWidget {
  const _SpacePillMenu({
    required this.window,
    required this.worker,
    required this.approvals,
    required this.busy,
    required this.appVersion,
    required this.openSystem,
    required this.onReload,
    required this.onCheckUpdates,
    required this.onQuit,
  });

  final DesktopWindow? window;
  final DesktopWorkerState worker;
  final int approvals;
  final bool busy;
  final String appVersion;
  final VoidCallback openSystem;
  final VoidCallback? onReload;
  final VoidCallback? onCheckUpdates;
  final VoidCallback? onQuit;

  @override
  State<_SpacePillMenu> createState() => _SpacePillMenuState();
}

final class _SpacePillMenuState extends State<_SpacePillMenu>
    with SingleTickerProviderStateMixin {
  late final AnimationController _pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 950),
  );
  bool _hovered = false;
  bool _switchingSpace = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncPulse();
  }

  @override
  void didUpdateWidget(covariant _SpacePillMenu oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.worker.busy != widget.worker.busy) {
      _syncPulse();
    }
  }

  void _syncPulse() {
    if (widget.worker.busy && DesktopMotion.shouldRunAmbientLoop(context)) {
      if (!_pulse.isAnimating) _pulse.repeat(reverse: true);
    } else {
      if (_pulse.isAnimating) _pulse.stop();
      _pulse.value = 0;
    }
  }

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  ({String label, Color color}) _resolveSubStatus(
    RcodexDesktopTokens tokens,
    DesktopGateway? gateway,
  ) {
    final isRemote = widget.worker.isRemote;
    final latency = gateway?.latencyMs;
    if (widget.worker.connected) {
      if (latency != null) {
        final tone = latency < 150
            ? DesktopTone.success
            : (latency < 500 ? DesktopTone.warning : DesktopTone.danger);
        return (
          label: '· ${latency}ms',
          color: tokens.semantic(tone).foreground,
        );
      }
      final fallback = isRemote ? '远程' : '本机';
      return (
        label: '· $fallback',
        color: tokens.semantic(DesktopTone.success).foreground,
      );
    }
    final stateLabel = switch (widget.worker.phase) {
      DesktopWorkerPhase.starting => '启动中',
      DesktopWorkerPhase.degraded => '重连中',
      DesktopWorkerPhase.attention => '待审批',
      DesktopWorkerPhase.crashed => '连接失败',
      DesktopWorkerPhase.stopped => '未启动',
      DesktopWorkerPhase.healthy => '本机',
    };
    final isError =
        widget.worker.tone == DesktopTone.danger ||
        widget.worker.tone == DesktopTone.warning;
    return (
      label: '· $stateLabel',
      color: isError
          ? tokens.semantic(widget.worker.tone).foreground
          : tokens.textMuted,
    );
  }

  Future<void> _switchToLocal(
    BuildContext context,
    DesktopGateway gateway,
    VoidCallback close,
  ) async {
    if (!widget.worker.isRemote && widget.worker.connected) {
      close();
      return;
    }
    if (_switchingSpace || widget.busy) return;
    setState(() => _switchingSpace = true);
    try {
      final ok = await gateway.switchToLocalWorker();
      if (!context.mounted) return;
      close();
      if (!ok) {
        desktopToast(
          context,
          gateway.lastConnectionError ?? '切回本机工作区失败，已保持当前连接',
          tone: DesktopTone.danger,
        );
      }
    } finally {
      if (mounted) setState(() => _switchingSpace = false);
    }
  }

  Future<void> _switchToProfile(
    BuildContext context,
    DesktopGateway gateway,
    DesktopRemoteGatewayProfile profile,
    VoidCallback close,
  ) async {
    if (widget.worker.isRemote &&
        gateway.activeRemoteProfileId == profile.id &&
        widget.worker.connected) {
      close();
      return;
    }
    if (_switchingSpace || widget.busy) return;
    setState(() => _switchingSpace = true);
    try {
      final ok = await gateway.connectRemoteProfile(profile.id);
      if (!context.mounted) return;
      close();
      if (!ok) {
        desktopToast(
          context,
          gateway.lastConnectionError ?? '无法连接到「${profile.name}」，已自动回滚至原空间',
          tone: DesktopTone.danger,
        );
      }
    } finally {
      if (mounted) setState(() => _switchingSpace = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final colors = tokens.semantic(widget.worker.tone);
    final gateway = DesktopGatewayScope.maybeOf(context);
    final isRemote = widget.worker.isRemote;
    final mac = Theme.of(context).platform == TargetPlatform.macOS;

    final spaceTitle = isRemote
        ? (gateway?.activeRemoteProfile?.name ?? '远程 Gateway')
        : (gateway?.localSpaceDisplayName ?? '本机工作区');
    final sub = _resolveSubStatus(tokens, gateway);
    final hostDetail = isRemote && widget.worker.remoteHostLabel.isNotEmpty
        ? ' · ${widget.worker.remoteHostLabel}'
        : '';

    return DesktopPopover(
      width: 300,
      targetAnchor: Alignment.bottomRight,
      followerAnchor: Alignment.topRight,
      offset: const Offset(0, 4),
      contentBuilder: (popoverCtx, close) => _SpaceDropdownContent(
        gateway: gateway,
        window: widget.window,
        worker: widget.worker,
        busy: widget.busy || _switchingSpace,
        mac: mac,
        appVersion: widget.appVersion,
        onSwitchLocal: () {
          if (gateway == null) {
            close();
            return;
          }
          unawaited(_switchToLocal(context, gateway, close));
        },
        onSwitchProfile: (profile) {
          if (gateway == null) return;
          unawaited(_switchToProfile(context, gateway, profile, close));
        },
        onCreateSpace: () {
          close();
          if (gateway == null) {
            widget.openSystem();
            return;
          }
          unawaited(showCreateSpaceDialog(context, gateway: gateway));
        },
        onManageSpaces: () {
          close();
          if (gateway == null) {
            widget.openSystem();
            return;
          }
          unawaited(showManageSpacesDialog(context, gateway: gateway));
        },
        onReload: () {
          close();
          widget.onReload?.call();
        },
        onCheckUpdates: () {
          close();
          if (widget.onCheckUpdates != null) {
            widget.onCheckUpdates!.call();
          } else {
            widget.openSystem();
          }
        },
        onQuit: () {
          close();
          widget.onQuit?.call();
        },
      ),
      triggerBuilder: (context, toggle, open) => MouseRegion(
        cursor: SystemMouseCursors.click,
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: toggle,
          child: Tooltip(
            message: '$spaceTitle ${sub.label}$hostDetail',
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 290, minHeight: 28),
              child: DesktopSurface(
                elevation: DesktopElevation.l2,
                radius: DesktopRadius.md,
                animate: true,
                color: (open || _hovered) ? tokens.surfaceL3 : tokens.surfaceL2,
                child: SizedBox(
                  height: 28,
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(10, 0, 9, 0),
                    child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AnimatedBuilder(
                      animation: _pulse,
                      builder: (context, _) {
                        final glowAlpha = widget.worker.busy
                            ? 0.14 + _pulse.value * 0.24
                            : 0.24;
                        return Container(
                          width: 7,
                          height: 7,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color:
                                widget.worker.phase ==
                                    DesktopWorkerPhase.stopped
                                ? tokens.textMuted.withValues(alpha: 0.45)
                                : colors.base,
                            boxShadow: [
                              BoxShadow(
                                color: colors.base.withValues(alpha: glowAlpha),
                                spreadRadius: 2.5,
                              ),
                            ],
                          ),
                        );
                      },
                    ),
                    const SizedBox(width: 7),
                    if (isRemote) ...[
                      DesktopIcon(
                        DesktopGlyph.globe,
                        size: 12,
                        color: tokens.textSecondary,
                      ),
                      const SizedBox(width: 4),
                    ],
                    Flexible(
                      child: Text(
                        spaceTitle,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.caption.copyWith(
                          fontSize: 12,
                          fontWeight: FontWeight.w500,
                          color: tokens.textPrimary,
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    Flexible(
                      flex: 0,
                      child: Text(
                        sub.label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.caption.copyWith(
                          fontSize: 11,
                          fontWeight: FontWeight.w500,
                          color: sub.color,
                          fontFeatures: DesktopType.figures,
                        ),
                      ),
                    ),
                    if (widget.approvals > 0) ...[
                      const SizedBox(width: 6),
                      DesktopBadge(
                        '${widget.approvals} 待批',
                        tone: DesktopTone.warning,
                      ),
                    ],
                    const SizedBox(width: 4),
                    AnimatedRotation(
                      turns: open ? 0.5 : 0.0,
                      duration: DesktopMotion.resolve(
                        context,
                        DesktopMotion.fast,
                      ),
                      child: DesktopIcon(
                        DesktopGlyph.chevronDown,
                        size: 13,
                        color: tokens.textMuted,
                      ),
                    ),
                  ],
                ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

final class _SpaceDropdownContent extends StatelessWidget {
  const _SpaceDropdownContent({
    required this.gateway,
    required this.window,
    required this.worker,
    required this.busy,
    required this.mac,
    required this.appVersion,
    required this.onSwitchLocal,
    required this.onSwitchProfile,
    required this.onCreateSpace,
    required this.onManageSpaces,
    required this.onReload,
    required this.onCheckUpdates,
    required this.onQuit,
  });

  final DesktopGateway? gateway;
  final DesktopWindow? window;
  final DesktopWorkerState worker;
  final bool busy;
  final bool mac;
  final String appVersion;
  final VoidCallback onSwitchLocal;
  final ValueChanged<DesktopRemoteGatewayProfile> onSwitchProfile;
  final VoidCallback onCreateSpace;
  final VoidCallback onManageSpaces;
  final VoidCallback onReload;
  final VoidCallback onCheckUpdates;
  final VoidCallback onQuit;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final success = tokens.semantic(DesktopTone.success);
    final profiles =
        gateway?.remoteProfiles ?? const <DesktopRemoteGatewayProfile>[];
    final localSelected = !worker.isRemote;
    final activeRemoteId = gateway?.activeRemoteProfileId;
    final totalSpaces = 1 + profiles.length;
    final localSubtitle = worker.lanShareEnabled
        ? '内置工作区 · 局域网共享'
        : '内置工作区 · 仅本机';
    final cleanVersion = appVersion.startsWith('v')
        ? appVersion
        : 'v$appVersion';

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // 分区一：切换空间
        Padding(
          padding: const EdgeInsets.all(6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(8, 4, 8, 6),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        '切换空间',
                        style: DesktopType.micro.copyWith(
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                          color: tokens.textMuted,
                        ),
                      ),
                    ),
                    Text(
                      '$totalSpaces',
                      style: DesktopType.micro.copyWith(
                        fontSize: 11,
                        fontFeatures: DesktopType.figures,
                        color: tokens.textMuted,
                      ),
                    ),
                  ],
                ),
              ),
              _SpaceOptionRow(
                title: gateway?.localSpaceDisplayName ?? '本机工作区',
                subtitle: localSubtitle,
                isLocal: true,
                selected: localSelected,
                dotColor: localSelected && worker.connected
                    ? success.base
                    : null,
                disabled: busy,
                onTap: onSwitchLocal,
              ),
              if (profiles.isNotEmpty)
                ConstrainedBox(
                  constraints: const BoxConstraints(maxHeight: 216),
                  child: SingleChildScrollView(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        for (final p in profiles)
                          _SpaceOptionRow(
                            title: p.name,
                            subtitle: p.baseUrl,
                            selected:
                                worker.isRemote && activeRemoteId == p.id,
                            dotColor:
                                worker.isRemote &&
                                    activeRemoteId == p.id &&
                                    worker.connected
                                ? success.base
                                : null,
                            disabled: busy,
                            onTap: () => onSwitchProfile(p),
                          ),
                      ],
                    ),
                  ),
                ),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 6),
                child: Divider(height: 1, color: tokens.drawerHairline),
              ),
              _MenuActionRow(
                icon: DesktopGlyph.plus,
                label: '新增空间',
                onTap: busy ? null : onCreateSpace,
              ),
              _MenuActionRow(
                icon: DesktopGlyph.slidersHorizontal,
                label: '管理空间…',
                onTap: busy ? null : onManageSpaces,
              ),
            ],
          ),
        ),

        Divider(height: 1, color: tokens.drawerHairline),

        // 分区二：重新加载与缩放
        Padding(
          padding: const EdgeInsets.all(6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _MenuActionRow(
                icon: DesktopGlyph.refresh,
                label: '重新加载',
                trailing: Text(
                  mac ? '⌘R' : 'Ctrl+R',
                  style: DesktopType.code.copyWith(
                    fontSize: 11,
                    color: tokens.textMuted,
                  ),
                ),
                onTap: onReload,
              ),
              _ZoomControlRow(window: window),
            ],
          ),
        ),

        Divider(height: 1, color: tokens.drawerHairline),

        // 分区三：检查更新与退出
        Padding(
          padding: const EdgeInsets.all(6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _MenuActionRow(
                icon: DesktopGlyph.download,
                label: '检查更新',
                trailing: Text(
                  cleanVersion,
                  style: DesktopType.code.copyWith(
                    fontSize: 11,
                    fontFeatures: DesktopType.figures,
                    color: tokens.textMuted,
                  ),
                ),
                onTap: onCheckUpdates,
              ),
              _MenuActionRow(
                icon: DesktopGlyph.logOut,
                label: '退出 $desktopAppName',
                color: danger.foreground,
                hoverColor: danger.soft,
                onTap: onQuit,
              ),
            ],
          ),
        ),
      ],
    );
  }
}

final class _SpaceOptionRow extends StatefulWidget {
  const _SpaceOptionRow({
    required this.title,
    required this.subtitle,
    this.isLocal = false,
    required this.selected,
    required this.dotColor,
    required this.disabled,
    required this.onTap,
  });

  final String title;
  final String subtitle;
  final bool isLocal;
  final bool selected;
  final Color? dotColor;
  final bool disabled;
  final VoidCallback onTap;

  @override
  State<_SpaceOptionRow> createState() => _SpaceOptionRowState();
}

final class _SpaceOptionRowState extends State<_SpaceOptionRow> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Tooltip(
      message: '${widget.title}\n${widget.subtitle}',
      waitDuration: const Duration(milliseconds: 450),
      child: MouseRegion(
        cursor: widget.disabled
            ? SystemMouseCursors.basic
            : SystemMouseCursors.click,
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.disabled ? null : widget.onTap,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 7),
            decoration: BoxDecoration(
              color: widget.selected
                  ? tokens.muted
                  : (_hovered ? tokens.muted : Colors.transparent),
              borderRadius: BorderRadius.circular(DesktopRadius.md),
              border: Border.all(
                color: widget.selected
                    ? tokens.borderStrong.withValues(alpha: 0.65)
                    : Colors.transparent,
              ),
            ),
            child: Row(
              children: [
                SizedBox(
                  width: 16,
                  child: widget.selected
                      ? DesktopIcon(
                          DesktopGlyph.check,
                          size: 13,
                          color: tokens.textPrimary,
                        )
                      : null,
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        widget.title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.caption.copyWith(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w500,
                          color: tokens.textPrimary,
                        ),
                      ),
                      const SizedBox(height: 1),
                      Text(
                        widget.subtitle,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: (widget.isLocal ? DesktopType.caption : DesktopType.code).copyWith(
                          fontSize: 11,
                          color: tokens.textMuted,
                        ),
                      ),
                    ],
                  ),
                ),
                if (widget.dotColor != null) ...[
                  const SizedBox(width: 8),
                  Container(
                    width: 7,
                    height: 7,
                    decoration: BoxDecoration(
                      color: widget.dotColor,
                      shape: BoxShape.circle,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

final class _MenuActionRow extends StatefulWidget {
  const _MenuActionRow({
    required this.icon,
    required this.label,
    this.trailing,
    this.color,
    this.hoverColor,
    this.onTap,
  });

  final DesktopGlyph icon;
  final String label;
  final Widget? trailing;
  final Color? color;
  final Color? hoverColor;
  final VoidCallback? onTap;

  @override
  State<_MenuActionRow> createState() => _MenuActionRowState();
}

final class _MenuActionRowState extends State<_MenuActionRow> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final fg = widget.color ?? tokens.textPrimary;
    return MouseRegion(
      cursor: widget.onTap == null
          ? SystemMouseCursors.basic
          : SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: widget.onTap,
        child: Container(
          height: 32,
          padding: const EdgeInsets.symmetric(horizontal: 8),
          decoration: BoxDecoration(
            color: _hovered
                ? (widget.hoverColor ?? tokens.muted)
                : Colors.transparent,
            borderRadius: BorderRadius.circular(DesktopRadius.md),
          ),
          child: Row(
            children: [
              DesktopIcon(
                widget.icon,
                size: 14,
                color: widget.color ?? tokens.textMuted,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  widget.label,
                  style: DesktopType.caption.copyWith(
                    fontSize: 12.5,
                    color: fg,
                  ),
                ),
              ),
              if (widget.trailing != null) widget.trailing!,
            ],
          ),
        ),
      ),
    );
  }
}

final class _ZoomControlRow extends StatelessWidget {
  const _ZoomControlRow({required this.window});

  final DesktopWindow? window;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final win = window;
    if (win == null) {
      return _buildRow(tokens, zoomPercent: 100, win: null);
    }
    return ListenableBuilder(
      listenable: win,
      builder: (context, _) =>
          _buildRow(tokens, zoomPercent: win.zoomPercent, win: win),
    );
  }

  Widget _buildRow(
    RcodexDesktopTokens tokens, {
    required int zoomPercent,
    required DesktopWindow? win,
  }) {
    final canOut = win != null && win.zoomFactor > DesktopWindow.minZoom + 0.005;
    final canIn = win != null && win.zoomFactor < DesktopWindow.maxZoom - 0.005;

    return Container(
      height: 36,
      padding: const EdgeInsets.symmetric(horizontal: 8),
      child: Row(
        children: [
          DesktopIcon(DesktopGlyph.search, size: 14, color: tokens.textMuted),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              '缩放',
              style: DesktopType.caption.copyWith(
                fontSize: 12.5,
                color: tokens.textPrimary,
              ),
            ),
          ),
          Container(
            height: 26,
            decoration: BoxDecoration(
              color: tokens.surfaceWell,
              borderRadius: BorderRadius.circular(7),
            ),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(7),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  _ZoomBtn(
                    label: '−',
                    width: 28,
                    enabled: canOut,
                    onTap: () => win?.zoomOut(),
                  ),
                  Container(width: 1, height: 14, color: tokens.drawerHairline),
                  _ZoomBtn(
                    label: '$zoomPercent%',
                    width: 48,
                    enabled: win != null,
                    onTap: () => win?.resetZoom(),
                    tabular: true,
                  ),
                  Container(width: 1, height: 14, color: tokens.drawerHairline),
                  _ZoomBtn(
                    label: '+',
                    width: 28,
                    enabled: canIn,
                    onTap: () => win?.zoomIn(),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

final class _ZoomBtn extends StatelessWidget {
  const _ZoomBtn({
    required this.label,
    required this.width,
    required this.enabled,
    required this.onTap,
    this.tabular = false,
  });

  final String label;
  final double width;
  final bool enabled;
  final VoidCallback onTap;
  final bool tabular;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return InkWell(
      hoverColor: tokens.muted,
      onTap: enabled ? onTap : null,
      child: SizedBox(
        width: width,
        height: 26,
        child: Center(
          child: Text(
            label,
            style: (tabular ? DesktopType.code : DesktopType.caption).copyWith(
              fontSize: tabular ? 11 : 13,
              fontFeatures: tabular ? DesktopType.figures : null,
              color: enabled
                  ? tokens.textPrimary
                  : tokens.textMuted.withValues(alpha: 0.4),
            ),
          ),
        ),
      ),
    );
  }
}

final class _BranchMark extends CustomPainter {
  const _BranchMark(this.ink, this.dot);

  final Color ink;
  final Color dot;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 48);
    canvas.translate(-8, -8);
    canvas.drawPath(
      Path()
        ..moveTo(20, 49)
        ..lineTo(20, 28)
        ..quadraticBezierTo(20, 16, 32, 16)
        ..lineTo(44, 16),
      Paint()
        ..color = ink
        ..style = PaintingStyle.stroke
        ..strokeWidth = 6
        ..strokeCap = StrokeCap.round,
    );
    canvas.drawCircle(const Offset(40, 40), 6, Paint()..color = dot);
  }

  @override
  bool shouldRepaint(_BranchMark oldDelegate) =>
      oldDelegate.ink != ink || oldDelegate.dot != dot;
}
