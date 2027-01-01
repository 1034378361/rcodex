/// 记忆条目列表与回收站视图（1:1 对齐 Console memory-view.tsx）。
/// - 彻底移除 L1/L2/L3 列表筛选与每行左侧无意义 Checkbox；
/// - 卡片标题置最前，域/类目/置顶徽标紧跟右侧，统计信息右对齐 tabular-nums；
/// - 回收站支持剩余天数倒计时、恢复与带「清除防复燃指纹」勾选的彻底删除弹窗。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_view_parts.dart';

import 'memory_domain_badge.dart';
import 'memory_v2_models.dart';

/// 公共二次确认弹窗（替代原生 Material AlertDialog）。
Future<bool> showMemoryConfirmDialog(
  BuildContext context, {
  required String title,
  required String message,
  String confirmLabel = '确认',
  String cancelLabel = '取消',
  bool destructive = false,
  bool holdToConfirm = false,
}) async {
  final result = await showDialog<bool>(
    context: context,
    builder: (ctx) {
      final tokens = RcodexDesktopTokens.of(ctx);
      return Dialog(
        backgroundColor: tokens.surfaceL4,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(DesktopRadius.xl),
        ),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: Padding(
            padding: const EdgeInsets.all(20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  title,
                  style: DesktopType.title.copyWith(
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  message,
                  style: DesktopType.caption.copyWith(
                    fontSize: 12.5,
                    color: tokens.textMuted,
                    height: 1.55,
                  ),
                ),
                const SizedBox(height: 18),
                Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    DesktopButton(
                      kind: DesktopButtonKind.secondary,
                      height: 30,
                      onPressed: () => Navigator.of(ctx).pop(false),
                      child: Text(cancelLabel),
                    ),
                    const SizedBox(width: 8),
                    if (holdToConfirm)
                      DesktopHoldConfirmButton(
                        label: confirmLabel,
                        height: 30,
                        onConfirmed: () => Navigator.of(ctx).pop(true),
                      )
                    else
                      DesktopButton(
                        kind: destructive
                            ? DesktopButtonKind.danger
                            : DesktopButtonKind.primary,
                        height: 30,
                        onPressed: () => Navigator.of(ctx).pop(true),
                        child: Text(
                          confirmLabel,
                          style: destructive
                              ? const TextStyle(color: Colors.white)
                              : TextStyle(color: tokens.onPrimary),
                        ),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      );
    },
  );
  return result == true;
}

/// 回收站单条彻底删除弹窗（强制包含防复燃指纹勾选框）。
Future<({bool confirmed, bool clearFingerprint})>
showMemoryPermanentDeleteDialog(
  BuildContext context, {
  required String entryTitle,
}) async {
  var clearFingerprint = false;
  final confirmed = await showDialog<bool>(
    context: context,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setState) {
        final tokens = RcodexDesktopTokens.of(ctx);
        return Dialog(
          backgroundColor: tokens.surfaceL4,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(DesktopRadius.xl),
          ),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 440),
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    '彻底删除记忆',
                    style: DesktopType.title.copyWith(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 10),
                  Text(
                    '确定永久删除「$entryTitle」吗？此操作无法撤销。',
                    style: DesktopType.caption.copyWith(
                      fontSize: 12.5,
                      color: tokens.textMuted,
                      height: 1.55,
                    ),
                  ),
                  const SizedBox(height: 12),
                  InkWell(
                    onTap: () =>
                        setState(() => clearFingerprint = !clearFingerprint),
                    borderRadius: BorderRadius.circular(DesktopRadius.md),
                    child: Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: tokens.muted.withValues(alpha: 0.25),
                        borderRadius: BorderRadius.circular(DesktopRadius.md),
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          SizedBox(
                            width: 18,
                            height: 18,
                            child: Checkbox(
                              value: clearFingerprint,
                              onChanged: (v) => setState(
                                () => clearFingerprint = v == true,
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              '同时清除防复燃指纹（允许系统未来从新对话中重新提炼相似结论）',
                              style: DesktopType.caption.copyWith(
                                fontSize: 12,
                                color: tokens.textPrimary,
                                height: 1.4,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 18),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      DesktopButton(
                        kind: DesktopButtonKind.secondary,
                        height: 30,
                        onPressed: () => Navigator.of(ctx).pop(false),
                        child: const Text('取消'),
                      ),
                      const SizedBox(width: 8),
                      DesktopButton(
                        kind: DesktopButtonKind.danger,
                        height: 30,
                        onPressed: () => Navigator.of(ctx).pop(true),
                        child: const Text('彻底删除'),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        );
      },
    ),
  );
  return (confirmed: confirmed == true, clearFingerprint: clearFingerprint);
}

/// 知识库筛选工具栏与紧凑双行记忆列表。
final class MemoryEntryListView extends StatelessWidget {
  const MemoryEntryListView({
    super.key,
    required this.entries,
    required this.totalEstimate,
    required this.effectiveSearchMode,
    required this.loading,
    required this.loadingMore,
    required this.hasMore,
    required this.searchController,
    required this.statusFilter,
    required this.sortBy,
    required this.isBotSection,
    required this.botSubScope,
    required this.selectedBotId,
    required this.bots,
    required this.onSearchChanged,
    required this.onStatusChanged,
    required this.onSortChanged,
    required this.onBotSubScopeChanged,
    required this.onBotChanged,
    required this.onOpenEntry,
    required this.onTogglePin,
    required this.onForgetEntry,
    required this.onLoadMore,
  });

  final List<MemoryV2Entry> entries;
  final int totalEstimate;
  final String effectiveSearchMode;
  final bool loading;
  final bool loadingMore;
  final bool hasMore;
  final TextEditingController searchController;
  final String statusFilter;
  final String sortBy;
  final bool isBotSection;
  final String botSubScope;
  final String? selectedBotId;
  final List<MemoryBotFacet> bots;
  final ValueChanged<String> onSearchChanged;
  final ValueChanged<String> onStatusChanged;
  final ValueChanged<String> onSortChanged;
  final ValueChanged<String> onBotSubScopeChanged;
  final ValueChanged<String?> onBotChanged;
  final ValueChanged<MemoryV2Entry> onOpenEntry;
  final ValueChanged<MemoryV2Entry> onTogglePin;
  final ValueChanged<MemoryV2Entry> onForgetEntry;
  final VoidCallback onLoadMore;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (isBotSection) ...[
          _BotScopeBar(
            subScope: botSubScope,
            selectedBotId: selectedBotId,
            bots: bots,
            onSubScopeChanged: onBotSubScopeChanged,
            onBotChanged: onBotChanged,
          ),
          const SizedBox(height: 12),
        ],
        _SearchToolbar(
          controller: searchController,
          statusFilter: statusFilter,
          sortBy: sortBy,
          searchMode: effectiveSearchMode,
          totalEstimate: totalEstimate,
          onSearchChanged: onSearchChanged,
          onStatusChanged: onStatusChanged,
          onSortChanged: onSortChanged,
        ),
        const SizedBox(height: 12),
        if (loading && entries.isEmpty)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 28),
            child: Center(child: DesktopSpinner()),
          )
        else if (entries.isEmpty)
          Container(
            padding: const EdgeInsets.symmetric(vertical: 42),
            decoration: BoxDecoration(
              color: tokens.card,
              borderRadius: BorderRadius.circular(DesktopRadius.xl),
            ),
            child: const DesktopEmpty(
              '当前筛选下暂无记忆',
              detail: '可尝试调整关键词、切换状态筛选，或点击左侧「新建记忆」。',
            ),
          )
        else ...[
          for (var i = 0; i < entries.length; i++) ...[
            _MemoryEntryCard(
              entry: entries[i],
              onTap: () => onOpenEntry(entries[i]),
              onTogglePin: () => onTogglePin(entries[i]),
              onForget: () => onForgetEntry(entries[i]),
            ),
            if (i + 1 < entries.length) const SizedBox(height: 8),
          ],
          if (hasMore) ...[
            const SizedBox(height: 14),
            Center(
              child: DesktopButton(
                kind: DesktopButtonKind.secondary,
                height: 32,
                onPressed: loadingMore ? null : onLoadMore,
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (loadingMore) ...[
                      const DesktopSpinner(size: 13),
                      const SizedBox(width: 6),
                    ],
                    Text(loadingMore ? '加载中…' : '加载更多记忆'),
                  ],
                ),
              ),
            ),
          ],
        ],
      ],
    );
  }
}

