/// 协作群右侧边缘需求圆点导轨（对齐 Wave 2 UI 3.1 与 Console `botgroup-demand-rail.tsx`）。
/// - 视口宽 ≥720px 时贴附边缘（宽 `20px`，0px 挤压气泡宽度）；
/// - 鼠标悬停 `160ms` / 键盘聚焦 `0ms` 浮出 L4 预览卡（减弱动效 `0ms`）；
/// - 支持 `↑ / ↓ / Enter / Esc` 与顶部加载更早游标按钮。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/botgroup_demand_anchor.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

/// 根据当前顶部可见消息 `seq` 计算最近不晚于它的激活需求锚点序号。
int? resolveActiveDemandAnchorSeq(
  List<BotGroupDemandAnchorItemModel> anchors,
  int topVisibleSeq,
) {
  if (anchors.isEmpty) return null;
  int? matched;
  for (final item in anchors) {
    if (item.seq <= topVisibleSeq) {
      if (matched == null || item.seq > matched) matched = item.seq;
    }
  }
  return matched ?? anchors.first.seq;
}

final class BotGroupDemandRail extends StatefulWidget {
  const BotGroupDemandRail({
    super.key,
    required this.anchors,
    this.activeSeq,
    this.hasMore = false,
    this.loadingMore = false,
    this.onLoadOlder,
    required this.onJumpToSeq,
  });

  final List<BotGroupDemandAnchorItemModel> anchors;
  final int? activeSeq;
  final bool hasMore;
  final bool loadingMore;
  final VoidCallback? onLoadOlder;
  final ValueChanged<int> onJumpToSeq;

  @override
  State<BotGroupDemandRail> createState() => _BotGroupDemandRailState();
}

final class _BotGroupDemandRailState extends State<BotGroupDemandRail> {
  final _focusNodes = <int, FocusNode>{};
  Timer? _hoverTimer;
  int? _previewSeq;
  int? _focusedSeq;

  @override
  void dispose() {
    _hoverTimer?.cancel();
    for (final node in _focusNodes.values) {
      node.dispose();
    }
    _focusNodes.clear();
    super.dispose();
  }

  FocusNode _focusNodeFor(int seq) =>
      _focusNodes.putIfAbsent(seq, () => FocusNode());

  void _scheduleHoverPreview(int seq) {
    _hoverTimer?.cancel();
    final delay = MediaQuery.disableAnimationsOf(context)
        ? Duration.zero
        : const Duration(milliseconds: 160);
    if (delay == Duration.zero) {
      setState(() => _previewSeq = seq);
      return;
    }
    _hoverTimer = Timer(delay, () {
      if (mounted) setState(() => _previewSeq = seq);
    });
  }

  void _clearPreview() {
    _hoverTimer?.cancel();
    if (_previewSeq != null && mounted) {
      setState(() => _previewSeq = null);
    }
  }

