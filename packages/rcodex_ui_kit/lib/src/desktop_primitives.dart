import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'desktop_motion.dart';
import 'desktop_nav_motion.dart';
import 'desktop_theme.dart';
import 'desktop_tokens.dart';

part 'desktop_segmented_control.dart';

/// 核心光学表面原语 #1（对齐 Console Trail UI L0–L4 + S-Well + 暗色顶缘 1px inset 内高光）。
final class DesktopSurface extends StatelessWidget {
  const DesktopSurface({
    super.key,
    required this.child,
    this.elevation = DesktopElevation.l2,
    this.radius = DesktopRadius.xl,
    this.borderRadius,
    this.padding = EdgeInsets.zero,
    this.color,
    this.borderColor,
    this.animate = false,
    this.onTap,
    this.clipBehavior = Clip.none,
  });

  final Widget child;
  final DesktopElevation elevation;
  final double radius;
  final BorderRadius? borderRadius;
  final EdgeInsetsGeometry padding;
  final Color? color;
  final Color? borderColor;
  final bool animate;
  final VoidCallback? onTap;
  final Clip clipBehavior;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final resolvedRadius = borderRadius ?? BorderRadius.circular(radius);
    final decoration = tokens.surfaceDecoration(
      elevation,
      radius: radius,
      color: color,
      borderRadius: resolvedRadius,
    );
    final rimColor = borderColor ?? tokens.edgeRimColor(elevation);
    final highlightColor = tokens.topHighlightColor(elevation);
    final inner = padding == EdgeInsets.zero
        ? child
        : Padding(padding: padding, child: child);
    final hasPainter =
        (rimColor != null && rimColor.a > 0) ||
        (highlightColor != null && highlightColor.a > 0);
    // 始终保持 CustomPaint 节点稳定，避免亮色模式下 focus 显隐描边时卸载重建子树（如 TextField 丢焦点/吞字）。
    final painted = CustomPaint(
      foregroundPainter: hasPainter
          ? _DesktopOpticalRimPainter(
              borderRadius: resolvedRadius,
              rimColor: rimColor,
              highlightColor: highlightColor,
            )
          : null,
      child: inner,
    );
    final content = clipBehavior == Clip.none
        ? painted
        : ClipRRect(
            borderRadius: resolvedRadius,
            clipBehavior: clipBehavior,
            child: painted,
          );
    final box = animate
        ? AnimatedContainer(
            duration: DesktopMotion.resolve(context, DesktopMotion.fast),
            curve: DesktopMotion.easeOut,
            decoration: decoration,
            child: content,
          )
        : DecoratedBox(decoration: decoration, child: content);
    if (onTap == null) return box;
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: box,
      ),
    );
  }
}

final class _DesktopOpticalRimPainter extends CustomPainter {
  const _DesktopOpticalRimPainter({
    required this.borderRadius,
    required this.rimColor,
    required this.highlightColor,
  });

  final BorderRadius borderRadius;
  final Color? rimColor;
  final Color? highlightColor;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    final rect = Offset.zero & size;
    final rrect = borderRadius.toRRect(rect);

    final rim = rimColor;
    if (rim != null && rim.a > 0) {
      final stroke = Paint()
        ..color = rim
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.0;
      canvas.drawRRect(rrect.deflate(0.5), stroke);
    }

    final highlight = highlightColor;
    if (highlight != null && highlight.a > 0) {
      canvas.save();
      // 扣除下移 1px 的轮廓，仅留下顶缘，避免高光沿两侧形成白框。
      canvas.clipRRect(rrect);
      final inset = Path()
        ..fillType = PathFillType.evenOdd
        ..addRect(rect)
        ..addRRect(rrect.shift(const Offset(0, 1)));
      canvas.drawPath(inset, Paint()..color = highlight);
      canvas.restore();
    }
  }

  @override
  bool shouldRepaint(_DesktopOpticalRimPainter oldDelegate) =>
      borderRadius != oldDelegate.borderRadius ||
      rimColor != oldDelegate.rimColor ||
      highlightColor != oldDelegate.highlightColor;
}

/// 光学浮面卡片：底层委托 [DesktopSurface]，默认 L2 海拔（仅显式传入 [borderColor] 时叠加柔边）。
final class DesktopCard extends StatelessWidget {
  const DesktopCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.radius = DesktopRadius.xl,
    this.color,
    this.borderColor,
    this.onTap,
    this.elevation = DesktopElevation.l2,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final double radius;
  final Color? color;
  final Color? borderColor;
  final VoidCallback? onTap;
  final DesktopElevation elevation;

  @override
  Widget build(BuildContext context) {
    return DesktopSurface(
      elevation: elevation,
      radius: radius,
      padding: padding,
      color: color,
      borderColor: borderColor,
      onTap: onTap,
      child: child,
    );
  }
}

/// 紧凑型 32×18px 滑块开关：替代原生 Material SwitchListTile（无硬框）。
final class DesktopSwitch extends StatelessWidget {
  const DesktopSwitch({
    super.key,
    required this.value,
    required this.onChanged,
  });

