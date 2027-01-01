import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import 'session_runtime_control_panel.dart';

/// 输入框 Fast / Ultra 模式动效层：纯 CustomPaint + RepaintBoundary，零子树重建。
class SessionInputModeAura extends StatefulWidget {
  const SessionInputModeAura({
    super.key,
    required this.fastEnabled,
    required this.ultraEnabled,
    required this.borderRadius,
  });

  final bool fastEnabled;
  final bool ultraEnabled;
  final BorderRadius borderRadius;

  @override
  State<SessionInputModeAura> createState() => _SessionInputModeAuraState();
}

class _SessionInputModeAuraState extends State<SessionInputModeAura>
    with SingleTickerProviderStateMixin {
  AnimationController? _controller;

  bool get _hasMode => widget.fastEnabled || widget.ultraEnabled;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncController();
  }

  @override
  void didUpdateWidget(covariant SessionInputModeAura oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.fastEnabled != widget.fastEnabled ||
        oldWidget.ultraEnabled != widget.ultraEnabled) {
      _syncController();
    }
  }

  void _syncController() {
    final disabled = !_hasMode || AppMotion.disabled(context);
    if (disabled) {
      _controller?.dispose();
      _controller = null;
      return;
    }
    final targetDuration = widget.ultraEnabled && !widget.fastEnabled
        ? const Duration(milliseconds: 3600)
        : const Duration(milliseconds: 2200);
    if (_controller == null) {
      _controller = AnimationController(vsync: this, duration: targetDuration)
        ..repeat();
    } else if (_controller!.duration != targetDuration) {
      _controller!
        ..duration = targetDuration
        ..repeat();
    } else if (!_controller!.isAnimating) {
      _controller!.repeat();
    }
  }

  @override
  void dispose() {
    _controller?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!_hasMode) return const SizedBox.shrink();
    final tokens = context.appThemeTokens;
    final gradient = SessionRuntimeControlPanel.resolveReasoningGradient(
      tokens,
      ultra: true,
    );
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return IgnorePointer(
      child: RepaintBoundary(
        key: const ValueKey('session-input-mode-aura'),
        child: ClipRRect(
          borderRadius: widget.borderRadius,
          child: CustomPaint(
            painter: _SessionInputAuraPainter(
              progress: _controller,
              fastEnabled: widget.fastEnabled,
              ultraEnabled: widget.ultraEnabled,
              borderRadius: widget.borderRadius,
              fastColor: tokens.primary,
              ultraColor: gradient[1],
              ultraHighlight: gradient.last,
              isDark: isDark,
            ),
            child: const SizedBox.expand(),
          ),
        ),
      ),
    );
  }
}

class _SessionInputAuraPainter extends CustomPainter {
  _SessionInputAuraPainter({
    required this.progress,
    required this.fastEnabled,
    required this.ultraEnabled,
    required this.borderRadius,
    required this.isDark,
    required this.fastColor,
    required this.ultraColor,
    required this.ultraHighlight,
  }) : super(repaint: progress);

  final Animation<double>? progress;
  final bool fastEnabled;
  final bool ultraEnabled;
  final BorderRadius borderRadius;
  final bool isDark;

