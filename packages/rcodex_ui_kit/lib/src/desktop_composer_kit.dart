/// 1:1 对齐 Console 的聊天发送框壳层、动作钮组与通用紧凑搜索/表单输入原语。
library;

import 'package:flutter/material.dart';

import 'desktop_icon.dart';
import 'desktop_primitives.dart';
import 'desktop_theme.dart';
import 'desktop_tokens.dart';

export 'desktop_composer_shell.dart';
export 'desktop_form_inputs.dart';

/// 三端统一右侧发送 / 停止 / 打断动作区（1:1 对齐 Console `button.tsx size="icon-sm"`）。
final class DesktopComposerActionCluster extends StatelessWidget {
  const DesktopComposerActionCluster({
    super.key,
    required this.busy,
    required this.hasDraft,
    required this.sending,
    required this.canSend,
    this.onSend,
    this.onStop,
    this.onInterruptAndSend,
    this.interruptLabel = '打断并发送',
    this.sendTooltip = '发送 (Enter)',
    this.stopTooltip = '停止执行',
    this.sendButtonKey,
    this.interruptButtonKey,
  });

  final bool busy;
  final bool hasDraft;
  final bool sending;
  final bool canSend;
  final VoidCallback? onSend;
  final VoidCallback? onStop;
  final VoidCallback? onInterruptAndSend;
  final String interruptLabel;
  final String sendTooltip;
  final String stopTooltip;
  final Key? sendButtonKey;
  final Key? interruptButtonKey;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);

    if (busy && !hasDraft) {
      return Tooltip(
        message: stopTooltip,
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            onTap: sending ? null : onStop,
            borderRadius: BorderRadius.circular(DesktopRadius.pill),
            child: Ink(
              width: 30,
              height: 30,
              decoration: BoxDecoration(
                color: danger.soft,
                borderRadius: BorderRadius.circular(DesktopRadius.pill),
              ),
              child: Center(
                child: DesktopIcon(
                  DesktopGlyph.square,
                  size: 16,
                  color: danger.foreground,
                ),
              ),
            ),
          ),
        ),
      );
    }

    final sendButton = Tooltip(
      message: sendTooltip,
      child: Opacity(
        opacity: (canSend || sending) ? 1.0 : 0.50,
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            key: sendButtonKey,
            onTap: canSend && !sending ? onSend : null,
            borderRadius: BorderRadius.circular(DesktopRadius.pill),
            child: Ink(
              width: 30,
              height: 30,
              decoration: BoxDecoration(
                color: tokens.primary,
                borderRadius: BorderRadius.circular(DesktopRadius.pill),
              ),
              child: Center(
                child: sending
                    ? SizedBox(
                        width: 13,
                        height: 13,
                        child: DesktopSpinner(size: 13),
                      )
                    : DesktopIcon(
                        DesktopGlyph.arrowUp,
                        size: 15,
                        color: tokens.onPrimary,
                      ),
              ),
            ),
          ),
        ),
      ),
    );

    if (busy && hasDraft) {
      return Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (onInterruptAndSend != null) ...[
            Material(
              color: Colors.transparent,
              child: InkWell(
                key: interruptButtonKey,
                onTap: sending ? null : onInterruptAndSend,
                hoverColor: danger.base.withValues(alpha: 0.10),
                borderRadius: BorderRadius.circular(8),
                child: Ink(
                  height: 28,
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  decoration: BoxDecoration(
                    color: tokens.dark
                        ? tokens.muted.withValues(alpha: 0.30)
                        : tokens.canvas,
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(
                      color: danger.base.withValues(alpha: 0.35),
                    ),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      DesktopIcon(
                        DesktopGlyph.squareFilled,
                        size: 12,
                        color: danger.foreground,
                      ),
                      const SizedBox(width: 4),
                      Text(
                        interruptLabel,
                        style: DesktopType.caption.copyWith(
                          fontSize: 12,
                          fontWeight: FontWeight.w500,
                          color: danger.foreground,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
            const SizedBox(width: 6),
          ],
          sendButton,
        ],
      );
    }

    return sendButton;
  }
}
