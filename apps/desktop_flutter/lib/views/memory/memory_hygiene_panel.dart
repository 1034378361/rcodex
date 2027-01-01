/// 记忆卫生清理面板（对齐 Wave 3 UI 3.4 / UX 3.4）。
/// - 三分类分段（陈旧 / 冲突 / 置顶优化），切换自动清空勾选，单批上限 50 条；
/// - 严格使用 `partitionPinnedActionResponse` 分流 `succeeded`/`skipped`；
/// - 置顶高危操作必须经 `DesktopHoldConfirmButton` 长按确认，零造假。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/memory_hygiene.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';

enum MemoryHygieneTab {
  stale('陈旧'),
  conflicts('冲突'),
  pinned('置顶优化');

  const MemoryHygieneTab(this.label);
  final String label;
}

final class MemoryHygienePanel extends StatefulWidget {
  const MemoryHygienePanel({super.key, required this.data});

  final DesktopData? data;

  @override
  State<MemoryHygienePanel> createState() => _MemoryHygienePanelState();
}

final class _MemoryHygienePanelState extends State<MemoryHygienePanel> {
  MemoryHygieneTab _tab = MemoryHygieneTab.stale;
  MemoryHygieneCheckupModel? _checkup;
  final Set<String> _selectedIds = <String>{};
  final Set<String> _ignoredSessionIds = <String>{};
  bool _loading = false;
  bool _busy = false;
  String? _error;
  String? _resultSummary;

  @override
  void initState() {
    super.initState();
    unawaited(_load(autoSelectFirstNonEmpty: true));
  }

