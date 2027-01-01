/// 协作群列表侧栏（BG-01：288px/64px 折叠、2×2 拼格头像、互斥状态角标与排序）。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'botgroup_ui_helpers.dart';

part 'botgroup_directory_item.dart';

final class DesktopBotGroupSidebar extends StatefulWidget {
  const DesktopBotGroupSidebar({
    super.key,
    required this.groups,
    required this.selectedGroupId,
    required this.endpoint,
    required this.collapsed,
    required this.loading,
    required this.onToggleCollapsed,
    required this.onSelect,
    required this.onCreateGroup,
    this.onOpenMarketplace,
    this.error,
    this.onRetry,
    this.onPending,
  });

  final List<BotGroupModel> groups;
  final String? selectedGroupId;
  final AuthConfig endpoint;
  final bool collapsed;
  final bool loading;
  final VoidCallback onToggleCollapsed;
  final ValueChanged<BotGroupModel> onSelect;
  final VoidCallback onCreateGroup;
  final VoidCallback? onOpenMarketplace;

  final String? error;
  final VoidCallback? onRetry, onPending;
  @override
  State<DesktopBotGroupSidebar> createState() => _SidebarState();
}

class _SidebarState extends State<DesktopBotGroupSidebar> {
  final search = TextEditingController();
  final focus = FocusNode();
  bool pending = false;
  int _total = 0;
  // 与 Console group-directory.pendingCount 一致，审批和输入请求独立排序。
  static int _count(BotGroupModel g) {
    final stats = g.stats;
    if (stats.pendingAskCount > 0) return stats.pendingAskCount;
    if (stats.hasPendingAsksField || stats.pendingAsks.isNotEmpty) {
      return stats.pendingAsks.length;
    }
    return stats.pendingAsk ? 1 : 0;
  }

  void _clearFilters() {
    setState(() {
      search.clear();
      pending = false;
    });
    focus.requestFocus();
  }

  @override
  void dispose() {
    search.dispose();
    focus.dispose();
    super.dispose();
  }

  // 流式正文更新时复用排序结果，只在群列表或过滤条件变化时重算。
  (List<BotGroupModel>, bool, String)? _filterKey;
  List<BotGroupModel> _filtered = const [];
  List<BotGroupModel> _rows(String needle) {
    final onlyPending = pending && !widget.collapsed;
    final key = (widget.groups, onlyPending, needle);
    if (_filterKey == key) return _filtered;
    _filterKey = key;
    _total = 0;
    final rows = widget.groups.where((g) {
      final count = _count(g);
      _total += count;
      if (onlyPending && count == 0) return false;
      return needle.isEmpty ||
          [
            g.name,
            g.description,
            g.stats.lastMessagePreview,
            if (count > 0) ...[
              '待拍板',
              g.stats.pendingAskQuestion,
              ...g.stats.pendingAsks.map((a) => a.question),
            ],
            g.stats.activeWorkerSummary,
            _BotGroupRailItem._resolveSubtitle(g),
          ].any((v) => v?.toLowerCase().contains(needle) ?? false);
    }).toList()..sort(_compare);
    return _filtered = rows;
  }

