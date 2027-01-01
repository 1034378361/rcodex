import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';

import 'desktop_motion.dart';
import 'desktop_tokens.dart';

/// 页面隐藏、窗口失活或开启减弱动效时停止循环，恢复时沿用上一帧相位。
mixin DesktopAmbientLoop<T extends StatefulWidget>
    on State<T>, WidgetsBindingObserver {
  bool interactiveMotion = false;
  bool motionAllowed = false;
  void syncMotion();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  void _sync() {
    final lifecycle = WidgetsBinding.instance.lifecycleState;
    interactiveMotion =
        (lifecycle == null || lifecycle == AppLifecycleState.resumed) &&
        TickerMode.valuesOf(context).enabled &&
        !MediaQuery.disableAnimationsOf(context);
    motionAllowed =
        interactiveMotion && DesktopMotion.shouldRunAmbientLoop(context);
    syncMotion();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (mounted) setState(_sync);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _sync();
  }

  @override
  void didUpdateWidget(covariant T oldWidget) {
    super.didUpdateWidget(oldWidget);
    _sync();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }
}

/// 一轮仅通过一条亮带，静止时保留原文样式和语义。
final class DesktopShimmerText extends StatelessWidget {
  const DesktopShimmerText(
    this.text, {
    super.key,
    this.style,
    this.running = true,
    this.windowForeground = true,
    this.maxLines = 1,
    this.overflow = TextOverflow.ellipsis,
  });
  final String text;
  final TextStyle? style;
  final bool running, windowForeground;
  final int maxLines;
  final TextOverflow overflow;
  @override
  Widget build(BuildContext context) {
    final label = Text(
      text,
      style: style,
      maxLines: maxLines,
      overflow: overflow,
    );
    // 归档步骤无需时钟或窗口生命周期监听。
    if (!running || !windowForeground) return label;
    return _Shimmer(child: label);
  }
}

final class _Shimmer extends StatefulWidget {
  const _Shimmer({required this.child});
  final Widget child;
  @override
  State<_Shimmer> createState() => _ShimmerState();
}

final class _ShimmerState extends State<_Shimmer>
    with
        SingleTickerProviderStateMixin,
        WidgetsBindingObserver,
        DesktopAmbientLoop {
  late final _phase = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 2200),
  );
  @override
  void syncMotion() {
    if (motionAllowed) {
      if (!_phase.isAnimating) _phase.repeat();
    } else {
      _phase.stop();
    }
  }

  @override
  void dispose() {
    _phase.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = RcodexDesktopTokens.of(context);
    if (!motionAllowed) return widget.child;
    final dim = t.textPrimary.withValues(alpha: .72);
    final colors = [dim, dim, t.primary, dim, dim];
    return RepaintBoundary(
      child: AnimatedBuilder(
        animation: _phase,
        child: widget.child,
        builder: (context, child) => ShaderMask(
          blendMode: BlendMode.srcIn,
          shaderCallback: (bounds) {
            // CSS 100° 从正上方顺时针量起。300% 背景的中心从 -0.5W 移至 1.5W。
            const angle = math.pi / 18;
            final axis = Offset(math.cos(angle), math.sin(angle));
            final delta =
                axis *
                ((3 * bounds.width * axis.dx + bounds.height * axis.dy) / 2);
            final center =
                bounds.center +
                Offset((2 * _phase.value - 1) * bounds.width, 0);
            return ui.Gradient.linear(
              center - delta,
              center + delta,
              colors,
              const [0, .4, .5, .6, 1],
            );
          },
          child: child,
        ),
      ),
    );
  }
}
