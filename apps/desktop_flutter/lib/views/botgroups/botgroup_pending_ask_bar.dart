/// 协作群输入舱上方单行「待拍板」定位条（对齐 Wave 2 UI 3.2 与 SSOT 契约）。
/// - 严格消费来自 `DesktopNeedsInputStore` 的当前群待办列表，严禁另建独立计数；
/// - 0 条零占位；1 条直跳原消息；≥2 条显示 `1/N` 与 `‹ / ›` 步进及打开抽屉入口。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/needs_input.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

/// 从全局 `DesktopNeedsInputStore.items` 过滤当前协作群待拍板项（SSOT 单一真源）。
List<NeedsInputItemModel> selectGroupPendingAskItems(
  List<NeedsInputItemModel> allItems,
  String groupId,
) {
  final cleanId = groupId.trim();
  if (cleanId.isEmpty) return const [];
  return allItems
      .where((item) => item.domain == 'botgroup' && item.target.groupId == cleanId)
      .toList(growable: false);
}

final class BotGroupPendingAskBar extends StatefulWidget {
  const BotGroupPendingAskBar({
    super.key,
    required this.items,
    required this.onJumpToSeq,
    required this.onOpenDrawer,
  });

  final List<NeedsInputItemModel> items;
  final ValueChanged<int> onJumpToSeq;
  final VoidCallback onOpenDrawer;

  @override
  State<BotGroupPendingAskBar> createState() => _BotGroupPendingAskBarState();
}

final class _BotGroupPendingAskBarState extends State<BotGroupPendingAskBar> {
  int _index = 0;

  @override
  Widget build(BuildContext context) {
    if (widget.items.isEmpty) return const SizedBox.shrink();
    final safeIndex = _index.clamp(0, widget.items.length - 1);
    final current = widget.items[safeIndex];
    final isMulti = widget.items.length >= 2;
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    final sender = current.sourceTitle.trim().isNotEmpty
        ? current.sourceTitle.trim()
        : '协作群';
    final headline = current.summary.trim().isNotEmpty
        ? current.summary.trim()
        : current.title.trim();

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: warning.soft.withValues(alpha: warning.soft.a * 0.90),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: warning.border),
      ),
      child: Row(
        children: [
          Container(
            height: 20,
            padding: const EdgeInsets.symmetric(horizontal: 7),
            decoration: BoxDecoration(
              color: warning.base.withValues(alpha: 0.16),
              borderRadius: BorderRadius.circular(DesktopRadius.pill),
            ),
            child: Center(
              child: Text(
                isMulti ? '待拍板 (${widget.items.length})' : '待拍板',
                style: DesktopType.micro.copyWith(
                  fontSize: 11,
                  color: warning.foreground,
                  fontFeatures: DesktopType.figures,
                ),
              ),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () {
                final seq = current.target.seq;
                if (seq != null && seq > 0) {
                  widget.onJumpToSeq(seq);
                } else {
                  widget.onOpenDrawer();
                }
              },
              child: Text(
                '$sender · $headline',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.caption.copyWith(
                  fontWeight: FontWeight.w500,
                  color: tokens.textPrimary,
                ),
              ),
            ),
          ),
          if (isMulti) ...[
            const SizedBox(width: 6),
            Text(
              '${safeIndex + 1}/${widget.items.length}',
              style: DesktopType.micro.copyWith(
                fontSize: 11,
                color: warning.foreground,
                fontFeatures: DesktopType.figures,
              ),
            ),
            DesktopButton.icon(
              tooltip: '上一条',
              size: 24,
              onPressed: () {
                final next = (safeIndex - 1 + widget.items.length) %
                    widget.items.length;
                setState(() => _index = next);
                final seq = widget.items[next].target.seq;
                if (seq != null && seq > 0) widget.onJumpToSeq(seq);
              },
              child: DesktopIcon(
                DesktopGlyph.chevronLeft,
                size: 13,
                color: warning.foreground,
              ),
            ),
            DesktopButton.icon(
              tooltip: '下一条',
              size: 24,
              onPressed: () {
                final next = (safeIndex + 1) % widget.items.length;
                setState(() => _index = next);
                final seq = widget.items[next].target.seq;
                if (seq != null && seq > 0) widget.onJumpToSeq(seq);
              },
              child: DesktopIcon(
                DesktopGlyph.chevronRight,
                size: 13,
                color: warning.foreground,
              ),
            ),
          ],
          const SizedBox(width: 4),
          DesktopButton(
            height: 24,
            kind: DesktopButtonKind.ghost,
            padding: const EdgeInsets.symmetric(horizontal: 6),
            onPressed: widget.onOpenDrawer,
            child: Text(
              '处理',
              style: DesktopType.micro.copyWith(color: warning.foreground),
            ),
          ),
        ],
      ),
    );
  }
}
