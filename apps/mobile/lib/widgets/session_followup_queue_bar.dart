import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/session_followup_queue.dart';

import '../l10n/app_text.dart';
import '../theme/app_theme_tokens.dart';
import '../utils/app_haptics.dart';
import 'settings_ui.dart';

/// 会话输入区上方的无框软底「排队追问」状态条（PATROL-78）。
/// - 支持单条/多条折叠展示、`paused_on_error` 暂停态、取消排队与二次确认「立即打断」；
/// - 严格遵循 Zero-Border-Default、暗色防撞色与 >= 44x44dp 触控热区规范。
class SessionFollowUpQueueBar extends StatefulWidget {
  const SessionFollowUpQueueBar({
    super.key,
    required this.snapshot,
    required this.busy,
    required this.onCancelItem,
    required this.onInterruptAndSend,
    required this.onClearAll,
  });

  final SessionFollowUpQueueSnapshot snapshot;
  final bool busy;
  final Future<void> Function(String queueId) onCancelItem;
  final Future<void> Function(QueuedInputSummary item) onInterruptAndSend;
  final Future<void> Function() onClearAll;

  @override
  State<SessionFollowUpQueueBar> createState() =>
      _SessionFollowUpQueueBarState();
}

class _SessionFollowUpQueueBarState extends State<SessionFollowUpQueueBar> {
  bool _expanded = false;

  Future<void> _confirmAndInterrupt(QueuedInputSummary item) async {
    if (widget.busy) return;
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: context.tr('中断当前任务？'),
      message: context.tr('当前任务进度将被终止，并立即发送此条追问。'),
      confirmLabel: context.tr('中断并发送'),
      cancelLabel: context.tr('继续等待'),
      destructive: true,
      icon: Icons.bolt_rounded,
    );
    if (!mounted || !confirmed) return;
    AppHaptics.action();
    await widget.onInterruptAndSend(item);
  }

  @override
  Widget build(BuildContext context) {
    final items = widget.snapshot.items;
    if (items.isEmpty) return const SizedBox.shrink();

    final tokens = context.appThemeTokens;
    final dark = Theme.of(context).brightness == Brightness.dark;
    final paused = widget.snapshot.isPausedOnError;
    final bgColor = dark
        ? Color.lerp(tokens.surface, tokens.primary, 0.08)!
        : tokens.surfaceSoft;
    final first = items.first;
    final hasMultiple = items.length > 1;
    final statusLabel = paused
        ? context.tr('上一轮未完成，待发消息已暂停')
        : hasMultiple
        ? (AppText.isCurrentEnglish
              ? 'Queued · ${items.length} messages'
              : '待发送 · ${items.length} 条')
        : context.tr('运行中 · 本轮结束后自动发送');

    return Padding(
      padding: const EdgeInsets.fromLTRB(14, 0, 14, 6),
      child: Material(
        key: const ValueKey('session-followup-queue-bar'),
        color: bgColor,
        borderRadius: BorderRadius.circular(14),
        clipBehavior: Clip.antiAlias,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 8, 6, 8),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Container(
                    width: 6,
                    height: 6,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: paused
                          ? tokens.warning
                          : tokens.primary.withValues(alpha: 0.72),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: InkWell(
                      onTap: hasMultiple
                          ? () => setState(() => _expanded = !_expanded)
                          : null,
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 2),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              statusLabel,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w600,
                                color: paused
                                    ? tokens.warning
                                    : tokens.textSecondary,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                            ),
                            if (!hasMultiple || !_expanded) ...[
                              const SizedBox(height: 2),
                              Text(
                                first.promptPreview.isNotEmpty
                                    ? first.promptPreview
                                    : context.tr('附件消息'),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 13,
                                  color: tokens.textPrimary,
                                ),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ),
                  ),
                  TextButton(
                    key: const ValueKey('session-queue-interrupt-btn'),
                    style: TextButton.styleFrom(
                      minimumSize: const Size(44, 44),
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                      foregroundColor: paused
                          ? tokens.primary
                          : tokens.textPrimary,
                    ),
                    onPressed: widget.busy
                        ? null
                        : () {
                            if (paused) {
                              AppHaptics.tick();
                              unawaited(widget.onInterruptAndSend(first));
                            } else {
                              unawaited(_confirmAndInterrupt(first));
                            }
                          },
                    child: Text(
                      context.tr(paused ? '立即发送' : '立即打断'),
                      style: const TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  if (paused && hasMultiple)
                    TextButton(
                      key: const ValueKey('session-queue-clear-btn'),
                      style: TextButton.styleFrom(
                        minimumSize: const Size(44, 44),
                        padding: const EdgeInsets.symmetric(horizontal: 6),
                        foregroundColor: tokens.textSecondary,
                      ),
                      onPressed: widget.busy
                          ? null
                          : () {
                              AppHaptics.tick();
                              unawaited(widget.onClearAll());
                            },
                      child: Text(
                        context.tr('清空'),
                        style: const TextStyle(fontSize: 12.5),
                      ),
                    )
                  else
                    IconButton(
                      key: ValueKey('session-queue-cancel-${first.queueId}'),
                      tooltip: context.tr('取消排队'),
                      constraints: const BoxConstraints(
                        minWidth: 44,
                        minHeight: 44,
                      ),
                      iconSize: 18,
                      color: tokens.textMuted,
                      onPressed: widget.busy
                          ? null
                          : () {
                              AppHaptics.tick();
                              unawaited(widget.onCancelItem(first.queueId));
                            },
                      icon: const Icon(Icons.close_rounded),
                    ),
                ],
              ),
              if (hasMultiple && _expanded) ...[
                const SizedBox(height: 6),
                for (var i = 0; i < items.length; i++)
                  Row(
                    children: [
                      SizedBox(
                        width: 22,
                        child: Text(
                          '${i + 1}.',
                          style: TextStyle(
                            fontSize: 11.5,
                            color: tokens.textMuted,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                      ),
                      Expanded(
                        child: Text(
                          items[i].promptPreview.isNotEmpty
                              ? items[i].promptPreview
                              : context.tr('附件消息'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 12.5,
                            color: tokens.textPrimary,
                          ),
                        ),
                      ),
                      IconButton(
                        key: ValueKey('session-queue-cancel-${items[i].queueId}'),
                        tooltip: context.tr('取消排队'),
                        constraints: const BoxConstraints(
                          minWidth: 44,
                          minHeight: 44,
                        ),
                        iconSize: 16,
                        color: tokens.textMuted,
                        onPressed: widget.busy
                            ? null
                            : () {
                                AppHaptics.tick();
                                unawaited(
                                  widget.onCancelItem(items[i].queueId),
                                );
                              },
                        icon: const Icon(Icons.close_rounded),
                      ),
                    ],
                  ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
