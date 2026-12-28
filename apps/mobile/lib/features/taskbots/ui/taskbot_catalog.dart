import 'dart:async';
import '../../../theme/app_theme_tokens.dart';
import '../../../theme/app_motion.dart';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../../../models/auth_config.dart';
import '../../../models/taskbot.dart';
import '../../../services/gateway_api.dart';
import '../../../l10n/app_text.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../state/taskbot_tags.dart';
import 'taskbot_model_groups.dart';

class TaskBotCatalog extends StatefulWidget {
  const TaskBotCatalog({
    super.key,
    required this.config,
    required this.api,
    required this.bots,
    required this.refresh,
    required this.open,
    required this.tile,
  });
  final AuthConfig config;
  final GatewayApi api;
  final List<TaskBotModel> bots;
  final RefreshCallback refresh;
  final Future<void> Function(TaskBotModel) open;
  final Widget Function(TaskBotModel) tile;
  @override
  State<TaskBotCatalog> createState() => _CatalogState();
}

class _CatalogState extends State<TaskBotCatalog> {
  final search = TextEditingController();
  final collapsed = <String>{};
  bool flat = false, dirty = false, searching = false;
  String? filter;
  String get storageKey =>
      'bots.tags.${widget.config.baseUrl}.${widget.config.username}.${widget.config.activeRemoteNodeId}';
  @override
  void initState() {
    super.initState();
    unawaited(restore());
  }

  @override
  void dispose() {
    search.dispose();
    super.dispose();
  }

