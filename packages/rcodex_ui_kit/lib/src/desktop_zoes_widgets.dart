import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'desktop_motion.dart';
import 'desktop_theme.dart';
import 'desktop_tokens.dart';

/// 3×3 点阵微呼吸指示器（严格遵守 `DesktopMotion.shouldRunAmbientLoop` 守卫）。
final class DesktopDotMatrixPulse extends StatefulWidget {
  const DesktopDotMatrixPulse({
    super.key,
    this.size = 14,
    this.color,
    this.active = true,
  });

  final double size;
  final Color? color;
  final bool active;

  @override
  State<DesktopDotMatrixPulse> createState() => _DesktopDotMatrixPulseState();
}

final class _DesktopDotMatrixPulseState extends State<DesktopDotMatrixPulse>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1400),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncLoop();
  }

  @override
  void didUpdateWidget(covariant DesktopDotMatrixPulse oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.active != widget.active) {
      _syncLoop();
    }
  }

  void _syncLoop() {
    if (widget.active && DesktopMotion.shouldRunAmbientLoop(context)) {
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
    final baseColor = widget.color ?? RcodexDesktopTokens.of(context).brandDot;
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) => CustomPaint(
        size: Size.square(widget.size),
        painter: _DotMatrixPainter(
          color: baseColor,
          phase: _controller.value,
          active: widget.active,
        ),
      ),
    );
  }
}

final class _DotMatrixPainter extends CustomPainter {
  const _DotMatrixPainter({
    required this.color,
    required this.phase,
    required this.active,
  });

  final Color color;
  final double phase;
  final bool active;

  @override
  void paint(Canvas canvas, Size size) {
    const grid = 3;
    final cell = size.width / grid;
    final radius = cell * 0.28;
    for (var row = 0; row < grid; row++) {
      for (var col = 0; col < grid; col++) {
        final idx = row * grid + col;
        final wave = active
            ? 0.28 +
                  0.72 *
                      (0.5 + 0.5 * math.sin(phase * math.pi * 2 - idx * 0.55))
            : 0.45;
        final paint = Paint()..color = color.withValues(alpha: wave);
        canvas.drawCircle(
          Offset((col + 0.5) * cell, (row + 0.5) * cell),
          radius,
          paint,
        );
      }
    }
  }

  @override
  bool shouldRepaint(_DotMatrixPainter oldDelegate) =>
      oldDelegate.color != color ||
      oldDelegate.phase != phase ||
      oldDelegate.active != active;
}

/// 240ms 流式文本柔焦渐显组件（减弱动效下直接全不透明呈现）。
final class DesktopStreamingRevealText extends StatelessWidget {
  const DesktopStreamingRevealText({
    super.key,
    required this.text,
    this.style,
    this.maxLines,
    this.overflow,
  });

  final String text;
  final TextStyle? style;
  final int? maxLines;
  final TextOverflow? overflow;

  @override
  Widget build(BuildContext context) {
    final duration = DesktopMotion.resolve(context, DesktopMotion.streamReveal);
    if (duration == Duration.zero) {
      return Text(text, style: style, maxLines: maxLines, overflow: overflow);
    }
    return TweenAnimationBuilder<double>(
      key: ValueKey<int>(text.length ~/ 24),
      tween: Tween<double>(begin: 0.72, end: 1.0),
      duration: duration,
      curve: DesktopMotion.easeOut,
      builder: (context, opacity, child) =>
          Opacity(opacity: opacity, child: child),
      child: Text(text, style: style, maxLines: maxLines, overflow: overflow),
    );
  }
}

/// 1.2s 高危操作长按确认钮（指针或键盘 Space/Enter 长按满时长触发；减弱动效保持 1.2s 安全计时并切静态按压态）。
final class DesktopHoldConfirmButton extends StatefulWidget {
  const DesktopHoldConfirmButton({
    super.key,
    required this.label,
    required this.onConfirmed,
    this.holdDuration = DesktopMotion.longPressConfirm,
    this.height = DesktopMetrics.control,
    this.enabled = true,
  });

  final String label;
  final VoidCallback onConfirmed;
  final Duration holdDuration;
  final double height;
  final bool enabled;

  @override
  State<DesktopHoldConfirmButton> createState() =>
      _DesktopHoldConfirmButtonState();
}

