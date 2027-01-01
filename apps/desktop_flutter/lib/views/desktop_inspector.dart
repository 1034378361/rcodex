import 'dart:async';
import 'dart:io';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as path;
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../gateway/desktop_data.dart';
import '../gateway/desktop_gateway.dart';
import 'desktop_file_preview.dart';
import 'desktop_view_parts.dart';

typedef _InspectorFileEntry = ({
  String path,
  String status,
  int? insertions,
  int? deletions,
});

typedef _ChangeList = ({
  String title,
  int totalCount,
  int totalInsertions,
  int totalDeletions,
  List<_InspectorFileEntry> files,
  bool more,
});

final class DesktopInspector extends StatefulWidget {
  const DesktopInspector({
    super.key,
    required this.data,
    required this.section,this.gitOnly=false,
    required this.entry,
    required this.onClose,
  });

  final DesktopData data;
  final DesktopSection section; final bool gitOnly;
  final DesktopEntry entry;
  final VoidCallback onClose;

  @override
  State<DesktopInspector> createState() => _DesktopInspectorState();
}

final class _DesktopInspectorState extends State<DesktopInspector> {
  Future<_ChangeList>? _changes;
  String? _diffPath;
  List<String> _lines = const [];
  int? _nextDiff;
  bool _diffLoading = false;
  bool _diffError = false;
  bool _splitDiff = true;
  int _diffGeneration = 0;
  final TextEditingController _queryController = TextEditingController();
  String _query = '';

  bool get _session => !widget.gitOnly && widget.section == DesktopSection.sessions;

  @override
  void initState() {
    super.initState();
    _queryController.addListener(() {
      final next = _queryController.text.trim();
      if (next != _query && mounted) {
        setState(() => _query = next);
      }
    });
    if (_session || widget.entry.workspace?.isNotEmpty == true) {
      _changes = _loadChanges();
    }
  }

