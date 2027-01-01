part of 'botgroup_feed.dart';

class _BotGroupMessageRow extends StatefulWidget {
  const _BotGroupMessageRow({
    super.key,
    required this.message,
    this.gitCapsule,
    required this.group,
    required this.allMessages,
    required this.liveActivities,
    required this.endpoint,
    required this.imageHeaders,
    required this.mentionTargets,
    required this.processExpanded,
    required this.spotlighted,
    required this.lastUserSeq,
    this.matchedAskReply,
    required this.onJumpToSeq,
    required this.onOpenSessionsForBot,
    required this.onSendDecision,
    this.onDecision,
    this.onDismissAsk,
    this.onMention,
    required this.onPrefillInput,
    required this.onRemember,
    required this.onOpenFileLink,
    required this.onOpenHtmlPreview,
    this.onOpenHtmlAttachment,
    this.onDownloadAttachment,
    this.onOpenLiveBot,
    this.onQuoteMessage,
    this.onReeditMessage,
    this.onTransferMessage,
    this.onViewGitDiff,
    this.onOpenGitFile,
  });

  final BotGroupMessageModel message;
  final Widget? gitCapsule;
  final BotGroupModel group;
  final List<BotGroupMessageModel> allMessages;
  final List<BotGroupLiveActivityModel> liveActivities;
  final AuthConfig endpoint;
  final Map<String, String>? imageHeaders;
  final List<DesktopMentionTarget> mentionTargets;
  final bool processExpanded;
  final bool spotlighted;
  final int lastUserSeq;
  final String? matchedAskReply;
  final ValueChanged<int> onJumpToSeq;
  final ValueChanged<String?> onOpenSessionsForBot;
  final Future<bool> Function(String text) onSendDecision;
  final Future<bool> Function(BotGroupMessageModel, String)? onDecision;
  final Future<void> Function(BotGroupMessageModel)? onDismissAsk;
  final ValueChanged<BotGroupMemberModel>? onMention;
  final ValueChanged<String> onPrefillInput;
  final VoidCallback onRemember;
  final void Function(String href, String label) onOpenFileLink;
  final void Function(String url, String title) onOpenHtmlPreview;
  final ValueChanged<SessionAttachmentModel>? onOpenHtmlAttachment;
  final Future<void> Function(SessionAttachmentModel attachment)?
  onDownloadAttachment;
  final ValueChanged<String>? onOpenLiveBot;
  final ValueChanged<BotGroupMessageModel>? onQuoteMessage;
  final ValueChanged<BotGroupMessageModel>? onReeditMessage;
  final ValueChanged<BotGroupMessageModel>? onTransferMessage;
  final VoidCallback? onViewGitDiff;
  final ValueChanged<String>? onOpenGitFile;

  @override
  State<_BotGroupMessageRow> createState() => _BotGroupMessageRowState();
}

class _BotGroupMessageRowState extends State<_BotGroupMessageRow> {
  bool _hovering = false;

  bool _copied = false;
  final _selection = ValueNotifier<String?>(null);
  Timer? _copyReset;

