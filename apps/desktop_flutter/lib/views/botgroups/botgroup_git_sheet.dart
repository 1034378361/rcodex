import 'dart:async';
import 'dart:io';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:path_provider/path_provider.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/workspace_git_history.dart';
import 'package:rcodex_protocol/models/workspace_git_status.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'botgroup_code_diff_viewer.dart';

/// 只读 Git 抽屉（变更 / 分支 / 历史）。
final class DesktopWorkspaceGitSheet extends StatefulWidget {
  const DesktopWorkspaceGitSheet({
    super.key,
    required this.api,
    required this.endpoint,
    required this.workspacePath,
    required this.groupId,
    this.initialSelection,
    required this.onClose,
  });

  final GatewayApi api;
  final AuthConfig endpoint;
  final String workspacePath;
  final String groupId;
  final GroupDiffTarget? initialSelection;
  final VoidCallback onClose;

  @override
  State<DesktopWorkspaceGitSheet> createState() =>
      _DesktopWorkspaceGitSheetState();
}

class _Page<T> {
  final items = <T>[];
  int epoch = 0;
  String? next, error;
  bool busy = false;
}

class _DesktopWorkspaceGitSheetState extends State<DesktopWorkspaceGitSheet> {
  final changes = _Page<WorkspaceGitEntryModel>();
  final branches = _Page<Map>();
  final history = _Page<WorkspaceGitCommitModel>();
  final files = <String, _Page<Map>>{};
  final expanded = <String>{};
  final search = TextEditingController();
  WorkspaceGitStatusModel? status;
  Timer? debounce;
  GroupDiffTarget? target;
  GroupDiffTarget? pendingSelection;
  int tab = 0, revision = 0;
  bool collapsed = false, split = true, wrap = false, chosen = false;
  File? preference;
  @override
  void initState() {
    super.initState();
    openInitialSelection();
    readPreference();
  }

  void openInitialSelection() {
    final selected = widget.initialSelection;
    final commit = selected?.commit;
    tab = commit == null ? 0 : 2;
    if (commit == null && !gitSections.containsKey(selected?.group)) {
      pendingSelection = selected;
    } else {
      target = selected;
    }
    loadStatus();
    if (commit != null) {
      loadHistory();
      toggle(commit);
    }
  }

  Future<void> readPreference() async {
    try {
      final dir = await getApplicationSupportDirectory();
      preference = File('${dir.path}/group-git-layout');
      if (chosen) {
        await savePreference();
        return;
      }
      if (await preference!.exists()) {
        final value = await preference!.readAsString();
        if (mounted && !chosen) setState(() => split = value != 'single');
      }
    } on Exception {
      return;
    }
  }

  Future<void> savePreference() async {
    try {
      await preference?.writeAsString(split ? 'split' : 'single');
    } on FileSystemException {
      return;
    }
  }

  @override
  void didUpdateWidget(DesktopWorkspaceGitSheet old) {
    super.didUpdateWidget(old);
    if (old.groupId != widget.groupId ||
        old.workspacePath != widget.workspacePath ||
        old.endpoint != widget.endpoint ||
        old.initialSelection != widget.initialSelection) {
      tab = 0;
      status = null;
      search.clear();
      collapsed = false;
      refresh(reopen: true);
    }
  }

  @override
  void dispose() {
    debounce?.cancel();
    search.dispose();
    super.dispose();
  }

  void refresh({bool reopen = false}) {
    debounce?.cancel();
    for (final page in [branches, history, ...files.values]) {
      page.epoch++;
      page.items.clear();
      page.busy = false;
      page.next = null;
      page.error = null;
    }
    expanded.clear();
    files.clear();
    revision++;
    target = null;
    pendingSelection = null;
    if (reopen) return openInitialSelection();
    loadStatus();
    if (tab == 1) loadBranches();
    if (tab == 2) loadHistory();
  }

