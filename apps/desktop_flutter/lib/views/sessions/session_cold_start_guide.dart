/// 会话冷启动引导卡（对齐 Wave 2 UI 规范 1.5）。
/// - 标准空会话态：居中三步 L2 引导卡，轻衬 `DesktopContourBackdrop`；
/// - 紧凑警示态：供统一启动台等顶部窄空间复用。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';


final class SessionColdStartGuide extends StatelessWidget {
  const SessionColdStartGuide({
    super.key,
    required this.onConfigureModels,
    this.compact = false,
  });

  const SessionColdStartGuide.compact({
    super.key,
    required this.onConfigureModels,
  }) : compact = true;

  final VoidCallback onConfigureModels;
  final bool compact;

  static const _steps = <(String, String)>[
    ('配置并启用模型源', '接入至少一个可用模型服务并完成连通性验证'),
    ('选目录或日常助手', '绑定代码工作区或直接发起日常协作任务'),
    ('发起首条任务', '描述目标并按 Enter 发送，随时查看执行过程'),
  ];

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (compact) {
      final warning = tokens.semantic(DesktopTone.warning);
      return DesktopSurface(
        elevation: DesktopElevation.l2,
        radius: DesktopRadius.lg,
        padding: const EdgeInsets.all(12),
        child: Row(
          children: [
            Container(
              width: 28,
              height: 28,
              decoration: BoxDecoration(
                color: warning.soft,
                borderRadius: BorderRadius.circular(DesktopRadius.md),
              ),
              child: Center(
                child: DesktopIcon(
                  DesktopGlyph.alertTriangle,
                  size: 14,
                  color: warning.foreground,
                ),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                '尚未检测到已启用的模型源，请先完成配置后发起任务。',
                style: DesktopType.caption.copyWith(color: tokens.textPrimary),
              ),
            ),
            const SizedBox(width: 10),
            DesktopButton(
              height: 28,
              kind: DesktopButtonKind.secondary,
              onPressed: onConfigureModels,
              child: const Text('去配置模型'),
            ),
          ],
        ),
      );
    }

    final anim = DesktopMotion.resolve(context, DesktopMotion.fast);
    return Stack(
      fit: StackFit.expand,
      children: [
        const Positioned(
          top: 0,
          left: 0,
          right: 0,
          child: IgnorePointer(child: DesktopContourBackdrop()),
        ),
        Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: TweenAnimationBuilder<double>(
              tween: Tween(begin: anim == Duration.zero ? 1.0 : 0.96, end: 1.0),
              duration: anim,
              curve: DesktopMotion.easeOut,
              builder: (context, scale, child) =>
                  Transform.scale(scale: scale, child: child),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 560),
                child: DesktopSurface(
                  elevation: DesktopElevation.l2,
                  radius: DesktopRadius.xxl,
                  padding: const EdgeInsets.all(24),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        '开始你的第一次对话',
                        style: DesktopType.title.copyWith(
                          color: tokens.textPrimary,
                        ),
                      ),
                      const SizedBox(height: 6),
                      Text(
                        '完成以下三步，即可在桌面端直接发起、追踪并协作推进任务。',
                        style: DesktopType.caption.copyWith(
                          fontSize: 12.5,
                          color: tokens.textMuted,
                        ),
                      ),
                      const SizedBox(height: 18),
                      for (var i = 0; i < _steps.length; i++) ...[
                        _ColdStartStepRow(
                          index: i + 1,
                          title: _steps[i].$1,
                          description: _steps[i].$2,
                        ),
                        if (i < _steps.length - 1) const SizedBox(height: 10),
                      ],
                      const SizedBox(height: 20),
                      Align(
                        alignment: Alignment.centerLeft,
                        child: DesktopButton(
                          height: 36,
                          kind: DesktopButtonKind.primary,
                          padding: const EdgeInsets.symmetric(horizontal: 16),
                          onPressed: onConfigureModels,
                          child: const Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text('去配置模型'),
                              SizedBox(width: 6),
                              DesktopIcon(DesktopGlyph.arrowRight, size: 14),
                            ],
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
      ],
    );
  }
}

final class _ColdStartStepRow extends StatelessWidget {
  const _ColdStartStepRow({
    required this.index,
    required this.title,
    required this.description,
  });

  final int index;
  final String title;
  final String description;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: 22,
          height: 22,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: tokens.surfaceWell,
          ),
          child: Center(
            child: Text(
              '$index',
              style: DesktopType.micro.copyWith(
                fontSize: 11.5,
                color: tokens.textPrimary,
                fontFeatures: DesktopType.figures,
              ),
            ),
          ),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: DesktopType.ui.copyWith(
                  fontSize: 13,
                  color: tokens.textPrimary,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                description,
                style: DesktopType.caption.copyWith(color: tokens.textMuted),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