  @override
  void didUpdateWidget(_BotGroupMessageRow oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.message.content != widget.message.content) {
      _selection.value = null;
      _copyReset?.cancel();
      _copied = false;
    }
  }

  @override
  void dispose() {
    _copyReset?.cancel();
    _selection.dispose();
    super.dispose();
  }

  Future<void> _copyText(String text) async {
    try {
      await Clipboard.setData(ClipboardData(text: text));
    } on PlatformException {
      if (mounted) desktopToast(context, '复制失败，请重试');
      return;
    }
    if (!mounted) return;
    _copyReset?.cancel();
    setState(() => _copied = true);
    _copyReset = Timer(const Duration(seconds: 2), () {
      if (mounted) setState(() => _copied = false);
    });
  }

  Widget _actions(BotGroupMessageModel msg) {
    Widget action(String label, DesktopGlyph icon, VoidCallback invoke) =>
        IconButton(
          tooltip: label,
          style: IconButton.styleFrom(
            fixedSize: const Size.square(28),
            minimumSize: Size.zero,
            tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(DesktopRadius.sm),
            ),
          ),
          padding: EdgeInsets.zero,
          onPressed: invoke,
          icon: DesktopIcon(icon, size: 14),
        );
    return Opacity(
      opacity: _hovering ? 1 : .85,
      child: Wrap(
        children: [
          if (widget.onQuoteMessage != null)
            action('引用', DesktopGlyph.undo2, () => widget.onQuoteMessage!(msg)),
          if (msg.content.isNotEmpty)
            ValueListenableBuilder<String?>(
              valueListenable: _selection,
              builder: (_, value, _) {
                final selected = value != null && value.isNotEmpty;
                return action(
                  _copied
                      ? '已复制'
                      : selected
                      ? '复制选中'
                      : '复制全文',
                  _copied ? DesktopGlyph.check : DesktopGlyph.copy,
                  () => _copyText(selected ? value : msg.content),
                );
              },
            ),
          if (msg.senderType == 'user' && widget.onReeditMessage != null)
            action(
              '编辑重发',
              DesktopGlyph.pencil,
              () => widget.onReeditMessage!(msg),
            ),
          action('记住此结论', DesktopGlyph.bookmarkPlus, widget.onRemember),
          if (widget.onTransferMessage != null)
            action(
              '转交群',
              DesktopGlyph.arrowRight,
              () => widget.onTransferMessage!(msg),
            ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final msg = widget.message;

    Widget content;
    if (msg.kind == 'stage_event') {
      content = _buildStageEvent(tokens, msg);
    } else if (msg.senderType == 'user') {
      content = MouseRegion(
        onEnter: (_) => setState(() => _hovering = true),
        onExit: (_) => setState(() => _hovering = false),
        child: _buildUserRow(context, tokens, msg),
      );
    } else {
      content = _buildBotRow(context, tokens, msg);
    }

    if (!widget.spotlighted) return content;

    return AnimatedContainer(
      duration: DesktopMotion.resolve(context, DesktopMotion.standard),
      padding: const EdgeInsets.all(6),
      decoration: BoxDecoration(
        color: tokens.primary.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: tokens.primary.withValues(alpha: 0.45)),
      ),
      child: content,
    );
  }

  BotGroupMemberModel? _findSenderMember(BotGroupMessageModel msg) {
    final botId = msg.senderBotId;
    if (botId == null || botId.isEmpty) return null;
    for (final m in widget.group.members) {
      if (m.botId == botId) return m;
    }
    return null;
  }

  Widget _buildUserRow(
    BuildContext context,
    RcodexDesktopTokens tokens,
    BotGroupMessageModel msg,
  ) {
    final created = DateTime.tryParse(msg.createdAt ?? '')?.toLocal();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  DesktopMessageKit(
                    user: true,
                    sender: msg.senderName,
                    time: created == null
                        ? null
                        : formatMessageClockTime(created),
                    badges: [
                      if (msg.dispatchedFrom case final origin?)
                        DesktopBadge('来自单聊 · ${origin.sourceBotName}'),
                    ],
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (msg.quote != null)
                          MessageQuoteBubbleBlock(
                            quote: msg.quote!,
                            variant: MessageQuoteBubbleVariant.userBubble,
                            onTap: msg.quote!.seq != null && msg.quote!.seq! > 0
                                ? () => widget.onJumpToSeq(msg.quote!.seq!)
                                : null,
                          ),
                        SelectionArea(
                          onSelectionChanged: (value) =>
                              _selection.value = value?.plainText,
                          child: DesktopMentionRichText(
                            text: msg.content,
                            members: widget.mentionTargets,
                            imageHeaders: widget.imageHeaders,
                            style: DesktopType.body.copyWith(fontSize: 13.5),
                          ),
                        ),
                        if (msg.attachments.isNotEmpty)
                          _buildAttachments(msg.attachments, alignEnd: true),
                        _buildDeliveryBadges(tokens, msg),
                      ],
                    ),
                  ),
                  _actions(msg),
                ],
              ),
            ),
            const SizedBox(width: 10),
            ValueListenableBuilder<int>(
              valueListenable: DesktopAccountProfileCache.revision,
              builder: (context, _, _) {
                final cached = DesktopAccountProfileCache.peek(widget.endpoint);
                return DesktopAccountAvatar(
                  imageUrl: cached?.imageUrl,
                  presetAvatar: cached?.presetAvatar,
                  presetSeed: cached?.presetSeed ?? msg.senderName,
                  size: DesktopAvatarSize.md,
                  imageHeaders: cached?.imageHeaders ?? widget.imageHeaders,
                );
              },
            ),
          ],
        ),
        BotGroupDelegationCards(
          message: msg,
          members: widget.group.members,
          allMessages: widget.allMessages,
          liveActivities: widget.liveActivities,
          endpoint: widget.endpoint,
          processExpanded: widget.processExpanded,
          onJumpToSeq: widget.onJumpToSeq,
          onOpenLiveBot: widget.onOpenLiveBot,
        ),
      ],
    );
  }

  Widget _buildBotRow(
    BuildContext context,
    RcodexDesktopTokens tokens,
    BotGroupMessageModel msg,
  ) {
    final isProgress = msg.kind == 'bot_progress';
    final created = DateTime.tryParse(msg.createdAt ?? '')?.toLocal();
    final senderMember = _findSenderMember(msg);
    final isRoleLead = msg.senderIsLead || senderMember?.isLead == true;
    final model = msg.senderModel?.trim().isNotEmpty == true
        ? msg.senderModel!.trim()
        : senderMember?.model?.trim() ?? '';
    final modelLabel = model.isNotEmpty
        ? model
        : senderMember?.provider?.trim() ?? '';

    final effort = msg.senderReasoningEffort ?? senderMember?.reasoningEffort;
    final usage = msg.usage;
    final avatar = _MentionAvatar(
      name: msg.senderName,
      onTap: senderMember == null || widget.onMention == null
          ? null
          : () => widget.onMention!(senderMember),
      child: DesktopBotAvatar(
        seed: msg.senderBotId ?? msg.senderName,
        avatar: toDesktopAvatarConfig(
          senderMember?.avatar ?? msg.senderAvatar,
          widget.endpoint,
        ),
        size: DesktopAvatarSize.md,
        preferStatic: true,
        imageHeaders: widget.imageHeaders,
      ),
    );
    return MouseRegion(
      onEnter: (_) => setState(() => _hovering = true),
      onExit: (_) => setState(() => _hovering = false),
      child: Stack(
        children: [
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: EdgeInsets.only(left: 42, top: msg.askUser ? 5 : 0),
                child: DesktopMessageKit(
                  sender: msg.senderName,
                  badges: [
                    if (isRoleLead) const DesktopBadge('负责人'),
                    if (isProgress)
                      const DesktopBadge('过程进展', tone: DesktopTone.info),
                  ],
                  modelOpacity: widget.processExpanded || _hovering ? 1 : .75,
                  modelIcon: modelLabel.isEmpty
                      ? null
                      : DesktopModelBrandIcon(
                          modelId: model,
                          provider: senderMember?.provider,
                          size: 12,
                        ),
                  model: [
                    modelLabel,
                    ?effort,
                  ].where((e) => e.isNotEmpty).join(' · '),
                  metrics: usage == null
                      ? null
                      : '${formatCompactTokens(usage.totalTokens)} tok${usage.tokensPerSecond == null ? '' : ' · ${usage.tokensPerSecond!.toStringAsFixed(1)} tok/s'}',
                  metricsHint: usage == null
                      ? null
                      : '输入 ${usage.inputTokens} · 输出 ${usage.outputTokens}${usage.cachedInputTokens == null ? '' : ' · 缓存 ${usage.cachedInputTokens}'}',
                  time: created == null
                      ? null
                      : formatMessageClockTime(created),
                  trailing: !isProgress
                      ? null
                      : InkWell(
                          onTap: () =>
                              widget.onOpenSessionsForBot(msg.senderBotId),
                          child: Text(
                            '查看会话',
                            style: DesktopType.caption.copyWith(
                              fontSize: 11,
                              color: tokens.primary,
                            ),
                          ),
                        ),
                  child: const SizedBox.shrink(),
                ),
              ),
              // 拍板消息的头像悬在标题左侧，正文与卡片共用输入舱阅读轴。
              Padding(
                padding: EdgeInsets.only(left: msg.askUser ? 0 : 42),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (!isProgress && msg.plan != null)
                      BotGroupPlan(key: ValueKey(msg.id), plan: msg.plan!),
                    if (msg.content.trim().isNotEmpty &&
                        (!msg.askUser ||
                            msg.content.trim() != msg.askUserQuestion?.trim()))
                      Padding(
                        padding: EdgeInsets.only(top: msg.askUser ? 10 : 0),
                        child: SizedBox(
                          width: double.infinity,
                          child: DesktopRichMarkdown(
                            content: msg.content,
                            onSelectedText: (text) => _selection.value = text,
                            imageResolver: (uri) {
                              final image = groupGeneratedImage(
                                widget.endpoint,
                                widget.group.id,
                                msg.imageSessionId,
                                uri.toString(),
                              );
                              if (image == null) return null;
                              return NetworkImage(
                                image.uri.toString(),
                                headers: widget.imageHeaders,
                              );
                            },
                            mentionMembers: widget.mentionTargets,
                            onOpenFileLink: widget.onOpenFileLink,
                            onOpenExternalLink: (url) {
                              final lower = url.toLowerCase();
                              if (lower.endsWith('.html') ||
                                  lower.endsWith('.htm')) {
                                widget.onOpenHtmlPreview(url, 'HTML 交付预览');
                              } else {
                                unawaited(launchUrl(Uri.parse(url)));
                              }
                            },
                          ),
                        ),
                      ),
                    if (msg.askUser)
                      BotGroupAskUserCard(
                        message: msg,
                        archived: msg.askUserStatus == null
                            ? msg.seq < widget.lastUserSeq
                            : msg.askUserStatus !=
                                  BotGroupAskUserStatus.pending,
                        onDismiss: widget.onDismissAsk == null
                            ? null
                            : () => widget.onDismissAsk!(msg),
                        matchedReply:
                            msg.askResolvedReply ?? widget.matchedAskReply,
                        onSendDecision: (text) =>
                            widget.onDecision?.call(msg, text) ??
                            widget.onSendDecision(text),
                        onPrefillInput: widget.onPrefillInput,
                      ),
                    if (msg.attachments.isNotEmpty)
                      _buildAttachments(msg.attachments, alignEnd: false),
                    ..._buildEmbeddedArtifacts(msg),
                    if (widget.gitCapsule != null)
                      widget.gitCapsule!
                    else if (msg.gitChanges != null)
                      BotGroupTurnGitChangesCapsule(
                        changes: msg.gitChanges!,
                        hasWorkspace:
                            widget.group.workspacePath?.trim().isNotEmpty ==
                            true,
                        onViewDiff: widget.onViewGitDiff,
                        onOpenFile: widget.onOpenGitFile,
                      ),
                    BotGroupDelegationCards(
                      message: msg,
                      members: widget.group.members,
                      allMessages: widget.allMessages,
                      liveActivities: widget.liveActivities,
                      endpoint: widget.endpoint,
                      processExpanded: widget.processExpanded,
                      onJumpToSeq: widget.onJumpToSeq,
                      onOpenLiveBot: widget.onOpenLiveBot,
                    ),
                    if (msg.memoryTrace != null &&
                        msg.memoryTrace!.recalledEntries.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 6),
                        child: DesktopBadge(
                          '已参考 ${msg.memoryTrace!.recalledEntries.length} 条记忆',
                        ),
                      ),
                    if (msg.memoryCapture != null &&
                        msg.memoryCapture!.capturedEntries.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 6),
                        child: DesktopBadge(
                          '本轮沉淀 ${msg.memoryCapture!.capturedEntries.length} 条记忆',
                          tone: DesktopTone.success,
                        ),
                      ),
                    _actions(msg),
                  ],
                ),
              ),
            ],
          ),
          Positioned(left: 0, top: 0, child: avatar),
        ],
      ),
    );
  }
}
