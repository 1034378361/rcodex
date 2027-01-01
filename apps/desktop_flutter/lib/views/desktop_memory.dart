/// 记忆共治中心主视图（1:1 对齐 Console apps/console/src/views/memory-view.tsx）。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../gateway/desktop_data.dart';
import 'desktop_view_parts.dart';
import 'memory/memory_approval_inbox.dart';
import 'memory/memory_create_dialog.dart';
import 'memory/memory_domain_badge.dart';
import 'memory/memory_dream_view.dart';
import 'memory/memory_entry_drawer.dart';
import 'memory/memory_entry_list_view.dart';
import 'memory/memory_hygiene_panel.dart';
import 'memory/memory_legacy_migration_dialog.dart';
import 'memory/memory_nav_rail.dart';
import 'memory/memory_repo_map_panel.dart';
import 'memory/memory_stale_conflict_view.dart';
import 'memory/memory_sync_dialog.dart';
import 'memory/memory_v2_models.dart';
part 'memory/memory_overview.dart';

typedef DesktopMemoryView = DesktopMemory;

final class DesktopMemory extends StatefulWidget {
  const DesktopMemory({super.key, required this.data});

  final DesktopData? data;

  @override
  State<DesktopMemory> createState() => _DesktopMemoryState();
}

class _DesktopMemoryState extends State<DesktopMemory> {
  MemorySection _section = MemorySection.all;
  String? _selectedProjectId;
  String? _selectedGroupId;
  String? _selectedBotId;
  String _botSubScope = 'all';
  String _statusFilter = 'active';
  String _sortBy = 'updated_desc';

  final _searchCtrl = TextEditingController();
  Timer? _debounce;
  String _debouncedQuery = '';

  MemoryGovernanceStatusModel _status = const MemoryGovernanceStatusModel();
  LegacyMigrationPreviewModel? _legacyPreview;
  bool _dreamRunning = false;
  bool _probing = false;
  int _loadEpoch = 0;

  List<MemoryV2Entry> _entries = const [];
  int _totalEstimate = 0;
  String? _nextCursor;
  String _effectiveSearchMode = 'keyword';
  bool _loadingEntries = false;
  bool _loadingMoreEntries = false;
  String? _error;

  List<({String id, String name})> _projects = const [];
  List<({String id, String name})> _groups = const [];
  List<({String id, String name})> _bots = const [];

  MemoryV2Entry? _drawerEntry;
  String? _highlightProposalId;

  MemoryV2Client? get _client =>
      widget.data != null ? MemoryV2Client(widget.data!) : null;

  bool get _isListSection =>
      _section == MemorySection.all ||
      _section == MemorySection.project ||
      _section == MemorySection.group ||
      _section == MemorySection.bot ||
      _section == MemorySection.user ||
      _section == MemorySection.trash;

  @override
  void initState() {
    super.initState();
    _bootstrap();
  }

