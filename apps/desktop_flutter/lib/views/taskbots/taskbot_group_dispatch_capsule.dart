/// 跨群调度消息下三态轻胶囊（从 `taskbot_group_dispatch_dialog.dart` 拆分保持单文件 ≤500 行）。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

/// 消息底部跨群调度三态轻胶囊（pending / dispatched / cancelled）。
final class TaskBotGroupDispatchCapsule extends StatelessWidget {
  const TaskBotGroupDispatchCapsule({
    super.key,
    required this.proposal,
    this.busy = false,
    this.onTapSelectGroup,
    this.onCancel,
    this.onOpenGroup,
  });

  final TaskBotGroupDispatchProposal proposal;
  final bool busy;
  final VoidCallback? onTapSelectGroup;
  final VoidCallback? onCancel;
  final ValueChanged<String>? onOpenGroup;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    final success = tokens.semantic(DesktopTone.success);
    final status = proposal.status.toLowerCase();

    if (status == 'cancelled') {
      return Padding(
        padding: const EdgeInsets.only(top: 4),
        child: Text(
          '已取消转发',
          style: DesktopType.micro.copyWith(color: tokens.textMuted),
        ),
      );
    }

    if (status == 'dispatched') {
      final groupName = proposal.dispatchedGroupName.isNotEmpty
          ? proposal.dispatchedGroupName
          : proposal.groupName;
      final groupId = proposal.dispatchedGroupId.isNotEmpty
          ? proposal.dispatchedGroupId
          : proposal.groupId;
      return Padding(
        padding: const EdgeInsets.only(top: 6),
        child: Container(
          height: 28,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          decoration: BoxDecoration(
            color: success.soft,
            borderRadius: BorderRadius.circular(DesktopRadius.pill),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              DesktopIcon(
                DesktopGlyph.checkCircle2,
                size: 13,
                color: success.foreground,
              ),
              const SizedBox(width: 6),
              Flexible(
                child: Text(
                  '${proposal.autoDispatched ? '已自动投放至' : '已转发至'} $groupName',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.caption.copyWith(
                    color: success.foreground,
                  ),
                ),
              ),
              if (groupId.isNotEmpty && onOpenGroup != null) ...[
                const SizedBox(width: 6),
                GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => onOpenGroup!(groupId),
                  child: Text(
                    '前往 ↗',
                    style: DesktopType.micro.copyWith(
                      color: success.foreground,
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      );
    }

    final fallbackReason = proposal.autoDispatchFallbackReason.trim();
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (fallbackReason.isNotEmpty)
            Container(
              margin: const EdgeInsets.only(bottom: 4),
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
              decoration: BoxDecoration(
                color: warning.soft,
                borderRadius: BorderRadius.circular(DesktopRadius.md),
              ),
              child: Text(
                fallbackReason,
                style: DesktopType.micro.copyWith(color: warning.foreground),
              ),
            ),
          Container(
            height: 28,
            padding: const EdgeInsets.symmetric(horizontal: 10),
            decoration: BoxDecoration(
              color: tokens.surfaceWell.withValues(alpha: 0.70),
              borderRadius: BorderRadius.circular(DesktopRadius.pill),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: busy ? null : onTapSelectGroup,
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      DesktopIcon(
                        DesktopGlyph.send,
                        size: 12,
                        color: tokens.primary,
                      ),
                      const SizedBox(width: 6),
                      Flexible(
                        child: Text(
                          proposal.groupName.isNotEmpty
                              ? '待转发：${proposal.groupName}（点击选群）'
                              : '选择协作群转发',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: DesktopType.caption.copyWith(
                            color: tokens.textPrimary,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                if (onCancel != null) ...[
                  const SizedBox(width: 6),
                  GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: busy ? null : onCancel,
                    child: DesktopIcon(
                      DesktopGlyph.close,
                      size: 12,
                      color: tokens.textMuted,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}
