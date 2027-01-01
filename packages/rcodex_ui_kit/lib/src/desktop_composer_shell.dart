import 'dart:ui' show PathMetric;

import 'package:flutter/material.dart';
import 'desktop_primitives.dart';
import 'desktop_shimmer.dart' show DesktopAmbientLoop;
import 'desktop_tokens.dart';

/// 追光只重绘装饰层，输入正文与选区在扫光期间保持原树。
final class DesktopComposerShell extends StatefulWidget {
  const DesktopComposerShell({
    super.key,
    required this.child,
    this.focused = false,
    this.dragging = false,
    this.topConnected = false,
    this.dockJoined = false,
    this.busy = false,
    this.recoil = false,
    this.dragLabel,
  });
  final Widget child;
  final bool focused, dragging, topConnected, dockJoined, busy, recoil;
  final String? dragLabel;
  @override
  State<DesktopComposerShell> createState() => _ComposerState();
}

class _ComposerState extends State<DesktopComposerShell>
    with TickerProviderStateMixin, WidgetsBindingObserver, DesktopAmbientLoop {
  final _geometry = _OrbitGeometry();
  late final fade =
      AnimationController(
        vsync: this,
        duration: const Duration(milliseconds: 320),
      )..addStatusListener((status) {
        if (status == AnimationStatus.dismissed) sweep.stop();
      });
  late final sweep = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 3600),
  );
  late final press = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 180),
  );
  final pointer = ValueNotifier<Offset?>(null);
  @override
  void syncMotion() {
    if (!motionAllowed) {
      sweep.stop();
      fade.reset();
    }
    if (!interactiveMotion) {
      press.reset();
      pointer.value = null;
    }
    if (!motionAllowed) return;
    if (widget.busy) {
      if (!sweep.isAnimating) sweep.repeat();
      if (!fade.isForwardOrCompleted) fade.forward();
    } else if (fade.isForwardOrCompleted) {
      // 保持匀速直到淡出结束，避免光带在收尾处突然停住。
      fade.reverse();
    }
  }

  @override
  void didUpdateWidget(DesktopComposerShell old) {
    super.didUpdateWidget(old);
    if (interactiveMotion && widget.recoil && !old.recoil) {
      press.forward(from: 0);
    }
  }

  @override
  void dispose() {
    fade.dispose();
    sweep.dispose();
    press.dispose();
    pointer.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = RcodexDesktopTokens.of(context);
    final radius = widget.dockJoined || widget.topConnected
        ? const BorderRadius.vertical(
            bottom: Radius.circular(DesktopRadius.xxl),
          )
        : BorderRadius.circular(DesktopRadius.xxl);
    return MouseRegion(
      onHover: interactiveMotion
          ? (e) => pointer.value = e.localPosition
          : null,
      onExit: (_) => pointer.value = null,
      child: ScaleTransition(
        scale: TweenSequence<double>([
          TweenSequenceItem(tween: Tween(begin: 1.0, end: .988), weight: 35),
          TweenSequenceItem(tween: Tween(begin: .988, end: 1.0), weight: 65),
        ]).animate(press),
        child: DesktopSurface(
          elevation: DesktopElevation.l3,
          borderRadius: radius,
          color: t.composerBg,
          borderColor: widget.dragging || widget.focused
              ? t.brandDot.withValues(alpha: widget.dragging ? .55 : .45)
              : widget.busy && !motionAllowed
              ? t.brandDot.withValues(alpha: .35)
              : null,
          animate: true,
          child: Stack(
            children: [
              widget.child,
              Positioned.fill(
                child: IgnorePointer(
                  child: ClipRRect(
                    borderRadius: radius,
                    child: RepaintBoundary(
                      child: CustomPaint(
                        painter: _Sheen(
                          _geometry,
                          pointer,
                          sweep,
                          fade,
                          t.brandDot,
                          radius,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              if (widget.dragging && widget.dragLabel != null)
                Positioned.fill(
                  child: IgnorePointer(
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        color: t.composerBg.withValues(alpha: .94),
                        borderRadius: radius,
                      ),
                      child: Center(child: Text(widget.dragLabel!)),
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

// 每个输入框只保留最近一条空心轨道。悬停追光无需计算弧长。
final class _OrbitGeometry {
  (Size, BorderRadius)? _key;
  late Path rail;
  PathMetric? _metric;

  PathMetric get metric => _metric ??= rail.computeMetrics().first;

  void update(Size size, BorderRadius radius) {
    final key = (size, radius);
    if (_key == key) return;
    final outer = radius.toRRect(Offset.zero & size);
    rail = Path()
      ..fillType = PathFillType.evenOdd
      ..addRRect(outer)
      ..addRRect(outer.deflate(1.5));
    _metric = null;
    _key = key;
  }
}

final class _Sheen extends CustomPainter {
  _Sheen(
    this.geometry,
    this.pointer,
    this.sweep,
    this.fade,
    this.color,
    this.radius,
  ) : super(repaint: Listenable.merge([pointer, sweep, fade]));

  final _OrbitGeometry geometry;
  final ValueNotifier<Offset?> pointer;
  final Animation<double> sweep, fade;
  final Color color;
  final BorderRadius radius;

  @override
  void paint(Canvas canvas, Size size) {
    final hover = pointer.value;
    final opacity = Curves.ease.transform(fade.value);
    if (size.shortestSide <= 3 || (hover == null && opacity == 0)) return;
    geometry.update(size, radius);
    canvas.save();
    canvas.clipPath(geometry.rail);
    final clear = color.withAlpha(0);
    void glow(Offset point, double extent, List<Color> colors, double stop) {
      final paint = Paint()
        ..shader = RadialGradient(
          colors: colors,
          stops: [0, stop, 1],
        ).createShader(Rect.fromCircle(center: point, radius: extent));
      canvas.drawCircle(point, extent, paint);
    }

    if (hover != null) {
      glow(hover, 130, [
        color.withValues(alpha: .6),
        color.withValues(alpha: .12),
        clear,
      ], .45);
    }
    if (opacity > 0) {
      // 第一条轮廓为外圈，直接按周长取样，直边与圆角使用相同线速度。
      final metric = geometry.metric;
      final point = metric
          .getTangentForOffset(metric.length * sweep.value)
          ?.position;
      if (point != null) {
        glow(point, size.shortestSide.clamp(0, 60).toDouble(), [
          Color.lerp(color, Colors.white, .22)!.withValues(alpha: opacity),
          color.withValues(alpha: opacity),
          clear,
        ], .25);
      }
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_Sheen old) =>
      old.color != color || old.radius != radius || old.geometry != geometry;
}
