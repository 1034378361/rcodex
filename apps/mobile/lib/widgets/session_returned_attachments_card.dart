import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/session_returned_attachment.dart';

import '../l10n/app_text.dart';
import '../theme/app_theme_tokens.dart';
import '../utils/app_haptics.dart';

/// 普通会话与智能体单聊结构化「返回附件」卡片（PATROL-80）：
/// - 无附件零占位；
/// - 单轮 <= 3 个展平，> 3 个（或含 truncatedCount）默认折叠为「本轮产出 N 个文件」聚合芯片；
/// - 预览与下载由调用方注入 Mobile GatewayApi（E2EE + Resolver）鉴权回调，严禁裸 HTTP 直连。
class SessionReturnedAttachmentsCard extends StatefulWidget {
  const SessionReturnedAttachmentsCard({
    super.key,
    required this.attachments,
    this.truncatedCount = 0,
    this.onPreview,
    this.onDownload,
  });

  final List<SessionReturnedAttachment> attachments;
  final int truncatedCount;
  final ValueChanged<SessionReturnedAttachment>? onPreview;
  final ValueChanged<SessionReturnedAttachment>? onDownload;

  @override
  State<SessionReturnedAttachmentsCard> createState() =>
      _SessionReturnedAttachmentsCardState();
}

class _SessionReturnedAttachmentsCardState
    extends State<SessionReturnedAttachmentsCard> {
  late bool _expanded;

  bool get _shouldCollapse =>
      widget.attachments.length >
          SessionReturnedAttachment.inlineDisplayThreshold ||
      widget.truncatedCount > 0;

  @override
  void initState() {
    super.initState();
    _expanded = !_shouldCollapse;
  }

  @override
  void didUpdateWidget(covariant SessionReturnedAttachmentsCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    final oldShouldCollapse =
        oldWidget.attachments.length >
            SessionReturnedAttachment.inlineDisplayThreshold ||
        oldWidget.truncatedCount > 0;
    if (oldShouldCollapse != _shouldCollapse) {
      _expanded = !_shouldCollapse;
    }
  }

  IconData _iconForKind(String kind) {
    return switch (kind) {
      'image' => Icons.image_outlined,
      'spreadsheet' => Icons.table_chart_outlined,
      'presentation' => Icons.slideshow_outlined,
      'code' => Icons.code_rounded,
      'archive' => Icons.folder_zip_outlined,
      'document' => Icons.description_outlined,
      _ => Icons.insert_drive_file_outlined,
    };
  }

  @override
  Widget build(BuildContext context) {
    if (widget.attachments.isEmpty) return const SizedBox.shrink();
    final tokens = context.appThemeTokens;
    final totalCount =
        widget.attachments.length +
        (widget.truncatedCount > 0 ? widget.truncatedCount : 0);
    final chipLabel = AppText.isCurrentEnglish
        ? '$totalCount files created'
        : '本轮产出 $totalCount 个文件';

    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (_shouldCollapse)
            Padding(
              padding: EdgeInsets.only(bottom: _expanded ? 6 : 0),
              child: Material(
                color: tokens.surfaceSoft,
                borderRadius: BorderRadius.circular(999),
                clipBehavior: Clip.antiAlias,
                child: InkWell(
                  key: const ValueKey('returned-attachments-collapse-chip'),
                  onTap: () {
                    AppHaptics.tick();
                    setState(() => _expanded = !_expanded);
                  },
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 8,
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.folder_outlined,
                          size: 15,
                          color: tokens.primary,
                        ),
                        const SizedBox(width: 6),
                        Text(
                          chipLabel,
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w600,
                            color: tokens.textPrimary,
                          ),
                        ),
                        const SizedBox(width: 4),
                        Icon(
                          _expanded
                              ? Icons.expand_less_rounded
                              : Icons.expand_more_rounded,
                          size: 16,
                          color: tokens.textMuted,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          if (_expanded)
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (var i = 0; i < widget.attachments.length; i++)
                  Padding(
                    padding: EdgeInsets.only(
                      bottom: i == widget.attachments.length - 1 ? 0 : 6,
                    ),
                    child: _ReturnedAttachmentTile(
                      attachment: widget.attachments[i],
                      icon: _iconForKind(widget.attachments[i].kind),
                      onPreview: widget.onPreview,
                      onDownload: widget.onDownload,
                    ),
                  ),
              ],
            ),
        ],
      ),
    );
  }
}

class _ReturnedAttachmentTile extends StatelessWidget {
  const _ReturnedAttachmentTile({
    required this.attachment,
    required this.icon,
    this.onPreview,
    this.onDownload,
  });

  final SessionReturnedAttachment attachment;
  final IconData icon;
  final ValueChanged<SessionReturnedAttachment>? onPreview;
  final ValueChanged<SessionReturnedAttachment>? onDownload;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final canPreview = attachment.previewable && onPreview != null;
    final tapAction = canPreview
        ? () => onPreview!(attachment)
        : (onDownload != null ? () => onDownload!(attachment) : null);

    return Material(
      key: ValueKey('returned-attachment-tile-${attachment.id}'),
      color: tokens.surfaceSoft,
      borderRadius: BorderRadius.circular(12),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: tapAction == null
            ? null
            : () {
                AppHaptics.tick();
                tapAction();
              },
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 8, 6, 8),
          child: Row(
            children: [
              Icon(icon, size: 18, color: tokens.primary),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      attachment.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w500,
                        color: tokens.textPrimary,
                      ),
                    ),
                    const SizedBox(height: 1),
                    Text(
                      SessionReturnedAttachment.formatSize(
                        attachment.sizeBytes,
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 11.5,
                        color: tokens.textMuted,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ],
                ),
              ),
              if (onDownload != null)
                IconButton(
                  key: ValueKey('returned-attachment-download-${attachment.id}'),
                  tooltip: context.tr('下载'),
                  constraints: const BoxConstraints(
                    minWidth: 44,
                    minHeight: 44,
                  ),
                  iconSize: 18,
                  color: tokens.textMuted,
                  onPressed: () {
                    AppHaptics.tick();
                    onDownload!(attachment);
                  },
                  icon: const Icon(Icons.download_rounded),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
