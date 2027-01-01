/// 智能体模型切换横幅（对齐 Wave 2 UI 规范 2.4 与 UX 2.4）。
/// - 对话中途修改模型后在顶部滑入，绝不遮挡底部输入舱；
/// - 运行中禁用「新开对话生效」并自动收起已打开的确认弹窗。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

final class ModelSwitchBanner extends StatelessWidget {
  const ModelSwitchBanner({
    super.key,
    required this.visible,
    required this.running,
    required this.onStartNewConversation,
    required this.onDismiss,
  });

  final bool visible;
  final bool running;
  final VoidCallback onStartNewConversation;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    final anim = DesktopMotion.resolve(context, DesktopMotion.standard);

    return AnimatedSize(
      duration: anim,
      curve: DesktopMotion.easeOut,
      alignment: Alignment.topCenter,
      child: !visible
          ? const SizedBox.shrink()
          : Padding(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 0),
              child: Container(
                height: 36,
                padding: const EdgeInsets.symmetric(horizontal: 12),
                decoration: BoxDecoration(
                  color: warning.soft.withValues(alpha: 0.90),
                  borderRadius: BorderRadius.circular(DesktopRadius.lg),
                  border: Border.all(color: warning.border),
                ),
                child: Row(
                  children: [
                    DesktopIcon(
                      DesktopGlyph.alertTriangle,
                      size: 14,
                      color: warning.foreground,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        '模型已变更，新开对话生效',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.caption.copyWith(
                          color: warning.foreground,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    DesktopButton(
                      height: 24,
                      kind: DesktopButtonKind.secondary,
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                      onPressed: running ? null : onStartNewConversation,
                      child: Text(
                        running ? '任务运行中，完成后可新开' : '新开对话生效',
                        style: DesktopType.micro,
                      ),
                    ),
                    const SizedBox(width: 4),
                    DesktopButton.icon(
                      tooltip: '忽略提示',
                      size: 24,
                      onPressed: onDismiss,
                      child: DesktopIcon(
                        DesktopGlyph.close,
                        size: 12,
                        color: warning.foreground,
                      ),
                    ),
                  ],
                ),
              ),
            ),
    );
  }
}

/// 「开启新对话以启用新模型？」二次确认弹窗。
Future<bool> showConfirmNewConversationForModelDialog(
  BuildContext context,
) async {
  final tokens = RcodexDesktopTokens.of(context);
  final result = await showDialog<bool>(
    context: context,
    builder: (dialogContext) => Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.all(24),
      child: DesktopSurface(
        elevation: DesktopElevation.l4,
        radius: DesktopRadius.xxl,
        padding: const EdgeInsets.all(20),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 400),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                '开启新对话以启用新模型？',
                style: DesktopType.title.copyWith(color: tokens.textPrimary),
              ),
              const SizedBox(height: 8),
              Text(
                '开启新对话将重置当前主对话上下文，并启用刚切换的模型配置。',
                style: DesktopType.body.copyWith(
                  fontSize: 13.5,
                  color: tokens.textSecondary,
                ),
              ),
              const SizedBox(height: 18),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  DesktopButton(
                    height: 32,
                    kind: DesktopButtonKind.secondary,
                    onPressed: () => Navigator.of(dialogContext).pop(false),
                    child: const Text('暂不切换'),
                  ),
                  const SizedBox(width: 8),
                  DesktopButton(
                    height: 32,
                    kind: DesktopButtonKind.primary,
                    onPressed: () => Navigator.of(dialogContext).pop(true),
                    child: const Text('新开对话'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    ),
  );
  return result == true;
}
