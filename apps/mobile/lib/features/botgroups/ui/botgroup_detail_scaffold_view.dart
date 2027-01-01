part of '../../../screens/botgroup_detail_screen.dart';

extension _BotGroupDetailScaffoldView on _BotGroupDetailPresentation {
  void _openSide({String? bot, BotGroupMessageModel? msg}) {
    final chat = detailChat;
    final members = {
      for (final m in chat.group.members)
        if (m.available) m.botId: m.displayName,
    };
    final busy = {for (final a in liveActivities) a.botId};
    final order = [
      ...busy,
      ...chat.messages.reversed
          .map((m) => m.senderBotId)
          .whereType<String>()
          .take(1),
      ...chat.group.members.where((m) => m.isLead).map((m) => m.botId),
      ...members.keys,
    ];
    unawaited(
      sideHub.open(
        context,
        MobileTransport(widget.config, widget.gatewayApi),
        {'scopeType': 'botgroup', 'scopeId': chat.group.id},
        {
          for (final id in order)
            if (members.containsKey(id)) id: members[id]!,
        },
        (text) {
          if (!chat.isCurrent()) return;
          final value = _composerController.text;
          _composerController.restore(value.isEmpty ? text : '$value\n$text');
        },
        avatars: {for (final m in chat.group.members) m.botId: m.avatar},
        roles: {
          for (final m in chat.group.members)
            m.botId: m.isLead ? context.tr("负责人") : m.handle,
        },
        bot: bot,
        seq: msg?.seq,
        excerpt: msg?.content ?? '',
        busy: busy,
      ),
    );
  }

  Widget build(BuildContext context) {
    return ReceiptScope(notifier: receipts, child: _buildScaffold(context));
  }