final class _DesktopHoldConfirmButtonState
    extends State<DesktopHoldConfirmButton>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller;
  @override
  void initState() {
    super.initState();
    // 未按下就退出时，避免在 dispose 首次创建 ticker。
    _controller = AnimationController(
      vsync: this,
      duration: widget.holdDuration,
    )..addStatusListener(_handleStatus);
  }

  final FocusNode _focusNode = FocusNode();
  bool _focused = false;
  bool _holding = false;
  bool _keyDown = false;

  void _handleStatus(AnimationStatus status) {
    if (status == AnimationStatus.completed && widget.enabled) {
      _holding = false;
      _keyDown = false;
      _controller.reset();
      if (mounted) setState(() {});
      widget.onConfirmed();
    }
  }

  void _startHold() {
    if (!widget.enabled || _holding) return;
    setState(() => _holding = true);
    _controller.forward(from: 0);
  }

  void _cancelHold() {
    _keyDown = false;
    if (!mounted) return;
    if (_holding) setState(() => _holding = false);
    if (_controller.isAnimating || _controller.value > 0) {
      final disableAnim = MediaQuery.disableAnimationsOf(context);
      if (disableAnim) {
        _controller.reset();
      } else {
        _controller.reverse();
      }
    }
  }

  KeyEventResult _handleKeyEvent(FocusNode node, KeyEvent event) {
    final isConfirmKey =
        event.logicalKey == LogicalKeyboardKey.space ||
        event.logicalKey == LogicalKeyboardKey.enter;
    if (!isConfirmKey) return KeyEventResult.ignored;
    if (event is KeyDownEvent && !_keyDown) {
      _keyDown = true;
      _startHold();
      return KeyEventResult.handled;
    }
    if (event is KeyUpEvent && _keyDown) {
      _cancelHold();
      return KeyEventResult.handled;
    }
    return KeyEventResult.handled;
  }

  @override
  void didUpdateWidget(covariant DesktopHoldConfirmButton oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.holdDuration != widget.holdDuration) {
      _controller.duration = widget.holdDuration;
    }
    if (!widget.enabled) {
      _holding = false;
      _keyDown = false;
      _controller.reset();
    }
  }

  @override
  void dispose() {
    _keyDown = false;
    _holding = false;
    _controller.removeStatusListener(_handleStatus);
    _controller.dispose();
    _focusNode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final disableAnim = MediaQuery.disableAnimationsOf(context);
    final activeText = (disableAnim && _holding) ? '按住确认中…' : widget.label;
    return Semantics(
      button: true,
      enabled: widget.enabled,
      label: widget.label,
      hint: '长按或按住空格/回车确认',
      child: Focus(
        focusNode: _focusNode,
        canRequestFocus: widget.enabled,
        onFocusChange: (focused) {
          if (mounted) setState(() => _focused = focused);
          if (!focused) _cancelHold();
        },
        onKeyEvent: _handleKeyEvent,
        child: MouseRegion(
          cursor: widget.enabled
              ? SystemMouseCursors.click
              : SystemMouseCursors.basic,
          onExit: (_) => _cancelHold(),
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTapDown: (_) {
              _focusNode.requestFocus();
              _startHold();
            },
            onTapUp: (_) => _cancelHold(),
            onTapCancel: _cancelHold,
            child: DecoratedBox(
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(DesktopRadius.lg),
                border: _focused
                    ? Border.all(color: tokens.focusRing, width: 2)
                    : null,
              ),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(DesktopRadius.lg),
                child: ColoredBox(
                  color: !widget.enabled
                      ? tokens.muted
                      : (disableAnim && _holding
                            ? danger.base.withValues(alpha: 0.28)
                            : danger.soft),
                  child: SizedBox(
                    height: widget.height,
                    child: Stack(
                      alignment: Alignment.center,
                      children: [
                        if (!disableAnim)
                          Positioned.fill(
                            child: AnimatedBuilder(
                              animation: _controller,
                              builder: (context, _) => FractionallySizedBox(
                                alignment: Alignment.centerLeft,
                                widthFactor: _controller.value,
                                child: ColoredBox(
                                  color: danger.base.withValues(alpha: 0.28),
                                ),
                              ),
                            ),
                          ),
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 12),
                          child: Text(
                            activeText,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: DesktopType.ui.copyWith(
                              color: widget.enabled
                                  ? danger.foreground
                                  : tokens.textMuted,
                            ),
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

/// 轻量化等宽数字过渡原语（减弱动效下 0ms 瞬切，始终强制 `tabularFigures`）。
final class DesktopNumberFlow extends StatelessWidget {
  const DesktopNumberFlow({
    super.key,
    required this.value,
    this.formatter,
    this.style,
    this.duration = const Duration(milliseconds: 220),
  });

  final num value;
  final String Function(num value)? formatter;
  final TextStyle? style;
  final Duration duration;

  @override
  Widget build(BuildContext context) {
    final effectiveStyle = (style ?? DesktopType.ui).copyWith(
      fontFeatures: DesktopType.figures,
    );
    final fmt = formatter ?? (v) => v is int ? '$v' : v.toStringAsFixed(1);
    final resolved = DesktopMotion.resolve(context, duration);
    if (resolved == Duration.zero) {
      return Text(fmt(value), style: effectiveStyle);
    }
    return TweenAnimationBuilder<double>(
      tween: Tween<double>(end: value.toDouble()),
      duration: resolved,
      curve: DesktopMotion.easeOut,
      builder: (context, animated, _) {
        final display = value is int ? animated.round() : animated;
        return Text(fmt(display), style: effectiveStyle);
      },
    );
  }
}

/// 垂直滚动区域顶/底柔和边缘渐隐封装。
final class DesktopScrollEdgeFade extends StatelessWidget {
  const DesktopScrollEdgeFade({
    super.key,
    required this.child,
    this.fadeTop = true,
    this.horizontal = false,
    this.fadeBottom = true,
    this.fadeFraction = 0.06,
  });

  final Widget child;
  final bool fadeTop;
  final bool horizontal;
  final bool fadeBottom;
  final double fadeFraction;

  @override
  Widget build(BuildContext context) {
    if (!fadeTop && !fadeBottom) return child;
    final stop = fadeFraction.clamp(0.01, 0.25);
    return ShaderMask(
      blendMode: BlendMode.dstIn,
      shaderCallback: (bounds) => LinearGradient(
        begin: horizontal ? Alignment.centerLeft : Alignment.topCenter,
        end: horizontal ? Alignment.centerRight : Alignment.bottomCenter,
        colors: [
          fadeTop ? const Color(0x00FFFFFF) : const Color(0xFFFFFFFF),
          const Color(0xFFFFFFFF),
          const Color(0xFFFFFFFF),
          fadeBottom ? const Color(0x00FFFFFF) : const Color(0xFFFFFFFF),
        ],
        stops: [0.0, fadeTop ? stop : 0.0, fadeBottom ? 1.0 - stop : 1.0, 1.0],
      ).createShader(bounds),
      child: child,
    );
  }
}
