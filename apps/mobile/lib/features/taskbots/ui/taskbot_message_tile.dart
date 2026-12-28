import 'dart:async';
import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/message_quote_ref.dart';
import 'package:rcodex_protocol/models/session_returned_attachment.dart';
import '../../../models/taskbot.dart';
import '../../../widgets/message_quote_widgets.dart';
import '../../../widgets/session_returned_attachments_card.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import 'package:flutter/services.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_modal_style.dart';
import '../../../theme/app_window_layout.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_toast.dart';
import '../../../widgets/message_meta_formatters.dart';
import '../../../widgets/plan/archived_plan_card.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../../../widgets/taskbots/taskbot_chat_cards.dart';

Widget buildTaskBotMessageTile(
  BuildContext context,
  TaskBotChatMessage msg, {
  required TaskBotModel bot,
  required TaskBotDeliveryReceipt? receipt,
  required Widget Function() markdown,
  required Widget Function() attachments,
  required VoidCallback tick,
  required VoidCallback dispatch,
  required VoidCallback reedit,
  required bool interruptible,
  ValueChanged<MessageQuoteRef>? onQuote,
  ValueChanged<SessionReturnedAttachment>? onOpenReturnedAttachment,
  Widget? dispatchCards,
  bool streaming = false,
}) {
  String taskEventLabel(String? event) {
    return switch (event) {
      'submitted' => context.tr('群任务'),
      'confirmed' => context.tr('确认执行'),
      'revised' => context.tr('补充重析'),
      'cancelled' => context.tr('取消任务'),
      'plan_ready' => context.tr('分析方案'),
      'completed' => context.tr('已完成交付'),
      'failed' => context.tr('执行失败'),
      _ => context.tr('任务'),
    };
  }

  Future<void> showMessageActions(TaskBotChatMessage msg) async {
    final hasText = msg.content.trim().isNotEmpty;
    final hasAttachments = msg.attachments.isNotEmpty ||
        (msg.role == 'assistant' && msg.returnedAttachments.isNotEmpty);
    if (!hasText && !hasAttachments) return;
    tick();
    await showAppModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      maxHeightRatio: AppModalStyle.lightMenuSheetMaxHeightRatio,
      builder: (sheetCtx) => SingleChildScrollView(
        child: Column(
          key: ValueKey('taskbot-msg-menu-${msg.id}'),
          mainAxisSize: MainAxisSize.min,
          children: [
            if (onQuote != null && (hasText || hasAttachments))
              ListTile(
                minTileHeight: 48,
                leading: const Icon(Icons.format_quote_rounded),
                title: Text(context.tr('引用')),
                onTap: () {
                  Navigator.of(sheetCtx).pop();
                  final hasImage = msg.attachments.any((a) => a.isImage);
                  final firstFile = msg.attachments
                      .where((a) => !a.isImage)
                      .map((a) => a.originalName)
                      .firstOrNull;
                  final excerpt = MessageQuoteRef.normalizeExcerpt(
                    msg.content,
                    hasImageAttachment: hasImage,
                    firstAttachmentName: firstFile,
                  );
                  if (excerpt.isEmpty) return;
                  onQuote(
                    MessageQuoteRef(
                      messageId: msg.id,
                      senderRole: msg.isUser ? 'user' : 'bot',
                      senderName: msg.isUser ? context.tr('我') : bot.name,
                      excerpt: excerpt,
                    ),
                  );
                },
              ),
            ListTile(
              leading: const Icon(Icons.send_outlined),
              title: Text(context.tr('转发到协作群')),
              onTap: () async {
                Navigator.pop(sheetCtx);
                dispatch();
              },
            ),
            if (msg.isUser && hasText)
              ConstrainedBox(
                constraints: BoxConstraints(
                  maxHeight: MediaQuery.sizeOf(context).height * .22,
                ),
                child: SingleChildScrollView(
                  child: SelectableText(msg.content),
                ),
              ),
            if (msg.isUser && hasText)
              ListTile(
                minTileHeight: 48,
                leading: const Icon(Icons.edit_outlined),
                title: Text(context.tr(interruptible ? '中止并重编' : '编辑重发')),
                onTap: () {
                  Navigator.pop(sheetCtx);
                  reedit();
                },
              ),
            if (hasText)
              ListTile(
                leading: const Icon(Icons.copy_rounded),
                title: Text(context.tr('复制全文')),
                onTap: () {
                  Navigator.of(sheetCtx).pop();
                  Clipboard.setData(ClipboardData(text: msg.content));
                  tick();
                  AppToast.showSuccess(context, context.tr('已复制'));
                },
              ),
            const SizedBox(height: 16),
          ],
        ),
      ),
    );
  }

  final tokens = context.appThemeTokens;
  final timeLabel = formatBotGroupMessageClock(msg.createdAt);
  final hasCopyableText = msg.content.trim().isNotEmpty;
  final canForward = hasCopyableText ||
      msg.attachments.isNotEmpty ||
      (msg.role == 'assistant' && msg.returnedAttachments.isNotEmpty);
  if (msg.isUser) {
    final hasUserHeader =
        msg.taskId != null || timeLabel.isNotEmpty || canForward;
    return Align(
      alignment: Alignment.centerRight,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxWidth: AppPaneMetricsScope.widthOf(context) * 0.82,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            if (hasUserHeader)
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onLongPress: canForward
                      ? () => unawaited(showMessageActions(msg))
                      : null,
                  child: Wrap(
                    alignment: WrapAlignment.end,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    spacing: 6,
                    runSpacing: 2,
                    children: [
                      if (msg.taskId != null)
                        Text(
                          [
                            taskEventLabel(msg.taskEvent),
                            if (msg.sourceLabel != null &&
                                msg.sourceLabel!.isNotEmpty)
                              msg.sourceLabel!,
                            msg.taskId!,
                          ].join(' · '),
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                color: tokens.primary,
                                fontWeight: FontWeight.w600,
                              ),
                        ),
                      if (timeLabel.isNotEmpty)
                        Text(
                          timeLabel,
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                color: tokens.textMuted,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                        ),
                      if (canForward)
                        Semantics(
                          button: true,
                          label: context.tr('更多操作'),
                          child: InkWell(
                            key: ValueKey('taskbot-msg-actions-${msg.id}'),
                            borderRadius: BorderRadius.circular(999),
                            onTap: () => unawaited(showMessageActions(msg)),
                            child: ConstrainedBox(
                              constraints: const BoxConstraints(
                                minWidth: 44,
                                minHeight: 44,
                              ),
                              child: Center(
                                widthFactor: 1,
                                heightFactor: 1,
                                child: Icon(
                                  Icons.more_horiz_rounded,
                                  size: 16,
                                  color: tokens.textMuted,
                                ),
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            if (hasCopyableText || msg.quote != null)
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 10,
                ),
                decoration: BoxDecoration(
                  color: tokens.primary.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(16),
                ),
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onLongPress: () => unawaited(showMessageActions(msg)),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (msg.quote != null)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 6),
                          child: MessageQuoteBubbleBlock(
                            quote: msg.quote!,
                            onSolidBubble: true,
                          ),
                        ),
                      if (hasCopyableText)
                        Text(
                          msg.content,
                          style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                            color: tokens.textPrimary,
                            height: 1.48,
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            if (msg.attachments.isNotEmpty) attachments(),
            if (msg.deliveryMode == 'steered' || msg.deliveryMode == 'queued')
              TaskBotMessageDeliveryBadge(
                steered: msg.deliveryMode == 'steered',
                queueDetail: receipt,
              ),
          ],
        ),
      ),
    );
  }

  final modelAndEffort = formatBotGroupModelAndEffort(
    model: msg.model,
    provider: msg.provider,
    reasoningEffort: msg.reasoningEffort,
  );
  final usage = msg.usage;
  final usageLabel = usage != null ? formatBotGroupUsageLabel(usage) : '';

  return Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          TaskBotAvatar(avatar: bot.avatar, size: 22),
          const SizedBox(width: 8),
          Expanded(
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onLongPress: hasCopyableText
                  ? () => unawaited(showMessageActions(msg))
                  : null,
              child: Wrap(
                spacing: 6,
                runSpacing: 2,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(
                    bot.name,
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                      color: tokens.textSecondary,
                    ),
                  ),
                  if (msg.taskId != null)
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 7,
                        vertical: 1,
                      ),
                      decoration: BoxDecoration(
                        color: tokens.surfaceSoft,
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: Text(
                        taskEventLabel(msg.taskEvent),
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: tokens.textSecondary,
                        ),
                      ),
                    ),
                  if (modelAndEffort != null)
                    Text(
                      modelAndEffort,
                      style: Theme.of(
                        context,
                      ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
                    ),
                  if (usage != null && usageLabel.isNotEmpty)
                    Tooltip(
                      message: formatBotGroupUsageTooltip(context, usage),
                      child: Text(
                        usageLabel,
                        key: ValueKey('taskbot-msg-usage-${msg.id}'),
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: tokens.textMuted,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ),
                  if (timeLabel.isNotEmpty)
                    Text(
                      timeLabel,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: tokens.textMuted,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                ],
              ),
            ),
          ),
        ],
      ),
      if (!msg.isUser && msg.plan != null && !msg.plan!.isEmpty)
        Padding(
          padding: const EdgeInsets.only(left: 30, top: 4),
          child: ArchivedPlanCard(plan: msg.plan!),
        ),
      if (hasCopyableText) ...[
        const SizedBox(height: 4),
        Padding(
          padding: const EdgeInsets.only(left: 30),
          child: SelectionArea(
            contextMenuBuilder: (selectionContext, selectableRegionState) {
              final buttonItems = [
                ...selectableRegionState.contextMenuButtonItems,
                ContextMenuButtonItem(
                  label: selectionContext.tr('更多操作'),
                  onPressed: () {
                    ContextMenuController.removeAny();
                    unawaited(showMessageActions(msg));
                  },
                ),
              ];
              return AdaptiveTextSelectionToolbar.buttonItems(
                anchors: selectableRegionState.contextMenuAnchors,
                buttonItems: buttonItems,
              );
            },
            child: markdown(),
          ),
        ),
      ],
      if (msg.returnedAttachments.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(left: 30, bottom: 4),
          child: SessionReturnedAttachmentsCard(
            attachments: msg.returnedAttachments,
            truncatedCount: msg.returnedAttachmentsTruncatedCount,
            onPreview: onOpenReturnedAttachment,
            onDownload: onOpenReturnedAttachment,
          ),
        ),
      if (msg.attachments.isNotEmpty || msg.changedFiles.isNotEmpty)
        attachments(),
      ?dispatchCards,
      if (!streaming && canForward)
        TaskBotReplyQuickActions(
          key: ValueKey('taskbot-msg-quick-actions-${msg.id}'),
          messageId: msg.id,
          showCopy: hasCopyableText,
          onCopy: () => TaskBotReplyQuickActions.copyText(
            context,
            msg.content,
            tick: tick,
          ),
          onForward: dispatch,
        ),
    ],
  );
}

