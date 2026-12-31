import 'package:flutter/material.dart';

import 'desktop_motion.dart';
import 'desktop_tokens.dart';

/// 仅用于「协作群 / 会话 / 智能体」三大对话型目录栏顶部的 72px 等高线轻纹理背景。
/// - 3 条 `1px` 低对比度缓坡等高线 + 顶部柔和雾层 + 底部羽化渐隐（对比度 ≤ 1.15:1）；
/// - `IgnorePointer` 不占布局空间；`dimmed` 用于搜索框聚焦时淡降至 0.45。
final class DesktopContourBackdrop extends StatelessWidget {
  const DesktopContourBackdrop({
    super.key,
    this.dimmed = false,
    this.height = 72,
  });

  final bool dimmed;
  final double height;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final duration = DesktopMotion.resolve(context, DesktopMotion.fast);
    return IgnorePointer(
      child: AnimatedOpacity(
        opacity: dimmed ? 0.45 : 1.0,
        duration: duration,
        curve: DesktopMotion.easeOut,
        child: SizedBox(
          width: double.infinity,
          height: height,
          child: CustomPaint(
            painter: _ContourBackdropPainter(
              dark: tokens.dark,
              ink: tokens.dark ? const Color(0xFFFFFFFF) : tokens.textPrimary,
              mist: tokens.dark
                  ? const Color(0xFFFFFFFF)
                  : const Color(0xFFFFFFFF),
            ),
          ),
        ),
      ),
    );
  }
}

final class _ContourBackdropPainter extends CustomPainter {
  const _ContourBackdropPainter({
    required this.dark,
    required this.ink,
    required this.mist,
  });

  final bool dark;
  final Color ink;
  final Color mist;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    final rect = Offset.zero & size;
    // 顶部柔和雾层：向下平滑羽化消失
    final mistPaint = Paint()
      ..shader = LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        colors: [
          mist.withValues(alpha: dark ? 0.032 : 0.28),
          mist.withValues(alpha: 0.0),
        ],
        stops: const [0.0, 0.78],
      ).createShader(rect);
    canvas.drawRect(rect, mistPaint);

    // 3 条 1px 缓坡等高线，末端横向/纵向羽化（低对比度 ≤ 1.15:1）
    final w = size.width;
    final h = size.height;
    final lines = <(double alpha, Path path)>[
      (
        dark ? 0.055 : 0.055,
        Path()
          ..moveTo(-10, h * 0.62)
          ..cubicTo(w * 0.22, h * 0.34, w * 0.56, h * 0.74, w + 10, h * 0.36),
      ),
      (
        dark ? 0.042 : 0.042,
        Path()
          ..moveTo(-10, h * 0.78)
          ..cubicTo(w * 0.28, h * 0.52, w * 0.64, h * 0.88, w + 10, h * 0.54),
      ),
      (
        dark ? 0.030 : 0.032,
        Path()
          ..moveTo(-10, h * 0.92)
          ..cubicTo(w * 0.34, h * 0.68, w * 0.70, h * 0.98, w + 10, h * 0.72),
      ),
    ];

    for (final (alpha, path) in lines) {
      final stroke = Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.0
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [
            ink.withValues(alpha: alpha),
            ink.withValues(alpha: alpha * 0.55),
            ink.withValues(alpha: 0.0),
          ],
          stops: const [0.0, 0.62, 1.0],
        ).createShader(rect);
      canvas.drawPath(path, stroke);
    }
  }

  @override
  bool shouldRepaint(_ContourBackdropPainter oldDelegate) =>
      oldDelegate.dark != dark ||
      oldDelegate.ink != ink ||
      oldDelegate.mist != mist;
}