  final bool value;
  final ValueChanged<bool>? onChanged;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final enabled = onChanged != null;
    final trackColor = value
        ? (enabled ? tokens.primary : tokens.textMuted)
        : tokens.surfaceWell;
    final thumbColor = value ? tokens.onPrimary : tokens.surfaceL2;
    final duration = DesktopMotion.resolve(context, DesktopMotion.micro);
    return MouseRegion(
      cursor: enabled ? SystemMouseCursors.click : SystemMouseCursors.basic,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: enabled ? () => onChanged!(!value) : null,
        child: AnimatedContainer(
          duration: duration,
          curve: DesktopMotion.easeOut,
          width: 32,
          height: 18,
          padding: const EdgeInsets.all(2),
          decoration: BoxDecoration(
            color: trackColor,
            borderRadius: BorderRadius.circular(DesktopRadius.pill),
          ),
          child: AnimatedAlign(
            duration: duration,
            curve: DesktopMotion.easeOut,
            alignment: value ? Alignment.centerRight : Alignment.centerLeft,
            child: Container(
              width: 14,
              height: 14,
              decoration: BoxDecoration(
                color: thumbColor,
                shape: BoxShape.circle,
                boxShadow: tokens.elevationShadows(DesktopElevation.l2),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// 轻量锚点浮层（Popover），支持点击外部关闭与自定义宽度。
final class DesktopPopover extends StatefulWidget {
  const DesktopPopover({
    super.key,
    required this.triggerBuilder,
    required this.contentBuilder,
    this.width = 288,
    this.targetAnchor = Alignment.bottomRight,
    this.followerAnchor = Alignment.bottomLeft,
    this.offset = const Offset(8, 0),
  });

  final Widget Function(BuildContext context, VoidCallback toggle, bool open)
  triggerBuilder;
  final Widget Function(BuildContext context, VoidCallback close)
  contentBuilder;
  final double width;
  final Alignment targetAnchor;
  final Alignment followerAnchor;
  final Offset offset;

  @override
  State<DesktopPopover> createState() => _DesktopPopoverState();
}

final class _DesktopPopoverState extends State<DesktopPopover> {
  final _controller = OverlayPortalController();
  final _link = LayerLink();

  void _toggle() {
    if (_controller.isShowing) {
      _controller.hide();
    } else {
      _controller.show();
    }
    setState(() {});
  }

  void _close() {
    if (_controller.isShowing) {
      _controller.hide();
      if (mounted) setState(() {});
    }
  }

  @override
  Widget build(BuildContext context) {
    return CompositedTransformTarget(
      link: _link,
      child: OverlayPortal(
        controller: _controller,
        overlayChildBuilder: (overlayContext) {
          final duration = DesktopMotion.resolve(
            overlayContext,
            DesktopMotion.fast,
          );
          final panel = Material(
            color: Colors.transparent,
            child: SizedBox(
              width: widget.width,
              child: DesktopSurface(
                elevation: DesktopElevation.l4,
                radius: DesktopRadius.xl,
                clipBehavior: Clip.antiAlias,
                child: widget.contentBuilder(overlayContext, _close),
              ),
            ),
          );
          return Stack(
            children: [
              Positioned.fill(
                child: GestureDetector(
                  behavior: HitTestBehavior.translucent,
                  onTap: _close,
                ),
              ),
              CompositedTransformFollower(
                link: _link,
                targetAnchor: widget.targetAnchor,
                followerAnchor: widget.followerAnchor,
                offset: widget.offset,
                showWhenUnlinked: false,
                child: ConstrainedBox(
                  constraints: BoxConstraints(
                    maxHeight: (MediaQuery.sizeOf(overlayContext).height - 24)
                        .clamp(160.0, 900.0),
                  ),
                  child: duration == Duration.zero
                      ? panel
                      : TweenAnimationBuilder<double>(
                          tween: Tween(begin: 0, end: 1),
                          duration: duration,
                          curve: DesktopMotion.easeOut,
                          builder: (context, value, child) => Opacity(
                            opacity: value,
                            child: Transform.scale(
                              scale:
                                  DesktopMotion.popoverScale +
                                  (1.0 - DesktopMotion.popoverScale) * value,
                              alignment: widget.followerAnchor,
                              child: child,
                            ),
                          ),
                          child: panel,
                        ),
                ),
              ),
            ],
          );
        },
        child: widget.triggerBuilder(context, _toggle, _controller.isShowing),
      ),
    );
  }
}

/// 骨架屏占位条。
final class DesktopSkeleton extends StatefulWidget {
  const DesktopSkeleton({
    super.key,
    this.width,
    this.height = 14,
    this.radius = DesktopRadius.sm,
  });

  final double? width;
  final double height;
  final double radius;

  @override
  State<DesktopSkeleton> createState() => _DesktopSkeletonState();
}

final class _DesktopSkeletonState extends State<DesktopSkeleton>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (DesktopMotion.shouldRunAmbientLoop(context)) {
      if (!_controller.isAnimating) _controller.repeat(reverse: true);
    } else {
      _controller.stop();
      _controller.value = 0.0;
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) => Container(
        width: widget.width,
        height: widget.height,
        decoration: BoxDecoration(
          color: Color.lerp(
            tokens.muted,
            tokens.hover,
            _controller.value * 0.7,
          ),
          borderRadius: BorderRadius.circular(widget.radius),
        ),
      ),
    );
  }
}

/// 有确定进度时静态绘制占比，避免把上下文用量误示为加载中。
final class DesktopSpinner extends StatefulWidget {
  const DesktopSpinner({
    super.key,
    this.size = 14,
    this.color,
    this.value,
    this.trackColor,
  });
  final double? value;
  final Color? trackColor;

  final double size;
  final Color? color;

  @override
  State<DesktopSpinner> createState() => _DesktopSpinnerState();
}

final class _DesktopSpinnerState extends State<DesktopSpinner>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 850),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncMotion();
  }

