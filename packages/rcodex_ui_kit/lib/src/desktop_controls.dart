import 'package:flutter/material.dart';

import 'desktop_motion.dart';
import 'desktop_theme.dart';
import 'desktop_tokens.dart';

enum DesktopButtonKind { ghost, outline, primary, secondary, danger }

final class DesktopButton extends StatefulWidget {
  static const iconXs = 24.0;
  static const iconSm = 28.0;

  factory DesktopButton.icon({
    Key? key,
    required String tooltip,
    required VoidCallback? onPressed,
    required Widget child,
    double size = iconSm,
    bool selected = false,
    DesktopButtonKind kind = DesktopButtonKind.ghost,
  }) => DesktopButton(
    key: key,
    tooltip: tooltip,
    onPressed: onPressed,
    selected: selected,
    height: size,
    padding: EdgeInsets.zero,
    kind: kind,
    child: SizedBox.square(
      dimension: size,
      child: Center(child: child),
    ),
  );

  const DesktopButton({
    super.key,
    required this.onPressed,
    required this.child,
    this.tooltip,
    this.selected = false,
    this.kind = DesktopButtonKind.ghost,
    this.height = DesktopMetrics.control,
    this.padding = const EdgeInsets.symmetric(horizontal: 8),
  });

  final VoidCallback? onPressed;
  final Widget child;
  final String? tooltip;
  final bool selected;
  final DesktopButtonKind kind;
  final double height;
  final EdgeInsetsGeometry padding;

  @override
  State<DesktopButton> createState() => _DesktopButtonState();
}

final class _DesktopButtonState extends State<DesktopButton> {
  var _hovered = false;
  var _pressed = false;
  var _focused = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final enabled = widget.onPressed != null;
    final isElevated =
        enabled &&
        (widget.kind == DesktopButtonKind.secondary ||
            widget.kind == DesktopButtonKind.outline);
    final foreground = !enabled
        ? tokens.textMuted
        : switch (widget.kind) {
            DesktopButtonKind.primary => tokens.onPrimary,
            DesktopButtonKind.secondary ||
            DesktopButtonKind.outline => tokens.textPrimary,
            DesktopButtonKind.danger => danger.foreground,
            DesktopButtonKind.ghost =>
              widget.selected ? tokens.textPrimary : tokens.textSecondary,
          };
    final baseBg = switch (widget.kind) {
      DesktopButtonKind.primary => tokens.primary,
      DesktopButtonKind.secondary ||
      DesktopButtonKind.outline => tokens.surfaceL3,
      DesktopButtonKind.danger => danger.soft,
      DesktopButtonKind.ghost =>
        widget.selected ? tokens.sidebarActive : Colors.transparent,
    };
    final bg = !enabled
        ? (widget.kind == DesktopButtonKind.ghost ? baseBg : tokens.muted)
        : (_hovered || _pressed)
        ? switch (widget.kind) {
            DesktopButtonKind.primary => Color.alphaBlend(
              tokens.onPrimary.withValues(alpha: 0.10),
              baseBg,
            ),
            DesktopButtonKind.danger => Color.alphaBlend(
              danger.base.withValues(alpha: 0.10),
              danger.soft,
            ),
            DesktopButtonKind.secondary ||
            DesktopButtonKind.outline => Color.alphaBlend(tokens.hover, baseBg),
            DesktopButtonKind.ghost => tokens.hover,
          }
        : baseBg;

    final showLightL3Gradient =
        isElevated && !tokens.dark && !(_hovered || _pressed);
    final shadows = isElevated
        ? tokens.elevationShadows(DesktopElevation.l3)
        : (widget.kind == DesktopButtonKind.ghost && widget.selected && enabled
              ? tokens.elevationShadows(DesktopElevation.l2)
              : const <BoxShadow>[]);
    final borderRadius = BorderRadius.circular(DesktopRadius.lg);
    final focusTraditional =
        _focused &&
        FocusManager.instance.highlightMode == FocusHighlightMode.traditional;
    final duration = DesktopMotion.resolve(context, DesktopMotion.micro);

    final inner = IconTheme.merge(
      data: IconThemeData(color: foreground, size: 16),
      child: DefaultTextStyle.merge(
        style: DesktopType.ui.copyWith(color: foreground),
        child: Padding(
          padding: widget.padding,
          child: Center(widthFactor: 1, child: widget.child),
        ),
      ),
    );

