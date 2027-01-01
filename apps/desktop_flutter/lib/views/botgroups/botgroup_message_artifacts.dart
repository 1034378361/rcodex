part of 'botgroup_feed.dart';

extension _MessageArtifacts on _BotGroupMessageRowState {
  List<Widget> _buildEmbeddedArtifacts(BotGroupMessageModel msg) {
    final links = DesktopMarkdownPolicy.extractMarkdownLinks(msg.content);
    if (links.fileLinks.isEmpty && links.htmlLinks.isEmpty) {
      return const [];
    }
    final isLocal = isDesktopLocalEndpoint(widget.endpoint);
    final candidateRoots = <String?>[
      if (widget.group.workspacePath?.trim().isNotEmpty == true)
        widget.group.workspacePath,
    ];
    return [
      if (links.htmlLinks.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final link in links.htmlLinks)
                DesktopHtmlArtifactCard(
                  fileName: link.label,
                  pathLabel: link.href,
                  onPreview: () => widget.onOpenFileLink(link.href, link.label),
                  onSecondaryTapDown: (details) {
                    final entity = isLocal
                        ? resolveDesktopLocalEntity(
                            link.href,
                            candidateRoots: candidateRoots,
                          )
                        : null;
                    unawaited(
                      showDesktopLocalFileContextMenu(
                        context,
                        details.globalPosition,
                        filePath: entity?.resolvedPath ?? link.href,
                        isDirectory:
                            entity?.kind == DesktopLocalEntityKind.directory,
                        isHtml: true,
                        allowLocalSystemActions: isLocal && entity != null,
                        onPreview: () =>
                            widget.onOpenFileLink(link.href, link.label),
                      ),
                    );
                  },
                ),
            ],
          ),
        ),
      if (links.fileLinks.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final link in links.fileLinks)
                DesktopFileArtifactCard(
                  fileName: link.label,
                  displayPath: link.href,
                  onPreview: () => widget.onOpenFileLink(link.href, link.label),
                  onSecondaryTapDown: (details) {
                    final entity = isLocal
                        ? resolveDesktopLocalEntity(
                            link.href,
                            candidateRoots: candidateRoots,
                          )
                        : null;
                    unawaited(
                      showDesktopLocalFileContextMenu(
                        context,
                        details.globalPosition,
                        filePath: entity?.resolvedPath ?? link.href,
                        isDirectory:
                            entity?.kind == DesktopLocalEntityKind.directory,
                        allowLocalSystemActions: isLocal && entity != null,
                        onPreview: () =>
                            widget.onOpenFileLink(link.href, link.label),
                      ),
                    );
                  },
                ),
            ],
          ),
        ),
    ];
  }

  Widget _buildAttachments(
    List<SessionAttachmentModel> attachments, {
    required bool alignEnd,
  }) {
    final isLocal = isDesktopLocalEndpoint(widget.endpoint);
    final candidateRoots = <String?>[
      if (widget.group.workspacePath?.trim().isNotEmpty == true)
        widget.group.workspacePath,
    ];
    final items = [
      for (final a in attachments)
        DesktopAttachmentItem(
          id: a.id,
          name: a.originalName,
          sizeBytes: a.size,
          isImage: a.isImage,
          imageUrl: GatewayEndpoint.buildHttpUri(
            widget.endpoint,
            '/botgroups/${Uri.encodeComponent(widget.group.id)}/attachments/${Uri.encodeComponent(a.id)}',
          ).toString(),
          imageHeaders: widget.imageHeaders,
          onDownload: (!isLocal && widget.onDownloadAttachment != null)
              ? () => widget.onDownloadAttachment!(a)
              : null,
          onPreviewFile: DesktopMarkdownPolicy.isHtmlFileName(a.originalName)
              ? () => widget.onOpenHtmlAttachment?.call(a)
              : null,
          onSecondaryTapDown: (details) {
            final entity = isLocal
                ? resolveDesktopLocalEntity(
                    a.absolutePath.trim().isNotEmpty
                        ? a.absolutePath
                        : a.relativePath,
                    candidateRoots: candidateRoots,
                  )
                : null;
            final isHtml = DesktopMarkdownPolicy.isHtmlFileName(a.originalName);
            unawaited(
              showDesktopLocalFileContextMenu(
                context,
                details.globalPosition,
                filePath:
                    entity?.resolvedPath ??
                    (a.absolutePath.trim().isNotEmpty
                        ? a.absolutePath
                        : (a.relativePath.isNotEmpty
                              ? a.relativePath
                              : a.originalName)),
                isDirectory: entity?.kind == DesktopLocalEntityKind.directory,
                isHtml: isHtml,
                allowLocalSystemActions: isLocal && entity != null,
                onPreview: isHtml
                    ? () => widget.onOpenHtmlAttachment?.call(a)
                    : null,
              ),
            );
          },
        ),
    ];
    return DesktopMessageAttachments(attachments: items, alignEnd: alignEnd);
  }

  Widget _buildDeliveryBadges(
    RcodexDesktopTokens tokens,
    BotGroupMessageModel msg,
  ) {
    final memberNameById = {
      for (final m in widget.group.members) m.botId: m.displayName,
    };
    final badges = <Widget>[];
    for (final id in msg.steeredBotIds) {
      badges.add(
        DesktopBadge(
          '已中途追加给 @${memberNameById[id] ?? id}',
          tone: DesktopTone.info,
        ),
      );
    }
    for (final id in msg.busyDeferredBotIds.toSet().difference(
      msg.steerFallbackBotIds.toSet(),
    )) {
      badges.add(DesktopBadge('已为 @${memberNameById[id] ?? id} 排队'));
    }
    for (final id in msg.steerFallbackBotIds) {
      badges.add(
        DesktopBadge(
          '未能中途接入，已自动为 @${memberNameById[id] ?? id} 排队',
          tone: DesktopTone.warning,
        ),
      );
    }
    if (badges.isEmpty) return const SizedBox.shrink();
    final shown = badges.take(2).toList();
    final extra = badges.length - shown.length;
    return Padding(
      padding: const EdgeInsets.only(top: 5),
      child: Wrap(
        alignment: WrapAlignment.end,
        spacing: 4,
        runSpacing: 4,
        children: [...shown, if (extra > 0) DesktopBadge('+$extra')],
      ),
    );
  }

  Widget _buildStageEvent(
    RcodexDesktopTokens tokens,
    BotGroupMessageModel msg,
  ) {
    final firstLine = msg.content.split('\n').first.trim();
    final senderMember = _findSenderMember(msg);
    final dividerColor = tokens.border.withValues(alpha: 0.45);
    return Opacity(
      opacity: widget.processExpanded ? 1.0 : 0.75,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 2),
        child: Row(
          children: [
            Expanded(child: Divider(color: dividerColor)),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 10),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (msg.senderType == 'bot') ...[
                    DesktopBotAvatar(
                      seed: msg.senderBotId ?? msg.senderName,
                      avatar: toDesktopAvatarConfig(
                        senderMember?.avatar ?? msg.senderAvatar,
                        widget.endpoint,
                      ),
                      size: DesktopAvatarSize.xs,
                      preferStatic: true,
                      imageHeaders: widget.imageHeaders,
                    ),
                    const SizedBox(width: 6),
                  ],
                  Flexible(
                    child: Text(
                      '${msg.senderName} · $firstLine',
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: DesktopType.caption.copyWith(
                        fontSize: 11,
                        color: tokens.textMuted,
                      ),
                    ),
                  ),
                ],
              ),
            ),
            Expanded(child: Divider(color: dividerColor)),
          ],
        ),
      ),
    );
  }
}