  @override
  void didUpdateWidget(covariant DesktopInspector oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.entry.id != widget.entry.id ||
        oldWidget.section != widget.section ||
        !identical(oldWidget.data, widget.data)) {
      _diffGeneration++;
      _diffPath = null;
      _lines = const [];
      _nextDiff = null;
      _diffLoading = false;
      _diffError = false;
      _query = '';
      _queryController.clear();
      _changes = (_session || widget.entry.workspace?.isNotEmpty == true)
          ? _loadChanges()
          : null;
    }
  }

  @override
  void dispose() {
    _queryController.dispose();
    super.dispose();
  }

  Future<_ChangeList> _loadChanges() async {
    if (_session) {
      final changes = await widget.data.changes(widget.entry.id);
      return (
        title: '${changes.changedFilesCount} 个文件有改动',
        totalCount: changes.changedFilesCount,
        totalInsertions: changes.insertions,
        totalDeletions: changes.deletions,
        more:
            changes.files.length > 50 ||
            changes.changedFilesCount > changes.files.length,
        files: [
          for (final file in changes.files.take(50))
            (
              path: file.path,
              status: file.status,
              insertions: file.insertions,
              deletions: file.deletions,
            ),
        ],
      );
    }
    final status = await widget.data.gitStatus(widget.entry);
    return (
      title: status.isRepository ? status.branch ?? 'Git 工作区' : '此目录不是 Git 仓库',
      totalCount: status.entries.length,
      totalInsertions: 0,
      totalDeletions: 0,
      files: [
        for (final file in status.entries)
          (
            path: file.path,
            status: '${file.indexStatus}${file.worktreeStatus}',
            insertions: null,
            deletions: null,
          ),
      ],
      more: status.hasMore || status.truncated,
    );
  }

  Future<void> _loadDiff(String path, int cursor) async {
    final generation = ++_diffGeneration;
    setState(() {
      _diffPath = path;
      _diffLoading = true;
      _diffError = false;
    });
    try {
      final chunk = await widget.data.diff(widget.entry.id, path, cursor);
      if (!mounted || generation != _diffGeneration) return;
      final text = chunk.diff.substring(0, math.min(65536, chunk.diff.length));
      setState(() {
        _lines = text.isEmpty
            ? const []
            : text.split('\n').take(800).toList(growable: false);
        _nextDiff = chunk.nextCursor != null && chunk.nextCursor! > cursor
            ? chunk.nextCursor
            : null;
      });
    } catch (_) {
      if (mounted && generation == _diffGeneration) {
        setState(() => _diffError = true);
      }
    } finally {
      if (mounted && generation == _diffGeneration) {
        setState(() => _diffLoading = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final path = _diffPath;
    return ColoredBox(
      color: tokens.listRail,
      child: Column(
        children: [
          DesktopViewHeader(
            path == null
                ? (_session ? '代码改动审阅' : '工作区详情')
                : '文件差异',
            subtitle: path ?? widget.entry.workspace,
            actions: [
              if (path != null) ...[
                _DiffModeSegmentedToggle(
                  split: _splitDiff,
                  onChanged: (next) => setState(() => _splitDiff = next),
                ),
                DesktopButton(
                  onPressed: () => setState(() {
                    _diffGeneration++;
                    _diffPath = null;
                  }),
                  child: const Text('返回列表'),
                ),
              ],
              DesktopIconAction(DesktopGlyph.close, '关闭检视', widget.onClose),
            ],
          ),
          Divider(height: 1, color: tokens.drawerHairline),
          if (path != null) ...[
            if (_diffLoading)
              const Expanded(child: DesktopLoading())
            else if (_diffError)
              const Expanded(
                child: DesktopEmpty('无法读取差异', detail: '返回列表后可以重新打开文件。'),
              )
            else if (_lines.isEmpty)
              const Expanded(child: DesktopEmpty('没有可预览的文本差异'))
            else
              Expanded(
                child: SingleChildScrollView(
                  key: ValueKey((path, _nextDiff)),
                  padding: const EdgeInsets.all(10),
                  child: DesktopDiffBlock(
                    title: path,
                    diff: _lines.join('\n'),
                    split: _splitDiff,
                  ),
                ),
              ),
            if (_nextDiff != null && !_diffLoading && !_diffError)
              DesktopButton(
                onPressed: () => _loadDiff(path, _nextDiff!),
                child: const Text('下一段'),
              ),
          ] else
            Expanded(
              child: _changes == null
                  ? const DesktopEmpty('没有关联的工作目录')
                  : FutureBuilder(
                      future: _changes,
                      builder: (context, snapshot) {
                        if (snapshot.connectionState != ConnectionState.done) {
                          return const DesktopLoading();
                        }
                        if (snapshot.hasError) {
                          return DesktopEmpty(
                            '无法读取文件改动',
                            action: DesktopButton(
                              onPressed: () =>
                                  setState(() => _changes = _loadChanges()),
                              child: const Text('重试'),
                            ),
                          );
                        }
                        final changes = snapshot.requireData;
                        final queryLower = _query.toLowerCase();
                        final filteredFiles = queryLower.isEmpty
                            ? changes.files
                            : [
                                for (final file in changes.files)
                                  if (file.path
                                      .toLowerCase()
                                      .contains(queryLower))
                                    file,
                              ];
                        final showSearch =
                            changes.files.length > 8 || _query.isNotEmpty;
                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Padding(
                              padding: const EdgeInsets.fromLTRB(12, 10, 12, 8),
                              child: Row(
                                children: [
                                  Expanded(
                                    child: Text(
                                      changes.title,
                                      style: DesktopType.ui,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                  if (_session &&
                                      (changes.totalInsertions > 0 ||
                                          changes.totalDeletions > 0)) ...[
                                    Text(
                                      '+${changes.totalInsertions}',
                                      style: DesktopType.code.copyWith(
                                        fontSize: 11,
                                        color: tokens
                                            .semantic(DesktopTone.success)
                                            .foreground,
                                      ),
                                    ),
                                    const SizedBox(width: 6),
                                    Text(
                                      '−${changes.totalDeletions}',
                                      style: DesktopType.code.copyWith(
                                        fontSize: 11,
                                        color: tokens
                                            .semantic(DesktopTone.danger)
                                            .foreground,
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                            ),
                            if (showSearch)
                              Padding(
                                padding: const EdgeInsets.fromLTRB(
                                  12,
                                  0,
                                  12,
                                  8,
                                ),
                                child: TextField(
                                  controller: _queryController,
                                  style: DesktopType.body.copyWith(fontSize: 12),
                                  decoration: InputDecoration(
                                    isDense: true,
                                    hintText: '筛选改动文件路径...',
                                    hintStyle: DesktopType.caption.copyWith(
                                      color: tokens.textMuted,
                                    ),
                                    prefixIcon: DesktopIcon(
                                      DesktopGlyph.search,
                                      size: 15,
                                      color: tokens.textMuted,
                                    ),
                                    suffixIcon: _query.isEmpty
                                        ? null
                                        : IconButton(
                                            icon: DesktopIcon(
                                              DesktopGlyph.close,
                                              size: 14,
                                              color: tokens.textMuted,
                                            ),
                                            onPressed: () =>
                                                _queryController.clear(),
                                          ),
                                    contentPadding: const EdgeInsets.symmetric(
                                      horizontal: 10,
                                      vertical: 8,
                                    ),
                                  ),
                                ),
                              ),
                            Expanded(
                              child: filteredFiles.isEmpty
                                  ? DesktopEmpty(
                                      _query.isNotEmpty
                                          ? '未找到匹配的改动文件'
                                          : '没有文件改动',
                                    )
                                  : _InspectorChangedFileList(
                                      files: filteredFiles,
                                      sessionMode: _session,
                                      selectedPath: _diffPath,
                                      onSelected: (filePath) {
                                        if (_session) {
                                          _loadDiff(filePath, 0);
                                        } else {
                                          Clipboard.setData(
                                            ClipboardData(text: filePath),
                                          );
                                        }
                                      },
                                      onSecondaryTap: (filePath, position) =>
                                          _openRowContextMenu(
                                            filePath,
                                            isDirectory: false,
                                            globalPosition: position,
                                          ),
                                    ),
                            ),
                            if (changes.more)
                              const Padding(
                                padding: EdgeInsets.all(12),
                                child: Text(
                                  '更多改动可在完整控制台查看。',
                                  style: DesktopType.caption,
                                ),
                              ),
                          ],
                        );
                      },
                    ),
            ),
        ],
      ),
    );
  }

  void _openRowContextMenu(
    String relPath, {
    required bool isDirectory,
    required Offset globalPosition,
  }) {
    final isLocal = isDesktopLocalEndpoint(widget.data.endpoint);
    final ws = widget.entry.workspace?.trim() ?? '';
    final fullPath = ws.isNotEmpty
        ? path.normalize(path.join(ws, relPath))
        : relPath;
    final existsLocal =
        isLocal &&
        ws.isNotEmpty &&
        (isDirectory
            ? Directory(fullPath).existsSync()
            : File(fullPath).existsSync());
    unawaited(
      showDesktopLocalFileContextMenu(
        context,
        globalPosition,
        filePath: existsLocal ? fullPath : relPath,
        isDirectory: isDirectory,
        allowLocalSystemActions: existsLocal,
        onPreview: !isDirectory && _session
            ? () => _loadDiff(relPath, 0)
            : null,
      ),
    );
  }
}

final class _InspectorChangedFileList extends StatelessWidget {
  const _InspectorChangedFileList({
    required this.files,
    required this.sessionMode,
    required this.selectedPath,
    required this.onSelected,
    required this.onSecondaryTap,
  });

  final List<_InspectorFileEntry> files;
  final bool sessionMode;
  final String? selectedPath;
  final ValueChanged<String> onSelected;
  final void Function(String path, Offset globalPosition) onSecondaryTap;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final addColor = tokens.semantic(DesktopTone.success).foreground;
    final delColor = tokens.semantic(DesktopTone.danger).foreground;
    return ListView.separated(
      primary: false,
      padding: const EdgeInsets.fromLTRB(8, 0, 8, 12),
      itemCount: files.length,
      separatorBuilder: (_, _) => const SizedBox(height: 2),
      itemBuilder: (context, index) {
        final file = files[index];
        final active = selectedPath == file.path;
        final statusMeta = _resolveStatusBadge(file.status, sessionMode);
        return GestureDetector(
          behavior: HitTestBehavior.translucent,
          onSecondaryTapDown: (details) =>
              onSecondaryTap(file.path, details.globalPosition),
          child: Tooltip(
            message: file.path,
            waitDuration: const Duration(milliseconds: 500),
            child: InkWell(
              onTap: () => onSelected(file.path),
              borderRadius: BorderRadius.circular(8),
              child: Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 8,
                ),
                decoration: BoxDecoration(
                  color: active
                      ? tokens.primary.withValues(alpha: 0.12)
                      : Colors.transparent,
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        DesktopIcon(
                          DesktopGlyph.fileText,
                          size: 13,
                          color: active ? tokens.primary : tokens.textMuted,
                        ),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            file.path,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: DesktopType.code.copyWith(
                              fontSize: 12,
                              fontWeight: active
                                  ? FontWeight.w600
                                  : FontWeight.w400,
                              color: tokens.textPrimary,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Row(
                      children: [
                        const SizedBox(width: 19),
                        if (file.insertions != null || file.deletions != null) ...[
                          Text(
                            '+${file.insertions ?? 0}',
                            style: DesktopType.code.copyWith(
                              fontSize: 11,
                              color: addColor,
                            ),
                          ),
                          const SizedBox(width: 4),
                          Text(
                            '−${file.deletions ?? 0}',
                            style: DesktopType.code.copyWith(
                              fontSize: 11,
                              color: delColor,
                            ),
                          ),
                          const SizedBox(width: 8),
                        ],
                        if (statusMeta != null)
                          DesktopBadge(
                            statusMeta.label,
                            tone: statusMeta.tone,
                          ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }

  ({String label, DesktopTone tone})? _resolveStatusBadge(
    String raw,
    bool isSession,
  ) {
    final normalized = raw.trim().toLowerCase();
    if (normalized.isEmpty) return null;
    if (isSession) {
      switch (normalized) {
        case 'added':
        case 'a':
          return (label: '新增', tone: DesktopTone.success);
        case 'deleted':
        case 'd':
          return (label: '删除', tone: DesktopTone.danger);
        case 'renamed':
        case 'r':
          return (label: '重命名', tone: DesktopTone.warning);
        case 'modified':
        case 'm':
          return (label: '修改', tone: DesktopTone.neutral);
        default:
          return null;
      }
    }
    if (normalized.contains('?')) {
      return (label: '新增', tone: DesktopTone.success);
    }
    if (normalized.contains('d')) {
      return (label: '删除', tone: DesktopTone.danger);
    }
    if (normalized.contains('r')) {
      return (label: '重命名', tone: DesktopTone.warning);
    }
    return (label: raw.trim(), tone: DesktopTone.neutral);
  }
}

final class _DiffModeSegmentedToggle extends StatelessWidget {
  const _DiffModeSegmentedToggle({
    required this.split,
    required this.onChanged,
  });

  final bool split;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    return DesktopSegmentedControl<bool>(
      value: split,
      onChanged: onChanged,
      options: const [
        (value: true, label: '双栏', icon: null),
        (value: false, label: '统一', icon: null),
      ],
    );
  }
}

final class DesktopConnectionLog extends StatelessWidget {
  const DesktopConnectionLog({
    super.key,
    required this.records,
    required this.onClose,
  });

  final List<DesktopConnectionRecord> records;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) => ColoredBox(
    color: RcodexDesktopTokens.of(context).surfaceL0,
    child: Column(
      children: [
        DesktopViewHeader(
          '连接记录',
          actions: [DesktopIconAction(DesktopGlyph.close, '关闭记录', onClose)],
        ),
        Divider(height: 1, color: RcodexDesktopTokens.of(context).drawerHairline),
        Expanded(
          child: records.isEmpty
              ? const DesktopEmpty('还没有连接记录')
              : SelectionArea(
                  child: ListView.separated(
                    primary: false,
                    padding: const EdgeInsets.all(12),
                    itemCount: records.length,
                    separatorBuilder: (context, index) =>
                        const SizedBox(height: 8),
                    itemBuilder: (context, index) {
                      final record = records[records.length - index - 1];
                      final time = MaterialLocalizations.of(context)
                          .formatTimeOfDay(
                            TimeOfDay.fromDateTime(record.time),
                            alwaysUse24HourFormat: true,
                          );
                      return Text(
                        '$time  ${record.label}${record.address == null ? '' : '\n       ${record.address}'}',
                        style: DesktopType.code,
                      );
                    },
                  ),
                ),
        ),
      ],
    ),
  );
}
