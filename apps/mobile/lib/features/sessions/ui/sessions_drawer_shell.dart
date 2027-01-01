part of '../../../screens/sessions_screen.dart';

extension _SessionsDrawerShell on _SessionsScreenState {
  ScrollController _controllerForDrawerTab(DrawerCategoryTab tab) {
    return switch (tab) {
      DrawerCategoryTab.sessions => _sessionsDrawerScrollController,
      DrawerCategoryTab.taskbots => _taskBotsDrawerScrollController,
      DrawerCategoryTab.botgroups => _botGroupsDrawerScrollController,
    };
  }

  void _handleSelectDrawerTab(DrawerCategoryTab tab) {
    if (tab == _shell.activeDrawerTab) {
      final controller = _controllerForDrawerTab(tab);
      if (controller.hasClients && controller.offset > 0) {
        unawaited(
          controller.animateTo(
            0,
            duration: AppMotion.resolve(
              context,
              const Duration(milliseconds: 220),
            ),
            curve: Curves.easeOutCubic,
          ),
        );
      }
      return;
    }
    _shell.selectTab(tab);
  }

  bool get _isActiveDrawerTabRefreshingInBackground {
    return switch (_shell.activeDrawerTab) {
      DrawerCategoryTab.sessions =>
        _shell.home.loading &&
            _shell.home.sessions.any((session) => !session.isHidden),
      DrawerCategoryTab.taskbots =>
        _shell.catalog.loadingBots && _shell.catalog.bots.isNotEmpty,
      DrawerCategoryTab.botgroups =>
        _shell.catalog.loadingGroups && _shell.catalog.groups.isNotEmpty,
    };
  }

  Widget _buildSessionDrawer(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([
      _shell.hidden,
      _shell.catalog,
      _pins,
      _shell.mutation,
      _shell.creation.busy,
      _shell.prefs,
    ]),
    builder: (context, _) => DrawerCanvas(child: _drawerContent(context)),
  );

