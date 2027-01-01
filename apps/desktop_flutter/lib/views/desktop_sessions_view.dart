import 'dart:async';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:path/path.dart' as path;
import 'package:rcodex_protocol/models/remote_session.dart';
import 'package:rcodex_protocol/models/session_type.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../gateway/desktop_data.dart';
import '../gateway/desktop_realtime.dart';
import '../gateway/desktop_session_approvals.dart';
import 'desktop_composer.dart';
import 'desktop_conversation.dart';
import 'desktop_model_picker.dart';
import 'desktop_directory_status.dart';
import 'directory_refresh.dart';
import 'desktop_view_parts.dart';
import 'desktop_workspace_parts.dart';
import 'local_files/quote_to_chat_store.dart';

part 'desktop_session_rows.dart';

final class DesktopSessionsView extends StatefulWidget {
  const DesktopSessionsView({
    super.key,
    required this.data,
    required this.windowWidth,
    required this.foreground,
    required this.onInspect,
    required this.onSelect,
    required this.approvals,
    this.newSession,
    this.newDraftNonce = 0,
    this.directoryCollapsed = false,
    this.onToggleDirectory,
    this.onOpenProviders,
  });

  final DesktopData data;
  final double windowWidth;
  final bool foreground;
  final DesktopEntry? newSession;
  final int newDraftNonce;
  final ValueChanged<DesktopEntry> onInspect;
  final ValueChanged<DesktopEntry?> onSelect;
  final DesktopSessionApprovals approvals;
  final bool directoryCollapsed;
  final VoidCallback? onToggleDirectory;
  final VoidCallback? onOpenProviders;

  @override
  State<DesktopSessionsView> createState() => _DesktopSessionsViewState();
}

final class _DesktopSessionsViewState extends State<DesktopSessionsView> {
  static const _draftTabId = '__new_session_draft__';
  static const _maxSnapshotCacheEntries = 12;

  final _previous = <String?>[];
  DesktopDirectoryPage? _page;
  DesktopEntry? _entry;
  final _openEntries = <DesktopEntry>[];
  final _snapshotCache = <String, DesktopSessionViewSnapshot>{};
  final _drafts = <String, String>{};
  final _unreadIds = <String>{};
  final _directoryRefresh = DirectoryRefresh<ConsoleSessionsUpdateEvent>();
  StreamSubscription<DesktopRealtimeEvent>? _realtimeSub;
  bool _draftOpen = false;
  bool _draftActive = false;
  String? _draftWorkspaceSeed;
  final _pinnedIds = <String>{};
  final _archivedIds = <String>{};
  final _collapsedWorkspaces = <String>{};
  bool _showArchived = false;
  String? _cursor;
  double? _railWidth;
  var _search = '';
  final _searchController = TextEditingController();
  final _searchFocus = FocusNode();
  var _searchFocused = false;
  var _failed = false;
  var _loading = false;
  var _loadGeneration = 0;
  int _quoteNonce = 0;

  @override
  void initState() {
    super.initState();
    _searchFocus.addListener(_onSearchFocusChanged);
    QuoteToChatBus.shared.addListener(_applyPendingQuoteIfReady);
    _entry = widget.newSession;
    if (_entry != null) _openEntries.add(_entry!);
    _syncRealtime();
    unawaited(_load());
  }

  void _applyPendingQuoteIfReady() {
    if (!mounted) return;
    final pending = QuoteToChatBus.shared.pending;
    if (pending == null || pending.targetDomain != QuoteTargetDomain.session) {
      return;
    }
    final target =
        _openEntries.where((item) => item.id == pending.targetId).firstOrNull ??
        _page?.entries.where((item) => item.id == pending.targetId).firstOrNull;
    if (target == null) return;
    final consumed = QuoteToChatBus.shared.consumeFor(
      QuoteTargetDomain.session,
      target.id,
    );
    if (consumed == null) return;
    setState(() {
      _draftActive = false;
      _entry = target;
      _drafts[target.id] = appendQuotedPath(
        _drafts[target.id] ?? '',
        consumed.path,
      );
      _quoteNonce += 1;
      if (_openEntries.every((item) => item.id != target.id)) {
        _openEntries.add(target);
      }
    });
    QuoteToChatBus.shared.recordTarget(
      RecentChatTarget(
        domain: QuoteTargetDomain.session,
        id: target.id,
        title: target.title,
        updatedAt: DateTime.now(),
      ),
    );
    widget.onSelect(target);
  }

