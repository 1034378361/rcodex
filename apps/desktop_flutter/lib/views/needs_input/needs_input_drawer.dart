/// 全局「待我处理」聚合抽屉 UI（对齐 Wave 1 UX/UI 规范：460px、L2 手风琴、L3 禁内联、allowAlways 长按防误触、350ms 完成态退场）。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/needs_input.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_needs_input_store.dart';
import '../desktop_view_parts.dart';
import 'needs_input_policy.dart';

part 'needs_input_card.dart';

final class DesktopNeedsInputDrawer extends StatefulWidget {
  const DesktopNeedsInputDrawer({
    super.key,
    required this.store,
    required this.onClose,
    required this.onJumpToItem,
    this.onOpenTaskBoard,
  });

  final DesktopNeedsInputStore store;
  final VoidCallback onClose;
  final ValueChanged<NeedsInputItemModel> onJumpToItem;
  final VoidCallback? onOpenTaskBoard;

  @override
  State<DesktopNeedsInputDrawer> createState() =>
      _DesktopNeedsInputDrawerState();
}

final class _DesktopNeedsInputDrawerState
    extends State<DesktopNeedsInputDrawer> {
  String _filterKind = 'all';
  String? _expandedId;
  int? _selectedOptionIndex;
  bool _summaryExpanded = false;
  final Set<String> _completedIds = {};
  final Map<String, NeedsInputItemModel> _pendingDeferredItems = {};
  final Map<String, Timer> _exitTimers = {};
  Timer? _clockTimer;
  void _updateView(VoidCallback change) => setState(change);
  @override
  void initState() {
    super.initState();
    widget.store.addListener(_onStoreChanged);
    _ensureDefaultExpanded();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && DesktopMotion.shouldRunAmbientLoop(context)) {
        _clockTimer = Timer.periodic(const Duration(seconds: 1), (_) {
          if (mounted) setState(() {});
        });
      }
    });
  }

  @override
  void didUpdateWidget(covariant DesktopNeedsInputDrawer oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.store != widget.store) {
      oldWidget.store.removeListener(_onStoreChanged);
      widget.store.addListener(_onStoreChanged);
      _ensureDefaultExpanded();
    }
  }

  @override
  void dispose() {
    _clockTimer?.cancel();
    for (final timer in _exitTimers.values) {
      timer.cancel();
    }
    _exitTimers.clear();
    // 抽屉关闭时异步补结算仍在 350ms 绿勾退场中的条目，避免在 unmount 锁定期间同步触发 notifyListeners。
    final deferred = _pendingDeferredItems.values.toList(growable: false);
    _pendingDeferredItems.clear();
    if (deferred.isNotEmpty) {
      unawaited(
        Future.microtask(() {
          for (final item in deferred) {
            widget.store.completeDeferredRemoval(item);
          }
        }),
      );
    }
    widget.store.removeListener(_onStoreChanged);
    super.dispose();
  }

  void _onStoreChanged() {
    if (!mounted) return;
    _ensureDefaultExpanded();
    setState(() {});
  }

  List<NeedsInputItemModel> _filteredItems() {
    final all = widget.store.items;
    if (_filterKind == 'all') return all;
    return all.where((item) => item.kind == _filterKind).toList(growable: false);
  }

  void _ensureDefaultExpanded() {
    final list = _filteredItems();
    if (list.isEmpty) {
      _expandedId = null;
      return;
    }
    if (_expandedId == null || !list.any((i) => i.id == _expandedId)) {
      _expandedId = list.first.id;
      _selectedOptionIndex = null;
      _summaryExpanded = false;
    }
  }

  void _selectCard(String id) {
    if (widget.store.hasResolving) return;
    setState(() {
      if (_expandedId == id) {
        _expandedId = null;
      } else {
        _expandedId = id;
      }
      _selectedOptionIndex = null;
      _summaryExpanded = false;
    });
  }

  Future<void> _submit(
    NeedsInputItemModel item, {
    required int index,
    String decision = '',
  }) async {
    final feedbackDelay = DesktopMotion.resolve(
      context,
      const Duration(milliseconds: 350),
    );
    final res = await widget.store.resolve(
      item,
      index: index,
      decision: decision,
      deferRemove: feedbackDelay > Duration.zero,
    );
    if (!mounted) return;
    if (!res.ok) {
      desktopToast(context, res.error ?? '提交失败，请重试', tone: DesktopTone.danger);
      return;
    }
    if (res.alreadyResolved) {
      desktopToast(context, '已在其他设备处理或已失效');
      return;
    }
    if (feedbackDelay == Duration.zero) {
      _ensureDefaultExpanded();
      return;
    }
    setState(() {
      _completedIds.add(item.id);
      _pendingDeferredItems[item.id] = item;
    });
    _exitTimers.remove(item.id)?.cancel();
    _exitTimers[item.id] = Timer(feedbackDelay, () {
      _exitTimers.remove(item.id);
      final pending = _pendingDeferredItems.remove(item.id);
      if (pending != null) {
        widget.store.completeDeferredRemoval(pending);
      }
      if (!mounted) return;
      setState(() {
        _completedIds.remove(item.id);
        _ensureDefaultExpanded();
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final store = widget.store;
    final locked = store.hasResolving;
    final list = _filteredItems();
    final kindCounts = <String, int>{};
    for (final item in store.items) {
      kindCounts[item.kind] = (kindCounts[item.kind] ?? 0) + 1;
    }

    return DesktopSheetOverlay(
      dismissible: !locked,
      onClose: locked ? () {} : widget.onClose,
      child: DesktopSheetShell(
        width: 460,
        showHeaderDivider: true,
        onClose: locked ? () {} : widget.onClose,
        header: Row(
          children: [
            Text(
              '待我处理 ${store.totalPendingCount}',
              style: DesktopType.title.copyWith(
                fontFeatures: DesktopType.figures,
                color: tokens.textPrimary,
              ),
            ),
            const SizedBox(width: 10),
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(
                color: tokens.semantic(DesktopTone.success).base,
                shape: BoxShape.circle,
              ),
            ),
            const SizedBox(width: 5),
            Text(
              '运行中 ${store.runningSummary}',
              style: DesktopType.caption.copyWith(
                fontFeatures: DesktopType.figures,
                color: tokens.textMuted,
              ),
            ),
          ],
        ),
        body: ColoredBox(
          color: tokens.dark
              ? tokens.surfaceL1.withValues(alpha: 0.55)
              : tokens.surfaceWell.withValues(alpha: 0.45),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (store.totalPendingCount >= 4)
                _buildFilterStrip(tokens, kindCounts),
              if (!store.connected)
                _buildStatusBanner(
                  tokens,
                  '连接中断，正在重连（暂不可提交）',
                  onTap: () => unawaited(store.refresh(force: true)),
                )
              else if (store.error != null)
                _buildStatusBanner(
                  tokens,
                  '加载失败，点击重试：${store.error}',
                  onTap: () => unawaited(store.refresh(force: true)),
                )
              else if (store.staleNotice != null)
                _buildStatusBanner(
                  tokens,
                  store.staleNotice!,
                  onTap: store.clearStaleNotice,
                )
              else if (store.truncated)
                _buildStatusBanner(tokens, '待办较多，仅显示前 100 项'),
              Expanded(
                child: store.loading && store.items.isEmpty
                    ? const Center(child: DesktopSpinner())
                    : list.isEmpty
                    ? _buildEmptyState(tokens, store.runningSummary)
                    : DesktopScrollEdgeFade(
                        child: ListView.separated(
                          padding: const EdgeInsets.fromLTRB(16, 12, 16, 20),
                          itemCount: list.length,
                          separatorBuilder: (_, _) => const SizedBox(height: 8),
                          itemBuilder: (_, index) => _buildCard(
                            tokens,
                            list[index],
                            store,
                          ),
                        ),
                      ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildFilterStrip(
    RcodexDesktopTokens tokens,
    Map<String, int> counts,
  ) {
    final options = <(String, String, int)>[
      ('all', '全部', widget.store.items.length),
      if ((counts['approval'] ?? 0) > 0)
        ('approval', '审批', counts['approval']!),
      if ((counts['input_request'] ?? 0) > 0)
        ('input_request', '提问', counts['input_request']!),
      if ((counts['botgroup_ask'] ?? 0) > 0)
        ('botgroup_ask', '待拍板', counts['botgroup_ask']!),
      if ((counts['computer_use_takeover'] ?? 0) > 0)
        ('computer_use_takeover', '人工接管', counts['computer_use_takeover']!),
    ];
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
      child: Wrap(
        spacing: 6,
        runSpacing: 6,
        children: [
          for (final (key, label, count) in options)
            _FilterCapsule(
              label: '$label $count',
              selected: _filterKind == key,
              onTap: widget.store.hasResolving
                  ? null
                  : () => setState(() {
                      _filterKind = key;
                      _ensureDefaultExpanded();
                    }),
            ),
        ],
      ),
    );
  }

  Widget _buildStatusBanner(
    RcodexDesktopTokens tokens,
    String text, {
    VoidCallback? onTap,
  }) => Padding(
    padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
    child: GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(
          color: tokens.surfaceWell,
          borderRadius: BorderRadius.circular(DesktopRadius.md),
        ),
        child: Text(
          text,
          style: DesktopType.caption.copyWith(color: tokens.textSecondary),
        ),
      ),
    ),
  );

  Widget _buildEmptyState(RcodexDesktopTokens tokens, int runningCount) =>
      Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              DesktopIcon(
                DesktopGlyph.checkCircle2,
                size: 28,
                color: tokens.textMuted,
              ),
              const SizedBox(height: 10),
              Text(
                '全部处理完毕',
                style: DesktopType.body.copyWith(
                  fontWeight: FontWeight.w500,
                  color: tokens.textPrimary,
                ),
              ),
              if (widget.onOpenTaskBoard != null) ...[
                const SizedBox(height: 14),
                DesktopButton(
                  kind: DesktopButtonKind.secondary,
                  onPressed: () {
                    widget.onClose();
                    widget.onOpenTaskBoard!();
                  },
                  child: Text(
                    runningCount > 0 ? '查看运行中任务（$runningCount）' : '查看任务看板',
                  ),
                ),
              ],
            ],
          ),
        ),
      );

}
