/// 「本地文件」一级只读浏览器视图（接入 DesktopTrailDirectory、默认零展开懒加载、
/// 分页 200 项 + 加载更多、250ms 搜索防抖、100% 复用 P0 文件打开器与 Quote to Chat）。
library;

import 'dart:async';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/directory_entry.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_file_preview.dart';
import '../desktop_view_parts.dart';
import '../desktop_directory_status.dart';
import 'local_file_preview_pane.dart';
import 'local_files_controller.dart';
import 'quote_to_chat_store.dart';

part 'local_files_tree_widgets.dart';

final class DesktopLocalFilesView extends StatefulWidget {
  const DesktopLocalFilesView({
    super.key,
    required this.data,
    required this.directoryCollapsed,
    required this.onToggleDirectory,
    required this.recentTargets,
    required this.onQuoteToTarget,
    required this.onCreateSessionAndQuote,
    this.controller,
  });

  final DesktopData data;
  final bool directoryCollapsed;
  final VoidCallback onToggleDirectory;
  final List<RecentChatTarget> recentTargets;
  final void Function(String fullPath, RecentChatTarget target) onQuoteToTarget;
  final ValueChanged<String> onCreateSessionAndQuote;
  final LocalFilesController? controller;

  @override
  State<DesktopLocalFilesView> createState() => _DesktopLocalFilesViewState();
}

final class _DesktopLocalFilesViewState extends State<DesktopLocalFilesView> {
  late final LocalFilesController _controller;
  late final bool _ownsController;
  final _searchController = TextEditingController();

  @override
  void initState() {
    super.initState();
    _ownsController = widget.controller == null;
    _controller = widget.controller ?? _buildDefaultController(widget.data);
    _controller.addListener(_onChanged);
    if (_ownsController) unawaited(_controller.initialize());
  }

  @override
  void dispose() {
    _controller.removeListener(_onChanged);
    if (_ownsController) _controller.dispose();
    _searchController.dispose();
    super.dispose();
  }

  LocalFilesController _buildDefaultController(DesktopData data) {
    final api = desktopSharedApi(data);
    return LocalFilesController(
      loadRoots: () => api.fetchWorkspaceRoots(data.endpoint),
      loadPlaces: () => api.fetchFilesystemPlaces(data.endpoint),
      loadPage:
          ({
            required rootPath,
            required path,
            required sort,
            required offset,
            required limit,
            required refresh,
          }) => api.listWorkspaceDirectoryPage(
            data.endpoint,
            workspacePath: rootPath,
            path: path,
            sort: sort,
            offset: offset,
            limit: limit,
            refresh: refresh,
          ),
      searchFiles: ({required rootPath, required query}) =>
          api.searchWorkspaceFiles(
            data.endpoint,
            workspacePath: rootPath,
            query: query,
          ),
    );
  }

  void _onChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _addRoot() async {
    final picked = await FilePicker.platform.getDirectoryPath(
      dialogTitle: '添加快捷浏览目录',
    );
    if (!mounted || picked == null || picked.trim().isEmpty) return;
    try {
      final res = await desktopSharedApi(
        widget.data,
      ).addWorkspaceRoot(widget.data.endpoint, picked.trim());
      _controller.applyUpdatedRoots(res.roots);
      await _controller.selectRoot(res.path);
    } catch (err) {
      if (mounted) desktopToast(context, '添加目录失败：$err');
    }
  }