  void _onSearchFocusChanged() {
    if (mounted && _searchFocused != _searchFocus.hasFocus) {
      setState(() => _searchFocused = _searchFocus.hasFocus);
    }
  }

  Future<void> _refreshDirectory() async {
    if (!mounted || !widget.foreground) return;
    if (_loading) {
      _directoryRefresh.schedule(_refreshDirectory);
      return;
    }
    await _load(cursor: _cursor, silent: true);
  }

  void _syncRealtime() {
    _directoryRefresh.cancel();
    _realtimeSub?.cancel();
    _realtimeSub = widget.approvals.client.events.listen((event) {
      if (!mounted) return;
      if (widget.foreground) {
        _directoryRefresh.schedule(_refreshDirectory, event);
      }
      if (event is! ConsoleSessionsUpdateEvent) return;
      final activeId = _draftActive || !widget.foreground ? null : _entry?.id;
      final openBackgroundIds = _openEntries
          .map((item) => item.id)
          .where((id) => id != activeId)
          .toSet();
      if (openBackgroundIds.isEmpty) return;
      final hitIds = event.sessionIds.isEmpty
          ? const <String>[]
          : event.sessionIds.where(openBackgroundIds.contains).toList();
      if (hitIds.every(_unreadIds.contains)) return;
      setState(() => _unreadIds.addAll(hitIds));
    });
  }

  void _putSnapshot(String sessionId, DesktopSessionViewSnapshot snapshot) {
    _snapshotCache.remove(sessionId);
    _snapshotCache[sessionId] = snapshot;
    while (_snapshotCache.length > _maxSnapshotCacheEntries) {
      _snapshotCache.remove(_snapshotCache.keys.first);
    }
  }

  DesktopSessionViewSnapshot? _getSnapshot(String sessionId) {
    final existing = _snapshotCache.remove(sessionId);
    if (existing != null) _snapshotCache[sessionId] = existing;
    return existing;
  }

  @override
  void dispose() {
    _directoryRefresh.cancel();
    QuoteToChatBus.shared.removeListener(_applyPendingQuoteIfReady);
    _searchFocus.removeListener(_onSearchFocusChanged);
    _searchController.dispose();
    _searchFocus.dispose();
    _realtimeSub?.cancel();
    _realtimeSub = null;
    super.dispose();
  }

  @override
  void didUpdateWidget(covariant DesktopSessionsView oldWidget) {
    super.didUpdateWidget(oldWidget);
    final endpointChanged =
        oldWidget.data.endpoint.baseUrl != widget.data.endpoint.baseUrl ||
        oldWidget.data.endpoint.token != widget.data.endpoint.token;
    if (endpointChanged) {
      _entry = null;
      _page = null;
      _cursor = null;
      _previous.clear();
      _openEntries.clear();
      _drafts.clear();
      _draftOpen = false;
      _draftActive = false;
      _searchController.clear();
      _search = '';

      _snapshotCache.clear();
      _unreadIds.clear();
      _syncRealtime();
      unawaited(_load(reset: true));
    } else if (!oldWidget.foreground && widget.foreground) {
      _unreadIds.remove(_entry?.id);
      _directoryRefresh.schedule(_refreshDirectory);
    }
    if (widget.newSession != null &&
        oldWidget.newSession != widget.newSession) {
      _entry = widget.newSession;
      _draftActive = false;
      _unreadIds.remove(widget.newSession!.id);
      _openEntries
        ..removeWhere((entry) => entry.id == widget.newSession!.id)
        ..add(widget.newSession!);
      unawaited(_load(reset: true));
    }
    if (widget.newDraftNonce != oldWidget.newDraftNonce &&
        widget.newDraftNonce > 0) {
      _openNewDraft();
    }
  }