final class _BotScopeBar extends StatelessWidget {
  const _BotScopeBar({
    required this.subScope,
    required this.selectedBotId,
    required this.bots,
    required this.onSubScopeChanged,
    required this.onBotChanged,
  });

  final String subScope;
  final String? selectedBotId;
  final List<MemoryBotFacet> bots;
  final ValueChanged<String> onSubScopeChanged;
  final ValueChanged<String?> onBotChanged;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final selectedName = selectedBotId == null
        ? '全部 Bot'
        : (bots.where((b) => b.id == selectedBotId).firstOrNull?.name ??
              selectedBotId!);

    return Wrap(
      spacing: 10,
      runSpacing: 8,
      crossAxisAlignment: WrapCrossAlignment.center,
      alignment: WrapAlignment.spaceBetween,
      children: [
        DesktopSegmentedControl<String>(
          height: 30,
          value: subScope,
          onChanged: onSubScopeChanged,
          options: const [
            (value: 'all', label: '全部 Bot 经验', icon: null),
            (value: 'project', label: '本工程专属经验', icon: null),
            (value: 'global', label: '跨项目通用经验', icon: null),
          ],
        ),
        PopupMenuButton<String>(
          tooltip: '按 Bot 筛选',
          onSelected: (value) =>
              onBotChanged(value == '__all__' ? null : value),
          itemBuilder: (_) => [
            PopupMenuItem<String>(
              value: '__all__',
              height: 34,
              child: Text('全部 Bot', style: DesktopType.caption),
            ),
            for (final bot in bots)
              PopupMenuItem<String>(
                value: bot.id,
                height: 34,
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(bot.name, style: DesktopType.caption),
                    const SizedBox(width: 8),
                    Text(
                      '${bot.totalCount}',
                      style: DesktopType.caption.copyWith(
                        fontSize: 11,
                        color: tokens.textMuted,
                      ),
                    ),
                  ],
                ),
              ),
          ],
          child: Container(
            height: 30,
            padding: const EdgeInsets.symmetric(horizontal: 10),
            decoration: BoxDecoration(
              color: tokens.card,
              borderRadius: BorderRadius.circular(DesktopRadius.md),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                DesktopIcon(DesktopGlyph.bot, size: 13, color: tokens.textMuted),
                const SizedBox(width: 6),
                Text(selectedName, style: DesktopType.caption),
                const SizedBox(width: 6),
                DesktopIcon(
                  DesktopGlyph.chevronDown,
                  size: 13,
                  color: tokens.textMuted,
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

final class _SearchToolbar extends StatelessWidget {
  const _SearchToolbar({
    required this.controller,
    required this.statusFilter,
    required this.sortBy,
    required this.searchMode,
    required this.totalEstimate,
    required this.onSearchChanged,
    required this.onStatusChanged,
    required this.onSortChanged,
  });

  final TextEditingController controller;
  final String statusFilter;
  final String sortBy;
  final String searchMode;
  final int totalEstimate;
  final ValueChanged<String> onSearchChanged;
  final ValueChanged<String> onStatusChanged;
  final ValueChanged<String> onSortChanged;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final statusLabel = switch (statusFilter) {
      'stale' => '仅过期',
      'all' => '全部状态',
      _ => '仅生效中',
    };
    final sortLabel = switch (sortBy) {
      'hits_desc' => '曝光最多',
      'reads_desc' => '采纳最多',
      'relevance' => '相关度',
      _ => '最近更新',
    };
    final isSemantic = searchMode == 'semantic';

    return LayoutBuilder(
      builder: (context, constraints) {
        final searchField = DesktopSearchInput(
          controller: controller,
          hintText: '按标题、摘要或关联路径检索…',
          onChanged: onSearchChanged,
          suffixIcon: controller.text.isEmpty
              ? null
              : IconButton(
                  tooltip: '清空检索',
                  padding: EdgeInsets.zero,
                  constraints: const BoxConstraints(minWidth: 28, minHeight: 28),
                  onPressed: () {
                    controller.clear();
                    onSearchChanged('');
                  },
                  icon: DesktopIcon(
                    DesktopGlyph.close,
                    size: 12,
                    color: tokens.textMuted,
                  ),
                ),
        );

        final statusMenu = _CompactSelectMenu(
          width: 128,
          height: 36,
          label: statusLabel,
          current: statusFilter,
          options: const [
            (value: 'active', label: '仅生效中'),
            (value: 'stale', label: '仅过期'),
            (value: 'all', label: '全部状态'),
          ],
          onSelected: onStatusChanged,
        );

        final sortMenu = _CompactSelectMenu(
          width: 132,
          height: 36,
          label: sortLabel,
          current: sortBy,
          options: const [
            (value: 'updated_desc', label: '最近更新'),
            (value: 'reads_desc', label: '采纳最多'),
            (value: 'hits_desc', label: '曝光最多'),
            (value: 'relevance', label: '相关度'),
          ],
          onSelected: onSortChanged,
        );

        final modePill = Container(
          height: 36,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          decoration: BoxDecoration(
            color: tokens.muted.withValues(alpha: 0.25),
            borderRadius: BorderRadius.circular(DesktopRadius.md),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              DesktopIcon(
                isSemantic ? DesktopGlyph.sparkles : DesktopGlyph.search,
                size: 12,
                color: tokens.textMuted,
              ),
              const SizedBox(width: 5),
              Text(
                '${isSemantic ? '语义检索' : '关键词检索'} · $totalEstimate 条',
                style: DesktopType.caption.copyWith(
                  fontSize: 11.5,
                  color: tokens.textMuted,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
        );

        if (constraints.maxWidth >= 700) {
          return Row(
            children: [
              Expanded(child: searchField),
              const SizedBox(width: 8),
              statusMenu,
              const SizedBox(width: 8),
              sortMenu,
              const SizedBox(width: 8),
              modePill,
            ],
          );
        }
        return Wrap(
          spacing: 8,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            SizedBox(width: constraints.maxWidth, child: searchField),
            statusMenu,
            sortMenu,
            modePill,
          ],
        );
      },
    );
  }
}

final class _CompactSelectMenu extends StatelessWidget {
  const _CompactSelectMenu({
    required this.width,
    required this.height,
    required this.label,
    required this.current,
    required this.options,
    required this.onSelected,
  });

  final double width;
  final double height;
  final String label;
  final String current;
  final List<({String value, String label})> options;
  final ValueChanged<String> onSelected;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return PopupMenuButton<String>(
      onSelected: onSelected,
      itemBuilder: (_) => [
        for (final opt in options)
          PopupMenuItem<String>(
            value: opt.value,
            height: 34,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                SizedBox(
                  width: 16,
                  child: opt.value == current
                      ? DesktopIcon(
                          DesktopGlyph.check,
                          size: 13,
                          color: tokens.primary,
                        )
                      : null,
                ),
                const SizedBox(width: 6),
                Text(opt.label, style: DesktopType.caption),
              ],
            ),
          ),
      ],
      child: Container(
        width: width,
        height: height,
        padding: const EdgeInsets.symmetric(horizontal: 10),
        decoration: BoxDecoration(
          color: tokens.card,
          borderRadius: BorderRadius.circular(DesktopRadius.md),
        ),
        child: Row(
          children: [
            Expanded(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.caption.copyWith(color: tokens.textPrimary),
              ),
            ),
            DesktopIcon(
              DesktopGlyph.chevronDown,
              size: 13,
              color: tokens.textMuted,
            ),
          ],
        ),
      ),
    );
  }
}

final class _MemoryEntryCard extends StatelessWidget {
  const _MemoryEntryCard({
    required this.entry,
    required this.onTap,
    required this.onTogglePin,
    required this.onForget,
  });

  final MemoryV2Entry entry;
  final VoidCallback onTap;
  final VoidCallback onTogglePin;
  final VoidCallback onForget;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final rate = computeMemoryAdoptionRate(entry.hitCount, entry.readCount);
    final statsParts = <String>[
      '曝光 ${entry.hitCount}',
      '采纳 ${entry.readCount}',
      if (rate != null) '$rate%',
      formatMemoryRelativeTime(entry.updatedAt),
      if (entry.relatedPaths.isNotEmpty) '${entry.relatedPaths.length} 路径',
    ];

    return Material(
      color: tokens.card,
      borderRadius: BorderRadius.circular(DesktopRadius.xl),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(DesktopRadius.xl),
        hoverColor: tokens.sidebarActive.withValues(alpha: 0.3),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(DesktopRadius.xl),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Expanded(
                    child: Wrap(
                      spacing: 6,
                      runSpacing: 4,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 420),
                          child: Text(
                            entry.title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: DesktopType.body.copyWith(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w500,
                              color: tokens.textPrimary,
                            ),
                          ),
                        ),
                        MemoryDomainBadge(scope: entry.scope, compact: true),
                        MemoryKindBadge(kind: entry.kind),
                        if (entry.pinned) const MemoryPinnedBadge(),
                        if (entry.status != 'active')
                          MemoryStatusBadge(status: entry.status),
                      ],
                    ),
                  ),
                  const SizedBox(width: 12),
                  Text(
                    statsParts.join(' · '),
                    style: DesktopType.caption.copyWith(
                      fontSize: 11,
                      color: tokens.textMuted,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                  const SizedBox(width: 6),
                  PopupMenuButton<String>(
                    tooltip: '更多操作',
                    padding: EdgeInsets.zero,
                    onSelected: (action) {
                      if (action == 'detail') onTap();
                      if (action == 'pin') onTogglePin();
                      if (action == 'forget') onForget();
                    },
                    itemBuilder: (_) => [
                      const PopupMenuItem<String>(
                        value: 'detail',
                        height: 34,
                        child: Text('查看详情与全文', style: DesktopType.caption),
                      ),
                      PopupMenuItem<String>(
                        value: 'pin',
                        height: 34,
                        child: Text(
                          entry.pinned ? '取消置顶' : '设为置顶',
                          style: DesktopType.caption,
                        ),
                      ),
                      const PopupMenuDivider(),
                      PopupMenuItem<String>(
                        value: 'forget',
                        height: 34,
                        child: Text(
                          '遗忘（移入回收站）',
                          style: DesktopType.caption.copyWith(
                            color: danger.foreground,
                          ),
                        ),
                      ),
                    ],
                    child: SizedBox(
                      width: 28,
                      height: 28,
                      child: Center(
                        child: DesktopIcon(
                          DesktopGlyph.moreHorizontal,
                          size: 14,
                          color: tokens.textMuted,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
              if (entry.summary.trim().isNotEmpty) ...[
                const SizedBox(height: 6),
                Text(
                  entry.summary.trim(),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.caption.copyWith(
                    fontSize: 12,
                    color: tokens.textMuted,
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

/// 回收站视图（无 Checkbox、剩余天数倒计时、恢复 + 彻底删除防复燃弹窗）。
final class MemoryTrashView extends StatelessWidget {
  const MemoryTrashView({
    super.key,
    required this.entries,
    required this.loading,
    required this.loadingMore,
    required this.hasMore,
    required this.onRestore,
    required this.onPermanentDelete,
    required this.onPurgeExpired,
    required this.onPurgeAll,
    required this.onLoadMore,
  });

  final List<MemoryV2Entry> entries;
  final bool loading;
  final bool loadingMore;
  final bool hasMore;
  final ValueChanged<MemoryV2Entry> onRestore;
  final ValueChanged<MemoryV2Entry> onPermanentDelete;
  final VoidCallback onPurgeExpired;
  final VoidCallback onPurgeAll;
  final VoidCallback onLoadMore;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final warning = tokens.semantic(DesktopTone.warning);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          decoration: BoxDecoration(
            color: tokens.muted.withValues(alpha: 0.25),
            borderRadius: BorderRadius.circular(DesktopRadius.xl),
          ),
          child: Wrap(
            spacing: 12,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            alignment: WrapAlignment.spaceBetween,
            children: [
              Text(
                '被遗忘的记忆会保留 30 天，期间可一键恢复；过期或手动清除后将不可恢复。',
                style: DesktopType.caption.copyWith(color: tokens.textMuted),
              ),
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  DesktopButton(
                    kind: DesktopButtonKind.secondary,
                    height: 28,
                    onPressed: entries.isEmpty ? null : onPurgeExpired,
                    child: const Text('清理已过期'),
                  ),
                  const SizedBox(width: 8),
                  DesktopButton(
                    kind: DesktopButtonKind.danger,
                    height: 28,
                    onPressed: entries.isEmpty ? null : onPurgeAll,
                    child: const Text('清空回收站'),
                  ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        if (loading && entries.isEmpty)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 28),
            child: Center(child: DesktopSpinner()),
          )
        else if (entries.isEmpty)
          Container(
            padding: const EdgeInsets.symmetric(vertical: 42),
            decoration: BoxDecoration(
              color: tokens.card,
              borderRadius: BorderRadius.circular(DesktopRadius.xl),
            ),
            child: const DesktopEmpty('回收站为空', detail: '已遗忘的记忆会在此保留 30 天。'),
          )
        else ...[
          for (var i = 0; i < entries.length; i++) ...[
            Builder(
              builder: (_) {
                final entry = entries[i];
                final daysLeft = computeMemoryPurgeDaysLeft(
                  entry.purgeAt,
                  forgottenAt: entry.forgottenAt.isNotEmpty
                      ? entry.forgottenAt
                      : entry.updatedAt,
                );
                return Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 12,
                  ),
                  decoration: BoxDecoration(
                    color: tokens.card,
                    borderRadius: BorderRadius.circular(DesktopRadius.xl),
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Wrap(
                              spacing: 6,
                              runSpacing: 4,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                Text(
                                  entry.title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: DesktopType.body.copyWith(
                                    fontSize: 13.5,
                                    fontWeight: FontWeight.w500,
                                  ),
                                ),
                                MemoryDomainBadge(
                                  scope: entry.scope,
                                  compact: true,
                                ),
                                if (daysLeft != null)
                                  Container(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 6,
                                      vertical: 1.5,
                                    ),
                                    decoration: BoxDecoration(
                                      borderRadius: BorderRadius.circular(
                                        DesktopRadius.pill,
                                      ),
                                      border: Border.all(
                                        color: daysLeft <= 5
                                            ? danger.border
                                            : warning.border,
                                      ),
                                    ),
                                    child: Text(
                                      '剩余 $daysLeft 天',
                                      style: DesktopType.caption.copyWith(
                                        fontSize: 10.5,
                                        color: daysLeft <= 5
                                            ? danger.foreground
                                            : warning.foreground,
                                        fontFeatures: const [
                                          FontFeature.tabularFigures(),
                                        ],
                                      ),
                                    ),
                                  ),
                              ],
                            ),
                            if (entry.summary.trim().isNotEmpty) ...[
                              const SizedBox(height: 5),
                              Text(
                                entry.summary.trim(),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: DesktopType.caption.copyWith(
                                  color: tokens.textMuted,
                                ),
                              ),
                            ],
                          ],
                        ),
                      ),
                      const SizedBox(width: 12),
                      DesktopButton(
                        kind: DesktopButtonKind.secondary,
                        height: 28,
                        onPressed: () => onRestore(entry),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            DesktopIcon(
                              DesktopGlyph.undo2,
                              size: 12,
                              color: tokens.textPrimary,
                            ),
                            const SizedBox(width: 5),
                            const Text('恢复'),
                          ],
                        ),
                      ),
                      const SizedBox(width: 6),
                      DesktopButton(
                        kind: DesktopButtonKind.ghost,
                        height: 28,
                        onPressed: () => onPermanentDelete(entry),
                        child: Text(
                          '彻底删除',
                          style: TextStyle(color: danger.foreground),
                        ),
                      ),
                    ],
                  ),
                );
              },
            ),
            if (i + 1 < entries.length) const SizedBox(height: 8),
          ],
          if (hasMore) ...[
            const SizedBox(height: 14),
            Center(
              child: DesktopButton(
                kind: DesktopButtonKind.secondary,
                height: 32,
                onPressed: loadingMore ? null : onLoadMore,
                child: Text(loadingMore ? '加载中…' : '加载更多'),
              ),
            ),
          ],
        ],
      ],
    );
  }
}