  @override
  void didUpdateWidget(covariant DesktopMemory oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      _dismissUndo?.call();
      _drawerEntry = null;
      _bootstrap();
    }
  }

  VoidCallback? _dismissUndo;
  @override
  void dispose() {
    _dismissUndo?.call();
    _debounce?.cancel();
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _bootstrap() async {
    await Future.wait([_loadStatus(), _loadOptions()]);
    if (_isListSection) {
      await _loadEntries();
    }
  }

  Future<void> _loadStatus({bool probe = false}) async {
    final client = _client;
    if (client == null) return;
    if (probe) setState(() => _probing = true);
    try {
      final s = await client.fetchStatus(probe: probe);
      if (!mounted) return;
      setState(() {
        _status = s;
        _probing = false;
        if (s.projects.isNotEmpty) {
          _projects = [for (final p in s.projects) (id: p.id, name: p.name)];
        }
        if (s.groups.isNotEmpty) {
          _groups = [for (final g in s.groups) (id: g.id, name: g.name)];
        }
        if (s.bots.isNotEmpty) {
          _bots = [for (final b in s.bots) (id: b.id, name: b.name)];
        }
      });
      if (s.legacyMigrationAvailable) {
        try {
          final preview = await client.previewLegacyMigration();
          if (mounted) setState(() => _legacyPreview = preview);
        } catch (_) {}
      } else if (_legacyPreview != null) {
        setState(() => _legacyPreview = null);
      }
      try {
        final dream = await client.fetchDreamOverview(days: 1);
        if (mounted) setState(() => _dreamRunning = dream.running);
      } catch (_) {}
    } catch (err) {
      if (!mounted) return;
      setState(() {
        _probing = false;
        _error = '$err';
      });
    }
  }

  Future<void> _loadOptions() async {
    final client = _client;
    if (client == null) return;
    try {
      final results = await Future.wait([
        client.listProjects(),
        client.listBotGroups(),
      ]);
      if (!mounted) return;
      final projects = results[0];
      final groups = results[1];
      setState(() {
        if (projects.isNotEmpty) _projects = projects;
        if (groups.isNotEmpty) _groups = groups;
      });
    } catch (_) {}
  }

  Future<void> _loadEntries({bool append = false}) async {
    final client = _client;
    if (client == null) return;
    final epoch = ++_loadEpoch;
    setState(() {
      if (append) {
        _loadingMoreEntries = true;
      } else {
        _loadingEntries = true;
      }
      _error = null;
    });

    final scopeParam = switch (_section) {
      MemorySection.project => 'project',
      MemorySection.group => 'group',
      MemorySection.user => 'user',
      MemorySection.bot => switch (_botSubScope) {
        'project' => 'bot_project',
        'global' => 'bot_global',
        _ => 'all',
      },
      _ => 'all',
    };
    final statusParam = _section == MemorySection.trash
        ? 'forgotten'
        : _statusFilter;

    try {
      final res = await client.listEntries(
        query: _debouncedQuery,
        scope: scopeParam,
        status: statusParam,
        sort: _sortBy,
        projectId: _section == MemorySection.project
            ? _selectedProjectId
            : null,
        groupId: _section == MemorySection.group ? _selectedGroupId : null,
        botId: _section == MemorySection.bot ? _selectedBotId : null,
        botSubScope: _section == MemorySection.bot && _botSubScope != 'all'
            ? _botSubScope
            : null,
        cursor: append ? _nextCursor : null,
        limit: 50,
      );
      if (!mounted || epoch != _loadEpoch) return;
      setState(() {
        _entries = append ? [..._entries, ...res.items] : res.items;
        _totalEstimate = res.total;
        _nextCursor = res.nextCursor;
        _effectiveSearchMode = res.effectiveSearchMode;
        _loadingEntries = false;
        _loadingMoreEntries = false;
      });
    } catch (err) {
      if (!mounted || epoch != _loadEpoch) return;
      setState(() {
        _loadingEntries = false;
        _loadingMoreEntries = false;
        _error = '$err';
      });
    }
  }

  void _selectSection(
    MemorySection section, {
    String? projectId,
    String? groupId,
    String? botId,
  }) {
    setState(() {
      _section = section;
      _selectedProjectId = projectId;
      _selectedGroupId = groupId;
      _selectedBotId = botId;
      _drawerEntry = null;
      if (section != MemorySection.inbox) {
        _highlightProposalId = null;
      }
    });
    if (_isListSection) {
      _loadEntries();
    }
  }

  void _onSearchChanged(String raw) {
    setState(() {});
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 250), () {
      final next = raw.trim();
      if (next != _debouncedQuery) {
        _debouncedQuery = next;
        _loadEntries();
      }
    });
  }

  Future<void> _openCreateDialog() async {
    final client = _client;
    if (client == null) return;
    final initialScope = switch (_section) {
      MemorySection.project => 'project',
      MemorySection.group => 'group',
      MemorySection.user => 'user',
      MemorySection.bot =>
        _botSubScope == 'global' ? 'bot_global' : 'bot_project',
      _ => 'project',
    };
    final created = await showMemoryCreateDialog(
      context,
      client: client,
      initialScope: initialScope,
      initialProjectId: _selectedProjectId,
      initialGroupId: _selectedGroupId,
      initialBotId: _selectedBotId,
      projects: _projects,
      groups: _groups,
      bots: _bots,
    );
    if (created != null && mounted) {
      desktopToast(context, '记忆已创建并生效', tone: DesktopTone.success);
      await _loadStatus();
      if (_isListSection) await _loadEntries();
    }
  }

  Future<void> _togglePin(MemoryV2Entry entry) async {
    final client = _client;
    if (client == null) return;
    try {
      await client.togglePin(
        entry.id,
        pinned: !entry.pinned,
        version: entry.version,
      );
      if (!mounted) return;
      desktopToast(
        context,
        entry.pinned ? '已取消置顶' : '已设为置顶',
        tone: DesktopTone.success,
      );
      await _loadStatus();
      await _loadEntries();
    } catch (err) {
      if (mounted) desktopToast(context, '操作失败：$err');
    }
  }

  Future<void> _forgetEntry(MemoryV2Entry entry) async {
    final client = _client;
    if (client == null) return;
    if (entry.pinned) {
      final ok = await showMemoryConfirmDialog(
        context,
        title: '遗忘已置顶记忆？',
        message: '「${entry.title}」当前处于置顶保护状态，确定将其移入回收站吗？',
        confirmLabel: '确认遗忘',
        destructive: true,
      );
      if (!ok || !mounted) return;
    }
    try {
      await client.forgetEntry(
        entry.id,
        version: entry.version,
        confirmPinned: entry.pinned,
      );
      if (!mounted) return;
      if (_drawerEntry?.id == entry.id) {
        setState(() => _drawerEntry = null);
      }
      _showUndoForgetToast([entry]);
      await _loadStatus();
      await _loadEntries();
    } catch (err) {
      if (mounted) desktopToast(context, '遗忘失败：$err');
    }
  }

  void _showUndoForgetToast(List<MemoryV2Entry> entries) {
    if (!mounted || entries.isEmpty) return;
    _dismissUndo = DesktopToastHost.show(
      context,
      entries.length == 1
          ? '已将「${entries.first.title}」移入回收站'
          : '已将 ${entries.length} 条记忆移入回收站',
      duration: const Duration(seconds: 8),
      action: (
        label: '撤销',
        onPressed: () async {
          final client = _client;
          if (client == null) return;
          try {
            if (entries.length == 1) {
              await client.restoreEntry(entries.first.id);
            } else {
              await client.batchRestore(entries.map((e) => e.id).toList());
            }
            if (!mounted) return;
            await _loadStatus();
            if (_isListSection) await _loadEntries();
          } catch (_) {
            if (mounted) {
              DesktopToastHost.show(
                context,
                '撤销失败，请刷新后重试',
                tone: DesktopTone.danger,
              );
            }
          }
        },
      ),
    );
  }

  void _showUndoApproveToast(MemoryProposalItem proposal) {
    if (!mounted || proposal.rollbackToken.isEmpty) return;
    _dismissUndo = DesktopToastHost.show(
      context,
      '已批准提案「${proposal.title}」',
      duration: const Duration(seconds: 8),
      action: (
        label: '撤销批准',
        onPressed: () async {
          final client = _client;
          if (client == null) return;
          try {
            await client.revertProposal(
              proposal.id,
              rollbackToken: proposal.rollbackToken,
            );
            if (!mounted) return;
            await _loadStatus();
          } catch (_) {
            if (mounted) {
              DesktopToastHost.show(
                context,
                '撤销失败，请刷新后重试',
                tone: DesktopTone.danger,
              );
            }
          }
        },
      ),
    );
  }

  Future<void> _restoreEntry(MemoryV2Entry entry) async {
    final client = _client;
    if (client == null) return;
    try {
      await client.restoreEntry(entry.id);
      if (!mounted) return;
      desktopToast(context, '已恢复「${entry.title}」', tone: DesktopTone.success);
      await _loadStatus();
      await _loadEntries();
    } catch (err) {
      if (mounted) desktopToast(context, '恢复失败：$err');
    }
  }

  Future<void> _permanentDelete(MemoryV2Entry entry) async {
    final client = _client;
    if (client == null) return;
    final res = await showMemoryPermanentDeleteDialog(
      context,
      entryTitle: entry.title,
    );
    if (!res.confirmed || !mounted) return;
    try {
      await client.deletePermanent(
        entry.id,
        clearFingerprint: res.clearFingerprint,
      );
      if (!mounted) return;
      desktopToast(context, '已彻底删除「${entry.title}」', tone: DesktopTone.success);
      await _loadStatus();
      await _loadEntries();
    } catch (err) {
      if (mounted) desktopToast(context, '删除失败：$err');
    }
  }

  Future<void> _purgeTrash(String mode) async {
    final client = _client;
    if (client == null) return;
    final isAll = mode == 'all';
    final ok = await showMemoryConfirmDialog(
      context,
      title: isAll ? '清空整个回收站？' : '清理已过期记忆？',
      message: isAll
          ? '确认永久删除回收站中的全部 ${_status.forgottenEntries} 条记忆吗？此操作无法撤销。'
          : '确认永久删除已超过 30 天保留期的记忆吗？',
      confirmLabel: isAll ? '长按清空' : '长按清理',
      destructive: true,
      holdToConfirm: true,
    );
    if (!ok || !mounted) return;
    try {
      final count = await client.purgeTrash(mode: mode);
      if (!mounted) return;
      desktopToast(context, '已清除 $count 条记录', tone: DesktopTone.success);
      await _loadStatus();
      await _loadEntries();
    } catch (err) {
      if (mounted) desktopToast(context, '清理失败：$err');
    }
  }

  Future<void> _openLegacyDialog() async {
    final client = _client;
    if (client == null) return;
    final imported = await showMemoryLegacyMigrationDialog(
      context,
      client: client,
      initialPreview: _legacyPreview,
    );
    if (imported && mounted) {
      await _loadStatus();
      if (_isListSection) await _loadEntries();
    }
  }

  Future<void> _refreshAll() async {
    await _loadStatus();
    if (_isListSection) await _loadEntries();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final client = _client;
    if (client == null) {
      return const DesktopEmpty(
        '尚未连接到工作区',
        detail: '连接就绪后即可浏览与治理项目、协作群、Bot 经验与个人偏好。',
      );
    }

    return Stack(
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            MemoryNavRail(
              section: _section,
              status: _status,
              selectedProjectId: _selectedProjectId,
              selectedGroupId: _selectedGroupId,
              selectedBotId: _selectedBotId,
              dreamRunning: _dreamRunning,
              onSelect: _selectSection,
              onCreate: _openCreateDialog,
            ),
            Expanded(
              child: ColoredBox(
                color: tokens.canvas,
                child: Column(
                  children: [
                    _buildHeader(tokens),
                    Expanded(
                      child: SingleChildScrollView(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 24,
                          vertical: 20,
                        ),
                        child: Center(
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 1152),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                ..._buildConditionalBanners(tokens),
                                if (_section == MemorySection.all) ...[
                                  _buildKpiCards(tokens),
                                  const SizedBox(height: 16),
                                ],
                                if (_section == MemorySection.project &&
                                    _selectedProjectId != null) ...[
                                  MemoryRepoMapPanel(
                                    client: client,
                                    projectId: _selectedProjectId!,
                                  ),
                                  const SizedBox(height: 16),
                                ],
                                _buildBody(client, tokens),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
        if (_drawerEntry != null)
          MemoryEntryDrawer(
            entry: _drawerEntry!,
            client: client,
            projects: _projects,
            groups: _groups,
            bots: _bots,
            onClose: () => setState(() => _drawerEntry = null),
            onChanged: () {
              _loadStatus();
              if (_isListSection) _loadEntries();
            },
            onForget: _forgetEntry,
            onJumpToProposal: (proposalId) {
              setState(() {
                _drawerEntry = null;
                _highlightProposalId = proposalId;
                _section = MemorySection.inbox;
              });
            },
          ),
      ],
    );
  }

  Widget _buildBody(MemoryV2Client client, RcodexDesktopTokens tokens) =>
      switch (_section) {
        MemorySection.inbox => MemoryApprovalInbox(
          client: client,
          highlightProposalId: _highlightProposalId,
          onChanged: _loadStatus,
          onApprovedWithRollback: _showUndoApproveToast,
        ),
        MemorySection.staleConflicts => Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (widget.data != null) ...[
              Align(
                alignment: Alignment.centerRight,
                child: DesktopButton(
                  height: 28,
                  kind: DesktopButtonKind.secondary,
                  onPressed: () =>
                      showMemorySyncDialog(context, data: widget.data!),
                  child: const Text('同步到 OpenViking'),
                ),
              ),
              const SizedBox(height: 8),
              MemoryHygienePanel(data: widget.data),
              const SizedBox(height: 10),
            ],
            MemoryStaleConflictView(
              client: client,
              onChanged: _loadStatus,
              onOpenEntry: (e) => setState(() => _drawerEntry = e),
              onBatchForgotWithUndo: _showUndoForgetToast,
            ),
          ],
        ),
        MemorySection.dream => MemoryDreamView(
          client: client,
          onChanged: _loadStatus,
        ),
        MemorySection.trash => MemoryTrashView(
          entries: _entries,
          loading: _loadingEntries,
          loadingMore: _loadingMoreEntries,
          hasMore: _nextCursor != null,
          onRestore: _restoreEntry,
          onPermanentDelete: _permanentDelete,
          onPurgeExpired: () => _purgeTrash('expired_only'),
          onPurgeAll: () => _purgeTrash('all'),
          onLoadMore: () => _loadEntries(append: true),
        ),
        _ => MemoryEntryListView(
          entries: _entries,
          totalEstimate: _totalEstimate,
          effectiveSearchMode: _effectiveSearchMode,
          loading: _loadingEntries,
          loadingMore: _loadingMoreEntries,
          hasMore: _nextCursor != null,
          searchController: _searchCtrl,
          statusFilter: _statusFilter,
          sortBy: _sortBy,
          isBotSection: _section == MemorySection.bot,
          botSubScope: _botSubScope,
          selectedBotId: _selectedBotId,
          bots: _status.bots,
          onSearchChanged: _onSearchChanged,
          onStatusChanged: (next) {
            setState(() => _statusFilter = next);
            _loadEntries();
          },
          onSortChanged: (next) {
            setState(() => _sortBy = next);
            _loadEntries();
          },
          onBotSubScopeChanged: (next) {
            setState(() => _botSubScope = next);
            _loadEntries();
          },
          onBotChanged: (next) {
            setState(() => _selectedBotId = next);
            _loadEntries();
          },
          onOpenEntry: (e) => setState(() => _drawerEntry = e),
          onTogglePin: _togglePin,
          onForgetEntry: _forgetEntry,
          onLoadMore: () => _loadEntries(append: true),
        ),
      };
}
