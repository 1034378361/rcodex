import 'message_action_sheet.dart';
import 'app_modal_bottom_sheet.dart';
import 'package:rcodex_protocol/models/message_quote_ref.dart';
import '../features/session_detail/state/preview_access.dart';
import '../theme/app_window_layout.dart';
import 'package:flutter/material.dart';
import 'botgroups/botgroup_file_actions.dart';
import 'message_quote_widgets.dart';
import 'message_reedit.dart';
import 'session_attachment_file_card.dart';
import 'session_returned_attachments_card.dart';
import 'package:flutter/services.dart';

import '../l10n/app_text.dart';
import '../l10n/domains/bot_memory_text.dart';
import '../models/auth_config.dart';
import '../models/chat_image.dart';
import '../models/chat_message.dart';
import '../models/memory_citation.dart';
import '../models/session_turn_speed.dart';
import '../theme/app_text_scale.dart';
import '../theme/app_theme_tokens.dart';
import '../utils/app_haptics.dart';
import '../utils/interaction_time_formatter.dart';
import 'assistant_message_content.dart';
import 'app_toast.dart';
import 'chat_image_preview.dart';
import 'session_content_link.dart';
part 'chat_message_metadata.dart';

class ChatMessageBubble extends StatelessWidget {
  const ChatMessageBubble({
    super.key,
    required this.message,
    this.turnSpeed,
    this.gatewayConfig,
    this.sessionId,
    this.namespaceId = '',
    this.gatewayApi = const GatewayApi(),
    this.onBranch,
  });

  final ChatMessageModel message;
  final SessionTurnSpeedModel? turnSpeed;
  final AuthConfig? gatewayConfig;
  final String? sessionId;
  final String namespaceId;
  final GatewayApi gatewayApi;
  final VoidCallback? onBranch;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final tokens = context.appThemeTokens;
    final isUser = message.isUser;
    final foregroundColor = isUser ? tokens.textPrimary : colorScheme.onSurface;
    // 助手回复保持整行阅读宽度；用户消息用弱表面块区分，不再额外加外框。
    final contentMaxWidth = isUser
        ? (AppPaneMetricsScope.widthOf(context) * 0.82).clamp(0.0, 460.0)
        : double.infinity;
    final statusLabel = message.isComplete
        ? context.tr('已完成')
        : context.tr('生成中...');
    final timeLabel = formatInteractionTime(message.timestamp);
    final footerLabel = timeLabel.isEmpty
        ? statusLabel
        : '$statusLabel · $timeLabel';
    final activeTurnSpeed =
        message.isAssistant &&
            message.isComplete &&
            turnSpeed != null &&
            turnSpeed!.tokensPerSecond > 0
        ? turnSpeed
        : null;

    final canQuote =
        MessageQuoteScope.of(context) != null &&
        message.isComplete &&
        (message.text.trim().isNotEmpty || message.attachments.isNotEmpty);
    final edit =
        isUser && !message.isTextTruncated && message.text.trim().isNotEmpty
        ? MessageReeditScope.of(context)
        : null;
    final hasMore = onBranch != null || edit != null;
    void quote() {
      final hasImage = message.attachments.any((a) => a.isImage);
      final firstFile = message.attachments
          .where((a) => !a.isImage)
          .map((a) => a.originalName)
          .firstOrNull;
      final excerpt = MessageQuoteRef.normalizeExcerpt(
        message.text,
        hasImageAttachment: hasImage,
        firstAttachmentName: firstFile,
      );
      if (excerpt.isEmpty) return;
      AppHaptics.tick();
      MessageQuoteScope.of(context)?.onQuote(
        MessageQuoteRef(
          messageId: message.id,
          senderRole: message.isUser ? 'user' : 'assistant',
          senderName: message.isUser ? context.tr('我') : context.tr('助手'),
          excerpt: excerpt,
        ),
      );
    }

    Future<void> copy() async {
      await Clipboard.setData(ClipboardData(text: message.text));
      if (!context.mounted) {
        return;
      }
      AppHaptics.tick();
      AppToast.showSuccess(context, context.tr('已复制消息内容'));
    }