/// 智能体回复与协作群回传消息共用的底部快捷操作区（纯弱图标按钮，无文本与胶囊底色，热区 ≥ 44dp）。
class TaskBotReplyQuickActions extends StatelessWidget {
  const TaskBotReplyQuickActions({
    super.key,
    required this.messageId,
    required this.showCopy,
    required this.onCopy,
    required this.onForward,
    this.leftInset = 30,
  });

  final String messageId;
  final bool showCopy;
  final VoidCallback onCopy;
  final VoidCallback onForward;
  final double leftInset;

  static void copyText(
    BuildContext context,
    String text, {
    required VoidCallback tick,
  }) {
    Clipboard.setData(ClipboardData(text: text));
    tick();
    AppToast.showSuccess(context, context.tr('已复制'));
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final iconColor = tokens.textMuted;
    final tapTint = tokens.textPrimary.withValues(alpha: isDark ? 0.08 : 0.05);
    // 44dp 热区内 16dp 图标居中时左偏移为 14dp，补偿后使首个图标与正文左缘对齐
    final resolvedLeftInset = (leftInset - 14).clamp(0.0, double.infinity);

    Widget buildIconAction({
      required Key buttonKey,
      required IconData icon,
      required String label,
      required VoidCallback onTap,
    }) {
      return Semantics(
        button: true,
        label: label,
        child: Tooltip(
          message: label,
          excludeFromSemantics: true,
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              key: buttonKey,
              borderRadius: BorderRadius.circular(999),
              splashColor: tapTint,
              highlightColor: tapTint,
              onTap: onTap,
              child: SizedBox(
                width: 44,
                height: 44,
                child: Center(
                  child: Icon(icon, size: 16, color: iconColor),
                ),
              ),
            ),
          ),
        ),
      );
    }

    return Padding(
      padding: EdgeInsets.only(left: resolvedLeftInset, top: 2),
      child: Wrap(
        spacing: 0,
        runSpacing: 0,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          if (showCopy)
            buildIconAction(
              buttonKey: ValueKey('taskbot-msg-copy-$messageId'),
              icon: Icons.copy_rounded,
              label: context.tr('复制'),
              onTap: onCopy,
            ),
          buildIconAction(
            buttonKey: ValueKey('taskbot-msg-forward-$messageId'),
            icon: Icons.send_outlined,
            label: context.tr('转发到协作群'),
            onTap: onForward,
          ),
        ],
      ),
    );
  }
}
