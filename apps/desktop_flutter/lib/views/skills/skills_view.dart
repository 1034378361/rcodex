/// 技能与 MCP 服务目录。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/skill_center.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';
import 'skill_drawers.dart';

final class DesktopSkillsView extends StatefulWidget {
  const DesktopSkillsView({super.key, required this.data});

  final DesktopData? data;

  @override
  State<DesktopSkillsView> createState() => _DesktopSkillsViewState();
}

final class _DesktopSkillsViewState extends State<DesktopSkillsView> {
  String _tab = 'skills';
  String _scopeFilter = 'all';
  final _searchController = TextEditingController();

  List<SkillCenterSkillModel> _skills = const [];
  List<SkillCenterMcpServerModel> _mcps = const [];
  bool _loading = false;
  bool _syncing = false;
  String? _testingMcpId;
  String? _togglingSkillId;

  SkillCenterSkillModel? _editingSkill;
  bool _creatingSkill = false;
  bool _adoptOpen = false;
  SkillCenterSkillModel? _bindingSkill;

  SkillCenterMcpServerModel? _editingMcp;
  bool _creatingMcp = false;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void didUpdateWidget(covariant DesktopSkillsView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      _editingSkill = null;
      _creatingSkill = false;
      _adoptOpen = false;
      _bindingSkill = null;
      _editingMcp = null;
      _creatingMcp = false;
      unawaited(_load());
    }
  }

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  int _loadEpoch = 0;

  Future<void> _load() async {
    final epoch = ++_loadEpoch;
    final data = widget.data;
    if (data == null) return;
    setState(() => _loading = true);
    try {
      final api = desktopSharedApi(data);
      final results = await Future.wait([
        api.fetchSkillCenterSkills(data.endpoint),
        api.fetchSkillCenterMcpServers(data.endpoint),
      ]);
      if (!mounted || epoch != _loadEpoch) return;
      final skillsRes = results[0] as SkillCenterSkillsResponse;
      final mcpRes = results[1] as SkillCenterMcpListResponse;
      setState(() {
        _skills = skillsRes.items;
        _mcps = mcpRes.items;
        _loading = false;
      });
    } catch (_) {
      if (!mounted || epoch != _loadEpoch) return;
      setState(() => _loading = false);
      desktopToast(context, '技能加载失败，请刷新重试', tone: DesktopTone.danger);
    }
  }

  Future<void> _syncProjections() async {
    final data = widget.data;
    if (data == null || _syncing) return;
    setState(() => _syncing = true);
    try {
      final res = await desktopSharedApi(
        data,
      ).syncSkillProjections(data.endpoint);
      if (!mounted) return;
      desktopToast(context, '已同步 ${res.skillCount} 项技能到本地工具');
      await _load();
    } catch (err) {
      if (mounted) desktopToast(context, '同步失败：$err');
    } finally {
      if (mounted) setState(() => _syncing = false);
    }
  }

  Future<void> _toggleSkillEnabled(SkillCenterSkillModel skill) async {
    final data = widget.data;
    if (data == null || skill.readonly) return;
    setState(() => _togglingSkillId = skill.id);
    try {
      await desktopSharedApi(data).updateSkillCenterSkill(
        data.endpoint,
        skill.id,
        UpdateSkillRequest(enabled: !skill.enabled),
      );
      if (mounted) desktopToast(context, skill.enabled ? '已停用技能' : '已启用技能');
      await _load();
    } catch (err) {
      if (mounted) desktopToast(context, '切换状态失败：$err');
    } finally {
      if (mounted) setState(() => _togglingSkillId = null);
    }
  }

  Future<void> _testMcp(SkillCenterMcpServerModel mcp) async {
    final data = widget.data;
    if (data == null) return;
    setState(() => _testingMcpId = mcp.id);
    try {
      final res = await desktopSharedApi(
        data,
      ).testSkillCenterMcpServer(data.endpoint, mcp.id);
      if (!mounted) return;
      desktopToast(
        context,
        res.ok
            ? '连通正常 · 探测到 ${res.toolCount} 个工具（${res.latencyMs ?? 0}ms）'
            : '连接失败：${res.error ?? '未知错误'}',
      );
      await _load();
    } catch (err) {
      if (mounted) desktopToast(context, '测试失败：$err');
    } finally {
      if (mounted) setState(() => _testingMcpId = null);
    }
  }

  Future<void> _deleteSkill(SkillCenterSkillModel skill) async {
    final data = widget.data;
    if (data == null) return;
    final ok = await _confirmDanger(context, '删除技能「${skill.name}」？');
    if (!ok) return;
    try {
      await desktopSharedApi(
        data,
      ).deleteSkillCenterSkill(data.endpoint, skill.id);
      if (mounted) desktopToast(context, '已删除技能');
      await _load();
    } catch (err) {
      if (mounted) desktopToast(context, '删除失败：$err');
    }
  }

  Future<void> _deleteMcp(SkillCenterMcpServerModel mcp) async {
    final data = widget.data;
    if (data == null) return;
    final ok = await _confirmDanger(context, '移除 MCP 服务「${mcp.name}」？');
    if (!ok) return;
    try {
      await desktopSharedApi(
        data,
      ).deleteSkillCenterMcpServer(data.endpoint, mcp.id);
      if (mounted) desktopToast(context, '已移除 MCP 服务');
      await _load();
    } catch (err) {
      if (mounted) desktopToast(context, '移除失败：$err');
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final data = widget.data;
    if (data == null) {
      return const DesktopEmpty(
        '尚未连接到工作区',
        detail: '连接就绪后即可统一管理技能库、本地技能纳管与 MCP 工具服务。',
      );
    }

    final q = _searchController.text.trim().toLowerCase();
    final filteredSkills = _skills
        .where((s) {
          if (_scopeFilter != 'all' && s.bindings.scope != _scopeFilter) {
            return false;
          }
          if (q.isEmpty) return true;
          return s.name.toLowerCase().contains(q) ||
              (s.description ?? '').toLowerCase().contains(q);
        })
        .toList(growable: false);

    final filteredMcps = q.isEmpty
        ? _mcps
        : _mcps
              .where((m) => m.name.toLowerCase().contains(q))
              .toList(growable: false);

    return Stack(
      children: [
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _buildStickyHeader(),
            Expanded(
              child: SingleChildScrollView(
                padding: const EdgeInsets.all(20),
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 1280),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Wrap(
                          spacing: 10,
                          runSpacing: 8,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            DesktopSearchInput(
                              width: 280,
                              controller: _searchController,
                              onChanged: (_) => setState(() {}),
                              hintText: '搜索技能名称、描述或 MCP 服务…',
                            ),
                            if (_tab == 'skills')
                              DesktopSegmentedControl<String>(
                                height: 30,
                                value: _scopeFilter,
                                onChanged: (v) =>
                                    setState(() => _scopeFilter = v),
                                options: const [
                                  (value: 'all', label: '全部', icon: null),
                                  (value: 'global', label: '全局生效', icon: null),
                                  (value: 'scoped', label: '指定作用域', icon: null),
                                ],
                              ),
                          ],
                        ),
                        const SizedBox(height: 16),
                        if (_loading && _skills.isEmpty && _mcps.isEmpty)
                          const Padding(
                            padding: EdgeInsets.symmetric(vertical: 48),
                            child: Center(child: DesktopSpinner()),
                          )
                        else if (_tab == 'skills')
                          _buildSkillsGrid(tokens, filteredSkills)
                        else
                          _buildMcpGrid(tokens, filteredMcps),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
        if (_creatingSkill || _editingSkill != null)
          SkillEditorDrawer(
            data: data,
            initial: _editingSkill,
            onClose: () => setState(() {
              _creatingSkill = false;
              _editingSkill = null;
            }),
            onSaved: () {
              setState(() {
                _creatingSkill = false;
                _editingSkill = null;
              });
              unawaited(_load());
            },
          ),
        if (_adoptOpen)
          SkillAdoptDrawer(
            data: data,
            onClose: () => setState(() => _adoptOpen = false),
            onAdopted: () => unawaited(_load()),
          ),
        if (_bindingSkill != null)
          SkillBindingsDrawer(
            data: data,
            skill: _bindingSkill!,
            onClose: () => setState(() => _bindingSkill = null),
            onSaved: () {
              setState(() => _bindingSkill = null);
              unawaited(_load());
            },
          ),
        if (_creatingMcp || _editingMcp != null)
          McpEditorDrawer(
            data: data,
            initial: _editingMcp,
            onClose: () => setState(() {
              _creatingMcp = false;
              _editingMcp = null;
            }),
            onSaved: () {
              setState(() {
                _creatingMcp = false;
                _editingMcp = null;
              });
              unawaited(_load());
            },
          ),
      ],
    );
  }

  Widget _buildStickyHeader() => DesktopPageHeader(
    title: Row(
      children: [
        Text('技能', style: DesktopType.title.copyWith(fontSize: 16)),
        const SizedBox(width: 8),
        DesktopBadge(
          (_tab == 'skills' ? _skills.length : _mcps.length).toString(),
        ),
        DesktopButton.icon(
          tooltip: '刷新',
          onPressed: _loading ? null : _load,
          child: _loading
              ? const DesktopSpinner(size: 13)
              : const DesktopIcon(DesktopGlyph.refresh, size: 14),
        ),
      ],
    ),
    visibleActionLimit: 0,
    secondary: [
      if (_tab == 'skills') ...[
        (
          label: '发现本地技能',
          icon: DesktopGlyph.folderOpen,
          onPressed: () => setState(() => _adoptOpen = true),
          notice: false,
        ),
        if (!_syncing)
          (
            label: '同步到本地',
            icon: DesktopGlyph.refresh,
            onPressed: _syncProjections,
            notice: false,
          ),
      ],
    ],
    actions: [
      DesktopSegmentedControl<String>(
        value: _tab,
        onChanged: (v) => setState(() => _tab = v),
        options: const [
          (value: 'skills', label: '技能', icon: null),
          (value: 'mcp', label: 'MCP', icon: null),
        ],
      ),
      if (_syncing) const DesktopSpinner(size: 14),
      DesktopButton(
        kind: DesktopButtonKind.primary,
        height: 30,
        onPressed: () => setState(() {
          if (_tab == 'skills') {
            _editingSkill = null;
            _creatingSkill = true;
          } else {
            _editingMcp = null;
            _creatingMcp = true;
          }
        }),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const DesktopIcon(DesktopGlyph.plus, size: 13),
            const SizedBox(width: 4),
            Text(_tab == 'skills' ? '新建技能' : '新增 MCP'),
          ],
        ),
      ),
    ],
  );
  Widget _buildSkillsGrid(
    RcodexDesktopTokens tokens,
    List<SkillCenterSkillModel> items,
  ) {
    if (items.isEmpty) {
      return const Padding(
        padding: EdgeInsets.symmetric(vertical: 48),
        child: DesktopEmpty('暂无技能条目', detail: '点击右上角「新建技能」或「发现本地技能」开始纳管。'),
      );
    }
    return LayoutBuilder(
      builder: (context, constraints) {
        final cols = constraints.maxWidth >= 1080
            ? 3
            : constraints.maxWidth >= 720
            ? 2
            : 1;
        const gap = 12.0;
        final w = (constraints.maxWidth - gap * (cols - 1)) / cols;
        return Wrap(
          spacing: gap,
          runSpacing: gap,
          children: [
            for (final s in items)
              SizedBox(
                width: w,
                child: DesktopCard(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Wrap(
                              spacing: 6,
                              runSpacing: 4,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                Text(
                                  s.name,
                                  style: DesktopType.body.copyWith(
                                    fontSize: 13.5,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                                DesktopBadge(
                                  s.bindings.scope == 'global' ? '全局' : '按作用域',
                                  tone: DesktopTone.info,
                                ),
                              ],
                            ),
                          ),
                          DesktopSwitch(
                            value: s.enabled,
                            onChanged: (s.readonly || _togglingSkillId == s.id)
                                ? (_) {}
                                : (_) => _toggleSkillEnabled(s),
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      Text(
                        (s.description ?? '').isEmpty ? '暂无描述' : s.description!,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.caption.copyWith(
                          color: tokens.textSecondary,
                        ),
                      ),
                      const SizedBox(height: 10),
                      Row(
                        children: [
                          DesktopPopover(
                            width: 280,
                            triggerBuilder: (ctx, toggle, open) =>
                                DesktopButton(
                                  kind: DesktopButtonKind.ghost,
                                  height: 24,
                                  selected: open,
                                  onPressed: toggle,
                                  child: Text('同步状态 (${s.projections.length})'),
                                ),
                            contentBuilder: (ctx, close) => Padding(
                              padding: const EdgeInsets.all(12),
                              child: Column(
                                mainAxisSize: MainAxisSize.min,
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    '本地同步状态',
                                    style: DesktopType.body.copyWith(
                                      fontSize: 12.5,
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                  const SizedBox(height: 8),
                                  if (s.projections.isEmpty)
                                    Text(
                                      '暂未同步到任何工具',
                                      style: DesktopType.caption.copyWith(
                                        color: tokens.textMuted,
                                      ),
                                    )
                                  else
                                    for (final p in s.projections)
                                      Padding(
                                        padding: const EdgeInsets.only(
                                          bottom: 4,
                                        ),
                                        child: Row(
                                          children: [
                                            Expanded(
                                              child: Text(
                                                p.runtime,
                                                style: DesktopType.caption,
                                              ),
                                            ),
                                            DesktopBadge(
                                              p.state,
                                              tone: p.state == 'projected'
                                                  ? DesktopTone.success
                                                  : DesktopTone.neutral,
                                            ),
                                          ],
                                        ),
                                      ),
                                ],
                              ),
                            ),
                          ),
                          const Spacer(),
                          DesktopButton(
                            kind: DesktopButtonKind.secondary,
                            height: 26,
                            onPressed: () => setState(() => _bindingSkill = s),
                            child: const Text('绑定'),
                          ),
                          const SizedBox(width: 6),
                          DesktopButton(
                            kind: DesktopButtonKind.secondary,
                            height: 26,
                            onPressed: () => setState(() {
                              _creatingSkill = false;
                              _editingSkill = s;
                            }),
                            child: Text(s.readonly ? '查看' : '编辑'),
                          ),
                          if (!s.readonly) ...[
                            const SizedBox(width: 6),
                            DesktopButton(
                              kind: DesktopButtonKind.ghost,
                              height: 26,
                              onPressed: () => _deleteSkill(s),
                              child: const Text('删除'),
                            ),
                          ],
                        ],
                      ),
                    ],
                  ),
                ),
              ),
          ],
        );
      },
    );
  }

  Widget _buildMcpGrid(
    RcodexDesktopTokens tokens,
    List<SkillCenterMcpServerModel> items,
  ) {
    if (items.isEmpty) {
      return const Padding(
        padding: EdgeInsets.symmetric(vertical: 48),
        child: DesktopEmpty('暂无 MCP 工具服务', detail: '点击右上角「新增 MCP」接入本地或远端工具服务。'),
      );
    }
    return LayoutBuilder(
      builder: (context, constraints) {
        final cols = constraints.maxWidth >= 1080
            ? 3
            : constraints.maxWidth >= 720
            ? 2
            : 1;
        const gap = 12.0;
        final w = (constraints.maxWidth - gap * (cols - 1)) / cols;
        return Wrap(
          spacing: gap,
          runSpacing: gap,
          children: [
            for (final m in items)
              SizedBox(
                width: w,
                child: DesktopCard(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Wrap(
                        spacing: 6,
                        runSpacing: 4,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          Text(
                            m.name,
                            style: DesktopType.body.copyWith(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          DesktopBadge(m.transport.toUpperCase()),
                          if (m.lastTest != null)
                            DesktopBadge(
                              m.lastTest!.ok
                                  ? '连通 · ${m.lastTest!.toolCount} 工具'
                                  : '异常',
                              tone: m.lastTest!.ok
                                  ? DesktopTone.success
                                  : DesktopTone.danger,
                            ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      Text(
                        m.transport == 'stdio'
                            ? '${m.command ?? ''} ${m.args.join(' ')}'
                            : (m.url ?? ''),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.code.copyWith(
                          fontSize: 11.5,
                          color: tokens.textMuted,
                        ),
                      ),
                      const SizedBox(height: 10),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.end,
                        children: [
                          DesktopButton(
                            kind: DesktopButtonKind.secondary,
                            height: 26,
                            onPressed: _testingMcpId == m.id
                                ? null
                                : () => _testMcp(m),
                            child: Text(
                              _testingMcpId == m.id ? '探测中…' : '测试连通',
                            ),
                          ),
                          const SizedBox(width: 6),
                          DesktopButton(
                            kind: DesktopButtonKind.secondary,
                            height: 26,
                            onPressed: () => setState(() {
                              _creatingMcp = false;
                              _editingMcp = m;
                            }),
                            child: const Text('编辑'),
                          ),
                          const SizedBox(width: 6),
                          DesktopButton(
                            kind: DesktopButtonKind.ghost,
                            height: 26,
                            onPressed: () => _deleteMcp(m),
                            child: const Text('删除'),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
          ],
        );
      },
    );
  }
}

Future<bool> _confirmDanger(BuildContext context, String title) async {
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) {
      final tokens = RcodexDesktopTokens.of(ctx);
      return Dialog(
        backgroundColor: tokens.popover,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(DesktopRadius.xl),
        ),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 400),
          child: Padding(
            padding: const EdgeInsets.all(20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(title, style: DesktopType.title.copyWith(fontSize: 15)),
                const SizedBox(height: 8),
                Text(
                  '移除后将同步取消各工具的关联配置。',
                  style: DesktopType.caption.copyWith(
                    color: tokens.textSecondary,
                  ),
                ),
                const SizedBox(height: 16),
                Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    DesktopButton(
                      kind: DesktopButtonKind.ghost,
                      onPressed: () => Navigator.of(ctx).pop(false),
                      child: const Text('取消'),
                    ),
                    const SizedBox(width: 8),
                    DesktopButton(
                      kind: DesktopButtonKind.danger,
                      onPressed: () => Navigator.of(ctx).pop(true),
                      child: const Text('确认删除'),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      );
    },
  );
  return ok == true;
}
