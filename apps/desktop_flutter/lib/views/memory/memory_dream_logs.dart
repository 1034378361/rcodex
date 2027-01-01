/// 记忆整理记录与 3 列合并对比回滚视图（1:1 对齐 Console memory-dream-logs.tsx）。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_view_parts.dart';

import 'memory_domain_badge.dart';
import 'memory_entry_list_view.dart';
import 'memory_v2_models.dart';

final class DreamLogsSection extends StatefulWidget {
  const DreamLogsSection({
    super.key,
    required this.runs,
    required this.client,
    required this.onChanged,
  });

  final List<DreamRunItem> runs;
  final MemoryV2Client client;
  final VoidCallback onChanged;

  @override
  State<DreamLogsSection> createState() => _DreamLogsSectionState();
}

class _DreamLogsSectionState extends State<DreamLogsSection> {
  String _filter = 'all';
  final _searchCtrl = TextEditingController();
  final Set<String> _expandedIds = {};
  final Map<String, DreamRunItem> _detailCache = {};
  final Set<String> _loadingIds = {};
  String? _busyId;
  String? _error;

  @override
  void initState() {
    super.initState();
    if (widget.runs.isNotEmpty) {
      final first = widget.runs.first;
      _expandedIds.add(first.id);
      if (first.merges == null) {
        _loadRunDetail(first.id);
      } else {
        _detailCache[first.id] = first;
      }
    }
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadRunDetail(String runId) async {
    if (_loadingIds.contains(runId)) return;
    setState(() => _loadingIds.add(runId));
    try {
      final detail = await widget.client.getDreamRun(runId);
      if (!mounted) return;
      setState(() {
        _detailCache[runId] = detail;
        _loadingIds.remove(runId);
      });
    } catch (err) {
      if (!mounted) return;
      setState(() {
        _loadingIds.remove(runId);
        _error = '加载批次详情失败：$err';
      });
    }
  }

  void _toggleExpand(DreamRunItem run) {
    setState(() {
      if (_expandedIds.contains(run.id)) {
        _expandedIds.remove(run.id);
      } else {
        _expandedIds.add(run.id);
        if (!_detailCache.containsKey(run.id) && run.merges == null) {
          _loadRunDetail(run.id);
        }
      }
    });
  }

  Future<void> _rollbackRun(DreamRunItem run) async {
    final ok = await showMemoryConfirmDialog(
      context,
      title: '整批回滚整理记录？',
      message:
          '将恢复该批次归并的所有 ${run.archivedSources > 0 ? run.archivedSources : run.mergedCount} 条源记忆并撤销合并结果。',
      confirmLabel: '确认整批回滚',
      destructive: true,
    );
    if (!ok || !mounted) return;
    setState(() {
      _busyId = run.id;
      _error = null;
    });
    try {
      await widget.client.rollbackDreamRun(run.id);
      if (!mounted) return;
      setState(() => _busyId = null);
      widget.onChanged();
    } catch (err) {
      if (!mounted) return;
      setState(() {
        _busyId = null;
        _error = '整批回滚失败：$err';
      });
    }
  }

  Future<void> _rollbackMerge(
    DreamRunItem run,
    DreamMergeRecordModel merge,
  ) async {
    final ok = await showMemoryConfirmDialog(
      context,
      title: '回滚此条合并？',
      message:
          '确认撤销本次合并并恢复 ${merge.sourceEntries.length} 条源记忆？合并目标「${merge.targetEntry?.title ?? ''}」将被移出。',
      confirmLabel: '确认回滚',
      destructive: true,
    );
    if (!ok || !mounted) return;
    setState(() {
      _busyId = merge.mergeId;
      _error = null;
    });
    try {
      await widget.client.rollbackDreamMerge(merge.mergeId);
      if (!mounted) return;
      setState(() => _busyId = null);
      await _loadRunDetail(run.id);
      widget.onChanged();
    } catch (err) {
      if (!mounted) return;
      setState(() {
        _busyId = null;
        _error = '回滚合并失败：$err';
      });
    }
  }

  String _triggerLabel(String trigger) => switch (trigger) {
    'scheduled' => '定时触发',
    'threshold' => '阈值触发',
    _ => '手动触发',
  };

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final q = _searchCtrl.text.trim().toLowerCase();

    final filtered = widget.runs.where((r) {
      if (_filter == 'merged' && r.mergedCount <= 0) return false;
      if (_filter == 'reverted' && !r.reverted) return false;
      if (q.isEmpty) return true;
      return r.id.toLowerCase().contains(q) ||
          r.summary.toLowerCase().contains(q) ||
          r.model.toLowerCase().contains(q);
    }).toList(growable: false);

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: tokens.card,
        borderRadius: BorderRadius.circular(DesktopRadius.xl),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 12,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            alignment: WrapAlignment.spaceBetween,
            children: [
              Text(
                '整理记录',
                style: DesktopType.title.copyWith(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                ),
              ),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  DesktopSegmentedControl<String>(
                    height: 28,
                    value: _filter,
                    onChanged: (v) => setState(() => _filter = v),
                    options: const [
                      (value: 'all', label: '全部', icon: null),
                      (value: 'merged', label: '有合并', icon: null),
                      (value: 'reverted', label: '已回滚', icon: null),
                    ],
                  ),
                  DesktopSearchInput(
                    controller: _searchCtrl,
                    width: 210,
                    hintText: '搜索批次或模型…',
                    onChanged: (_) => setState(() {}),
                  ),
                ],
              ),
            ],
          ),
          if (_error != null) ...[
            const SizedBox(height: 10),
            Text(
              _error!,
              style: DesktopType.caption.copyWith(color: danger.foreground),
            ),
          ],
          const SizedBox(height: 12),
          if (filtered.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 28),
              child: DesktopEmpty('暂无匹配的整理记录'),
            )
          else
            for (var i = 0; i < filtered.length; i++) ...[
              _buildRunRow(tokens, filtered[i]),
              if (i + 1 < filtered.length) const SizedBox(height: 8),
            ],
        ],
      ),
    );
  }

  Widget _buildRunRow(RcodexDesktopTokens tokens, DreamRunItem run) {
    final danger = tokens.semantic(DesktopTone.danger);
    final expanded = _expandedIds.contains(run.id);
    final detail = _detailCache[run.id] ?? run;
    final merges = detail.merges;
    final loadingDetail = _loadingIds.contains(run.id);
    final durationSec = run.durationMs != null
        ? '${(run.durationMs! / 1000).toStringAsFixed(1)}s'
        : '—';

    final statusBadge = run.reverted
        ? const DesktopBadge('已回滚', tone: DesktopTone.neutral, outlined: true)
        : (run.status == 'running'
              ? const DesktopBadge('整理中', tone: DesktopTone.info)
              : (run.status == 'failed'
                    ? const DesktopBadge('失败', tone: DesktopTone.danger)
                    : const DesktopBadge('已完成', tone: DesktopTone.success)));

    return Container(
      decoration: BoxDecoration(
        color: tokens.canvas,
        borderRadius: BorderRadius.circular(DesktopRadius.lg),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          InkWell(
            onTap: () => _toggleExpand(run),
            borderRadius: BorderRadius.circular(DesktopRadius.lg),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              child: Row(
                children: [
                  DesktopIcon(
                    expanded
                        ? DesktopGlyph.chevronDown
                        : DesktopGlyph.chevronRight,
                    size: 14,
                    color: tokens.textMuted,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Wrap(
                      spacing: 8,
                      runSpacing: 4,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(
                          formatMemoryRelativeTime(run.startedAt),
                          style: DesktopType.caption.copyWith(
                            fontWeight: FontWeight.w600,
                            color: tokens.textPrimary,
                          ),
                        ),
                        DesktopBadge(
                          _triggerLabel(run.trigger),
                          outlined: true,
                        ),
                        statusBadge,
                        Text(
                          '扫描 ${run.scannedCount} · 归并 ${run.archivedSources} → 产出 ${run.mergedCount} · 耗时 $durationSec',
                          style: DesktopType.caption.copyWith(
                            fontSize: 11.5,
                            color: tokens.textMuted,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (!run.reverted && run.mergedCount > 0)
                    DesktopButton(
                      kind: DesktopButtonKind.ghost,
                      height: 26,
                      onPressed: _busyId == run.id
                          ? null
                          : () => _rollbackRun(run),
                      child: Text(
                        '整批回滚',
                        style: TextStyle(color: danger.foreground),
                      ),
                    ),
                ],
              ),
            ),
          ),
          if (expanded) ...[
            Divider(height: 1, color: tokens.drawerHairline),
            Padding(
              padding: const EdgeInsets.all(14),
              child: loadingDetail
                  ? const Center(
                      child: Padding(
                        padding: EdgeInsets.symmetric(vertical: 12),
                        child: DesktopSpinner(size: 16),
                      ),
                    )
                  : (merges == null || merges.isEmpty)
                  ? Text(
                      run.summary.isNotEmpty ? run.summary : '本批次未产生需要合并的记忆簇。',
                      style: DesktopType.caption.copyWith(
                        color: tokens.textMuted,
                      ),
                    )
                  : Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        for (var i = 0; i < merges.length; i++) ...[
                          _buildMergeComparisonCard(tokens, run, merges[i]),
                          if (i + 1 < merges.length) const SizedBox(height: 10),
                        ],
                      ],
                    ),
            ),
          ],
        ],
      ),
    );
  }

  /// 3 列合并对比：左源记忆 → 中箭头 → 右目标记忆 + 合并理由 + 回滚此条。
  Widget _buildMergeComparisonCard(
    RcodexDesktopTokens tokens,
    DreamRunItem run,
    DreamMergeRecordModel merge,
  ) {
    final danger = tokens.semantic(DesktopTone.danger);
    final success = tokens.semantic(DesktopTone.success);

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: tokens.card,
        borderRadius: BorderRadius.circular(DesktopRadius.lg),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              MemoryDomainBadge(scope: merge.scope, compact: true),
              const SizedBox(width: 6),
              DesktopBadge(
                '相似度 ${(merge.avgSimilarity * 100).toStringAsFixed(0)}%',
                tone: DesktopTone.info,
                outlined: true,
              ),
              if (merge.savedTokensEstimate > 0) ...[
                const SizedBox(width: 6),
                Text(
                  '节省约 ${merge.savedTokensEstimate} tokens',
                  style: DesktopType.caption.copyWith(
                    fontSize: 11,
                    color: success.foreground,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ],
              const Spacer(),
              if (merge.rolledBack)
                const DesktopBadge('已回滚此条', outlined: true)
              else
                DesktopButton(
                  kind: DesktopButtonKind.secondary,
                  height: 24,
                  onPressed: _busyId == merge.mergeId
                      ? null
                      : () => _rollbackMerge(run, merge),
                  child: Text(
                    '回滚此条',
                    style: TextStyle(fontSize: 11, color: danger.foreground),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 10),
          LayoutBuilder(
            builder: (context, constraints) {
              final sourcesBox = Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: tokens.muted.withValues(alpha: 0.25),
                  borderRadius: BorderRadius.circular(DesktopRadius.md),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '被归并的源记忆（${merge.sourceEntries.length} 条）',
                      style: DesktopType.caption.copyWith(
                        fontSize: 10.5,
                        color: tokens.textMuted,
                      ),
                    ),
                    const SizedBox(height: 6),
                    for (final s in merge.sourceEntries) ...[
                      Text(
                        s.title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.caption.copyWith(
                          fontWeight: FontWeight.w500,
                          color: tokens.textPrimary,
                        ),
                      ),
                      if (s.abstract.isNotEmpty)
                        Text(
                          s.abstract,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: DesktopType.caption.copyWith(
                            fontSize: 11,
                            color: tokens.textMuted,
                          ),
                        ),
                      const SizedBox(height: 4),
                    ],
                  ],
                ),
              );

              final targetBox = Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: success.soft.withValues(alpha: 0.35),
                  borderRadius: BorderRadius.circular(DesktopRadius.md),
                  border: Border.all(color: success.border),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '合并后的目标记忆',
                      style: DesktopType.caption.copyWith(
                        fontSize: 10.5,
                        color: success.foreground,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      merge.targetEntry?.title ?? '—',
                      style: DesktopType.caption.copyWith(
                        fontWeight: FontWeight.w600,
                        color: tokens.textPrimary,
                      ),
                    ),
                    if ((merge.targetEntry?.abstract ?? '').isNotEmpty) ...[
                      const SizedBox(height: 3),
                      Text(
                        merge.targetEntry!.abstract,
                        maxLines: 3,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.caption.copyWith(
                          fontSize: 11.5,
                          color: tokens.textMuted,
                          height: 1.45,
                        ),
                      ),
                    ],
                    if (merge.reason.isNotEmpty) ...[
                      const SizedBox(height: 6),
                      Text(
                        '合并理由：${merge.reason}',
                        style: DesktopType.caption.copyWith(
                          fontSize: 11,
                          color: success.foreground,
                        ),
                      ),
                    ],
                  ],
                ),
              );

              if (constraints.maxWidth >= 600) {
                return Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    Expanded(flex: 5, child: sourcesBox),
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                      child: DesktopIcon(
                        DesktopGlyph.arrowRight,
                        size: 16,
                        color: tokens.textMuted,
                      ),
                    ),
                    Expanded(flex: 5, child: targetBox),
                  ],
                );
              }
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  sourcesBox,
                  const SizedBox(height: 8),
                  Center(
                    child: DesktopIcon(
                      DesktopGlyph.arrowDown,
                      size: 16,
                      color: tokens.textMuted,
                    ),
                  ),
                  const SizedBox(height: 8),
                  targetBox,
                ],
              );
            },
          ),
        ],
      ),
    );
  }
}