  // 每条请求链单独失效；展开多个提交时也不能互相覆盖。
  Future<void> fetch<T>(
    _Page<T> page,
    String action,
    Map<String, String> query,
    bool more,
    (Iterable<T>, String?) Function(Map<String, dynamic>) parse,
  ) async {
    final ticket = ++page.epoch;
    setState(() {
      page.busy = true;
      page.error = null;
      if (!more) {
        page.items.clear();
        page.next = null;
      }
    });
    try {
      final data = await widget.api.scheduleRequest(
        widget.endpoint,
        '/botgroups/${Uri.encodeComponent(widget.groupId)}/git/$action',
        query: query,
      );
      if (!mounted || ticket != page.epoch) return;
      final (items, next) = parse(data);
      page.items.addAll(items);
      page.next = next == page.next ? null : next;
    } catch (error) {
      if (mounted && ticket == page.epoch) page.error = '$error';
    } finally {
      if (mounted && ticket == page.epoch) setState(() => page.busy = false);
    }
  }

  void loadStatus([bool more = false]) => fetch(
    changes,
    'status',
    {'limit': '50', 'offset': more ? changes.next! : '0'},
    more,
    (data) {
      final result = WorkspaceGitStatusModel.fromJson(data);
      status = result;
      final pending = pendingSelection;
      if (pending != null) {
        for (final file in result.entries) {
          if (file.path != pending.path && file.originalPath != pending.path) {
            continue;
          }
          target = (
            path: file.path,
            originalPath: file.originalPath ?? pending.originalPath,
            commit: null,
            group: file.isUntracked
                ? 'untracked'
                : file.worktreeStatus.trim().isNotEmpty || file.isConflicted
                ? 'unstaged'
                : 'staged',
          );
          pendingSelection = null;
          break;
        }
      }
      return (result.entries, result.hasMore ? '${result.nextOffset}' : null);
    },
  );
  void loadHistory([bool more = false]) => fetch(
    history,
    'history',
    {'limit': '20', if (more) 'cursor': history.next!},
    more,
    (data) {
      final result = WorkspaceGitHistoryPage.fromJson(data);
      return (result.entries, result.nextCursor);
    },
  );
  (Iterable<Map>, String?) parseList(Map<String, dynamic> data) => (
    (data['entries'] as List? ?? []).whereType<Map>(),
    data['hasMore'] == true ? data['nextOffset']?.toString() : null,
  );
  void loadBranches([bool more = false]) => fetch(
    branches,
    'branches',
    {'query': search.text.trim(), 'offset': more ? branches.next! : '0'},
    more,
    parseList,
  );
  void loadFiles(String hash, bool more) {
    final page = files[hash]!;
    fetch(
      page,
      'commit-files',
      {'commit': hash, 'offset': more ? page.next! : '0'},
      more,
      parseList,
    );
  }

  void toggle(String hash) {
    setState(() {
      if (expanded.remove(hash)) return;
      expanded.add(hash);
      final cached = files.remove(hash);
      files[hash] = cached ?? _Page<Map>();
      if (files.length > 50) {
        final oldest = files.keys.first;
        files.remove(oldest)!.epoch++;
        expanded.remove(oldest);
      }
      if (cached == null) loadFiles(hash, false);
    });
  }

  Widget footer(_Page page, void Function(bool) load, String empty) {
    if (page.busy) return const LinearProgressIndicator();
    if (page.error != null) {
      return Column(
        children: [
          Text(page.error!),
          DesktopButton(
            onPressed: () => load(page.next != null),
            child: const Text('重试'),
          ),
        ],
      );
    }
    if (page.next != null) {
      return Center(
        child: DesktopButton(
          onPressed: () => load(true),
          child: const Text('加载更多'),
        ),
      );
    }
    return page.items.isEmpty
        ? Center(child: Text(empty, style: DesktopType.caption))
        : const SizedBox.shrink();
  }