  Future<void> _removeRoot(String targetPath) async {
    final confirmed = await desktopConfirm(
      context,
      '移除快捷目录？',
      '仅从列表移除快捷入口，不会删除本机任何文件。',
      '移除',
    );
    if (!confirmed || !mounted) return;
    try {
      final updated = await desktopSharedApi(
        widget.data,
      ).removeWorkspaceRoot(widget.data.endpoint, targetPath);
      _controller.applyUpdatedRoots(updated, removedPath: targetPath);
    } catch (err) {
      if (mounted) desktopToast(context, '移除失败：$err');
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final viewportHeight = MediaQuery.sizeOf(context).height;
    final activeRoot = _controller.activeRoot;

    return Row(
      children: [
        if (widget.directoryCollapsed)
          DesktopCollapsedRail(widget.onToggleDirectory)
        else
          DesktopTrailDirectory(
            width: 292,
            useScrollEdgeFade: false,
            header: Row(
              children: [
                const Expanded(
                  child: Text(
                    '本地文件',
                    style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
                  ),
                ),
                DesktopButton(
                  kind: DesktopButtonKind.secondary,
                  height: 30,
                  tooltip: '添加目录',
                  onPressed: () => unawaited(_addRoot()),
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  child: const Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      DesktopIcon(DesktopGlyph.plus, size: 14),
                      SizedBox(width: 4),
                      Text('添加'),
                    ],
                  ),
                ),
                DesktopButton.icon(
                  tooltip: '刷新目录',
                  size: 28,
                  onPressed: () => unawaited(_controller.initialize()),
                  child: const DesktopIcon(DesktopGlyph.refresh, size: 14),
                ),
                DesktopTrailDirectoryToggle(
                  collapsed: widget.directoryCollapsed,
                  onToggle: widget.onToggleDirectory,
                ),
              ],
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                ConstrainedBox(
                  constraints: BoxConstraints(maxHeight: viewportHeight * 0.34),
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.fromLTRB(8, 0, 8, 8),
                    child: _buildRootsSection(tokens),
                  ),
                ),
                Divider(height: 1, color: tokens.drawerHairline),
                if (activeRoot != null)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(10, 8, 10, 6),
                    child: Row(
                      children: [
                        Expanded(
                          child: DesktopSearchInput(
                            controller: _searchController,
                            onChanged: _controller.updateSearchQuery,
                            hintText: '搜索当前目录…',
                          ),
                        ),
                        const SizedBox(width: 4),
                        DesktopButton.icon(
                          tooltip: _controller.sort == 'name'
                              ? '切换按最新排序'
                              : '切换按名称排序',
                          size: 28,
                          onPressed: () => _controller.setSort(
                            _controller.sort == 'name' ? 'modified' : 'name',
                          ),
                          child: const DesktopIcon(
                            DesktopGlyph.layers,
                            size: 14,
                          ),
                        ),
                        DesktopButton.icon(
                          tooltip: '全部折叠',
                          size: 28,
                          onPressed: _controller.collapseAll,
                          child: const DesktopIcon(
                            DesktopGlyph.chevronsDownUp,
                            size: 14,
                          ),
                        ),
                      ],
                    ),
                  ),
                Expanded(
                  child: DesktopScrollEdgeFade(
                    child: _buildTreeOrSearch(tokens),
                  ),
                ),
              ],
            ),
          ),
        Expanded(
          child: LocalFilePreviewPane(
            data: widget.data,
            rootPath: activeRoot,
            entry: _controller.selectedEntry,
            recentTargets: widget.recentTargets,
            onQuoteToTarget: widget.onQuoteToTarget,
            onCreateSessionAndQuote: widget.onCreateSessionAndQuote,
          ),
        ),
      ],
    );
  }

  Widget _buildRootsSection(RcodexDesktopTokens tokens) {
    if (_controller.loadingRoots) {
      return const Padding(
        padding: EdgeInsets.all(12),
        child: Center(child: DesktopSpinner(size: 14)),
      );
    }
    if (_controller.rootsError != null) {
      return Padding(
        padding: const EdgeInsets.all(10),
        child: Text(
          _controller.rootsError!,
          style: DesktopType.caption.copyWith(color: tokens.textMuted),
        ),
      );
    }
    final items = _controller.roots.items;
    final places = _controller.places;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          '我的目录',
          style: DesktopType.micro.copyWith(
            fontSize: 11,
            fontWeight: FontWeight.w500,
            color: tokens.textMuted,
          ),
        ),
        const SizedBox(height: 4),
        for (final item in items)
          _RootRow(
            label: item.displayLabel,
            path: item.path,
            selected: _controller.activeRoot == item.path,
            removable: item.removable,
            onTap: () => unawaited(_controller.selectRoot(item.path)),
            onRemove: item.removable
                ? () => unawaited(_removeRoot(item.path))
                : null,
          ),
        if (places.isNotEmpty) ...[
          const SizedBox(height: 8),
          Text(
            '快捷目录',
            style: DesktopType.micro.copyWith(
              fontSize: 11,
              fontWeight: FontWeight.w500,
              color: tokens.textMuted,
            ),
          ),
          const SizedBox(height: 4),
          for (final place in places)
            _RootRow(
              label: place.label,
              path: place.path,
              selected: _controller.activeRoot == place.path,
              removable: false,
              onTap: () => unawaited(_controller.selectRoot(place.path)),
            ),
        ],
      ],
    );
  }

  Widget _buildTreeOrSearch(RcodexDesktopTokens tokens) {
    final activeRoot = _controller.activeRoot;
    if (activeRoot == null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Text(
            '点击上方目录以浏览文件',
            textAlign: TextAlign.center,
            style: DesktopType.caption.copyWith(color: tokens.textMuted),
          ),
        ),
      );
    }
    if (_controller.searchQuery.trim().isNotEmpty) {
      if (_controller.searching) return const Center(child: DesktopSpinner());
      if (_controller.searchError != null) {
        return Center(child: Text(_controller.searchError!));
      }
      final hits = _controller.searchResults;
      if (hits.isEmpty) {
        return Center(
          child: Text(
            '未找到匹配文件',
            style: DesktopType.caption.copyWith(color: tokens.textMuted),
          ),
        );
      }
      return ListView.builder(
        padding: const EdgeInsets.all(6),
        itemCount: hits.length,
        itemBuilder: (_, idx) {
          final hit = hits[idx];
          final entry = DirectoryEntryModel(
            name: hit.name,
            path: hit.path,
            type: 'file',
            size: hit.size,
            modifiedAt: hit.modifiedAt,
          );
          return _buildEntryRow(tokens, activeRoot, entry, depth: 0);
        },
      );
    }

    final rows = <Widget>[];
    void visit(String folder, int depth) {
      final state = _controller.nodes[folder];
      if (state == null) return;
      if (state.loading && state.entries.isEmpty) {
        rows.add(const LinearProgressIndicator());
      }
      if (state.error != null) {
        rows.add(
          Padding(
            padding: const EdgeInsets.all(8),
            child: Text(
              state.error!,
              style: DesktopType.caption.copyWith(color: tokens.textMuted),
            ),
          ),
        );
      }
      for (final entry in state.entries) {
        rows.add(_buildEntryRow(tokens, activeRoot, entry, depth: depth));
        if (entry.isDirectory && _controller.expanded.contains(entry.path)) {
          visit(entry.path, depth + 1);
        }
      }
      if (state.hasMore) {
        rows.add(
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Center(
              child: DesktopButton(
                height: 26,
                kind: DesktopButtonKind.secondary,
                onPressed: state.loading
                    ? null
                    : () => unawaited(
                        _controller.loadDirectory(folder, loadMore: true),
                      ),
                child: Text('加载更多（${state.entries.length}/${state.total}）'),
              ),
            ),
          ),
        );
      }
    }

    visit('', 0);
    if (rows.isEmpty) {
      return Center(
        child: Text(
          '当前文件夹为空',
          style: DesktopType.caption.copyWith(color: tokens.textMuted),
        ),
      );
    }
    return ListView(padding: const EdgeInsets.all(6), children: rows);
  }
}