  @override
  void didUpdateWidget(DesktopSpinner oldWidget) {
    super.didUpdateWidget(oldWidget);
    if ((oldWidget.value == null) != (widget.value == null)) _syncMotion();
  }

  void _syncMotion() {
    if (widget.value != null) {
      _controller.stop();
    } else if (DesktopMotion.shouldRunAmbientLoop(context)) {
      if (!_controller.isAnimating) _controller.repeat();
    } else {
      _controller.stop();
      _controller.value = 0.25;
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final color = widget.color ?? RcodexDesktopTokens.of(context).textMuted;
    final value = widget.value?.clamp(0.0, 1.0);
    if (value != null) {
      return Semantics(
        value: '${(value * 100).round()}%',
        child: CustomPaint(
          size: Size.square(widget.size),
          painter: _SpinnerPainter(
            color,
            value: value,
            trackColor: widget.trackColor,
          ),
        ),
      );
    }
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) => Transform.rotate(
        angle: _controller.value * 2 * math.pi,
        child: CustomPaint(
          size: Size.square(widget.size),
          painter: _SpinnerPainter(color),
        ),
      ),
    );
  }
}

final class _SpinnerPainter extends CustomPainter {
  const _SpinnerPainter(this.color, {this.value, this.trackColor});
  final double? value;
  final Color? trackColor;

  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final stroke = math.max(1.5, size.width / 8);
    final rect = Offset.zero & size;
    final track = Paint()
      ..color = trackColor ?? color.withValues(alpha: 0.22)
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke;
    final arc = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke
      ..strokeCap = StrokeCap.round;
    canvas.drawArc(rect.deflate(stroke / 2), 0, math.pi * 2, false, track);
    canvas.drawArc(
      rect.deflate(stroke / 2),
      value == null ? 0 : -math.pi / 2,
      math.pi * 2 * (value ?? 0.625),
      false,
      arc,
    );
  }

  @override
  bool shouldRepaint(_SpinnerPainter oldDelegate) =>
      color != oldDelegate.color ||
      value != oldDelegate.value ||
      trackColor != oldDelegate.trackColor;
}

/// 右下角轻量悬浮 Toast 通知（替代底部整行 SnackBar）。
abstract final class DesktopToastHost {
  static OverlayEntry? _entry;
  static Timer? _timer;

  /// 返回仅关闭本条提示的回调，避免切页或过期时误关后续提示。
  static VoidCallback show(
    BuildContext context,
    String message, {
    DesktopTone tone = DesktopTone.neutral,
    bool atTop = false,
    Duration duration = const Duration(seconds: 3),
    ({String label, VoidCallback onPressed})? action,
  }) {
    final overlay = Overlay.maybeOf(context, rootOverlay: true);
    if (overlay == null) return () {};
    _timer?.cancel();
    _entry?.remove();
    late final OverlayEntry entry;
    void close() {
      if (identical(entry, _entry)) _dismiss();
    }

    entry = OverlayEntry(
      builder: (ctx) {
        final tokens = RcodexDesktopTokens.of(ctx);
        final sem = tokens.semantic(tone);
        return Positioned(
          right: 16,
          top: atTop ? 16 : null,
          bottom: atTop ? null : 16,
          child: IgnorePointer(
            ignoring: action == null,
            child: Material(
              color: Colors.transparent,
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 360),
                child: DesktopSurface(
                  elevation: DesktopElevation.l4,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 10,
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      CircleAvatar(radius: 3.5, backgroundColor: sem.base),
                      const SizedBox(width: 8),
                      Flexible(
                        child: Semantics(
                          liveRegion: true,
                          child: Text(
                            message,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: DesktopType.caption.copyWith(
                              color: tokens.textPrimary,
                            ),
                          ),
                        ),
                      ),
                      if (action != null)
                        TextButton(
                          onPressed: () {
                            if (!identical(entry, _entry)) return;
                            close();
                            action.onPressed();
                          },
                          child: Text(action.label),
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
    _entry = entry;
    overlay.insert(entry);
    _timer = Timer(duration, close);
    return close;
  }

  static void _dismiss() {
    _timer?.cancel();
    _entry?.remove();
    _entry = null;
  }
}