  Widget fileRow(GroupDiffTarget file, String code) {
    final tokens = RcodexDesktopTokens.of(context);
    final color = switch (code) {
      'U' || 'A' => tokens.semantic(DesktopTone.success).base,
      'D' => tokens.semantic(DesktopTone.danger).base,
      '!' => tokens.semantic(DesktopTone.warning).base,
      'R' || 'C' => tokens.textSecondary,
      _ => tokens.primary,
    };
    final isSelected = target == file;
    final inner = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
      child: Row(
        spacing: 8,
        children: [
          Container(
            width: 16,
            height: 16,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: color.withValues(alpha: .15),
              borderRadius: BorderRadius.circular(4),
            ),
            child: Text(
              code,
              style: DesktopType.micro.copyWith(fontSize: 10, color: color),
            ),
          ),
          Expanded(
            child: Text(
              file.path,
              style: DesktopType.code,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ),
        ],
      ),
    );
    return Padding(
      padding: const EdgeInsets.only(bottom: 2),
      child: InkWell(
        borderRadius: BorderRadius.circular(DesktopRadius.lg),
        hoverColor: isSelected ? Colors.transparent : tokens.hover,
        onTap: () => setState(() {
          pendingSelection = null;
          target = file;
        }),
        child: isSelected
            ? DesktopSurface(
                elevation: DesktopElevation.l2,
                radius: DesktopRadius.lg,
                animate: true,
                child: inner,
              )
            : inner,
      ),
    );
  }

  Widget changeList() {
    final groups = <String, List<WorkspaceGitEntryModel>>{
      for (final group in gitSections.keys) group: [],
    };
    for (final file in changes.items) {
      if (file.isUntracked) {
        groups['untracked']!.add(file);
        continue;
      }
      if (file.indexStatus.trim().isNotEmpty && !file.isConflicted) {
        groups['staged']!.add(file);
      }
      if (file.worktreeStatus.trim().isNotEmpty || file.isConflicted) {
        groups['unstaged']!.add(file);
      }
    }
    return ListView(
      padding: const EdgeInsets.all(8),
      children: [
        for (final group in groups.entries)
          if (group.value.isNotEmpty) ...[
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
              child: Text(
                '${gitSections[group.key]} (${group.value.length})',
                style: DesktopType.micro,
              ),
            ),
            for (final file in group.value)
              fileRow(
                (
                  path: file.path,
                  originalPath: file.originalPath,
                  commit: null,
                  group: group.key,
                ),
                file.isConflicted
                    ? '!'
                    : file.isUntracked
                    ? 'U'
                    : group.key == 'staged'
                    ? file.indexStatus
                    : file.worktreeStatus,
              ),
            const SizedBox(height: 12),
          ],
        footer(
          changes,
          loadStatus,
          status?.isRepository == false ? '当前工作区不是 Git 仓库' : '工作区干净，暂无未提交变更',
        ),
      ],
    );
  }

  Widget branchList() => Padding(
    padding: const EdgeInsets.all(8),
    child: Column(
      spacing: 8,
      children: [
        SizedBox(
          height: 32,
          child: TextField(
            controller: search,
            style: DesktopType.caption,
            textAlignVertical: TextAlignVertical.center,
            maxLength: 256,
            decoration: const InputDecoration(
              counterText: '',
              isDense: true,
              contentPadding: EdgeInsets.zero,
              prefixIconConstraints: BoxConstraints.tightFor(
                width: 30,
                height: 32,
              ),
              prefixIcon: Center(
                widthFactor: 1,
                child: DesktopIcon(DesktopGlyph.search, size: 14),
              ),
              hintText: '搜索本地或远端分支…',
            ),
            onChanged: (_) {
              debounce?.cancel();
              setState(() {
                branches.epoch++;
                branches.busy = true;
                branches.items.clear();
              });
              debounce = Timer(const Duration(milliseconds: 220), loadBranches);
            },
          ),
        ),
        Expanded(
          child: ListView.builder(
            itemCount: branches.items.length + 1,
            itemBuilder: (context, index) {
              if (index == branches.items.length) {
                return footer(branches, loadBranches, '无匹配分支');
              }
              final branch = branches.items[index];
              return Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 8,
                ),
                child: Row(
                  spacing: 6,
                  children: [
                    const DesktopIcon(DesktopGlyph.gitBranch, size: 14),
                    Expanded(
                      child: Text(
                        '${branch['name'] ?? branch['ref']}',
                        style: DesktopType.code,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    if (branch['remote'] == true) badge('remote'),
                    if (branch['occupied'] == true) badge('占用中'),
                    if (branch['current'] == true)
                      DesktopIcon(
                        DesktopGlyph.check,
                        size: 14,
                        color: RcodexDesktopTokens.of(context).primary,
                      ),
                  ],
                ),
              );
            },
          ),
        ),
      ],
    ),
  );
  Widget historyList() => ListView.builder(
    padding: const EdgeInsets.all(8),
    itemCount: history.items.length + 1,
    itemBuilder: (context, index) {
      if (index == history.items.length) {
        return footer(history, loadHistory, '暂无提交历史');
      }
      final commit = history.items[index], hash = commit.hash!;
      final open = expanded.contains(hash), page = files[hash];
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          InkWell(
            onTap: () => toggle(hash),
            child: Padding(
              padding: const EdgeInsets.all(6),
              child: Row(
                children: [
                  AnimatedRotation(
                    turns: open ? 0.25 : 0,
                    duration: const Duration(milliseconds: 150),
                    child: const DesktopIcon(
                      DesktopGlyph.chevronRight,
                      size: 14,
                    ),
                  ),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          commit.subject ?? hash,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: DesktopType.caption.copyWith(
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                        Text(
                          '${commit.shortHash ?? hash.substring(0, 8)}  ${commit.committedAt?.toLocal().toString().substring(5, 16) ?? ''}',
                          style: DesktopType.code.copyWith(fontSize: 10),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          if (open && page != null)
            Container(
              margin: const EdgeInsets.only(left: 16),
              padding: const EdgeInsets.only(left: 8),
              decoration: BoxDecoration(
                border: Border(
                  left: BorderSide(
                    color: RcodexDesktopTokens.of(context).drawerHairline,
                  ),
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (final file in page.items)
                    fileRow((
                      path: '${file['path']}',
                      originalPath: file['originalPath'] as String?,
                      commit: hash,
                      group: null,
                    ), '${file['status'] ?? 'M'}'),
                  footer(page, (more) => loadFiles(hash, more), '暂无文件'),
                ],
              ),
            ),
        ],
      );
    },
  );
  Widget badge(String label) => DesktopMetaText(label);
  @override
  Widget build(BuildContext context) {
    final width = MediaQuery.sizeOf(context).width,
        tokens = RcodexDesktopTokens.of(context);
    final wide = width >= 768, dual = width >= 1024;
    final hash = status?.commit?.shortHash;
    final count =
        (status?.staged ?? 0) +
        (status?.unstaged ?? 0) +
        (status?.untracked ?? 0);
    final labels = [
      '变更 (${count == 0 ? changes.items.length : count})',
      '分支',
      '历史',
    ];
    final busy =
        changes.busy || tab == 1 && branches.busy || tab == 2 && history.busy;
    return DesktopSheetShell(
      width: width < 640 ? width : math.min(width * .96, 1440),
      onClose: widget.onClose,
      header: Column(
        spacing: 8,
        children: [
          Row(
            spacing: 4,
            children: [
              Expanded(
                child: Row(
                  spacing: 4,
                  children: [
                    DesktopIcon(DesktopGlyph.gitBranch, color: tokens.primary),
                    Flexible(
                      child: Text(
                        status?.branch ??
                            (hash == null ? '工作区 Git' : 'HEAD ($hash)'),
                        style: DesktopType.ui,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    if (hash != null && width > 480) badge(hash),
                    badge('只读'),
                  ],
                ),
              ),
              if (wide)
                DesktopButton.icon(
                  size: 24,
                  tooltip: collapsed ? '展开左侧列表' : '收起左侧列表（专注看代码）',
                  selected: collapsed,
                  onPressed: () => setState(() => collapsed = !collapsed),
                  child: const DesktopIcon(DesktopGlyph.sidebar),
                ),
              if (target != null) ...[
                if (dual)
                  for (final value in [true, false])
                    DesktopButton(
                      height: 24,
                      selected: split == value,
                      onPressed: () {
                        setState(() {
                          split = value;
                          chosen = true;
                        });
                        savePreference();
                      },
                      child: Row(
                        spacing: 4,
                        children: [
                          DesktopIcon(
                            value ? DesktopGlyph.panel : DesktopGlyph.layers,
                            size: 14,
                          ),
                          Text(value ? '双排' : '单排'),
                        ],
                      ),
                    ),
                DesktopButton.icon(
                  size: 24,
                  tooltip: wrap ? '关闭自动换行（横向滚动）' : '开启自动换行',
                  selected: wrap,
                  onPressed: () => setState(() => wrap = !wrap),
                  child: const DesktopIcon(DesktopGlyph.wrapText),
                ),
              ],
              DesktopButton.icon(
                size: 24,
                tooltip: '刷新',
                onPressed: busy ? null : refresh,
                child: busy
                    ? const SizedBox.square(
                        dimension: 14,
                        child: DesktopSpinner(),
                      )
                    : const DesktopIcon(DesktopGlyph.refresh),
              ),
            ],
          ),
          Row(
            children: [
              DesktopSegmentedControl<int>(
                value: tab,
                onChanged: (index) {
                  if (index == tab) return;
                  setState(() {
                    tab = index;
                    pendingSelection = null;
                    target = null;
                    collapsed = false;
                  });
                  if (tab == 1 && !branches.busy) loadBranches();
                  if (tab == 2 && !history.busy && history.items.isEmpty) {
                    loadHistory();
                  }
                },
                options: [
                  for (var index = 0; index < 3; index++)
                    (value: index, label: labels[index], icon: null),
                ],
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  widget.workspacePath.isEmpty
                      ? status?.repositoryRoot ?? ''
                      : widget.workspacePath,
                  textAlign: TextAlign.right,
                  style: DesktopType.code.copyWith(color: tokens.textMuted),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
        ],
      ),
      body: Row(
        children: [
          if (wide ? !collapsed : target == null)
            _ExpandedOrFixed(
              width: wide ? 280 : null,
              child: ColoredBox(
                color: tokens.surfaceL1Rail,
                child: switch (tab) {
                  1 => branchList(),
                  2 => historyList(),
                  _ => changeList(),
                },
              ),
            ),
          if (wide || target != null)
            Expanded(
              child: ColoredBox(
                color: tokens.surfaceL0,
                child: target == null
                    ? Center(
                        child: Text(
                          tab == 1
                              ? '工作区分支（只读）\n当前为只读模式，仅支持查看分支列表，不可切换分支。'
                              : '选择左侧文件查看差异\n支持横纵滚动查看完整代码差异。',
                          textAlign: TextAlign.center,
                          style: DesktopType.caption,
                        ),
                      )
                    : BotGroupCodeDiffViewer(
                        key: ValueKey(revision),
                        api: widget.api,
                        endpoint: widget.endpoint,
                        groupId: widget.groupId,
                        target: target!,
                        split: dual && split,
                        wrapLines: wrap,
                        onBack: wide
                            ? null
                            : () => setState(() => target = null),
                      ),
              ),
            ),
        ],
      ),
    );
  }
}

class _ExpandedOrFixed extends StatelessWidget {
  const _ExpandedOrFixed({required this.width, required this.child});
  final double? width;
  final Widget child;
  @override
  Widget build(BuildContext context) => width == null
      ? Expanded(child: child)
      : SizedBox(width: width, child: child);
}
