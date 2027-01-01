import '../theme/app_elevation_tokens.dart';
import '../widgets/app_segment_track.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_floating_scaffold.dart';
import '../features/taskbots/ui/taskbot_catalog.dart';
import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../widgets/taskbots/taskbot_pins.dart';
import '../models/auth_config.dart';
import '../models/botgroup.dart';
import '../models/taskbot.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/botgroups/botgroup_drawer_tile.dart';
import '../widgets/botgroups/botgroup_list_panel.dart';
import '../widgets/taskbots/taskbot_avatar.dart';
import '../widgets/taskbots/taskbot_drawer_tile.dart';
import '../widgets/taskbots/taskbot_skeleton_views.dart';
import '../widgets/stale_cache_banner.dart';
import 'taskbot_detail_screen.dart';
import '../features/taskbots/state/taskbots_list_controller.dart';
import '../routing/app_router.dart';
part '../features/taskbots/ui/taskbots_list_cards.dart';

/// 移动端小助手列表页：与会话列表同级，查看并进入全部小助手统一会话。
class TaskBotsScreen extends StatefulWidget {
  const TaskBotsScreen({
    super.key,
    required this.config,
    this.namespaceId = 'default',
    this.gatewayApi = const TaskListApi(),
    this.providerRepository,
    this.initialBots,
    this.initialGroups,
    this.fetchBots,
    this.fetchGroups,
    this.fetchChat,
  });

  final AuthConfig config;
  final String namespaceId;
  final TaskListApi gatewayApi;
  final TaskListRepository? providerRepository;
  final List<TaskBotModel>? initialBots;
  final List<BotGroupModel>? initialGroups;
  final Future<List<TaskBotModel>> Function()? fetchBots;
  final Future<List<BotGroupModel>> Function()? fetchGroups;
  final Future<TaskBotPrimaryChatView> Function(String botId)? fetchChat;

  @override
  State<TaskBotsScreen> createState() => _TaskBotsScreenState();
}

class _TaskBotsScreenState extends State<TaskBotsScreen> {
  final GlobalKey<BotGroupListPanelState> _groupsKey =
      GlobalKey<BotGroupListPanelState>();

  late TaskBotPins _pins;
  late TaskBotsListController _list;
  void _bind() {
    final pins = _pins = TaskBotPins();
    _list = TaskBotsListController(
      config: widget.config,
      gatewayApi: widget.gatewayApi,
      fetchBots: widget.fetchBots,
      bots: widget.initialBots ?? const [],
      pinRevision: () => pins.revision,
      syncPins: pins.sync,
      applyPin: pins.apply,
    );
    unawaited(_list.refresh());
  }

  @override
  void initState() {
    super.initState();
    _bind();
  }

  @override
  void didUpdateWidget(TaskBotsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.config != widget.config ||
        oldWidget.namespaceId != widget.namespaceId ||
        oldWidget.gatewayApi != widget.gatewayApi) {
      _list.dispose();
      _pins.dispose();

      _bind();
    }
  }

  @override
  void dispose() {
    _list.dispose();
    _pins.dispose();

    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([_list, _pins]),
    builder: (context, _) => _content(context),
  );
  Widget _content(BuildContext context) {
    final filtered = _list.filteredBots();

    return TaskBotAvatarScope(
      config: widget.config,
      child: AppFloatingScaffold(
        scrollBodyBehindAppBar: true,
        appBar: AppFloatingAppBar(
          title: Text(_list.showGroups ? context.tr('协作群') : context.tr('智能体')),
          actions: [
            if (_list.showGroups)
              IconButton(
                onPressed: () =>
                    unawaited(_groupsKey.currentState?.openCreateGroup()),
                tooltip: context.tr('新建协作群'),
                icon: const Icon(Icons.add_rounded),
              ),
            IconButton(
              onPressed: () {
                if (_list.showGroups) {
                  unawaited(_groupsKey.currentState?.refresh());
                } else {
                  unawaited(_list.refresh());
                }
              },
              tooltip: context.tr('刷新'),
              icon: const Icon(Icons.refresh_rounded),
            ),
          ],
        ),
        body: AppFloatingInsetBody(
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 6),
                child: AppSegmentTrack(
                  second: _list.showGroups,
                  labels: (context.tr('智能体'), context.tr('协作群')),
                  icons: (Icons.smart_toy_outlined, Icons.groups_outlined),
                  onChanged: _list.selectGroups,
                ),
              ),
              if (_list.showGroups)
                Expanded(
                  child: BotGroupListPanel(
                    key: _groupsKey,
                    config: widget.config,
                    availableBots: _list.bots,
                    gatewayApi: widget.gatewayApi,
                    initialGroups: widget.initialGroups,
                    fetchGroups: widget.fetchGroups,
                    loadModelCatalog: ({bool forceRefresh = false}) =>
                        (widget.providerRepository ??
                                TaskListRepository(api: widget.gatewayApi))
                            .loadModelCatalog(
                              widget.config,
                              forceRefresh: forceRefresh,
                            ),
                    onGroupCreated: (result) {
                      if (result.createdBots.isNotEmpty) {
                        unawaited(_list.refresh());
                      }
                    },
                  ),
                )
              else ...[
                Expanded(
                  child: _list.loading && _list.bots.isEmpty
                      ? const TaskBotListSkeleton()
                      : RefreshIndicator(
                          onRefresh: _list.refresh,
                          child: _list.error != null && _list.bots.isEmpty
                              ? ListView(
                                  physics:
                                      const AlwaysScrollableScrollPhysics(),
                                  padding: const EdgeInsets.all(24),
                                  children: [
                                    const SizedBox(height: 40),
                                    InitialLoadErrorCard(
                                      error: _list.error,
                                      retrying: _list.loading,
                                      onRetry: _list.refresh,
                                    ),
                                  ],
                                )
                              : CustomScrollView(
                                  physics:
                                      const AlwaysScrollableScrollPhysics(),
                                  slivers: [
                                    if (_list.error != null)
                                      SliverToBoxAdapter(
                                        child: StaleCacheBanner(
                                          error: _list.error,
                                          retrying: _list.loading,
                                          onRetry: _list.refresh,
                                        ),
                                      ),
                                    SliverPadding(
                                      padding: const EdgeInsets.fromLTRB(
                                        16,
                                        10,
                                        16,
                                        28,
                                      ),
                                      sliver: TaskBotCatalog(
                                        key: ValueKey(widget.config),
                                        config: widget.config,
                                        api: widget.gatewayApi,
                                        bots: filtered,
                                        refresh: _list.refresh,
                                        open: _openBot,
                                        tile: (bot) =>
                                            _buildBotCard(context, bot),
                                      ),
                                    ),
                                    if (filtered.isEmpty)
                                      SliverToBoxAdapter(
                                        child: Center(
                                          child: Text(context.tr('当前还没有智能体')),
                                        ),
                                      ),
                                  ],
                                ),
                        ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
