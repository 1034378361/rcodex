/// 存储空间管理卡片（对齐 Wave 3 UI 2.2 / UX 2.2）。
/// - 6 色圆角占比条 + 等宽字节数；
/// - 强制两阶段「Dry-Run 预览 → 长按高危确认执行」清理护栏，防 409 并发与失败作废旧预览。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/system_storage.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';

final class StorageManagementCard extends StatefulWidget {
  const StorageManagementCard({super.key, required this.data});

  final DesktopData? data;

  @override
  State<StorageManagementCard> createState() => _StorageManagementCardState();
}

final class _StorageManagementCardState extends State<StorageManagementCard> {
  StorageSummaryModel? _summary;
  StorageCleanupResponseModel? _preview;
  final Set<String> _selected = <String>{};
  final _previewFocus = FocusNode();
  bool _loading = false;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    unawaited(_load(refresh: false));
  }

  @override
  void didUpdateWidget(covariant StorageManagementCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      _selected.clear();
      _summary = null;
      _preview = null;
      _error = null;
      _busy = false;
      unawaited(_load(refresh: false));
    }
  }

  @override
  void dispose() {
    _previewFocus.dispose();
    super.dispose();
  }

  Future<void> _load({required bool refresh}) async {
    final data = widget.data;
    if (data == null) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final summary = await data.api.fetchStorageSummary(
        data.endpoint,
        refresh: refresh,
      );
      if (!mounted || !identical(widget.data, data)) return;
      final validIds = summary.categories
          .where((c) => c.isSafeCleanCandidate)
          .map((c) => c.id)
          .toSet();
      setState(() {
        _summary = summary;
        _selected.removeWhere((id) => !validIds.contains(id));
        _loading = false;
      });
    } catch (e) {
      if (!mounted || !identical(widget.data, data)) return;
      setState(() {
        _loading = false;
        _error = '$e';
      });
    }
  }

  Future<void> _runDryRun() async {
    final data = widget.data;
    if (data == null || _busy || _selected.isEmpty) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final res = await data.api.runStorageCleanup(
        data.endpoint,
        mode: 'dry_run',
        categoryIds: _selected.toList(growable: false),
      );
      if (!mounted || !identical(widget.data, data)) return;
      setState(() {
        _preview = res;
        _busy = false;
      });
      _previewFocus.requestFocus();
    } catch (e) {
      if (!mounted || !identical(widget.data, data)) return;
      setState(() {
        _busy = false;
        _preview = null;
        _error = '$e';
      });
    }
  }

  Future<void> _executeCleanup() async {
    final data = widget.data;
    if (data == null || _busy || _preview == null || _selected.isEmpty) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final res = await data.api.runStorageCleanup(
        data.endpoint,
        mode: 'execute',
        categoryIds: _selected.toList(growable: false),
      );
      if (!mounted || !identical(widget.data, data)) return;
      setState(() {
        _preview = null;
        _selected.clear();
        _busy = false;
      });
      desktopToast(
        context,
        '已释放 ${formatDiskSpaceLabel(res.reclaimedBytes)}（清理 ${res.deletedCount} 项）',
        tone: DesktopTone.success,
      );
      await _load(refresh: true);
    } catch (e) {
      if (!mounted || !identical(widget.data, data)) return;
      // 失败必须立即作废旧预览，要求重新预览再清理。
      setState(() {
        _preview = null;
        _busy = false;
        _error = '$e';
      });
    }
  }

  Future<void> _togglePolicy({
    bool? autoReclaimWorktrees,
    bool? compressColdArchives,
  }) async {
    final data = widget.data;
    if (data == null || _busy) return;
    setState(() => _busy = true);
    try {
      await data.api.updateStoragePolicy(data.endpoint, {
        'autoReclaimWorktrees': ?autoReclaimWorktrees,
        'compressColdArchives': ?compressColdArchives,
      });
      if (!mounted || !identical(widget.data, data)) return;
      await _load(refresh: false);
      if (mounted && identical(widget.data, data)) {
        setState(() => _busy = false);
        desktopToast(context, '已保存存储回收策略', tone: DesktopTone.success);
      }
    } catch (e) {
      if (mounted && identical(widget.data, data)) {
        setState(() {
          _busy = false;
          _error = '$e';
        });
      }
    }
  }

  Color _categoryColor(RcodexDesktopTokens tokens, String id) => switch (id) {
    'plugins' => tokens.chart1,
    'profile_cache' => tokens.chart2,
    'history_backups' => tokens.chart3,
    'botgroup_worktrees' => tokens.chart4,
    'botgroup_archives' => tokens.chart5,
    _ => tokens.textMuted,
  };

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (widget.data == null) {
      return const DesktopEmpty('连接 Gateway 后可查看与清理存储空间');
    }
    if (_loading && _summary == null) {
      return const DesktopLoading(rows: 3);
    }
    final summary = _summary;
    final warning = tokens.semantic(DesktopTone.warning);
    final danger = tokens.semantic(DesktopTone.danger);
    final disk = summary?.disk;
    final total = summary?.rcodexTotalBytes ?? 0;

    return DesktopSurface(
      elevation: DesktopElevation.l2,
      radius: DesktopRadius.xxl,
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Text('存储空间管理', style: DesktopType.title),
              const SizedBox(width: 8),
              if (summary != null)
                DesktopBadge(
                  '总计 ${formatDiskSpaceLabel(total)} · 可回收 ${formatDiskSpaceLabel(summary.reclaimableBytes)}',
                ),
              const Spacer(),
              DesktopIconAction(
                DesktopGlyph.refresh,
                '重新扫描存储',
                _loading ? null : () => _load(refresh: true),
              ),
            ],
          ),
          if (disk != null && disk.lowSpace) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: warning.soft,
                borderRadius: BorderRadius.circular(DesktopRadius.md),
              ),
              child: Text(
                '磁盘余量紧张：仅剩 ${formatDiskSpaceLabel(disk.freeBytes)}（已用 ${disk.usedPercent.toStringAsFixed(1)}%）',
                style: DesktopType.caption.copyWith(
                  fontFeatures: DesktopType.figures,
                  color: warning.foreground,
                ),
              ),
            ),
          ],
          if (_error != null) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: danger.soft,
                borderRadius: BorderRadius.circular(DesktopRadius.md),
              ),
              child: Text(
                _error!,
                style: DesktopType.caption.copyWith(color: danger.foreground),
              ),
            ),
          ],
          if (summary != null && summary.categories.isNotEmpty) ...[
            const SizedBox(height: 12),
            ClipRRect(
              borderRadius: BorderRadius.circular(999),
              child: SizedBox(
                height: 8,
                child: Row(
                  children: [
                    for (final cat in summary.categories)
                      if (cat.bytes > 0 && total > 0)
                        Expanded(
                          flex: ((cat.bytes / total) * 1000).round().clamp(1, 1000),
                          child: ColoredBox(color: _categoryColor(tokens, cat.id)),
                        ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 12),
            for (final cat in summary.categories) _buildCategoryRow(tokens, cat),
            const SizedBox(height: 10),
            Row(
              children: [
                DesktopButton(
                  height: 30,
                  kind: DesktopButtonKind.secondary,
                  onPressed: _busy || _selected.isEmpty ? null : _runDryRun,
                  child: Text(_busy ? '处理中…' : '预览待清理项'),
                ),
                const SizedBox(width: 10),
                if (_preview != null)
                  DesktopHoldConfirmButton(
                    label: '长按确认清理',
                    height: 30,
                    enabled: !_busy,
                    onConfirmed: _executeCleanup,
                  ),
              ],
            ),
            if (_preview != null) ...[
              const SizedBox(height: 10),
              _buildPreviewWell(tokens, _preview!),
            ],
            const SizedBox(height: 12),
            Divider(height: 1, color: tokens.borderSubtle),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: Text(
                    '自动回收闲置工作树（>${summary.policy.worktreeIdleDays} 天）',
                    style: DesktopType.caption,
                  ),
                ),
                DesktopSwitch(
                  value: summary.policy.autoReclaimWorktrees,
                  onChanged: _busy
                      ? null
                      : (v) => _togglePolicy(autoReclaimWorktrees: v),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Row(
              children: [
                const Expanded(
                  child: Text('自动压缩冷归档日志', style: DesktopType.caption),
                ),
                DesktopSwitch(
                  value: summary.policy.compressColdArchives,
                  onChanged: _busy
                      ? null
                      : (v) => _togglePolicy(compressColdArchives: v),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildCategoryRow(RcodexDesktopTokens tokens, StorageCategoryModel cat) {
    final canSelect = cat.isSafeCleanCandidate;
    final checked = _selected.contains(cat.id);
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(
        children: [
          SizedBox(
            width: 24,
            height: 24,
            child: Checkbox(
              value: canSelect ? checked : false,
              onChanged: canSelect && !_busy
                  ? (v) => setState(() {
                      _preview = null;
                      if (v == true) {
                        _selected.add(cat.id);
                      } else {
                        _selected.remove(cat.id);
                      }
                    })
                  : null,
            ),
          ),
          const SizedBox(width: 6),
          Container(
            width: 8,
            height: 8,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: _categoryColor(tokens, cat.id),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(cat.label, style: DesktopType.ui),
          ),
          if (!canSelect)
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: Text(
                '仅查看',
                style: DesktopType.micro.copyWith(color: tokens.textMuted),
              ),
            ),
          Text(
            formatDiskSpaceLabel(cat.bytes),
            style: DesktopType.caption.copyWith(
              fontFeatures: DesktopType.figures,
              color: tokens.textSecondary,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildPreviewWell(
    RcodexDesktopTokens tokens,
    StorageCleanupResponseModel preview,
  ) {
    return Focus(
      focusNode: _previewFocus,
      child: DesktopSurface(
        elevation: DesktopElevation.well,
        radius: DesktopRadius.md,
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              '待清理项 ${preview.totalPlannedCount} · 预计释放 ${formatDiskSpaceLabel(preview.estimatedBytes)}',
              style: DesktopType.ui.copyWith(
                fontFeatures: DesktopType.figures,
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 6),
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 208),
              child: DesktopScrollEdgeFade(
                child: ListView.builder(
                  shrinkWrap: true,
                  itemCount: preview.plannedItems.length,
                  itemBuilder: (context, idx) {
                    final item = preview.plannedItems[idx];
                    return Padding(
                      padding: const EdgeInsets.symmetric(vertical: 2),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              item.label.isNotEmpty ? item.label : item.path,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: DesktopType.code.copyWith(fontSize: 11),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Text(
                            formatDiskSpaceLabel(item.bytes),
                            style: DesktopType.micro.copyWith(
                              fontFeatures: DesktopType.figures,
                            ),
                          ),
                        ],
                      ),
                    );
                  },
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
