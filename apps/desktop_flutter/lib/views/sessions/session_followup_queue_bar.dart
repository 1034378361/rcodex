/// 会话追问队列条（对齐 Wave 2 UI 规范 1.2 与 Console `session-followup-queue-bar.tsx`）。
/// - 无四面硬描边软底表面；`paused_on_error` 警示文案严格使用 `warning.foreground`（严禁裸 `warning.base`）；
/// - 单/多条折叠、`AnimatedSize(220ms)`、「立即打断」二次确认弹窗、取消并回填草稿入口；
/// - 严禁客户端假重排。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/session_followup_queue.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

/// 追问队列条（无数据时零高度占位）。
final class SessionFollowUpQueueBar extends StatefulWidget {
  const SessionFollowUpQueueBar({
    super.key,
    required this.items,
    this.pausedOnError = false,
    this.busy = false,
    required this.onSendNow,
    required this.onCancelItem,
    this.onCancelAll,
    this.onCancelAndRefill,
  });

  final List<QueuedInputSummary> items;
  final bool pausedOnError;
  final bool busy;
  final Future<void> Function(QueuedInputSummary item) onSendNow;
  final Future<void> Function(QueuedInputSummary item) onCancelItem;
  final Future<void> Function()? onCancelAll;
  final Future<void> Function(QueuedInputSummary item)? onCancelAndRefill;

  @override
  State<SessionFollowUpQueueBar> createState() =>
      _SessionFollowUpQueueBarState();
}

final class _SessionFollowUpQueueBarState
    extends State<SessionFollowUpQueueBar> {
  bool _expanded = false;

  String _previewOf(QueuedInputSummary item) {
    final trimmed = item.promptPreview.trim();
    if (trimmed.isNotEmpty) return trimmed;
    if (item.attachmentCount > 0) return '附件消息';
    return '待发送消息';
  }

  Future<void> _handleSendNow() async {
    if (widget.busy || widget.items.isEmpty) return;
    final head = widget.items.first;
    if (!widget.pausedOnError) {
      final confirmed = await showConfirmInterruptQueuedInputDialog(context);
      if (!confirmed || !mounted) return;
    }
    await widget.onSendNow(head);
  }

  @override
  Widget build(BuildContext context) {
    if (widget.items.isEmpty) return const SizedBox.shrink();

    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    final isMulti = widget.items.length >= 2;
    final head = widget.items.first;
    final anim = DesktopMotion.resolve(context, DesktopMotion.standard);
    final rotateAnim = DesktopMotion.resolve(context, DesktopMotion.fast);

    final statusLabel = widget.pausedOnError
        ? '上一轮未完成，已暂停'
        : (isMulti ? '待发送 · ${widget.items.length} 条' : '运行中 · 本轮结束后自动发送');

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: tokens.surfaceWell.withValues(alpha: tokens.dark ? 0.72 : 0.65),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: isMulti
                    ? () => setState(() => _expanded = !_expanded)
                    : null,
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: 6,
                      height: 6,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: widget.pausedOnError
                            ? warning.base
                            : tokens.primary.withValues(alpha: 0.75),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      statusLabel,
                      style: DesktopType.micro.copyWith(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w500,
                        fontFeatures: DesktopType.figures,
                        color: widget.pausedOnError
                            ? warning.foreground
                            : tokens.textMuted,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: isMulti
                      ? () => setState(() => _expanded = !_expanded)
                      : null,
                  child: Text(
                    _previewOf(head),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: DesktopType.ui.copyWith(
                      fontSize: 13,
                      color: tokens.textPrimary,
                    ),
                  ),
                ),
              ),
              if (isMulti) ...[
                const SizedBox(width: 4),
                Tooltip(
                  message: _expanded ? '收起排队' : '展开排队',
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: () => setState(() => _expanded = !_expanded),
                    child: SizedBox(
                      width: 24,
                      height: 24,
                      child: Center(
                        child: AnimatedRotation(
                          turns: _expanded ? 0.5 : 0.0,
                          duration: rotateAnim,
                          curve: DesktopMotion.easeOut,
                          child: DesktopIcon(
                            DesktopGlyph.chevronDown,
                            size: 14,
                            color: tokens.textMuted,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ],
              const SizedBox(width: 4),
              DesktopButton(
                height: 26,
                kind: DesktopButtonKind.ghost,
                padding: const EdgeInsets.symmetric(horizontal: 8),
                onPressed: widget.busy ? null : () => unawaited(_handleSendNow()),
                child: Text(
                  widget.pausedOnError ? '立即发送' : '立即打断',
                  style: DesktopType.caption.copyWith(
                    color: widget.pausedOnError
                        ? warning.foreground
                        : tokens.textMuted,
                  ),
                ),
              ),
              const SizedBox(width: 4),
              if (widget.pausedOnError && isMulti && widget.onCancelAll != null)
                DesktopButton(
                  height: 26,
                  kind: DesktopButtonKind.ghost,
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  onPressed:
                      widget.busy ? null : () => unawaited(widget.onCancelAll!()),
                  child: Text(
                    '清空',
                    style: DesktopType.caption.copyWith(
                      color: tokens.textMuted,
                    ),
                  ),
                )
              else
                DesktopButton.icon(
                  tooltip: '取消排队',
                  size: 26,
                  onPressed: widget.busy
                      ? null
                      : () => unawaited(widget.onCancelItem(head)),
                  child: DesktopIcon(
                    DesktopGlyph.close,
                    size: 13,
                    color: tokens.textMuted,
                  ),
                ),
            ],
          ),
          if (anim == Duration.zero)
            if (!isMulti || !_expanded)
              const SizedBox.shrink()
            else
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    border: Border(top: BorderSide(color: tokens.borderSubtle)),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        for (var i = 0; i < widget.items.length; i++)
                          _FollowUpQueueRow(
                            index: i + 1,
                            item: widget.items[i],
                            preview: _previewOf(widget.items[i]),
                            busy: widget.busy,
                            onCancel: () =>
                                unawaited(widget.onCancelItem(widget.items[i])),
                            onCancelAndRefill: widget.onCancelAndRefill == null
                                ? null
                                : () => unawaited(
                                    widget.onCancelAndRefill!(widget.items[i]),
                                  ),
                          ),
                      ],
                    ),
                  ),
                ),
              )
          else
            AnimatedSize(
              duration: anim,
              curve: DesktopMotion.easeOut,
              alignment: Alignment.topCenter,
              child: !isMulti || !_expanded
                  ? const SizedBox.shrink()
                  : Padding(
                      padding: const EdgeInsets.only(top: 6),
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          border: Border(
                            top: BorderSide(color: tokens.borderSubtle),
                          ),
                        ),
                        child: Padding(
                          padding: const EdgeInsets.only(top: 6),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              for (var i = 0; i < widget.items.length; i++)
                                _FollowUpQueueRow(
                                  index: i + 1,
                                  item: widget.items[i],
                                  preview: _previewOf(widget.items[i]),
                                  busy: widget.busy,
                                  onCancel: () => unawaited(
                                    widget.onCancelItem(widget.items[i]),
                                  ),
                                  onCancelAndRefill:
                                      widget.onCancelAndRefill == null
                                      ? null
                                      : () => unawaited(
                                          widget.onCancelAndRefill!(
                                            widget.items[i],
                                          ),
                                        ),
                                ),
                            ],
                          ),
                        ),
                      ),
                    ),
            ),
        ],
      ),
    );
  }
}