    void more() {
      showAppModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        showDragHandle: true,
        maxHeightRatio: .85,
        builder: (ctx) {
          Widget item(IconData icon, String title, VoidCallback tap) =>
              messageAction(
                leading: Icon(icon),
                title: Text(title),
                onTap: () {
                  Navigator.pop(ctx);
                  if (context.mounted) tap();
                },
              );
          return MessageActionSheet(
            excerpt: edit != null ? message.text : null,
            actions: [
              if (onBranch != null)
                item(Icons.call_split_rounded, context.tr('从这里分支'), onBranch!),
              if (edit != null)
                item(
                  Icons.edit_outlined,
                  edit.label(context),
                  () => edit.edit(message.text),
                ),
              if (canQuote)
                item(Icons.format_quote_rounded, context.tr('引用'), quote),
              item(Icons.copy_rounded, context.tr('复制全文'), copy),
            ],
          );
        },
      );
    }

    Widget actionKey(String label, IconData icon, VoidCallback tap, Key key) =>
        Tooltip(
          message: label,
          child: SizedBox.square(
            key: key,
            dimension: 44,
            child: Material(
              type: MaterialType.transparency,
              child: InkResponse(
                onTap: tap,
                radius: 16,
                child: Center(
                  child: SizedBox.square(
                    dimension: 32,
                    child: Icon(
                      icon,
                      size: 15,
                      color: foregroundColor.withValues(alpha: .62),
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
    return GestureDetector(
      onLongPress: hasMore ? more : null,
      behavior: HitTestBehavior.deferToChild,
      child: Align(
        alignment: isUser ? Alignment.centerRight : Alignment.centerLeft,
        child: ConstrainedBox(
          constraints: BoxConstraints(maxWidth: contentMaxWidth),
          child: Container(
            key: isUser ? const ValueKey('user-message-frame') : null,
            // 助手消息铺满可用宽度，让正文与底部操作共用右边缘。
            width: isUser ? null : double.infinity,
            margin: EdgeInsets.only(
              top: isUser ? 10 : 8,
              bottom: isUser ? 10 : 12,
              left: isUser ? 36 : 0,
              right: isUser ? 0 : 8,
            ),
            padding: EdgeInsets.symmetric(
              horizontal: isUser ? 12 : 0,
              vertical: isUser ? 10 : 2,
            ),
            decoration: isUser
                ? BoxDecoration(
                    // 使用语义实色替代低透明度叠加，确保浅色暖调与深色主题下对比度都稳定。
                    color:
                        tokens.userBubble ??
                        (Theme.of(context).brightness == Brightness.dark
                            ? tokens.surfaceSoft
                            : tokens.primarySoft),
                    borderRadius: BorderRadius.circular(12),
                  )
                : null,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (message.quote != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: MessageQuoteBubbleBlock(
                      quote: message.quote!,
                      onSolidBubble: isUser,
                      onTap: () {
                        final scope = MessageQuoteScope.of(context);
                        scope?.onJumpToQuote(message.quote!);
                      },
                    ),
                  ),
                // 只有助手正文启用 Markdown，避免用户输入和系统卡片被错误解析。
                if (message.isAssistant)
                  AssistantMessageContent(
                    message: message,
                    foregroundColor: foregroundColor,
                    codeBackgroundColor: tokens.surfaceWell,
                    quoteAccentColor: colorScheme.tertiary,
                    gatewayConfig: gatewayConfig,
                    sessionId: sessionId,
                    namespaceId: namespaceId,
                    gatewayApi: gatewayApi,
                  )
                else if (isUser &&
                    message.text.trim().isNotEmpty &&
                    !message.isTextTruncated &&
                    MessageReeditScope.of(context) != null)
                  GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onLongPress: more,
                    child: Text(
                      message.text,
                      textScaler: AppTextScale.bodyOf(context),
                      style: TextStyle(color: foregroundColor, height: 1.44),
                    ),
                  )
                else
                  SelectableText(
                    message.text,
                    textScaler: AppTextScale.bodyOf(context),
                    style: TextStyle(color: foregroundColor, height: 1.44),
                  ),
                if (message.isAssistant && message.isTextTruncated) ...[
                  Text(
                    context.tr(
                      message.contentRef == null
                          ? '正文预览已截断，完整内容未保留'
                          : '正文较长，已显示预览',
                    ),
                  ),
                  if (message.contentRef != null)
                    SessionContentLink(
                      contentRef: message.contentRef!,
                      title: context.tr('完整回复'),
                      completeContentBuilder: message.isComplete
                          ? (text) => AssistantMessageContent(
                              message: message.copyWith(
                                text: text,
                                isTextTruncated: false,
                                contentBlocks: const [],
                              ),
                              foregroundColor: foregroundColor,
                              codeBackgroundColor: tokens.surfaceWell,
                              quoteAccentColor: colorScheme.tertiary,
                              gatewayConfig: gatewayConfig,
                              sessionId: sessionId,
                              namespaceId: namespaceId,
                              gatewayApi: gatewayApi,
                            )
                          : null,
                    ),
                ],
                if (message.isAssistant && message.memoryCitation != null) ...[
                  const SizedBox(height: 6),
                  _MemoryCitationView(citation: message.memoryCitation!),
                ],
                if (message.workspaceFileRefs.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  ...message.workspaceFileRefs.map(
                    (file) => Padding(
                      padding: const EdgeInsets.only(bottom: 6),
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 8,
                        ),
                        decoration: BoxDecoration(
                          color: tokens.surfaceSoft,
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Icon(
                              Icons.alternate_email_rounded,
                              color: foregroundColor.withValues(alpha: 0.82),
                              size: 16,
                            ),
                            const SizedBox(width: 7),
                            Expanded(
                              child: Text(
                                '${file.path} · ${file.readableSize}',
                                maxLines: 3,
                                softWrap: true,
                                style: TextStyle(
                                  color: foregroundColor.withValues(
                                    alpha: 0.86,
                                  ),
                                  fontSize: 12,
                                  fontWeight: FontWeight.w700,
                                  height: 1.25,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ],
                if (message.generatedImages.isNotEmpty ||
                    message.attachments.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  ChatImageGrid(
                    alignEnd: isUser,
                    sources: [
                      for (final image in message.generatedImages)
                        ChatImageSourceModel.fromGeneratedImage(
                          image: image,
                          namespaceId: namespaceId,
                          sessionId: sessionId ?? '',
                          config: gatewayConfig,
                        ),
                      for (final attachment in message.attachments)
                        if (attachment.isImage)
                          ChatImageSourceModel.fromSessionAttachment(
                            attachment: attachment,
                            config: gatewayConfig,
                            sessionId: sessionId,
                            namespaceId: namespaceId,
                          ),
                    ],
                  ),
                  ...message.attachments
                      .where((attachment) => !attachment.isImage)
                      .map(
                        (attachment) => Padding(
                          padding: const EdgeInsets.only(bottom: 6),
                          child: SessionAttachmentFileCard(
                            attachment: attachment,
                            gatewayApi: gatewayApi,
                            gatewayConfig: gatewayConfig,
                            sessionId: sessionId,
                            namespaceId: namespaceId,
                            foregroundColor: foregroundColor,
                          ),
                        ),
                      ),
                ],
                if (!isUser && message.returnedAttachments.isNotEmpty)
                  SessionReturnedAttachmentsCard(
                    attachments: message.returnedAttachments,
                    truncatedCount: message.returnedAttachmentsTruncatedCount,
                    onPreview:
                        gatewayConfig == null ||
                            sessionId?.trim().isNotEmpty != true
                        ? null
                        : (att) => downloadAndSaveBotGroupBinary(
                            context,
                            fileName: att.name,
                            download: (cancel, progress) =>
                                gatewayApi.downloadSessionFile(
                                  gatewayConfig!,
                                  sessionId: sessionId!,
                                  path: att.relativePath,
                                  cancellation: cancel,
                                  onProgress: progress,
                                ),
                          ),
                    onDownload:
                        gatewayConfig == null ||
                            sessionId?.trim().isNotEmpty != true
                        ? null
                        : (att) => downloadAndSaveBotGroupBinary(
                            context,
                            fileName: att.name,
                            download: (cancel, progress) =>
                                gatewayApi.downloadSessionFile(
                                  gatewayConfig!,
                                  sessionId: sessionId!,
                                  path: att.relativePath,
                                  cancellation: cancel,
                                  onProgress: progress,
                                ),
                          ),
                  ),
                const SizedBox(height: 6),
                Row(
                  children: [
                    Expanded(
                      child: Row(
                        spacing: 8,
                        children: [
                          Flexible(
                            child: Text(
                              footerLabel,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                color: foregroundColor.withValues(alpha: .56),
                                fontSize: 12,
                              ),
                            ),
                          ),
                          if (activeTurnSpeed != null)
                            Flexible(
                              flex: 2,
                              child: _TurnSpeedMeta(
                                speed: activeTurnSpeed,
                                color: foregroundColor.withValues(alpha: .68),
                              ),
                            ),
                        ],
                      ),
                    ),
                    if (canQuote) ...[
                      actionKey(
                        context.tr('引用这条消息'),
                        Icons.format_quote_rounded,
                        quote,
                        ValueKey('chat-message-quote-btn-${message.id}'),
                      ),
                      const SizedBox(width: 4),
                    ],
                    actionKey(
                      context.tr('复制这条消息'),
                      Icons.copy_rounded,
                      copy,
                      const ValueKey('chat-message-copy-button-hit-area'),
                    ),
                    if (hasMore) ...[
                      const SizedBox(width: 4),
                      actionKey(
                        context.tr(onBranch != null ? '消息操作' : '用户消息操作'),
                        Icons.more_horiz_rounded,
                        more,
                        ValueKey(
                          onBranch != null
                              ? 'chat-message-branch-menu-${message.id}'
                              : 'chat-message-edit-menu-${message.id}',
                        ),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