  final Color fastColor, ultraColor, ultraHighlight;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.width <= 12 || size.height <= 12) return;
    final t = progress?.value ?? 0.35;
    final rect = Offset.zero & size;
    final rrect = borderRadius.toRRect(rect);

    if (ultraEnabled) {
      _paintUltraAura(canvas, rect, rrect, t);
    }
    if (fastEnabled) {
      _paintFastFlow(canvas, size, rrect, t);
    }
  }

  void _paintUltraAura(Canvas canvas, Rect rect, RRect rrect, double t) {
    final breath = 0.5 - 0.5 * math.cos(t * math.pi * 2);
    // 底部轻柔紫韵呼吸微光，收敛半径贴底避免漫入输入正文区。
    final glowAlpha =
        (isDark ? 0.065 : 0.035) + breath * (isDark ? 0.035 : 0.025);
    final glowPaint = Paint()
      ..shader = RadialGradient(
        center: const Alignment(0, 1.0),
        radius: 0.78,
        colors: [
          ultraColor.withValues(alpha: glowAlpha),
          ultraColor.withValues(alpha: 0),
        ],
      ).createShader(rect);
    canvas.drawRRect(rrect, glowPaint);

    // 沿圆角输入框边界环绕流转的极光描边；同时开启 Fast 时融入电光蓝双色渐变。
    final borderRect = rect.deflate(0.9);
    final borderRRect = borderRadius.toRRect(borderRect);
    final borderColors = fastEnabled
        ? [
            ultraColor.withValues(alpha: 0.08),
            fastColor.withValues(alpha: isDark ? 0.72 : 0.56),
            ultraHighlight.withValues(alpha: isDark ? 0.85 : 0.68),
            ultraColor.withValues(alpha: isDark ? 0.58 : 0.44),
            ultraColor.withValues(alpha: 0.08),
          ]
        : [
            ultraColor.withValues(alpha: 0.08),
            ultraColor.withValues(alpha: isDark ? 0.58 : 0.44),
            ultraHighlight.withValues(alpha: isDark ? 0.84 : 0.66),
            ultraColor.withValues(alpha: isDark ? 0.46 : 0.32),
            ultraColor.withValues(alpha: 0.08),
          ];
    final sweep = SweepGradient(
      colors: borderColors,
      stops: const [0.0, 0.22, 0.38, 0.56, 1.0],
      transform: GradientRotation(t * math.pi * 2),
    );
    final strokePaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.6
      ..shader = sweep.createShader(borderRect);
    canvas.drawRRect(borderRRect, strokePaint);
  }

  void _paintFastFlow(Canvas canvas, Size size, RRect rrect, double t) {
    // 仅开启 Fast（未叠加 Ultra）时，绘制轻量疾风蓝流光边框；叠加态边框已由 _paintUltraAura 融合渲染。
    if (!ultraEnabled) {
      final borderRect = (Offset.zero & size).deflate(0.8);
      final borderRRect = borderRadius.toRRect(borderRect);
      final shimmer = LinearGradient(
        begin: Alignment(-1.6 + (t * 3.2), -0.3),
        end: Alignment(-0.2 + (t * 3.2), 0.3),
        colors: [
          fastColor.withValues(alpha: isDark ? 0.16 : 0.10),
          fastColor.withValues(alpha: isDark ? 0.68 : 0.52),
          fastColor.withValues(alpha: isDark ? 0.16 : 0.10),
        ],
      );
      final borderPaint = Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.4
        ..shader = shimmer.createShader(borderRect);
      canvas.drawRRect(borderRRect, borderPaint);
    }

    // 自左向右轻快掠过的疾速粒子与短流线，控制低透明度保持输入区清爽易读。
    const particleCount = 10;
    final dotPaint = Paint()..style = PaintingStyle.fill;
    final streakPaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round;

    for (var i = 0; i < particleCount; i += 1) {
      final speed = 1.0 + ((i * 5) % 4) * 0.25;
      final offset = ((i * 29) % 41) / 41;
      final phase = (t * speed + offset) % 1.0;
      final x = 10 + phase * math.max(1.0, size.width - 20);
      final lane = ((i * 13) % 19) / 18;
      final y = 8 + lane * math.max(1.0, size.height - 16);
      final edgeFade = math.sin(phase * math.pi).clamp(0.0, 1.0);
      final baseAlpha = (isDark ? 0.26 : 0.18) * edgeFade;
      final color = fastColor.withValues(alpha: baseAlpha);

      final tailLength = 6.0 + ((i * 3) % 4) * 3.0;
      streakPaint
        ..color = fastColor.withValues(alpha: baseAlpha * 0.65)
        ..strokeWidth = 1.1;
      canvas.drawLine(
        Offset(math.max(4, x - tailLength), y),
        Offset(x, y),
        streakPaint,
      );

      final radius = 1.0 + ((i * 7) % 3) * 0.35;
      dotPaint.color = color;
      canvas.drawCircle(Offset(x, y), radius, dotPaint);
    }
  }

  @override
  bool shouldRepaint(covariant _SessionInputAuraPainter oldDelegate) =>
      oldDelegate.fastColor != fastColor ||
      oldDelegate.ultraColor != ultraColor ||
      oldDelegate.ultraHighlight != ultraHighlight ||
      oldDelegate.fastEnabled != fastEnabled ||
      oldDelegate.ultraEnabled != ultraEnabled ||
      oldDelegate.borderRadius != borderRadius ||
      oldDelegate.isDark != isDark ||
      oldDelegate.progress != progress;
}