  Future<void> _load({
    String? cursor,
    bool reset = false,
    bool back = false,
    bool silent = false,
    bool manual = false,
  }) async {
    final generation = ++_loadGeneration;

    setState(() {
      _loading = true;
      _failed = false;
    });
    try {
      final page = await widget.approvals.loadPage(cursor);
      if (!mounted || generation != _loadGeneration) return;
      final selected = _entry;
      final entry =
          page.entries.where((entry) => entry.id == selected?.id).firstOrNull ??
          (silent || selected?.id == widget.newSession?.id ? selected : null) ??
          page.entries.firstOrNull;
      setState(() {
        _entry = entry;
        // 翻页成功才提交历史，失败保留当前页及返回路径。
        if (reset) {
          _previous.clear();
        } else if (back) {
          _previous.removeLast();
        } else if (cursor != null && cursor != _cursor) {
          _previous.add(_cursor);
        }
        _page = page;
        _cursor = cursor;
        if (entry != null &&
            _openEntries.every((item) => item.id != entry.id)) {
          _openEntries.add(entry);
        }
      });
      if (!silent || selected?.id != entry?.id) widget.onSelect(entry);
      _applyPendingQuoteIfReady();
    } catch (_) {
      if (mounted && generation == _loadGeneration) {
        setState(() => _failed = true);
        if ((!silent || manual) && _page != null) {
          desktopToast(context, '会话加载失败，已保留当前页，请重试', atTop: true);
        }
      }
    } finally {
      if (mounted && generation == _loadGeneration) {
        setState(() => _loading = false);
      }
    }
  }

  void _openNewDraft({String? workspace}) {
    setState(() {
      _draftOpen = true;
      _draftActive = true;
      _draftWorkspaceSeed = workspace;
    });
  }

  void _selectEntry(DesktopEntry entry) {
    final quote = QuoteToChatBus.shared.consumeFor(
      QuoteTargetDomain.session,
      entry.id,
    );
    if (quote != null) {
      _drafts[entry.id] = appendQuotedPath(_drafts[entry.id] ?? '', quote.path);
    }
    QuoteToChatBus.shared.recordTarget(
      RecentChatTarget(
        domain: QuoteTargetDomain.session,
        id: entry.id,
        title: entry.title,
        updatedAt: DateTime.now(),
      ),
    );
    setState(() {
      _draftActive = false;
      _entry = entry;
      _unreadIds.remove(entry.id);
      if (_openEntries.every((item) => item.id != entry.id)) {
        _openEntries.add(entry);
      }
    });
    widget.onSelect(entry);
  }

  void _selectTab(String id) {
    if (id == _draftTabId) {
      setState(() => _draftActive = true);
      return;
    }
    final target = _openEntries.where((item) => item.id == id).firstOrNull;
    if (target != null) _selectEntry(target);
  }

  void _closeTab(String id) {
    if (id == _draftTabId) {
      setState(() {
        _draftOpen = false;
        _draftActive = false;
      });
      return;
    }
    final index = _openEntries.indexWhere((entry) => entry.id == id);
    if (index < 0) return;
    setState(() {
      _openEntries.removeAt(index);
      _unreadIds.remove(id);
      _drafts.remove(id);
      _snapshotCache.remove(id);
      if (_entry?.id == id) {
        _entry = _openEntries.isEmpty ? null : _openEntries.last;
        if (_entry != null) _unreadIds.remove(_entry!.id);
      }
    });
    widget.onSelect(_entry);
  }

  void _closeOtherTabs() {
    final activeId = _draftActive ? _draftTabId : _entry?.id;
    setState(() {
      if (activeId != _draftTabId) _draftOpen = false;
      _openEntries.removeWhere((item) => item.id != activeId);
      _unreadIds.removeWhere((id) => id != activeId);
      _drafts.removeWhere((id, _) => id != activeId);
      _snapshotCache.removeWhere((id, _) => id != activeId);
    });
  }

  void _closeAllTabs() {
    setState(() {
      _draftOpen = false;
      _draftActive = false;
      _openEntries.clear();
      _unreadIds.clear();
      _drafts.clear();
      _snapshotCache.clear();
      _entry = null;
    });
    widget.onSelect(null);
  }

  Future<void> _importThread() async {
    final imported = await showDialog<RemoteSessionModel>(
      context: context,
      barrierDismissible: false,
      builder: (context) => DesktopThreadImportDialog(
        api: desktopSharedApi(widget.data),
        endpoint: widget.data.endpoint,
      ),
    );
    if (!mounted || imported == null) return;
    final entry = DesktopData.sessionEntry(imported);
    setState(() {
      _draftActive = false;
      _entry = entry;
      _openEntries.removeWhere((item) => item.id == entry.id);
      _openEntries.add(entry);
    });
    await _load(reset: true);
    if (mounted) widget.onSelect(entry);
  }