  Widget _drawerContent(BuildContext context) {
    final tokens = context.appThemeTokens;
    final hiddenSessions = _shell.home.sessions
        .where((session) => session.isHidden)
        .toList(growable: false);
    final selectableHiddenIds = hiddenSessions
        .where(canBatchDeleteHiddenSession)
        .map((session) => session.id)
        .toSet();
    final selectedHiddenIds = _shell.hidden.ids
        .where(selectableHiddenIds.contains)
        .toSet();

    final bottomSafe = MediaQuery.paddingOf(context).bottom;
    // 仅按真实窗口高度和已挂载的侧栏判定，不因键盘动画切换手机抽屉布局。
    final compactSidebarMode =
        SessionRailStyle.of(context) != null ||
        AppWindowLayout.of(context, AppWindowAspect.shortViewport).isShort;
    final showBatchDeleteBar =
        _shell.hidden.managing &&
        _shell.activeDrawerTab == DrawerCategoryTab.sessions &&
        hiddenSessions.isNotEmpty;

    final listBottom =
        bottomSafe + (compactSidebarMode && !showBatchDeleteBar ? 12 : 72);
    return TaskBotAvatarScope(
      config: widget.config,
      child: SafeArea(
        // 底部安全区交由列表底边距与悬浮轻钮承接，实现列表全屏贯通。
        bottom: false,
        child: Column(
          children: [
            _buildDrawerHeader(
              context,
              compact: compactSidebarMode,
              showCreate: !showBatchDeleteBar,
            ),
            if (!compactSidebarMode && AppViewportHeight.of(context) >= 340)
              Padding(
                padding: const EdgeInsets.fromLTRB(14, 4, 14, 8),
                child: TokenUsageDrawerSummary(
                  data: _shell.catalog.usage.value,
                  loading: _shell.catalog.loadingUsage,
                  leaderboardRank: _shell.catalog.leaderboardTodayRank,
                  showLeaderboardEntry: !_shell.catalog.hideLeaderboardEntry,
                  onTap: () => unawaited(
                    _shell.catalog.usage.value == null
                        ? _shell.catalog.loadUsage(forceRefresh: true)
                        : _openTokenUsageDashboard(),
                  ),
                  onLeaderboardTap: () {
                    AppHaptics.tick();
                    unawaited(
                      _openTokenUsageDashboard(
                        initialTab: TokenUsageDashboardTab.leaderboard,
                      ),
                    );
                  },
                ),
              ),
            Padding(
              padding: compactSidebarMode
                  ? const EdgeInsets.fromLTRB(14, 2, 14, 6)
                  : const EdgeInsets.fromLTRB(14, 2, 14, 10),
              child: Row(
                children: [
                  Expanded(
                    child: DrawerCategoryTabs(
                      activeTab: _shell.activeDrawerTab,
                      sessionsTone: resolveSessionsTabAlertTone(
                        _shell.home.sessions,
                        _shell.prefs.unreadSessionIds,
                      ),
                      taskBotsTone: resolveTaskBotsTabAlertTone(
                        _shell.catalog.bots,
                      ),
                      botGroupsTone: resolveBotGroupsTabAlertTone(
                        _shell.catalog.groups,
                      ),
                      onSelectTab: _handleSelectDrawerTab,
                    ),
                  ),
                  if (!widget.config.isDemo)
                    NeedsButton(state: _shell.needs, onOpen: _openNeeds),
                ],
              ),
            ),
            Expanded(
              child: Stack(
                children: [
                  IndexedStack(
                    index: _shell.activeDrawerTab.index,
                    children: [
                      KeyedSubtree(
                        key: PageStorageKey((widget.namespaceId, 'sessions')),
                        child: drawerSessionsTab(
                          context,
                          sessions: _shell.home.sessions,
                          refresh: _shell.refreshAllDrawerLists,
                          controller: _sessionsDrawerScrollController,
                          loading: _shell.home.loading,
                          expanded: _shell.hidden.expanded,
                          managing: _shell.hidden.managing,
                          manage: _enterHiddenSessionManagement,
                          exit: _shell.hidden.exit,
                          toggleAll: (items) {
                            _shell.hidden.toggleAll(items);
                            _selectionChanged();
                          },
                          create: () => _openCreateSessionDraftForWorkspace(),
                          importThreads: _showImportThreadsSheet,
                          importing: _shell.creation.importing,
                          tile: _buildDrawerSessionTile,
                          groupHeader: _buildWorkspaceGroupHeader,
                          collapsed: _shell.prefs.isWorkspaceGroupCollapsed,
                          hiddenTile: _buildHiddenDrawerSessionTile,
                          error: _shell.home.errorMessage == null
                              ? null
                              : _buildErrorCard(context),
                          hasMore:
                              !_shell
                                  .home
                                  .sessionListController
                                  .hiddenLoadedFromNetwork &&
                              _shell.home.sessionListController.hiddenHasMore,
                          toggleExpanded: () {
                            _shell.hidden.toggleExpanded();
                            if (_shell.hidden.expanded &&
                                !_shell
                                    .home
                                    .sessionListController
                                    .hiddenLoadedFromNetwork) {
                              unawaited(
                                _shell.home.loadMoreSessions(
                                  SessionVisibility.hidden,
                                ),
                              );
                            }
                          },
                          listBottom: listBottom,
                          hiddenSessions: hiddenSessions,
                          selectableHiddenIds: selectableHiddenIds,
                          selectedHiddenIds: selectedHiddenIds,
                        ),
                      ),
                      KeyedSubtree(
                        key: PageStorageKey((widget.namespaceId, 'bots')),
                        child: _buildDrawerTaskBotsTab(context, listBottom),
                      ),
                      KeyedSubtree(
                        key: PageStorageKey((widget.namespaceId, 'groups')),
                        child: _buildDrawerBotGroupsTab(context, listBottom),
                      ),
                    ],
                  ),
                  if (_isActiveDrawerTabRefreshingInBackground)
                    Positioned(
                      key: const ValueKey('drawer-background-refresh-bar'),
                      top: 0,
                      left: 14,
                      right: 14,
                      child: drawerRefreshBar(context),
                    ),
                  // 列表底缘柔和渐隐：复用全应用统一 AppFloatingStyle.edgeFade，避免末行贴底裁切感。
                  Positioned(
                    left: 0,
                    right: 0,
                    bottom: 0,
                    height: bottomSafe + (compactSidebarMode ? 12 : 64),
                    child: IgnorePointer(
                      child: DecoratedBox(
                        key: const ValueKey('drawer-list-bottom-fade'),
                        decoration: AppFloatingStyle.edgeFade(
                          tokens.copyWith(pageBackground: tokens.drawerEnd),
                          fromBottom: true,
                          wallpaperActive: false,
                        ),
                      ),
                    ),
                  ),
                  if (!compactSidebarMode && !showBatchDeleteBar)
                    Positioned(
                      right: 14,
                      bottom: bottomSafe + 14,
                      child: _buildDrawerCreateAction(context, compact: false),
                    ),
                  Positioned(
                    left: 0,
                    right: 0,
                    bottom: 0,
                    child: AnimatedSlide(
                      offset: showBatchDeleteBar
                          ? Offset.zero
                          : const Offset(0, 1.1),
                      duration: AppMotion.resolve(
                        context,
                        const Duration(milliseconds: 200),
                      ),
                      curve: Curves.easeOutCubic,
                      child: showBatchDeleteBar
                          ? HiddenSessionBatchDeleteBar(
                              selectedCount: selectedHiddenIds.length,
                              deleting: _shell.hidden.deleting,
                              onDelete: () =>
                                  unawaited(_deleteSelectedHiddenSessions()),
                            )
                          : const SizedBox.shrink(),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _startRequest() async {
    final catalog = _shell.catalog;
    final choice = await showRequestSheet(
      context,
      catalog.bots,
      catalog.groups,
      config: widget.config,
    );
    if (!mounted || catalog != _shell.catalog || choice == null) return;
    switch (choice) {
      case StartAction.direct:
        await _openCreateSessionDraftForWorkspace();
      case StartAction.importThread:
        _showImportThreadsSheet();
      case StartAction.newBot:
        await _openCreateTaskBotFromDrawer();
      case StartAction.newGroup:
        await _openCreateBotGroupFromDrawer();
      case final TaskBotModel bot:
        _updateNavigation(
          () => _requestFocus = ('bot', bot.id, (_requestFocus?.$3 ?? 0) + 1),
        );
        await _shell.openTaskBotDetail(bot);
      case final BotGroupModel group:
        _updateNavigation(
          () =>
              _requestFocus = ('group', group.id, (_requestFocus?.$3 ?? 0) + 1),
        );
        _switchGroup(group);
    }
  }

  Widget _buildDrawerCreateAction(
    BuildContext context, {
    required bool compact,
  }) => Builder(
    builder: (anchor) => drawerCreateAction(
      anchor,
      tab: _shell.activeDrawerTab,
      compact: compact,
      creating: _shell.creation.creating,
      startRequest: _startRequest,
      confirm: AppHaptics.confirm,
    ),
  );

  Widget _buildDrawerTaskBotsTab(BuildContext context, double listBottom) {
    final bots = sortDrawerTaskBotsForTab(
      _shell.catalog.bots.map(_pins.apply).toList(),
    );
    final tabFailed = _shell.catalog.lastBotsLoadFailed;
    final Widget? tabError = tabFailed
        ? (bots.isNotEmpty
              ? StaleCacheBanner(
                  retrying: _shell.catalog.loadingBots,
                  onRetry: () => unawaited(_shell.catalog.loadBots()),
                )
              : InitialLoadErrorCard(
                  retrying: _shell.catalog.loadingBots,
                  onRetry: () => unawaited(_shell.catalog.loadBots()),
                ))
        : (_shell.home.errorMessage == null ? null : _buildErrorCard(context));
    return drawerTaskBotsTab(
      context,
      config: widget.config,
      api: _shell.gatewayApi,
      listBottom: listBottom,
      refresh: _shell.refreshAllDrawerLists,
      controller: _taskBotsDrawerScrollController,
      loading: _shell.catalog.loadingBots,
      selectedId: _shell.home.selectedTaskBot?.id,
      error: tabError,
      create: _openCreateTaskBotFromDrawer,
      open: _shell.openTaskBotDetail,
      sortedBots: bots,
      onMenu: (anchor, bot) => _pins.showActions(
        anchor,
        bot,
        _shell.gatewayApi,
        widget.config,
        toastContext: this.context,
      ),
    );
  }

  void _switchGroup(BotGroupModel group) {
    if (!mounted) return;
    _updateNavigation(() {
      _boardAnchor = null;
      _groupAnchor = null;
    });
    unawaited(_shell.openBotGroupDetail(group));
  }

  Future<void> _visitBoard(BoardJump jump) async {
    final catalog = _shell.catalog;
    BotGroupModel? find() =>
        catalog.groups.where((g) => g.id == jump.group).firstOrNull;
    if (find() == null) await catalog.loadGroups();
    if (!mounted || catalog != _shell.catalog) return;
    final group = find();
    if (group == null) {
      AppToast.show(context, context.tr('该协作群暂不可用'));
      return;
    }
    _updateNavigation(() {
      _boardVisit++;
      _boardAnchor = jump;
      _groupAnchor = jump.target > 0 ? (jump.group, jump.target) : null;
    });
    await _shell.openBotGroupDetail(group);
    if (mounted && jump.target == 0) {
      AppToast.show(context, context.tr('最新进度暂不可见，已定位至群聊底部'));
    }
  }

  Widget _buildDrawerBotGroupsTab(BuildContext context, double listBottom) {
    final groups = sortDrawerBotGroupsForTab(_shell.catalog.groups);
    final tabFailed = _shell.catalog.lastGroupsLoadFailed;
    final Widget? tabError = tabFailed
        ? (groups.isNotEmpty
              ? StaleCacheBanner(
                  retrying: _shell.catalog.loadingGroups,
                  onRetry: () => unawaited(_shell.catalog.loadGroups()),
                )
              : InitialLoadErrorCard(
                  retrying: _shell.catalog.loadingGroups,
                  onRetry: () => unawaited(_shell.catalog.loadGroups()),
                ))
        : (_shell.home.errorMessage == null ? null : _buildErrorCard(context));
    final catalog = _shell.catalog;
    final net = MobileTransport(widget.config, _shell.gatewayApi);
    return GroupDirectory(
      key: ObjectKey(catalog),
      net: net,
      groups: groups,
      active: _shell.activeDrawerTab == DrawerCategoryTab.botgroups,
      open: () async {
        final jump = await openBoard(this.context, net);
        if (mounted && catalog == _shell.catalog && jump != null) {
          await _visitBoard(jump);
        }
      },
      builder: (filtered, searching, refreshBadge) => drawerBotGroupsTab(
        context,
        listBottom: listBottom,
        refresh: () async {
          await Future.wait([_shell.refreshAllDrawerLists(), refreshBadge()]);
        },
        controller: _botGroupsDrawerScrollController,
        loading: _shell.catalog.loadingGroups,
        selectedId: _shell.home.selectedBotGroup?.id,
        error: tabError,
        create: _openCreateBotGroupFromDrawer,
        open: (group) async {
          _switchGroup(group);
        },
        sortedGroups: filtered,
        searching: searching,
      ),
    );
  }
}