  KeyEventResult _handleKey(int index, KeyEvent event) {
    if (event is! KeyDownEvent || widget.anchors.isEmpty) {
      return KeyEventResult.ignored;
    }
    if (event.logicalKey == LogicalKeyboardKey.escape) {
      _clearPreview();
      return KeyEventResult.handled;
    }
    if (event.logicalKey == LogicalKeyboardKey.enter ||
        event.logicalKey == LogicalKeyboardKey.space) {
      final target = widget.anchors[index];
      _clearPreview();
      widget.onJumpToSeq(target.seq);
      return KeyEventResult.handled;
    }
    if (event.logicalKey == LogicalKeyboardKey.arrowDown) {
      final next = (index + 1).clamp(0, widget.anchors.length - 1);
      final seq = widget.anchors[next].seq;
      _focusNodeFor(seq).requestFocus();
      return KeyEventResult.handled;
    }
    if (event.logicalKey == LogicalKeyboardKey.arrowUp) {
      final prev = (index - 1).clamp(0, widget.anchors.length - 1);
      final seq = widget.anchors[prev].seq;
      _focusNodeFor(seq).requestFocus();
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  String _shortTime(String raw) {
    final dt = DateTime.tryParse(raw)?.toLocal();
    if (dt == null) return '';
    return '${dt.hour.toString().padLeft(2, '0')}:${dt.minute.toString().padLeft(2, '0')}';
  }

  @override
  Widget build(BuildContext context) {
    if (widget.anchors.isEmpty && !widget.hasMore) {
      return const SizedBox.shrink();
    }
    final tokens = RcodexDesktopTokens.of(context);
    final viewportHeight = MediaQuery.sizeOf(context).height;
    final maxRailHeight = (viewportHeight * 0.55).clamp(120.0, 320.0);
    final activePreviewIndex = _previewSeq == null
        ? -1
        : widget.anchors.indexWhere((a) => a.seq == _previewSeq);
    final previewItem = activePreviewIndex >= 0
        ? widget.anchors[activePreviewIndex]
        : null;
    final anim = DesktopMotion.resolve(
      context,
      const Duration(milliseconds: 140),
    );

    return Align(
      alignment: Alignment.centerLeft,
      child: Padding(
        padding: const EdgeInsets.only(left: 6),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            ConstrainedBox(
              constraints: BoxConstraints(maxHeight: maxRailHeight),
              child: SizedBox(
                width: 20,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (widget.hasMore && widget.onLoadOlder != null)
                      Tooltip(
                        message: '加载更早需求',
                        child: GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          onTap: widget.loadingMore ? null : widget.onLoadOlder,
                          child: SizedBox(
                            width: 20,
                            height: 24,
                            child: Center(
                              child: DesktopIcon(
                                DesktopGlyph.chevronUp,
                                size: 14,
                                color: tokens.textMuted,
                              ),
                            ),
                          ),
                        ),
                      ),
                    Flexible(
                      child: ListView.builder(
                        shrinkWrap: true,
                        physics: const ClampingScrollPhysics(),
                        itemCount: widget.anchors.length,
                        itemBuilder: (context, index) {
                          final item = widget.anchors[index];
                          final isActive = item.seq == widget.activeSeq;
                          final isHot =
                              item.seq == _previewSeq ||
                              item.seq == _focusedSeq;
                          return Focus(
                            focusNode: _focusNodeFor(item.seq),
                            onFocusChange: (hasFocus) {
                              if (hasFocus) {
                                _hoverTimer?.cancel();
                                setState(() {
                                  _focusedSeq = item.seq;
                                  _previewSeq = item.seq;
                                });
                              } else if (_focusedSeq == item.seq) {
                                setState(() {
                                  _focusedSeq = null;
                                  if (_previewSeq == item.seq) {
                                    _previewSeq = null;
                                  }
                                });
                              }
                            },
                            onKeyEvent: (_, event) => _handleKey(index, event),
                            child: MouseRegion(
                              cursor: SystemMouseCursors.click,
                              onEnter: (_) => _scheduleHoverPreview(item.seq),
                              onExit: (_) => _clearPreview(),
                              child: GestureDetector(
                                behavior: HitTestBehavior.opaque,
                                onTap: () {
                                  _clearPreview();
                                  widget.onJumpToSeq(item.seq);
                                },
                                child: SizedBox(
                                  width: 20,
                                  height: 24,
                                  child: Center(
                                    child: Container(
                                      width: isActive ? 14 : 7,
                                      height: isActive ? 14 : 7,
                                      decoration: isActive
                                          ? BoxDecoration(
                                              shape: BoxShape.circle,
                                              color: tokens.brandDot.withValues(
                                                alpha: 0.16,
                                              ),
                                            )
                                          : BoxDecoration(
                                              shape: BoxShape.circle,
                                              color: isHot
                                                  ? tokens.textPrimary
                                                  : tokens.textMuted.withValues(
                                                      alpha: 0.55,
                                                    ),
                                            ),
                                      child: isActive
                                          ? Center(
                                              child: Container(
                                                width: 8,
                                                height: 8,
                                                decoration: BoxDecoration(
                                                  shape: BoxShape.circle,
                                                  color: tokens.brandDot,
                                                ),
                                              ),
                                            )
                                          : null,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          );
                        },
                      ),
                    ),
                  ],
                ),
              ),
            ),
            if (previewItem != null) ...[
              const SizedBox(width: 10),
              IgnorePointer(
                child: AnimatedOpacity(
                  opacity: 1.0,
                  duration: anim,
                  curve: DesktopMotion.easeOut,
                  child: SizedBox(
                    width: 288,
                    child: DesktopSurface(
                      elevation: DesktopElevation.l4,
                      radius: DesktopRadius.xl,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 13,
                        vertical: 11,
                      ),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            previewItem.preview,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: DesktopType.ui.copyWith(
                              fontSize: 13,
                              height: 1.45,
                              color: tokens.textPrimary,
                            ),
                          ),
                          const SizedBox(height: 6),
                          Row(
                            children: [
                              Text(
                                '${activePreviewIndex + 1}/${widget.anchors.length}',
                                style: DesktopType.micro.copyWith(
                                  fontSize: 11.5,
                                  color: tokens.textMuted,
                                  fontFeatures: DesktopType.figures,
                                ),
                              ),
                              if (previewItem.attachmentCount > 0) ...[
                                const SizedBox(width: 8),
                                DesktopIcon(
                                  DesktopGlyph.paperclip,
                                  size: 11,
                                  color: tokens.textMuted,
                                ),
                                const SizedBox(width: 2),
                                Text(
                                  '${previewItem.attachmentCount}',
                                  style: DesktopType.micro.copyWith(
                                    color: tokens.textMuted,
                                    fontFeatures: DesktopType.figures,
                                  ),
                                ),
                              ],
                              const Spacer(),
                              Text(
                                _shortTime(previewItem.createdAt),
                                style: DesktopType.micro.copyWith(
                                  color: tokens.textMuted,
                                  fontFeatures: DesktopType.figures,
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
