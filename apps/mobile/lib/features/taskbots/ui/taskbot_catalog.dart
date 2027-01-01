import '../../../theme/app_contrast.dart';
import '../../../theme/app_elevation_tokens.dart';
import '../../../theme/app_radius_tokens.dart';
import '../../../widgets/app_segment_track.dart';
import '../../../widgets/native_form_controls.dart';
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
import '../../../widgets/mobile_sheet_controls.dart';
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
  final searchFocus = FocusNode();
  final search = TextEditingController();
  final collapsed = <String>{};
  bool flat = true, dirty = false, searching = false;
  String? filter;
  String get storageKey =>
      'bots.tags.v2.${widget.config.baseUrl}.${widget.config.username}.${widget.config.activeRemoteNodeId}';
  @override
  void initState() {
    super.initState();
    unawaited(restore());
  }

  @override
  void dispose() {
    searchFocus.dispose();
    search.dispose();
    super.dispose();
  }

  Future<void> restore() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (!mounted || dirty) return;
      setState(() {
        flat = prefs.getBool(storageKey) ?? true;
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

  void clear() => closeSearch(reset: true);
  void toggle() => searching ? closeSearch() : setState(() => searching = true);
  void closeSearch({bool reset = false}) => setState(() {
    if (reset) filter = null;
    searchFocus.unfocus();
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
                  AppSegmentTrack(
                    second: flat,
                    labels: (ctx.tr('按标签分组'), ctx.tr('平铺')),
                    onChanged: (v) {
                      if (!mounted) return;
                      setState(() => flat = v);
                      update(() {});
                      unawaited(persist());
                    },
                  ),
                  const SizedBox(height: 12),
                  Text(ctx.tr('标签')),
                  Wrap(
                    spacing: 8,
                    runSpacing: 4,
                    children: [
                      for (final tag in <String?>[null, ...pool, ''])
                        SelectionPill(
                          label: Text(
                            '${tag == null
                                ? ctx.tr("全部")
                                : tag.isEmpty
                                ? ctx.tr("未分类")
                                : tag} · ${tag == null ? widget.bots.length : counts[tag.toLowerCase()] ?? 0}',
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontFeatures: figures),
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
                  if (filter != null && search.text.trim().isNotEmpty)
                    TextButton(
                      onPressed: () {
                        Navigator.pop(ctx);
                        clear();
                      },
                      child: Text(ctx.tr('重置')),
                    ),
                  const Divider(thickness: .5),
                  SheetRow(
                    leading: const Icon(Icons.hub_outlined, size: 18),
                    title: Text(ctx.tr('模型分组管理')),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => Navigator.pop(ctx, true),
                    height: 48,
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
      grouped: !flat,
    );
    final labels = {for (final t in pool) t.toLowerCase(): t};
    final rows = <Object>[];
    final pins = buckets[pinnedBucket];
    final count = buckets.values.fold<int>(0, (n, v) => n + v.length);
    if (flat) {
      // 平铺时用行内图钉标识置顶，筛选后保持列表原有的活跃顺序。
      if (pins != null) rows.addAll(pins);
      final matches = buckets.values.expand((b) => b).toSet();
      rows.addAll(widget.bots.where((b) => !b.isPinned && matches.contains(b)));
    } else {
      final mixed = pins != null && pins.length < count;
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
        : labels[filter] ?? filter!;
    final duration = AppMotion.resolve(context, AppMotion.fast);
    final slot = searchSlot();
    return SliverMainAxisGroup(
      slivers: [
        SliverToBoxAdapter(
          child: Column(
            children: [
              toolbar(label, count, pool),
              if (duration == Duration.zero ||
                  MediaQuery.disableAnimationsOf(context))
                slot
              else
                AnimatedSize(duration: duration, child: slot),
              const SizedBox(height: 6),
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
            final folded = isFolded(key);
            final waiting = folded ? bots.where(taskBotWaiting).length : 0;
            final running = folded ? bots.where(taskBotRunning).length : 0;
            return SheetRow(
              leading: pinned
                  ? Icon(
                      Icons.push_pin,
                      size: 11,
                      color: tokens.brandAccentText,
                    )
                  : null,
              title: DefaultTextStyle.merge(
                style: TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w600,
                  color: pinned ? tokens.brandAccentText : tokens.textSecondary,
                  fontFeatures: figures,
                ),
                child: Row(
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
                    if (!filtering)
                      Icon(
                        folded ? Icons.expand_more : Icons.expand_less,
                        size: 16,
                      ),
                  ],
                ),
              ),
              onTap: filtering
                  ? null
                  : () {
                      setState(() {
                        if (!collapsed.remove(key)) collapsed.add(key);
                      });
                      unawaited(persist());
                    },
              height: 44,
            );
          },
        ),
      ],
    );
  }

  Widget toolbar(String label, int count, List<String> pool) {
    final tokens = context.appThemeTokens;
    final colors = SegmentColors(tokens);
    final selected = filter != null;
    final ink = selected ? colors.selectedInk : colors.idleInk;
    final arrow = Icon(Icons.keyboard_arrow_down_rounded, size: 16, color: ink);
    final style = TextStyle(
      fontSize: 13.5,
      fontWeight: FontWeight.w600,
      color: ink,
      fontFeatures: figures,
    );
    const ellipsis = TextOverflow.ellipsis;
    final name = Text(label, style: style, maxLines: 1, overflow: ellipsis);
    final total = Text(' · $count', style: style, maxLines: 1);
    final summary = Row(
      children: [
        Flexible(child: name),
        total,
      ],
    );
    final caption = Row(
      children: [
        const SizedBox(width: 9),
        Icon(Icons.tune_rounded, size: 17, color: ink),
        const SizedBox(width: 5),
        Expanded(child: summary),
        if (!selected) ...[arrow, const SizedBox(width: 9)],
      ],
    );
    return SizedBox(
      height: 44,
      child: Row(
        children: [
          Expanded(
            child: softBox(
              selected ? colors.selected : colors.track,
              Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Expanded(
                    child: Semantics(
                      button: true,
                      label: '${context.tr("筛选与视图")}，$label · $count',
                      child: InkWell(
                        onTap: () => choose(pool),
                        child: ExcludeSemantics(child: caption),
                      ),
                    ),
                  ),
                  if (selected)
                    roundKey(
                      context.tr('清空筛选'),
                      Icons.close_rounded,
                      Colors.transparent,
                      ink,
                      () => setState(() => filter = null),
                    ),
                ],
              ),
              radius: 14,
            ),
          ),
          const SizedBox(width: 8),
          roundKey(
            context.tr('搜索智能体'),
            Icons.search_rounded,
            searching ? colors.selected : colors.track,
            searching ? colors.selectedInk : colors.idleInk,
            toggle,
            size: 44,
          ),
        ],
      ),
    );
  }

  Widget searchSlot() {
    if (!searching) return const SizedBox.shrink();
    final t = context.appThemeTokens;
    final style = TextStyle(fontSize: 14, color: t.textPrimary);
    final field = TextField(
      controller: search,
      focusNode: searchFocus,
      autofocus: true,
      onChanged: (_) => setState(() {}),
      style: style,
      textAlignVertical: TextAlignVertical.center,
      decoration: bareInputDecoration(context.tr('搜索智能体、标签'), style),
    );
    final input = Row(
      children: [
        const SizedBox(width: 12),
        Icon(Icons.search, size: 16, color: t.textSecondary),
        const SizedBox(width: 6),
        Expanded(child: field),
        if (search.text.isNotEmpty)
          roundKey(
            context.tr('清空'),
            Icons.cancel_outlined,
            Colors.transparent,
            t.textSecondary,
            () {
              setState(search.clear);
              searchFocus.requestFocus();
            },
          ),
      ],
    );
    final background = ListenableBuilder(
      listenable: searchFocus,
      builder: (_, _) => SizedBox(
        height: 38,
        child: AppSurfaceBox(
          level: AppElevationLevel.well,
          child: DecoratedBox(
            decoration: BoxDecoration(
              borderRadius: context.appRadiusTokens.mdRadius,
              border: searchFocus.hasFocus
                  ? Border.all(color: t.primary, width: 1.5)
                  : null,
            ),
            child: const SizedBox.expand(),
          ),
        ),
      ),
    );
    final capsule = Stack(
      alignment: Alignment.center,
      children: [background, input],
    );
    return Padding(
      padding: const EdgeInsets.only(top: 2),
      child: Row(
        children: [
          Expanded(child: SizedBox(height: 44, child: capsule)),
          const SizedBox(width: 6),
          SoftPill(onPressed: toggle, child: Text(context.tr('取消'))),
        ],
      ),
    );
  }

  bool get filtering => filter != null || search.text.trim().isNotEmpty;
  bool isFolded(String key) => !filtering && collapsed.contains(key);
}