  Future<void> restore() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (!mounted || dirty) return;
      setState(() {
        flat = prefs.getBool(storageKey) ?? false;
        collapsed.addAll(prefs.getStringList('$storageKey.fold') ?? []);
      });
    } catch (_) {
      /* 无本地存储时保留默认视图。 */
    }
  }

  Future<void> persist() async {
    dirty = true;
    final key = storageKey;
    try {
      final prefs = await SharedPreferences.getInstance();
      await Future.wait([
        prefs.setBool(key, flat),
        prefs.setStringList('$key.fold', collapsed.toList()),
      ]);
    } catch (_) {
      /* 不影响列表使用。 */
    }
  }

  void clear() => setState(() {
    filter = null;
    search.clear();
    searching = false;
  });
  Future<void> choose(List<String> pool) async {
    final counts = <String, int>{};
    for (final bot in widget.bots) {
      for (final tag in bot.tags.isEmpty ? [''] : bot.tags) {
        final key = tag.toLowerCase();
        counts[key] = (counts[key] ?? 0) + 1;
      }
    }
    final manage = await showAppModalBottomSheet<bool>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, update) {
          final tokens = ctx.appThemeTokens;
          return SafeArea(
            child: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    ctx.tr('筛选与视图'),
                    style: Theme.of(ctx).textTheme.titleMedium,
                  ),
                  const SizedBox(height: 12),
                  SegmentedButton<bool>(
                    style: SegmentedButton.styleFrom(
                      side: BorderSide.none,
                      backgroundColor: tokens.surfaceSoft,
                      selectedBackgroundColor: tokens.paper,
                      selectedForegroundColor: tokens.textPrimary,
                    ),
                    showSelectedIcon: false,
                    segments: [
                      for (final v in [false, true])
                        ButtonSegment(
                          value: v,
                          label: Text(ctx.tr(v ? '平铺' : '按标签分组')),
                        ),
                    ],
                    selected: {flat},
                    onSelectionChanged: (v) {
                      if (!mounted) return;
                      setState(() => flat = v.first);
                      update(() {});
                      unawaited(persist());
                    },
                  ),
                  const SizedBox(height: 12),
                  Text(ctx.tr('标签')),
                  Wrap(
                    spacing: 6,
                    children: [
                      for (final tag in <String?>[null, ...pool, ''])
                        ChoiceChip(
                          showCheckmark: false,
                          selectedColor: tokens.brandAccentSoft,
                          backgroundColor: tokens.surfaceSoft,
                          side: filter == tag?.toLowerCase()
                              ? BorderSide(
                                  color: tokens.brandAccent.withValues(
                                    alpha: .45,
                                  ),
                                )
                              : BorderSide.none,
                          label: Text(
                            '${tag == null
                                ? ctx.tr("全部")
                                : tag.isEmpty
                                ? ctx.tr("未分类")
                                : tag} · ${tag == null ? widget.bots.length : counts[tag.toLowerCase()] ?? 0}',
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontFeatures: [FontFeature.tabularFigures()],
                            ),
                          ),
                          selected: filter == tag?.toLowerCase(),
                          onSelected: (_) {
                            if (mounted) {
                              setState(() => filter = tag?.toLowerCase());
                            }
                            Navigator.pop(ctx);
                          },
                        ),
                    ],
                  ),
                  const Divider(thickness: .5),
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    minTileHeight: 48,
                    leading: const Icon(Icons.hub_outlined, size: 18),
                    title: Text(ctx.tr('模型分组管理')),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => Navigator.pop(ctx, true),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
    if (!mounted || manage != true) return;
    final selected = await showAppModalBottomSheet<TaskBotModel>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => TaskBotModelGroups(
        config: widget.config,
        api: widget.api,
        bots: widget.bots,
        refresh: widget.refresh,
      ),
    );
    if (mounted && selected != null) {
      await widget.open(selected);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    if (widget.bots.isEmpty) return const SliverToBoxAdapter();
    final pool = taskBotTagPool(widget.bots);
    final buckets = tagBuckets(
      widget.bots,
      pool,
      filter: filter,
      query: search.text,
    );
    final labels = {for (final t in pool) t.toLowerCase(): t};
    final rows = <Object>[];
    final pins = buckets[pinnedBucket];
    final count = buckets.values.fold<int>(0, (n, v) => n + v.length);
    final mixed = pins != null && pins.length < count;
    if (flat) {
      if (mixed) rows.add(MapEntry(pinnedBucket, pins));
      if (pins != null) rows.addAll(pins);
      if (mixed) {
        rows.add(
          const Divider(indent: 10, endIndent: 10, height: 6, thickness: .5),
        );
      }
      final matches = buckets.values.expand((b) => b).toSet();
      rows.addAll(widget.bots.where((b) => !b.isPinned && matches.contains(b)));
    } else {
      for (final entry in buckets.entries) {
        rows.add(entry);
        if (!isFolded(entry.key)) rows.addAll(entry.value);
        if (entry.key == pinnedBucket && mixed) {
          rows.add(
            const Divider(indent: 10, endIndent: 10, height: 6, thickness: .5),
          );
        }
      }
    }
    final label = filter == null
        ? context.tr('全部')
        : filter!.isEmpty
        ? context.tr('未分类')
        : pool.firstWhere(
            (t) => t.toLowerCase() == filter,
            orElse: () => filter!,
          );
    Widget condition() => Align(
      alignment: Alignment.centerLeft,
      child: TextButton(
        style: TextButton.styleFrom(
          backgroundColor: tokens.brandAccentSoft,
          foregroundColor: tokens.brandAccentText,
          minimumSize: const Size(44, 28),
          shape: const StadiumBorder(),
        ),
        onPressed: () => setState(() => filter = null),
        child: Text(
          '$label · $count ×',
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
      ),
    );
    return SliverMainAxisGroup(
      slivers: [
        SliverToBoxAdapter(
          child: Column(
            children: [
              Row(
                children: [
                  Expanded(
                    child: AnimatedSwitcher(
                      duration: AppMotion.resolve(context, AppMotion.fast),
                      child: searching
                          ? TextField(
                              autofocus: true,
                              controller: search,
                              onChanged: (_) => setState(() {}),
                              decoration: InputDecoration(
                                isDense: true,
                                filled: true,
                                fillColor: tokens.surfaceSoft,
                                contentPadding: const EdgeInsets.symmetric(
                                  horizontal: 10,
                                  vertical: 8,
                                ),
                                constraints: const BoxConstraints(
                                  maxHeight: 36,
                                ),
                                border: OutlineInputBorder(
                                  borderRadius: BorderRadius.circular(12),
                                  borderSide: BorderSide.none,
                                ),
                                hintText: context.tr('搜索智能体、标签'),
                                hintStyle: const TextStyle(fontSize: 13),
                                suffixIcon: IconButton(
                                  tooltip: context.tr('关闭'),
                                  onPressed: () => setState(() {
                                    search.clear();
                                    searching = false;
                                  }),
                                  icon: const Icon(Icons.close, size: 16),
                                ),
                              ),
                            )
                          : filter != null
                          ? condition()
                          : Align(
                              alignment: Alignment.centerLeft,
                              child: SizedBox(
                                height: 32,
                                child: Center(
                                  widthFactor: 1,
                                  child: Text(
                                    '$label · $count',
                                    style: TextStyle(
                                      fontSize: 12,
                                      color: tokens.textSecondary,
                                      fontFeatures: const [
                                        FontFeature.tabularFigures(),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            ),
                    ),
                  ),
                  if (!searching)
                    IconButton(
                      tooltip: context.tr('搜索'),
                      onPressed: () => setState(() => searching = true),
                      icon: const Icon(Icons.search, size: 18),
                      constraints: const BoxConstraints.tightFor(
                        width: 44,
                        height: 44,
                      ),
                    ),
                  IconButton(
                    tooltip: context.tr('筛选与视图'),
                    onPressed: () => choose(pool),
                    constraints: const BoxConstraints.tightFor(
                      width: 44,
                      height: 44,
                    ),
                    icon: Badge(
                      isLabelVisible: filter != null,
                      backgroundColor: tokens.brandAccent,
                      child: const Icon(Icons.tune_rounded, size: 18),
                    ),
                  ),
                ],
              ),
              if (searching && filter != null)
                Row(
                  children: [
                    Expanded(child: condition()),
                    TextButton(onPressed: clear, child: Text(context.tr('重置'))),
                  ],
                ),
              if (rows.isEmpty) ...[
                Text(context.tr('没有匹配的智能体')),
                TextButton(onPressed: clear, child: Text(context.tr('清除筛选'))),
              ],
            ],
          ),
        ),
        SliverList.builder(
          itemCount: rows.length,
          itemBuilder: (_, i) {
            final row = rows[i];
            if (row is Widget) return row;
            if (row is TaskBotModel) return widget.tile(row);
            final entry = row as MapEntry<String, List<TaskBotModel>>;
            final bots = entry.value;
            final key = entry.key;
            final pinned = key == pinnedBucket;
            final folded = !flat && isFolded(key);
            final waiting = !folded
                ? 0
                : bots
                      .where(
                        (b) =>
                            b.stats.pendingInputCount > 0 ||
                            b.pendingApprovalCount > 0 ||
                            b.stats.awaitingConfirmation > 0,
                      )
                      .length;
            final running = !folded
                ? 0
                : bots
                      .where(
                        (b) =>
                            b.runningChatCount > 0 ||
                            b.stats.runningScheduleCount > 0 ||
                            (b.scheduleSummary?.runningCount ?? 0) > 0 ||
                            (b.heartbeatState?.running ?? false),
                      )
                      .length;
            return ListTile(
              dense: true,
              minTileHeight: 44,
              minLeadingWidth: 0,
              horizontalTitleGap: 4,
              leading: pinned
                  ? Icon(
                      Icons.push_pin,
                      size: 11,
                      color: tokens.brandAccentText,
                    )
                  : null,
              titleTextStyle: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: pinned ? tokens.brandAccentText : tokens.textSecondary,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
              contentPadding: EdgeInsets.zero,
              title: Row(
                children: [
                  Expanded(
                    child: Text(
                      '${pinned
                          ? context.tr("置顶")
                          : key.isEmpty
                          ? context.tr("未分类")
                          : labels[key]!} · ${bots.length}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  if (waiting + running > 0)
                    Flexible(
                      flex: 2,
                      child: Text(
                        [
                          if (waiting > 0) '${context.tr("待处理")} $waiting',
                          if (running > 0) '${context.tr("运行中")} $running',
                        ].join(' · '),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: tokens.textSecondary,
                          fontSize: 11,
                        ),
                      ),
                    ),
                  if (!flat && !filtering)
                    Icon(
                      folded ? Icons.expand_more : Icons.expand_less,
                      size: 16,
                    ),
                ],
              ),
              onTap: flat || filtering
                  ? null
                  : () {
                      setState(() {
                        if (!collapsed.remove(key)) collapsed.add(key);
                      });
                      unawaited(persist());
                    },
            );
          },
        ),
      ],
    );
  }

  bool get filtering => filter != null || search.text.trim().isNotEmpty;
  bool isFolded(String key) => !filtering && collapsed.contains(key);
}