  Future<void> _handleEntryMenu(DesktopEntry entry, String action) async {
    switch (action) {
      case 'pin':
        setState(() {
          if (_pinnedIds.contains(entry.id)) {
            _pinnedIds.remove(entry.id);
          } else {
            _pinnedIds.add(entry.id);
          }
        });
      case 'archive':
        setState(() {
          if (_archivedIds.contains(entry.id)) {
            _archivedIds.remove(entry.id);
          } else {
            _archivedIds.add(entry.id);
          }
        });
      case 'rename':
        final title = await _promptRename(entry.title);
        if (title == null || !mounted) return;
        try {
          await desktopSharedApi(widget.data).updateSessionDisplayName(
            widget.data.endpoint,
            sessionId: entry.id,
            displayName: title,
          );
          await _load(reset: true);
        } catch (_) {
          if (mounted) desktopToast(context, '重命名失败，请稍后重试。');
        }
      case 'delete':
        final confirmed = await desktopConfirm(
          context,
          '永久删除会话？',
          '将删除「${entry.title}」的会话记录，此操作不可撤销。',
          '长按删除',
          holdToConfirm: true,
        );
        if (!confirmed || !mounted) return;
        try {
          await desktopSharedApi(
            widget.data,
          ).deleteSession(widget.data.endpoint, sessionId: entry.id);
          _closeTab(entry.id);
          await _load(reset: true);
        } catch (_) {
          if (mounted) desktopToast(context, '删除会话失败。');
        }
    }
  }