    final surface = AnimatedContainer(
      duration: duration,
      curve: DesktopMotion.easeOut,
      height: widget.height,
      decoration: BoxDecoration(
        color: showLightL3Gradient ? null : bg,
        gradient: showLightL3Gradient
            ? LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [tokens.surfaceL3, tokens.surfaceL3GradientEnd],
              )
            : null,
        borderRadius: borderRadius,
        border: focusTraditional
            ? Border.all(color: tokens.focusRing, width: 2)
            : (isElevated && tokens.dark
                  ? Border.all(color: tokens.edgeRimColor(DesktopElevation.l3)!)
                  : null),
        boxShadow: shadows,
      ),
      child: inner,
    );

    final scaled = AnimatedScale(
      scale: _pressed && enabled && duration != Duration.zero
          ? DesktopMotion.pressScale
          : 1.0,
      duration: duration,
      curve: DesktopMotion.easeOut,
      child: surface,
    );

    final interactive = Semantics(
      button: true,
      enabled: enabled,
      selected: widget.selected ? true : null,
      child: FocusableActionDetector(
        enabled: enabled,
        mouseCursor: enabled
            ? SystemMouseCursors.click
            : SystemMouseCursors.basic,
        onShowHoverHighlight: (value) {
          if (_hovered != value) setState(() => _hovered = value);
        },
        onShowFocusHighlight: (value) {
          if (_focused != value) setState(() => _focused = value);
        },
        actions: enabled
            ? <Type, Action<Intent>>{
                ActivateIntent: CallbackAction<ActivateIntent>(
                  onInvoke: (_) => widget.onPressed?.call(),
                ),
              }
            : null,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTapDown: enabled ? (_) => setState(() => _pressed = true) : null,
          onTapUp: enabled ? (_) => setState(() => _pressed = false) : null,
          onTapCancel: enabled ? () => setState(() => _pressed = false) : null,
          onTap: widget.onPressed,
          child: scaled,
        ),
      ),
    );
    return widget.tooltip == null
        ? interactive
        : Tooltip(message: widget.tooltip!, child: interactive);
  }
}

final class DesktopBadge extends StatelessWidget {
  const DesktopBadge(
    this.label, {
    super.key,
    this.tone = DesktopTone.neutral,
    this.leading,
    this.outlined = false,
  });

  final String label;
  final DesktopTone tone;
  final Widget? leading;
  final bool outlined;

  @override
  Widget build(BuildContext context) {
    final colors = RcodexDesktopTokens.of(context).semantic(tone);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: colors.soft,
        borderRadius: BorderRadius.circular(DesktopRadius.pill),
        border: outlined ? Border.all(color: colors.border) : null,
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 20),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (leading != null) ...[leading!, const SizedBox(width: 4)],
              Flexible(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.caption.copyWith(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w500,
                    height: 1.2,
                    color: colors.foreground,
                    fontFeatures: DesktopType.figures,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 6px 语义圆点 + 12px 标签（`pulse` 遵守 `shouldRunAmbientLoop` 守卫）。
final class DesktopStatusDot extends StatefulWidget {
  const DesktopStatusDot(
    this.label, {
    super.key,
    this.tone = DesktopTone.neutral,
    this.pulse = false,
  });

  final String label;
  final DesktopTone tone;
  final bool pulse;

  @override
  State<DesktopStatusDot> createState() => _DesktopStatusDotState();
}

final class _DesktopStatusDotState extends State<DesktopStatusDot>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncPulse();
  }

  @override
  void didUpdateWidget(covariant DesktopStatusDot oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.pulse != widget.pulse) _syncPulse();
  }

  void _syncPulse() {
    if (widget.pulse && DesktopMotion.shouldRunAmbientLoop(context)) {
      if (!_controller.isAnimating) _controller.repeat(reverse: true);
    } else {
      _controller.stop();
      _controller.value = 1.0;
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final sem = RcodexDesktopTokens.of(context).semantic(widget.tone);
    final dot = DecoratedBox(
      decoration: BoxDecoration(color: sem.base, shape: BoxShape.circle),
      child: const SizedBox.square(dimension: 6),
    );
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        widget.pulse
            ? AnimatedBuilder(
                animation: _controller,
                builder: (context, child) => Opacity(
                  opacity: 0.45 + 0.55 * _controller.value,
                  child: child,
                ),
                child: dot,
              )
            : dot,
        const SizedBox(width: 6),
        Text(
          widget.label,
          style: DesktopType.caption.copyWith(
            fontSize: 12,
            fontWeight: FontWeight.w500,
            color: sem.foreground,
            fontFeatures: DesktopType.figures,
          ),
        ),
      ],
    );
  }
}

/// 11.5px 等宽数字元信息文本（供替代滥用 Badge 的计数/版本号/Hash）。
final class DesktopMetaText extends StatelessWidget {
  const DesktopMetaText(
    this.text, {
    super.key,
    this.style,
    this.maxLines = 1,
    this.overflow = TextOverflow.ellipsis,
  });

  final String text;
  final TextStyle? style;
  final int? maxLines;
  final TextOverflow? overflow;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final base = DesktopType.caption.copyWith(
      fontSize: 11.5,
      color: tokens.textMuted,
      fontFeatures: DesktopType.figures,
    );
    return Text(
      text,
      maxLines: maxLines,
      overflow: overflow,
      style: style == null ? base : base.merge(style),
    );
  }
}

final class DesktopResizeHandle extends StatefulWidget {
  const DesktopResizeHandle({
    super.key,
    required this.onDelta,
    required this.onReset,
  });

  final ValueChanged<double> onDelta;
  final VoidCallback onReset;

  @override
  State<DesktopResizeHandle> createState() => _DesktopResizeHandleState();
}

final class _DesktopResizeHandleState extends State<DesktopResizeHandle> {
  var _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return MouseRegion(
      cursor: SystemMouseCursors.resizeColumn,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onDoubleTap: widget.onReset,
        onHorizontalDragUpdate: (details) => widget.onDelta(details.delta.dx),
        child: SizedBox(
          width: 5,
          child: Center(
            child: ColoredBox(
              color: _hovered ? tokens.focusRing : tokens.drawerHairline,
              child: SizedBox(width: _hovered ? 2 : 1, height: double.infinity),
            ),
          ),
        ),
      ),
    );
  }
}