  @override
  Widget build(BuildContext context) {
    final compact = widget.collapsed;
    final needle = search.text.trim().toLowerCase();
    final rows = _rows(compact ? '' : needle);
    final headers = buildGatewayImageHeaders(widget.endpoint);
    Widget button(String label, DesktopGlyph glyph, VoidCallback? action) =>
        DesktopButton.icon(
          tooltip: label,
          size: 32,
          kind: DesktopButtonKind.ghost,
          onPressed: action,
          child: DesktopIcon(glyph, size: 16),
        );
    final add = button('新建协作群', DesktopGlyph.plus, widget.onCreateGroup);
    final market = button('人才市场', DesktopGlyph.store, widget.onOpenMarketplace);
    final asks = button('待拍板汇总', DesktopGlyph.shieldAlert, widget.onPending);
    final list = ListView.builder(
      padding: const EdgeInsets.all(8),
      itemCount: rows.length,
      itemBuilder: (_, i) {
        final g = rows[i];
        return _BotGroupRailItem(
          group: g,
          selected: g.id == widget.selectedGroupId,
          collapsed: compact,
          endpoint: widget.endpoint,
          imageHeaders: headers,
          onTap: () => widget.onSelect(g),
        );
      },
    );
    final retry = TextButton(
      onPressed: widget.loading ? null : widget.onRetry,
      child: const Text('重试'),
    );
    return ListenableBuilder(
      listenable: focus,
      builder: (_, _) => DesktopDirectoryRailShell(
        collapsed: compact,
        searchFocused: focus.hasFocus,
        header: Row(
          children: [
            if (!compact) ...[
              Expanded(
                child: Text(
                  '协作群',
                  style: DesktopType.body.copyWith(
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              add,
            ],
            button(
              compact ? '展开协作群列表' : '收起侧栏',
              compact ? DesktopGlyph.chevronsRight : DesktopGlyph.chevronsLeft,
              widget.onToggleCollapsed,
            ),
          ],
        ),
        compactChild: Column(
          children: [
            add,
            if (widget.onOpenMarketplace != null) market,
            if (widget.onPending != null) asks,
            if (widget.error != null)
              Tooltip(message: widget.error!, child: retry),
            Expanded(child: list),
          ],
        ),
        child: Column(
          children: [
            if (widget.groups.isNotEmpty) ...[
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 12),
                child: DesktopSearchInput(
                  controller: search,
                  focusNode: focus,
                  hintText: '搜索协作群',
                  onChanged: (_) => setState(() {}),
                  suffixIcon: needle.isEmpty
                      ? null
                      : button(
                          '清除搜索',
                          DesktopGlyph.close,
                          () => setState(search.clear),
                        ),
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 10, 12, 2),
                child: Row(
                  children: [
                    Expanded(
                      child: DesktopSegmentedControl<bool>(
                        expand: true,
                        value: pending,
                        options: [
                          (value: false, label: '全部', icon: null),
                          (
                            value: true,
                            label: _total > 0 ? '待拍板 $_total' : '待拍板',
                            icon: null,
                          ),
                        ],
                        onChanged: (v) => setState(() => pending = v),
                      ),
                    ),
                    if (widget.onPending != null) asks,
                    if (widget.onOpenMarketplace != null) market,
                  ],
                ),
              ),
            ],
            if (widget.error != null)
              Padding(
                padding: const EdgeInsets.only(left: 12),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Expanded(
                      child: Tooltip(
                        message: widget.error!,
                        child: Text(
                          widget.error!,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ),
                    retry,
                  ],
                ),
              ),
            Expanded(
              child: rows.isNotEmpty
                  ? list
                  : Center(
                      child: widget.groups.isNotEmpty
                          ? Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                const Text('没有匹配的协作群'),
                                TextButton(
                                  onPressed: _clearFilters,
                                  child: const Text('清除筛选'),
                                ),
                              ],
                            )
                          : widget.loading
                          ? const DesktopSpinner(size: 18)
                          : widget.error != null
                          ? const SizedBox.shrink()
                          : Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                if (widget.onOpenMarketplace != null)
                                  TextButton(
                                    onPressed: widget.onOpenMarketplace,
                                    child: const Text('人才市场'),
                                  ),
                                TextButton(
                                  onPressed: widget.onCreateGroup,
                                  child: const Text('空白新建'),
                                ),
                              ],
                            ),
                    ),
            ),
          ],
        ),
      ),
    );
  }

  static int _compare(BotGroupModel a, BotGroupModel b) {
    int priorityOf(BotGroupModel g) {
      if (_count(g) > 0) return 4;
      if (g.stats.pendingApprovalCount > 0 || g.stats.pendingInputCount > 0) {
        return 3;
      }
      if (g.stats.activeWorkerCount > 0) return 2;
      return 1;
    }

    final pCmp = priorityOf(b).compareTo(priorityOf(a));
    if (pCmp != 0) return pCmp;
    final aTime = a.stats.lastMessageAt ?? a.updatedAt ?? a.createdAt ?? '';
    final bTime = b.stats.lastMessageAt ?? b.updatedAt ?? b.createdAt ?? '';
    return bTime.compareTo(aTime);
  }
}