  Future<String?> _promptRename(String initial) async {
    final controller = TextEditingController(text: initial);
    final result = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('重命名会话'),
        content: TextField(
          controller: controller,
          autofocus: true,
          decoration: const InputDecoration(hintText: '输入新标题'),
        ),
        actions: [
          DesktopButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('取消'),
          ),
          DesktopButton(
            kind: DesktopButtonKind.primary,
            onPressed: () {
              final next = controller.text.trim();
              Navigator.pop(context, next.isEmpty ? null : next);
            },
            child: const Text('保存'),
          ),
        ],
      ),
    );
    controller.dispose();
    return result;
  }

  @override
  Widget build(BuildContext context) {
    const base = 288.0;
    final rail = (_railWidth ?? base).clamp(240.0, 380.0);

    final allEntries =
        _page?.entries.map(widget.approvals.project).toList(growable: false) ??
        const <DesktopEntry>[];
    final filtered = allEntries
        .where((entry) {
          final isArchived = _archivedIds.contains(entry.id);
          if (!_showArchived && isArchived) return false;
          if (_search.isEmpty) return true;
          return '${entry.title} ${entry.subtitle ?? ''} ${entry.workspace ?? ''}'
              .toLowerCase()
              .contains(_search);
        })
        .toList(growable: false);

    final pinned = filtered
        .where((entry) => _pinnedIds.contains(entry.id))
        .toList(growable: false);
    final unpinned = filtered
        .where((entry) => !_pinnedIds.contains(entry.id))
        .toList(growable: false);
    final daily = unpinned
        .where((entry) => (entry.workspace?.trim() ?? '').isEmpty)
        .toList(growable: false);
    final grouped = <String, List<DesktopEntry>>{};
    for (final entry in unpinned) {
      final ws = entry.workspace?.trim() ?? '';
      if (ws.isEmpty) continue;
      grouped.putIfAbsent(ws, () => []).add(entry);
    }
    final pendingEntries = allEntries
        .where((entry) => entry.tone == DesktopTone.warning)
        .toList(growable: false);
    final totalApprovals = widget.approvals.total;

    final tabs = [
      for (final entry in _openEntries.map(widget.approvals.project))
        DesktopSessionTab(
          id: entry.id,
          title: entry.title,
          subtitle: entry.subtitle,
          badge: entry.badge,
          tone: entry.tone,
          running: entry.running,
          unread: _unreadIds.contains(entry.id),
        ),
      if (_draftOpen)
        const DesktopSessionTab(id: _draftTabId, title: '新建会话', draft: true),
    ];

    final recentWorkspaces = grouped.keys.take(6).toList(growable: false);

    return Row(
      children: [
        if (widget.directoryCollapsed && widget.onToggleDirectory != null)
          DesktopCollapsedRail(widget.onToggleDirectory!)
        else
          DesktopDirectoryRailShell(
            compactChild: const SizedBox.shrink(),
            searchFocused: _searchFocused,
            width: rail,
            header: Row(
              children: [
                const Expanded(
                  child: Text(
                    '会话',
                    style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
                  ),
                ),
                if (widget.onToggleDirectory != null) ...[
                  const SizedBox(width: 2),
                  DesktopTrailDirectoryToggle(
                    collapsed: widget.directoryCollapsed,
                    onToggle: widget.onToggleDirectory!,
                  ),
                ],
                SizedBox.square(
                  dimension: 32,
                  child: DesktopIconAction(
                    DesktopGlyph.plus,
                    '新建会话',
                    () => _openNewDraft(),
                  ),
                ),
              ],
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(10, 0, 10, 8),
                  child: Row(
                    children: [
                      Expanded(
                        child: DesktopSearchInput(
                          controller: _searchController,
                          suffixIcon: _searchController.text.isEmpty
                              ? null
                              : DesktopIconAction(
                                  DesktopGlyph.close,
                                  '清除搜索',
                                  () {
                                    _searchController.clear();
                                    setState(() => _search = '');
                                    _searchFocus.requestFocus();
                                  },
                                ),
                          focusNode: _searchFocus,
                          hintText: '搜索会话',
                          onChanged: (value) => setState(
                            () => _search = value.trim().toLowerCase(),
                          ),
                        ),
                      ),
                      _MiniRailIcon(
                        DesktopGlyph.chevronsDownUp,
                        '折叠/展开全部目录',
                        () => setState(() {
                          if (_collapsedWorkspaces.length == grouped.length) {
                            _collapsedWorkspaces.clear();
                          } else {
                            _collapsedWorkspaces
                              ..clear()
                              ..addAll(grouped.keys);
                          }
                        }),
                      ),
                      const SizedBox(width: 2),
                      _MiniRailIcon(
                        DesktopGlyph.eyeOff,
                        _showArchived ? '隐藏归档会话' : '查看归档会话',
                        () => setState(() => _showArchived = !_showArchived),
                        active: _showArchived,
                      ),
                      const SizedBox(width: 2),
                      _MiniRailIcon(DesktopGlyph.refresh, '刷新', () {
                        if (!_loading) {
                          _directoryRefresh.cancel();
                          unawaited(
                            _load(cursor: _cursor, silent: true, manual: true),
                          );
                        }
                      }),
                      const SizedBox(width: 2),
                      _MiniRailIcon(
                        DesktopGlyph.download,
                        '导入本地 CLI 会话',
                        _importThread,
                      ),
                      const SizedBox(width: 2),
                    ],
                  ),
                ),
                if (totalApprovals > 0 && pendingEntries.isNotEmpty)
                  _PendingApprovalJumpBar(
                    approvals: totalApprovals,
                    sessions: pendingEntries.length,
                    onJump: () => _selectEntry(pendingEntries.first),
                  ),
                Expanded(
                  child:
                      _page == null ||
                          (allEntries.isEmpty && (_loading || _failed))
                      ? (_failed
                            ? DesktopEmpty(
                                '无法加载会话列表',
                                action: DesktopButton(
                                  onPressed: () => _load(reset: true),
                                  child: const Text('重试'),
                                ),
                              )
                            : const Center(child: DesktopSpinner(size: 18)))
                      : filtered.isEmpty
                      ? DesktopEmpty(
                          _search.isNotEmpty
                              ? '没有匹配的会话'
                              : allEntries.isNotEmpty
                              ? '本页会话均已归档'
                              : _page!.next != null || _previous.isNotEmpty
                              ? '本页没有可见会话'
                              : '暂无会话',
                          action: _search.isNotEmpty
                              ? DesktopButton(
                                  onPressed: () {
                                    setState(() {
                                      _searchController.clear();
                                      _search = '';
                                    });
                                    _searchFocus.requestFocus();
                                  },
                                  child: const Text('清除筛选'),
                                )
                              : allEntries.isNotEmpty
                              ? DesktopButton(
                                  onPressed: () =>
                                      setState(() => _showArchived = true),
                                  child: const Text('查看归档会话'),
                                )
                              : DesktopButton(
                                  onPressed: _openNewDraft,
                                  child: const Text('新建会话'),
                                ),
                        )
                      : ListView(
                          primary: false,
                          padding: const EdgeInsets.fromLTRB(8, 2, 8, 12),
                          children: [
                            if (pinned.isNotEmpty) ...[
                              _GroupLabel('置顶 (${pinned.length})'),
                              for (final item in pinned)
                                _SessionTreeTile(
                                  entry: item,
                                  selected:
                                      !_draftActive && item.id == _entry?.id,
                                  pinned: true,
                                  archived: _archivedIds.contains(item.id),
                                  onTap: () => _selectEntry(item),
                                  onMenu: (action) =>
                                      _handleEntryMenu(item, action),
                                ),
                              const SizedBox(height: 8),
                            ],
                            if (daily.isNotEmpty) ...[
                              for (final item in daily)
                                _SessionTreeTile(
                                  entry: item,
                                  selected:
                                      !_draftActive && item.id == _entry?.id,
                                  pinned: false,
                                  archived: _archivedIds.contains(item.id),
                                  onTap: () => _selectEntry(item),
                                  onMenu: (action) =>
                                      _handleEntryMenu(item, action),
                                ),
                            ],
                            if (grouped.isNotEmpty) ...[
                              for (final ws in grouped.keys)
                                _WorkspaceFolderGroup(
                                  workspace: ws,
                                  entries: grouped[ws]!,
                                  collapsed:
                                      _search.isEmpty &&
                                      _collapsedWorkspaces.contains(ws),
                                  selectedId: _draftActive ? null : _entry?.id,
                                  archivedIds: _archivedIds,
                                  onToggle: () => setState(() {
                                    if (_collapsedWorkspaces.contains(ws)) {
                                      _collapsedWorkspaces.remove(ws);
                                    } else {
                                      _collapsedWorkspaces.add(ws);
                                    }
                                  }),
                                  onQuickNew: () =>
                                      _openNewDraft(workspace: ws),
                                  onSelect: _selectEntry,
                                  onMenu: _handleEntryMenu,
                                ),
                            ],
                          ],
                        ),
                ),
                if (_page?.next != null || _previous.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.all(8),
                    child: Row(
                      children: [
                        if (_previous.isNotEmpty)
                          Expanded(
                            child: DesktopButton(
                              height: 28,
                              onPressed: _loading
                                  ? null
                                  : () => _load(
                                      cursor: _previous.last,
                                      back: true,
                                    ),
                              child: const Text('上一页'),
                            ),
                          ),
                        if (_previous.isNotEmpty && _page?.next != null)
                          const SizedBox(width: 6),
                        if (_page?.next != null)
                          Expanded(
                            child: DesktopButton(
                              height: 28,
                              onPressed: _loading
                                  ? null
                                  : () {
                                      _load(cursor: _page!.next);
                                    },
                              child: const Text('下一页'),
                            ),
                          ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        if (!widget.directoryCollapsed)
          DesktopResizeHandle(
            onReset: () => setState(() => _railWidth = null),
            onDelta: (delta) => setState(
              () => _railWidth = (rail + delta).clamp(240.0, 380.0).toDouble(),
            ),
          ),
        Expanded(
          child: Column(
            children: [
              DesktopTabBar(
                tabs: tabs,
                activeId: _draftActive ? _draftTabId : _entry?.id,
                onSelect: _selectTab,
                onClose: _closeTab,
                onNewTab: () => _openNewDraft(),
                onCloseOthers: _closeOtherTabs,
                onCloseAll: _closeAllTabs,
              ),
              Expanded(
                child: _draftActive
                    ? _SessionCreateDraft(
                        key: ValueKey(_draftWorkspaceSeed),
                        data: widget.data,
                        initialWorkspace: _draftWorkspaceSeed,
                        recentWorkspaces: recentWorkspaces,
                        onCancel: () => _closeTab(_draftTabId),
                        onCreate:
                            (
                              prompt,
                              workspace,
                              modelValue,
                              permissionMode,
                            ) async {
                              final session =
                                  await desktopSharedApi(
                                    widget.data,
                                  ).createSession(
                                    widget.data.endpoint,
                                    sessionType: workspace == null
                                        ? SessionType.assistant
                                        : SessionType.development,
                                    prompt: prompt,
                                    workspacePath: workspace,
                                    provider: workspace == null
                                        ? 'codex'
                                        : modelValue.provider,
                                    providerConfigId: workspace == null
                                        ? null
                                        : modelValue.providerConfigId,
                                    model: modelValue.model,
                                    reasoningEffort: modelValue.reasoningEffort,
                                    serviceTier: modelValue.serviceTier,
                                    permissionMode: workspace == null
                                        ? null
                                        : permissionMode.name,
                                  );
                              final created = DesktopData.sessionEntry(session);
                              if (!mounted) return;
                              setState(() {
                                _draftOpen = false;
                                _draftActive = false;
                                _entry = created;
                                _openEntries.removeWhere(
                                  (item) => item.id == created.id,
                                );
                                _openEntries.add(created);
                              });
                              unawaited(_load(reset: true));
                              widget.onSelect(created);
                            },
                      )
                    : _entry == null
                    ? DesktopDirectoryStatus(
                        loading: allEntries.isEmpty && _loading,
                        failed: allEntries.isEmpty && _failed,
                        empty: '选择一个会话或创建新会话',
                        action: '新建会话',
                        onAction: _openNewDraft,
                        onRetry: () => _load(reset: true),
                      )
                    : DesktopConversation(
                        key: ValueKey('${_entry!.id}-$_quoteNonce'),
                        section: DesktopSection.sessions,
                        data: widget.data,
                        entry: widget.approvals.project(_entry!),
                        onApprovalChange: widget.approvals.report,
                        sharedRealtime: widget.approvals.client,
                        foreground: widget.foreground,
                        showHeaderDivider: tabs.isEmpty,
                        onInspect: widget.onInspect,
                        onOpenProviders: widget.onOpenProviders,
                        initialSnapshot: _getSnapshot(_entry!.id),
                        initialDraft: _drafts[_entry!.id],
                        onSnapshotChanged: _putSnapshot,
                        onDraftChanged: (sessionId, draft) {
                          if (draft.isEmpty) {
                            _drafts.remove(sessionId);
                          } else {
                            _drafts[sessionId] = draft;
                          }
                        },
                      ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// 内嵌于标签工作区的新建会话草稿页（替代阻塞弹窗）。
final class _SessionCreateDraft extends StatefulWidget {
  const _SessionCreateDraft({
    super.key,
    required this.data,
    required this.recentWorkspaces,
    required this.onCreate,
    required this.onCancel,
    this.initialWorkspace,
  });

  final DesktopData data;
  final String? initialWorkspace;
  final List<String> recentWorkspaces;
  final Future<void> Function(
    String prompt,
    String? workspace,
    DesktopModelPickerValue modelValue,
    DesktopPermissionMode permissionMode,
  )
  onCreate;
  final VoidCallback onCancel;

  @override
  State<_SessionCreateDraft> createState() => _SessionCreateDraftState();
}

class _SessionCreateDraftState extends State<_SessionCreateDraft> {
  late final TextEditingController _workspace;
  late String _kind;
  String _provider = 'codex';
  String? _providerConfigId;
  String _model = 'gpt-5.3-codex';
  String _effort = 'medium';
  String? _serviceTier;
  DesktopPermissionMode _permission = DesktopPermissionMode.ask;
  bool _creating = false;

  @override
  void initState() {
    super.initState();
    _workspace = TextEditingController(text: widget.initialWorkspace ?? '');
    _kind = (widget.initialWorkspace?.trim().isNotEmpty ?? false)
        ? 'workspace'
        : 'daily';
    unawaited(_hydrateDefaultModel());
  }

  Future<void> _hydrateDefaultModel() async {
    try {
      final catalog = await DesktopModelCatalogCache.fetch(widget.data);
      if (!mounted || catalog.providers.isEmpty) return;
      final preferred =
          catalog.providers.where((p) => p.enabled).firstOrNull ??
          catalog.providers.first;
      final model =
          preferred.defaultModelOption ?? preferred.models.firstOrNull;
      setState(() {
        _provider = preferred.provider;
        _providerConfigId = preferred.providerConfigId;
        if (model != null && model.id.isNotEmpty) {
          _model = model.id;
          if (model.defaultReasoningEffort?.isNotEmpty == true) {
            _effort = model.defaultReasoningEffort!;
          } else if (model.supportedReasoningEfforts.isNotEmpty &&
              !model.supportedReasoningEfforts.contains(_effort)) {
            _effort = model.supportedReasoningEfforts.first;
          }
        }
      });
    } catch (_) {}
  }

  @override
  void dispose() {
    _workspace.dispose();
    super.dispose();
  }

  Future<void> _pickFolder() async {
    final folder = await FilePicker.platform.getDirectoryPath();
    if (folder != null && mounted) {
      setState(() {
        _kind = 'workspace';
        _workspace.text = folder;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 720),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  const Expanded(
                    child: Text('新建会话', style: DesktopType.display),
                  ),
                  DesktopSegmentedControl<String>(
                    value: _kind,
                    onChanged: (next) => setState(() => _kind = next),
                    options: const [
                      (value: 'daily', label: '日常助手', icon: null),
                      (value: 'workspace', label: '研发会话', icon: null),
                    ],
                  ),
                ],
              ),
              const SizedBox(height: 16),
              if (_kind == 'workspace') ...[
                DesktopCard(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '工作目录',
                        style: DesktopType.caption.copyWith(
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: _workspace,
                              decoration: const InputDecoration(
                                hintText: '输入或选择本地项目目录路径…',
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          DesktopButton(
                            kind: DesktopButtonKind.secondary,
                            onPressed: _pickFolder,
                            child: const Text('选择目录…'),
                          ),
                        ],
                      ),
                      if (widget.recentWorkspaces.isNotEmpty) ...[
                        const SizedBox(height: 10),
                        Wrap(
                          spacing: 6,
                          runSpacing: 6,
                          children: [
                            for (final ws in widget.recentWorkspaces)
                              DesktopButton(
                                height: 24,
                                kind: DesktopButtonKind.secondary,
                                onPressed: () =>
                                    setState(() => _workspace.text = ws),
                                child: Text(
                                  path.basename(ws).isEmpty
                                      ? ws
                                      : path.basename(ws),
                                  style: DesktopType.caption.copyWith(
                                    color: tokens.textMuted,
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: 16),
              ],
              DesktopComposer(
                data: widget.data,
                running: _creating,
                hintText: _kind == 'workspace'
                    ? '描述你要在这个工作目录中完成的任务…'
                    : '输入你想与助手讨论的问题…',
                provider: _provider,
                providerConfigId: _providerConfigId,
                modelLabel: _model,
                reasoningEffort: _effort,
                serviceTier: _serviceTier,
                lockedProvider: _kind == 'daily' ? 'codex' : null,
                permissionMode: _permission,
                onModelValueChanged: (next) => setState(() {
                  _provider = next.provider;
                  _providerConfigId = next.providerConfigId;
                  _model = next.model;
                  if (next.reasoningEffort != null) {
                    _effort = next.reasoningEffort!;
                  }
                  _serviceTier = next.serviceTier;
                }),
                onPermissionModeChanged: (mode) =>
                    setState(() => _permission = mode),
                onSend: (prompt, _) async {
                  setState(() => _creating = true);
                  try {
                    final ws = _kind == 'workspace'
                        ? _workspace.text.trim()
                        : null;
                    await widget.onCreate(
                      prompt,
                      ws == null || ws.isEmpty ? null : ws,
                      DesktopModelPickerValue(
                        provider: _provider,
                        providerConfigId: _providerConfigId,
                        model: _model,
                        reasoningEffort: _effort,
                        serviceTier: _serviceTier,
                      ),
                      _permission,
                    );
                  } finally {
                    if (mounted) setState(() => _creating = false);
                  }
                },
              ),
              const SizedBox(height: 10),
              Align(
                alignment: Alignment.centerRight,
                child: DesktopButton(
                  onPressed: _creating ? null : widget.onCancel,
                  child: const Text('取消草稿'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