final class _FollowUpQueueRow extends StatelessWidget {
  const _FollowUpQueueRow({
    required this.index,
    required this.item,
    required this.preview,
    required this.busy,
    required this.onCancel,
    this.onCancelAndRefill,
  });

  final int index;
  final QueuedInputSummary item;
  final String preview;
  final bool busy;
  final VoidCallback onCancel;
  final VoidCallback? onCancelAndRefill;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        children: [
          SizedBox(
            width: 20,
            child: Text(
              '$index.',
              style: DesktopType.micro.copyWith(
                fontSize: 11.5,
                color: tokens.textMuted,
                fontFeatures: DesktopType.figures,
              ),
            ),
          ),
          Expanded(
            child: Text(
              preview,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: DesktopType.caption.copyWith(color: tokens.textPrimary),
            ),
          ),
          if (onCancelAndRefill != null)
            DesktopButton.icon(
              tooltip: '取消并回填草稿',
              size: 24,
              onPressed: busy ? null : onCancelAndRefill,
              child: DesktopIcon(
                DesktopGlyph.pencilLine,
                size: 12,
                color: tokens.textMuted,
              ),
            ),
          DesktopButton.icon(
            tooltip: '取消排队',
            size: 24,
            onPressed: busy ? null : onCancel,
            child: DesktopIcon(
              DesktopGlyph.close,
              size: 12,
              color: tokens.textMuted,
            ),
          ),
        ],
      ),
    );
  }
}

/// 「立即打断」二次确认弹窗（`surfaceL4`，圆角 `18px`，宽 `400px`）。
Future<bool> showConfirmInterruptQueuedInputDialog(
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
                '中断当前任务？',
                style: DesktopType.title.copyWith(color: tokens.textPrimary),
              ),
              const SizedBox(height: 8),
              Text(
                '当前任务进度将被终止，并立即发送此条追问。',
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
                    child: const Text('继续等待'),
                  ),
                  const SizedBox(width: 8),
                  DesktopButton(
                    height: 32,
                    kind: DesktopButtonKind.danger,
                    onPressed: () => Navigator.of(dialogContext).pop(true),
                    child: const Text('中断并发送'),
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