  Widget _buildScaffold(BuildContext context) {
    final tokens = context.appThemeTokens;
    final filesTarget = detailChat.group.id;
    final filesConfig = widget.config;
    // 悬浮顶栏启用 extendBodyBehindAppBar 后，首屏顶部/空态需避让状态栏与胶囊工具栏高度。
    final topBarInset =
        MediaQuery.paddingOf(context).top + AppFloatingStyle.toolbarHeight + 8;
    final showDiversityHint =
        detailChat.group.diversityHint?.trim().isNotEmpty == true;
    final hasTopBanners = showDiversityHint;

    return TaskBotAvatarScope(
      config: widget.config,
      child: Stack(
        fit: StackFit.expand,
        children: [
          // 复用会话与智能体同款氛围背景，键盘弹起时背景尺寸稳定零重绘。
          const AppAmbientBackground(),
          Scaffold(
            extendBodyBehindAppBar: true,
            backgroundColor: Colors.transparent,
            appBar: BotGroupDetailAppBar(
              sideButton: SideButton(sideHub, () => _openSide()),
              group: detailChat.group,
              ready: todos.change?.ready ?? 0,
              interrupted: (todos.change?.interrupted ?? 0) > 0,
              onOpenTodos: () => unawaited(
                showGroupTodos(context, todos, locate, _openEditGroup),
              ),
              titleAccessory: widget.titleAccessory,
              onOpenSessionList: widget.onOpenSessionList,
              onScrollToTop: _scrollToTop,
              onSwitch: widget.groups.length > 1 && widget.onSwitchGroup != null
                  ? () => switchGroup(
                      context,
                      widget.groups,
                      filesTarget,
                      _scrollToTop,
                      widget.onSwitchGroup!,
                    )
                  : null,
              onBoard: () async {
                final chat = detailChat;
                final jump = await openBoard(
                  context,
                  MobileTransport(widget.config, widget.gatewayApi),
                  group: filesTarget,
                );
                if (jump == null || !chat.isCurrent()) return;
                if (jump.group == filesTarget) {
                  await _jumpToMessageSeq(jump.target, boardRoot: jump.root);
                } else if (widget.onBoardJump != null) {
                  widget.onBoardJump!(jump);
                } else if (context.mounted) {
                  AppToast.show(context, context.tr('请从协作群目录打开全局看板'));
                }
              },
              onOpenMembers: () => unawaited(
                showBotGroupMembersSheet(
                  context,
                  config: widget.config,
                  group: detailChat.group,
                  onSide: (id) => _openSide(bot: id),
                  onMentionMember: _insertMemberMention,
                ),
              ),
              onOpenFiles: () => unawaited(
                AppRouter.openBotGroupFiles(
                  context,
                  (_) => BotGroupFilesScreen(
                    onQuote: (reference) {
                      if (!context.mounted ||
                          filesTarget != detailChat.group.id ||
                          filesConfig != widget.config) {
                        return;
                      }
                      final draft = _composerController.text;
                      _composerController.restore(
                        '${draft.isEmpty ? "" : "$draft\n"}$reference ',
                      );
                      _composerFocusNode.requestFocus();
                      AppToast.show(context, context.tr('已引用到群聊'));
                    },
                    config: widget.config,
                    group: detailChat.group,
                    namespaceId: widget.namespaceId,
                    gatewayApi: widget.gatewayApi,
                  ),
                ),
              ),
              onOpenSchedules: () => unawaited(
                showTargetSchedulesSheet(
                  context,
                  config: widget.config,
                  namespaceId: widget.namespaceId,
                  mode: TargetScheduleMode.botgroup,
                  targetId: detailChat.group.id,
                  targetName: detailChat.group.name,
                  gatewayApi: widget.gatewayApi,
                  onUpdated: () => unawaited(syncIncremental()),
                ),
              ),
              onResetContext: () => unawaited(_resetContext()),
              onEditGroup: () => unawaited(_openEditGroup()),
              onDeleteGroup: () => unawaited(_confirmDeleteGroup()),
            ),
            body: Column(
              children: [
                if (hasTopBanners) SizedBox(height: topBarInset),
                if (showDiversityHint)
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 14,
                      vertical: 6,
                    ),
                    color: Color.alphaBlend(tokens.warningSoft, tokens.surface),
                    child: Text(
                      detailChat.group.diversityHint!.trim(),
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: tokens.warningText,
                      ),
                    ),
                  ),
                Expanded(
                  child: LayoutBuilder(
                    builder: (context, viewportConstraints) => Stack(
                      key: _listViewportKey,
                      fit: StackFit.expand,
                      children: [
                        ListenableBuilder(
                          listenable: Listenable.merge([
                            detailAsk,
                            detailOutbound.feedRevision,
                            detailTrace.callbackRevision,
                          ]),
                          builder: (context, _) {
                            final chat = detailChat;
                            final ask = detailAsk;
                            final lastUserSeq = detailChat.lastUserMessageSeq();
                            return buildBotGroupFeed(
                              context,
                              chat: chat,
                              outbound: detailOutbound,
                              activities: liveActivities,
                              entrances: _entrances,
                              epoch: activeGroupEpoch,
                              config: widget.config,
                              senderName: _dependencies.accountProfile
                                  .effectiveDisplayNameFor(widget.config),
                              hasTopBanners: hasTopBanners,
                              topBarInset: topBarInset,
                              dockHeightNotifier: dockHeightNotifier,
                              scrollController: scrollController,
                              loading: detailLoading,
                              loadingOlder: loadingOlder,
                              hasMore: hasMore,
                              error: detailError,
                              lastSyncedAt: detailLastSyncedAt,
                              loadFull: () => unawaited(loadFull()),
                              loadOlder: () => unawaited(loadOlder()),
                              openLive: (id) =>
                                  unawaited(_openLiveSheet(initialBotId: id)),
                              buildMessage: (msg, continuation) {
                                final task = detailTrace.callbacks[msg.seq];
                                final card = BotGroupMessageCard(
                                  continuation: continuation,
                                  key: ValueKey('botgroup-msg-${msg.seq}'),
                                  message: msg,
                                  groupId: detailChat.group.id,
                                  gatewayConfig: widget.config,
                                  namespaceId: widget.namespaceId,
                                  gatewayApi: widget.gatewayApi,
                                  members: detailChat.group.members,
                                  allMessages: detailChat.messages,
                                  liveActivities: liveActivities,
                                  lastUserMessageSeq: lastUserSeq,
                                  askSending: ask.sendingAskSeqs.contains(
                                    msg.seq,
                                  ),
                                  askDismissing: ask.dismissingAskSeqs.contains(
                                    msg.seq,
                                  ),
                                  highlighted: highlightedMessageSeq == msg.seq,
                                  memoryCaptureOverride: msg.id.isNotEmpty
                                      ? memoryCapturesByTurnId[msg.id]
                                      : null,
                                  onOption: msg.review == null
                                      ? null
                                      : (text, index) => ask.sendAskReply(
                                          text,
                                          askSeq: msg.seq,
                                          askId: msg.id,
                                          selection: msg.review!.select(
                                            index,
                                            msg.askUserOptions,
                                          ),
                                        ),
                                  onConfirmAskReply: (text) => ask.sendAskReply(
                                    text,
                                    askSeq: msg.seq,
                                    askId: msg.id,
                                  ),
                                  onDismissAsk: () =>
                                      unawaited(ask.dismissAsk(msg.seq)),
                                  onPrefillDraft: (text) {
                                    if (chat.isCurrent()) {
                                      _prefillDraftAndFocus(
                                        text,
                                        askTarget: PendingAskReplyTarget(
                                          seq: msg.seq,
                                          id: msg.id.isNotEmpty ? msg.id : null,
                                          senderName: msg.senderName,
                                          question: msg.askUserQuestion,
                                        ),
                                      );
                                    }
                                  },
                                  onOpenLiveDetail: (botId) => unawaited(
                                    _openLiveSheet(initialBotId: botId),
                                  ),
                                  onJumpToReply: (seq) =>
                                      unawaited(_jumpToMessageSeq(seq)),
                                  onMentionAvatar: () {
                                    AppHaptics.tick();
                                    _appendMentionFromMessage(msg);
                                  },
                                  onQuote: (quote) {
                                    if (!chat.isCurrent()) return;
                                    detailOutbound.setActiveQuote(quote);
                                    _composerFocusNode.requestFocus();
                                  },
                                  onLongPressMessage:
                                      hasMessageMenu(
                                        msg,
                                        task,
                                        canTransfer: true,
                                      )
                                      ? () => unawaited(
                                          _showMessageLongPressMenu(msg),
                                        )
                                      : null,
                                );
                                if (msg.seq <= 0) return card;
                                return KeyedSubtree(
                                  key: _keyForMessage(msg.seq),
                                  child: withDispatchedSource(
                                    context,
                                    msg,
                                    card,
                                    task: task,
                                    receipts: detailTrace.receipts,
                                    messages: () => chat.messages,
                                    current: chat.isCurrent,
                                    jump: _jumpToMessageSeq,
                                    replyTo: _returnReply,
                                    openSource: _openSource,
                                  ),
                                );
                              },
                            );
                          },
                        ),
                        Positioned.fill(
                          child: ListenableBuilder(
                            listenable: Listenable.merge([
                              detailAsk,
                              detailOutbound,
                              detailTrace,
                            ]),
                            builder: (context, _) {
                              final actions = _pendingActions();
                              final chat = detailChat;
                              return buildBotGroupDock(
                                context,
                                chat: chat,
                                outbound: detailOutbound,
                                ask: detailAsk,
                                trace: detailTrace,
                                activities: liveActivities,
                                actions: actions,
                                composerController: _composerController,
                                composerFocusNode: _composerFocusNode,
                                mentionPopupVisibleNotifier:
                                    mentionPopupVisibleNotifier,
                                dockHeightNotifier: dockHeightNotifier,
                                scrollAnchorNotifier: scrollAnchorNotifier,
                                viewportConstraints: viewportConstraints,
                                handleDockHeightChanged:
                                    _handleDockHeightChanged,
                                openLiveSheet: _openLiveSheet,
                                voiceAuthConfig: widget.config,
                                openCapsule: _openCapsule,
                                net: MobileTransport(
                                  widget.config,
                                  widget.gatewayApi,
                                ),
                                updatePause: mutate,
                                syncIncremental: syncIncremental,
                                jumpToMessageSeq: _jumpToMessageSeq,
                                scrollToBottom: () => _scrollToBottom(),
                                tick: () => AppHaptics.tick(),
                                prefillDraftAndFocus: (text, {askTarget}) {
                                  if (chat.isCurrent()) {
                                    _prefillDraftAndFocus(
                                      text,
                                      askTarget: askTarget,
                                    );
                                  }
                                },
                                openInputRequest: _openInputRequest,
                                focusAsk: (seq) => detailAsk.focus(seq),
                              );
                            },
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