  @override
  void didUpdateWidget(covariant MemoryHygienePanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      _checkup = null;
      _selectedIds.clear();
      _ignoredSessionIds.clear();
      _error = null;
      _resultSummary = null;
      _busy = false;
      unawaited(_load(autoSelectFirstNonEmpty: true));
    }
  }

  Future<void> _load({bool autoSelectFirstNonEmpty = false}) async {
    final data = widget.data;
    if (data == null) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await data.api.fetchMemoryHygieneCheckup(data.endpoint);
      if (!mounted || !identical(widget.data, data)) return;
      var nextTab = _tab;
      if (autoSelectFirstNonEmpty) {
        if (res.staleItems.isNotEmpty) {
          nextTab = MemoryHygieneTab.stale;
        } else if (res.conflictItems.isNotEmpty) {
          nextTab = MemoryHygieneTab.conflicts;
        } else if (res.pinnedItems.isNotEmpty) {
          nextTab = MemoryHygieneTab.pinned;
        }
      }
      setState(() {
        _checkup = res;
        _tab = nextTab;
        _selectedIds.clear();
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

  List<MemoryHygieneItemModel> _currentItems() {
    final c = _checkup;
    if (c == null) return const [];
    final raw = switch (_tab) {
      MemoryHygieneTab.stale => c.staleItems,
      MemoryHygieneTab.conflicts => c.conflictItems,
      MemoryHygieneTab.pinned => c.pinnedItems,
    };
    return raw
        .where((item) => !_ignoredSessionIds.contains(item.id))
        .toList(growable: false);
  }

  Future<void> _runPinnedBatch(String action) async {
    final data = widget.data;
    if (data == null || _busy || _selectedIds.isEmpty) return;
    final items = _currentItems()
        .where((item) => _selectedIds.contains(item.id))
        .where(
          (item) =>
              action != 'apply_compact' || item.previewCompactAbstract != null,
        )
        .take(50)
        .map(
          (item) => <String, dynamic>{
            'id': item.id,
            'expectedVersion': item.version,
            if (action == 'apply_compact')
              'compactAbstract': item.previewCompactAbstract,
          },
        )
        .toList(growable: false);
    if (items.isEmpty) return;
    setState(() {
      _busy = true;
      _error = null;
      _resultSummary = null;
    });
    try {
      final raw = await data.api.batchPinnedMemoryAction(
        data.endpoint,
        action: action,
        items: items,
      );
      if (!mounted || !identical(widget.data, data)) return;
      final split = partitionPinnedActionResponse(raw);
      setState(() {
        _busy = false;
        _selectedIds.clear();
        _resultSummary =
            '成功 ${split.succeeded.length} 条，跳过 ${split.skipped.length} 条'
            '${split.skipped.isNotEmpty ? '（原因：${split.skipped.map((s) => s.code).toSet().join(' / ')}）' : ''}';
      });
      desktopToast(
        context,
        '批量处理完成：成功 ${split.succeeded.length}，跳过 ${split.skipped.length}',
        tone: split.skipped.isEmpty ? DesktopTone.success : DesktopTone.warning,
      );
      await _load();
    } catch (e) {
      if (!mounted || !identical(widget.data, data)) return;
      setState(() {
        _busy = false;
        _error = '$e';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (widget.data == null) {
      return const DesktopEmpty('连接 Gateway 后可进行记忆卫生体检');
    }
    final checkup = _checkup;
    final items = _currentItems();
    final success = tokens.semantic(DesktopTone.success);
    final danger = tokens.semantic(DesktopTone.danger);
    final warning = tokens.semantic(DesktopTone.warning);

    return DesktopSurface(
      elevation: DesktopElevation.l2,
      radius: DesktopRadius.xxl,
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 8,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Text('记忆卫生体检', style: DesktopType.title),
                  if (checkup != null &&
                      checkup.summary.estimatedSavedTokens > 0) ...[
                    const SizedBox(width: 8),
                    DesktopBadge(
                      '预计释放 ~${checkup.summary.estimatedSavedTokens} tokens',
                      tone: DesktopTone.success,
                    ),
                  ],
                ],
              ),
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  DesktopSegmentedControl<MemoryHygieneTab>(
                    value: _tab,
                    onChanged: (next) {
                      if (_tab == next) return;
                      setState(() {
                        _tab = next;
                        _selectedIds.clear();
                      });
                    },
                    options: [
                      for (final t in MemoryHygieneTab.values)
                        (value: t, label: t.label, icon: null),
                    ],
                  ),
                  const SizedBox(width: 6),
                  DesktopIconAction(
                    DesktopGlyph.refresh,
                    '重新体检',
                    _loading ? null : () => _load(),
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
          if (_resultSummary != null) ...[
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              decoration: BoxDecoration(
                color: success.soft,
                borderRadius: BorderRadius.circular(DesktopRadius.md),
              ),
              child: Text(
                _resultSummary!,
                style: DesktopType.caption.copyWith(
                  fontFeatures: DesktopType.figures,
                  color: success.foreground,
                ),
              ),
            ),
          ],
          const SizedBox(height: 10),
          if (items.isNotEmpty) ...[
            Wrap(
              spacing: 8,
              runSpacing: 6,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(
                  '已选 ${_selectedIds.length}/50',
                  style: DesktopType.caption.copyWith(
                    fontFeatures: DesktopType.figures,
                    color: tokens.textSecondary,
                  ),
                ),
                if (_tab == MemoryHygieneTab.pinned && _selectedIds.isNotEmpty) ...[
                  DesktopHoldConfirmButton(
                    label: '长按取消置顶（${_selectedIds.length}）',
                    height: 28,
                    enabled: !_busy,
                    onConfirmed: () => _runPinnedBatch('unpin'),
                  ),
                  DesktopButton(
                    height: 28,
                    kind: DesktopButtonKind.secondary,
                    onPressed: _busy
                        ? null
                        : () => _runPinnedBatch('apply_compact'),
                    child: const Text('应用精简摘要'),
                  ),
                ],
              ],
            ),
            const SizedBox(height: 8),
          ],
          if (_loading && checkup == null)
            const DesktopLoading(rows: 2)
          else if (items.isEmpty)
            const DesktopEmpty('当前分类暂无待优化记忆')
          else
            for (final item in items) ...[
              DesktopSurface(
                elevation: DesktopElevation.well,
                radius: DesktopRadius.md,
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 8,
                ),
                child: Row(
                  children: [
                    Checkbox(
                      value: _selectedIds.contains(item.id),
                      onChanged: _busy
                          ? null
                          : (checked) => setState(() {
                              if (checked == true) {
                                if (_selectedIds.length < 50) {
                                  _selectedIds.add(item.id);
                                }
                              } else {
                                _selectedIds.remove(item.id);
                              }
                            }),
                    ),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Flexible(
                                child: Text(
                                  item.title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: DesktopType.ui,
                                ),
                              ),
                              if (item.pinned) ...[
                                const SizedBox(width: 6),
                                DesktopBadge(
                                  '置顶',
                                  tone: DesktopTone.warning,
                                ),
                              ],
                              if (item.issueType.isNotEmpty) ...[
                                const SizedBox(width: 6),
                                Text(
                                  item.issueType,
                                  style: DesktopType.micro.copyWith(
                                    color: warning.foreground,
                                  ),
                                ),
                              ],
                            ],
                          ),
                          if (item.snippet.isNotEmpty)
                            Text(
                              item.snippet,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: DesktopType.micro.copyWith(
                                color: tokens.textMuted,
                              ),
                            ),
                        ],
                      ),
                    ),
                    DesktopButton(
                      height: 24,
                      kind: DesktopButtonKind.ghost,
                      onPressed: () => setState(() {
                        _ignoredSessionIds.add(item.id);
                        _selectedIds.remove(item.id);
                      }),
                      child: const Text('本次忽略'),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 6),
            ],
        ],
      ),
    );
  }
}
