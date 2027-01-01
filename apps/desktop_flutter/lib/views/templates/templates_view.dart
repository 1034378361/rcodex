/// 人才市场主视图（TPL-P0-1~5：顶部右置图标 Tab + 全宽筛选条 + 2 列栅格 + 无外框右详情 + 吸底栏）。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/template_library.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';
import 'blueprint_apply_dialog.dart';
import 'template_cards_and_detail.dart';
import 'template_drawers_and_dialogs.dart';

final class DesktopTemplatesView extends StatefulWidget {
  const DesktopTemplatesView({super.key, required this.data});

  final DesktopData? data;

  @override
  State<DesktopTemplatesView> createState() => _DesktopTemplatesViewState();
}

final class _DesktopTemplatesViewState extends State<DesktopTemplatesView> {
  String _tab = 'blueprints';
  String _sourceFilter = 'all';
  String _categoryFilter = 'all';
  final _searchController = TextEditingController();
  Timer? _searchDebounce;
  String _debouncedQuery = '';

  List<OrgBlueprintSummaryModel> _blueprints = const [];
  TemplateCountsModel _blueprintCounts = const TemplateCountsModel(
    all: 0,
    builtin: 0,
    custom: 0,
  );
  List<RoleTemplateSummaryModel> _roles = const [];
  TemplateCountsModel _roleCounts = const TemplateCountsModel(
    all: 0,
    builtin: 0,
    custom: 0,
  );
  Set<String> _installedSkillIds = const {};

  String? _selectedBlueprintId;
  String? _selectedRoleId;
  OrgBlueprintDetailResponse? _blueprintDetail;
  RoleTemplateModel? _roleDetail;

  bool _loadingList = false;
  bool _loadingDetail = false;
  String _listError = '';
  String _detailError = '';
  int _listEpoch = 0;
  int _detailEpoch = 0;

  RoleTemplateSummaryModel? _editingRole;
  bool _creatingRole = false;
  RoleTemplateSummaryModel? _hiringRole;

  @override
  void initState() {
    super.initState();
    unawaited(_loadInstalledSkills());
    unawaited(_load());
  }

  @override
  void didUpdateWidget(covariant DesktopTemplatesView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      _editingRole = null;
      _creatingRole = false;
      _hiringRole = null;
      _blueprintDetail = null;
      _roleDetail = null;
      unawaited(_loadInstalledSkills());
      unawaited(_load());
    }
  }

  @override
  void dispose() {
    _searchDebounce?.cancel();
    _searchController.dispose();
    super.dispose();
  }

  Future<void> _loadInstalledSkills() async {
    final data = widget.data;
    if (data == null) return;
    try {
      final res = await desktopSharedApi(
        data,
      ).fetchSkillCenterSkills(data.endpoint);
      if (!mounted) return;
      final normalized = <String>{};
      for (final item in res.items) {
        final id = item.id.trim().toLowerCase();
        final name = item.name.trim().toLowerCase();
        if (id.isNotEmpty) normalized.add(id);
        if (name.isNotEmpty) normalized.add(name);
      }
      setState(() => _installedSkillIds = normalized);
    } catch (_) {
      // 技能状态仅用于辅助提示，失败不阻塞人才市场主体加载
    }
  }

  void _onSearchChanged(String raw) {
    setState(() {});
    _searchDebounce?.cancel();
    _searchDebounce = Timer(const Duration(milliseconds: 220), () {
      final next = raw.trim();
      if (next != _debouncedQuery) {
        setState(() => _debouncedQuery = next);
        unawaited(_load());
      }
    });
  }

  Future<void> _load() async {
    final data = widget.data;
    if (data == null) return;
    final epoch = ++_listEpoch;
    setState(() {
      _loadingList = true;
      _listError = '';
    });

    try {
      final api = desktopSharedApi(data);
      final query = TemplateListQuery(
        source: _sourceFilter == 'all' ? null : _sourceFilter,
        category: _categoryFilter == 'all' ? null : _categoryFilter,
        q: _debouncedQuery.isEmpty ? null : _debouncedQuery,
        limit: 80,
      );
      final results = await Future.wait([
        api.fetchTemplateBlueprints(data.endpoint, query: query),
        api.fetchTemplateRoles(data.endpoint, query: query),
      ]);
      if (!mounted || epoch != _listEpoch) return;

      final bpRes = results[0] as OrgBlueprintListResponse;
      final rolesRes = results[1] as RoleTemplateListResponse;

      final nextBpId =
          (_selectedBlueprintId != null &&
              bpRes.blueprints.any((b) => b.id == _selectedBlueprintId))
          ? _selectedBlueprintId
          : bpRes.blueprints.firstOrNull?.id;
      final nextRoleId =
          (_selectedRoleId != null &&
              rolesRes.roles.any((r) => r.id == _selectedRoleId))
          ? _selectedRoleId
          : rolesRes.roles.firstOrNull?.id;

      setState(() {
        _blueprints = bpRes.blueprints;
        _blueprintCounts = bpRes.counts;
        _roles = rolesRes.roles;
        _roleCounts = rolesRes.counts;
        _selectedBlueprintId = nextBpId;
        _selectedRoleId = nextRoleId;
        _loadingList = false;
      });
      unawaited(_loadSelectedDetail());
    } catch (err) {
      if (!mounted || epoch != _listEpoch) return;
      setState(() {
        _loadingList = false;
        _listError = err.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _loadSelectedDetail() async {
    final data = widget.data;
    if (data == null) return;
    final selectedId = _tab == 'blueprints'
        ? _selectedBlueprintId
        : _selectedRoleId;
    if (selectedId == null || selectedId.isEmpty) {
      setState(() {
        _blueprintDetail = null;
        _roleDetail = null;
        _detailError = '';
        _loadingDetail = false;
      });
      return;
    }

    final epoch = ++_detailEpoch;
    setState(() {
      _loadingDetail = true;
      _detailError = '';
    });

    try {
      final api = desktopSharedApi(data);
      if (_tab == 'blueprints') {
        final detail = await api.fetchTemplateBlueprintDetail(
          data.endpoint,
          selectedId,
        );
        if (!mounted || epoch != _detailEpoch) return;
        setState(() {
          _blueprintDetail = detail;
          _roleDetail = null;
          _loadingDetail = false;
        });
      } else {
        final role = await api.fetchTemplateRole(data.endpoint, selectedId);
        if (!mounted || epoch != _detailEpoch) return;
        setState(() {
          _roleDetail = role;
          _blueprintDetail = null;
          _loadingDetail = false;
        });
      }
    } catch (err) {
      if (!mounted || epoch != _detailEpoch) return;
      setState(() {
        _loadingDetail = false;
        _detailError = err.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  void _selectTab(String next) {
    if (_tab == next) return;
    setState(() {
      _tab = next;
      _blueprintDetail = null;
      _roleDetail = null;
      _detailError = '';
    });
    unawaited(_loadSelectedDetail());
  }

  void _selectItem(String id) {
    setState(() {
      if (_tab == 'blueprints') {
        _selectedBlueprintId = id;
      } else {
        _selectedRoleId = id;
      }
    });
    unawaited(_loadSelectedDetail());
  }

  void _resetFilters() {
    _searchDebounce?.cancel();
    _searchController.clear();
    setState(() {
      _sourceFilter = 'all';
      _categoryFilter = 'all';
      _debouncedQuery = '';
    });
    unawaited(_load());
  }

  Future<void> _deleteBlueprint(OrgBlueprintSummaryModel bp) async {
    final data = widget.data;
    if (data == null) return;
    final ok = await _confirmDelete(context, bp.name);
    if (!ok) return;
    try {
      await desktopSharedApi(
        data,
      ).deleteTemplateBlueprint(data.endpoint, bp.id);
      if (mounted) {
        desktopToast(context, '已删除「${bp.name}」', tone: DesktopTone.success);
      }
      _selectedBlueprintId = null;
      await _load();
    } catch (err) {
      if (mounted) desktopToast(context, '删除失败：$err');
    }
  }

  Future<void> _deleteRole(RoleTemplateSummaryModel role) async {
    final data = widget.data;
    if (data == null) return;
    final ok = await _confirmDelete(context, role.name);
    if (!ok) return;
    try {
      await desktopSharedApi(data).deleteTemplateRole(data.endpoint, role.id);
      if (mounted) {
        desktopToast(context, '已删除「${role.name}」', tone: DesktopTone.success);
      }
      _selectedRoleId = null;
      await _load();
    } catch (err) {
      if (mounted) desktopToast(context, '删除失败：$err');
    }
  }

  Future<void> _applyBlueprint(
    OrgBlueprintModel blueprint,
    Map<String, ReusableBotCandidateModel> reusableBots,
  ) async {
    final data = widget.data;
    if (data == null) return;
    final result = await showBlueprintApplyDialog(
      context,
      data: data,
      blueprint: blueprint,
      initialDetail: OrgBlueprintDetailResponse(
        blueprint: blueprint,
        reusableBots: reusableBots,
      ),
    );
    if (result != null && mounted) {
      desktopToast(
        context,
        '协作群「${result.group.name}」已组建（新建 ${result.createdBots.length} 位 · 复用 ${result.reusedBotIds.length} 位）',
        tone: DesktopTone.success,
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final data = widget.data;
    if (data == null) {
      return const DesktopEmpty(
        '尚未连接到工作区',
        detail: '连接就绪后即可浏览团队蓝图与角色模板，一键组建多智能体协作团队。',
      );
    }

    return Stack(
      children: [
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _buildHeader(tokens),
            Expanded(
              child: LayoutBuilder(
                builder: (context, constraints) {
                  final split = constraints.maxWidth >= 820;
                  if (split) {
                    return Row(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Expanded(
                          flex: 46,
                          child: Container(
                            decoration: BoxDecoration(
                              border: Border(
                                right: BorderSide(color: tokens.drawerHairline),
                              ),
                            ),
                            child: _buildListPane(tokens),
                          ),
                        ),
                        Expanded(flex: 54, child: _buildDetailPane(tokens)),
                      ],
                    );
                  }
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Expanded(flex: 5, child: _buildListPane(tokens)),
                      Divider(height: 1, color: tokens.drawerHairline),
                      Expanded(flex: 6, child: _buildDetailPane(tokens)),
                    ],
                  );
                },
              ),
            ),
          ],
        ),
        if (_creatingRole || _editingRole != null)
          RoleTemplateEditorDrawer(
            data: data,
            initial: _editingRole,
            onClose: () => setState(() {
              _creatingRole = false;
              _editingRole = null;
            }),
            onSaved: () {
              setState(() {
                _creatingRole = false;
                _editingRole = null;
              });
              unawaited(_load());
            },
          ),
        if (_hiringRole != null)
          HireBotFromTemplateDrawer(
            data: data,
            template: _hiringRole!,
            onClose: () => setState(() => _hiringRole = null),
            onHired: (name, missingSkills) {
              setState(() => _hiringRole = null);
              final suffix = missingSkills.isEmpty
                  ? ''
                  : '（缺失推荐技能：${missingSkills.join('、')}）';
              desktopToast(
                context,
                '已聘用智能体「$name」$suffix',
                tone: DesktopTone.success,
              );
            },
          ),
      ],
    );
  }

  Widget _buildHeader(RcodexDesktopTokens tokens) {
    final activeCounts = _tab == 'blueprints' ? _blueprintCounts : _roleCounts;
    final bpCount = _blueprintCounts.all > 0
        ? _blueprintCounts.all
        : _blueprints.length;
    final roleCount = _roleCounts.all > 0 ? _roleCounts.all : _roles.length;

    return LayoutBuilder(
      builder: (context, c) {
        final compact = c.maxWidth < 1050;
        return DesktopPageHeader(
          title: Text('人才市场', style: DesktopType.title.copyWith(fontSize: 16)),
          actions: [
            DesktopSegmentedControl<String>(
              height: 32,
              value: _tab,
              onChanged: _selectTab,
              options: [
                (
                  value: 'blueprints',
                  label: bpCount > 0 ? '专家团队 $bpCount' : '专家团队',
                  icon: const DesktopIcon(DesktopGlyph.group, size: 13),
                ),
                (
                  value: 'roles',
                  label: roleCount > 0 ? '专家角色 $roleCount' : '专家角色',
                  icon: const DesktopIcon(DesktopGlyph.sparkles, size: 13),
                ),
              ],
            ),

            if (compact)
              PopupMenuButton<String>(
                tooltip: '按来源筛选',
                initialValue: _sourceFilter,
                onSelected: _changeSource,
                itemBuilder: (_) => [
                  PopupMenuItem(
                    value: 'all',
                    child: Text('全部 ${activeCounts.all}'),
                  ),
                  PopupMenuItem(
                    value: 'builtin',
                    child: Text('官方内置 ${activeCounts.builtin}'),
                  ),
                  PopupMenuItem(
                    value: 'custom',
                    child: Text('我的自定义 ${activeCounts.custom}'),
                  ),
                ],
                child: _filterTrigger(tokens, switch (_sourceFilter) {
                  'builtin' => '官方内置',
                  'custom' => '我的自定义',
                  _ => '全部',
                }),
              )
            else
              DesktopSegmentedControl<String>(
                height: 30,
                value: _sourceFilter,
                onChanged: _changeSource,
                options: [
                  (
                    value: 'all',
                    label: activeCounts.all > 0
                        ? '全部 ${activeCounts.all}'
                        : '全部',
                    icon: null,
                  ),
                  (
                    value: 'builtin',
                    label: activeCounts.builtin > 0
                        ? '官方内置 ${activeCounts.builtin}'
                        : '官方内置',
                    icon: null,
                  ),
                  (
                    value: 'custom',
                    label: activeCounts.custom > 0
                        ? '我的自定义 ${activeCounts.custom}'
                        : '我的自定义',
                    icon: null,
                  ),
                ],
              ),
            _buildCategoryDropdown(tokens),
            DesktopSearchInput(
              controller: _searchController,
              width: compact ? 155 : 220,
              hintText: _tab == 'blueprints' ? '搜索专家团队...' : '搜索专家名称或技能...',
              onChanged: _onSearchChanged,
              suffixIcon: _searchController.text.isEmpty
                  ? null
                  : IconButton(
                      tooltip: '清空搜索',
                      padding: EdgeInsets.zero,
                      constraints: const BoxConstraints(
                        minWidth: 28,
                        minHeight: 28,
                      ),
                      onPressed: () {
                        _searchController.clear();
                        _onSearchChanged('');
                      },
                      icon: DesktopIcon(
                        DesktopGlyph.close,
                        size: 12,
                        color: tokens.textMuted,
                      ),
                    ),
            ),
          ],
        );
      },
    );
  }

  void _changeSource(String value) {
    if (value == _sourceFilter) return;
    setState(() => _sourceFilter = value);
    unawaited(_load());
  }

  Widget _buildCategoryDropdown(RcodexDesktopTokens tokens) {
    return PopupMenuButton<String>(
      tooltip: '按分类筛选',
      onSelected: (next) {
        if (next == _categoryFilter) return;
        setState(() => _categoryFilter = next);
        unawaited(_load());
      },
      itemBuilder: (ctx) => [
        for (final opt in kTemplateCategoryOptions)
          PopupMenuItem<String>(
            value: opt.id,
            height: 34,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                SizedBox(
                  width: 16,
                  child: opt.id == _categoryFilter
                      ? DesktopIcon(
                          DesktopGlyph.check,
                          size: 13,
                          color: tokens.primary,
                        )
                      : null,
                ),
                const SizedBox(width: 6),
                Text(opt.label, style: DesktopType.caption),
              ],
            ),
          ),
      ],
      child: _filterTrigger(
        tokens,
        _categoryFilter == 'all'
            ? '全部分类'
            : templateCategoryLabel(_categoryFilter),
        width: 126,
      ),
    );
  }

  Widget _filterTrigger(
    RcodexDesktopTokens tokens,
    String label, {
    double? width,
  }) {
    return Container(
      width: width,
      height: 30,
      padding: const EdgeInsets.symmetric(horizontal: 10),
      decoration: BoxDecoration(
        color: tokens.card,
        borderRadius: BorderRadius.circular(DesktopRadius.md),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Flexible(
            fit: width == null ? FlexFit.loose : FlexFit.tight,
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: DesktopType.caption.copyWith(color: tokens.textPrimary),
            ),
          ),
          const SizedBox(width: 6),
          DesktopIcon(
            DesktopGlyph.chevronDown,
            size: 13,
            color: tokens.textMuted,
          ),
        ],
      ),
    );
  }

  Widget _buildListPane(RcodexDesktopTokens tokens) {
    final itemsCount = _tab == 'blueprints'
        ? _blueprints.length
        : _roles.length;
    if (_loadingList && itemsCount == 0) {
      return const Center(child: DesktopSpinner());
    }
    if (_listError.isNotEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                _listError,
                style: DesktopType.caption.copyWith(
                  color: tokens.semantic(DesktopTone.danger).foreground,
                ),
              ),
              const SizedBox(height: 10),
              DesktopButton(
                kind: DesktopButtonKind.secondary,
                height: 28,
                onPressed: _load,
                child: const Text('重试'),
              ),
            ],
          ),
        ),
      );
    }

    if (itemsCount == 0) {
      final isCustomEmpty =
          _sourceFilter == 'custom' &&
          _categoryFilter == 'all' &&
          _debouncedQuery.isEmpty;
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              DesktopEmpty(
                isCustomEmpty ? '还没有保存自定义配置' : '未找到匹配专家',
                detail: isCustomEmpty
                    ? '可从现有智能体或协作群设置保存常用配置'
                    : '可以调整分类筛选或搜索关键词再试试',
              ),
              const SizedBox(height: 10),
              if (isCustomEmpty)
                DesktopButton(
                  kind: DesktopButtonKind.secondary,
                  height: 28,
                  onPressed: () async {
                    final ok = await showCaptureTemplateDialog(
                      context,
                      data: widget.data!,
                      isBlueprint: _tab == 'blueprints',
                    );
                    if (ok) unawaited(_load());
                  },
                  child: Text(_tab == 'blueprints' ? '从现有群保存' : '从智能体保存'),
                )
              else
                DesktopButton(
                  kind: DesktopButtonKind.secondary,
                  height: 28,
                  onPressed: _resetFilters,
                  child: const Text('重置筛选'),
                ),
            ],
          ),
        ),
      );
    }

    final endpoint = widget.data!.endpoint;
    return LayoutBuilder(
      builder: (context, constraints) {
        final twoCols = constraints.maxWidth >= 460;
        final cards = _tab == 'blueprints'
            ? [
                for (final bp in _blueprints)
                  TemplateBlueprintCard(
                    blueprint: bp,
                    endpoint: endpoint,
                    selected: bp.id == _selectedBlueprintId,
                    onSelect: () => _selectItem(bp.id),
                  ),
              ]
            : [
                for (final role in _roles)
                  TemplateRoleCard(
                    role: role,
                    endpoint: endpoint,
                    selected: role.id == _selectedRoleId,
                    onSelect: () => _selectItem(role.id),
                  ),
              ];

        return SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: twoCols
              ? _TwoColumnCardGrid(cards: cards)
              : Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (var i = 0; i < cards.length; i++) ...[
                      cards[i],
                      if (i + 1 < cards.length) const SizedBox(height: 12),
                    ],
                  ],
                ),
        );
      },
    );
  }

  Widget _buildDetailPane(RcodexDesktopTokens tokens) {
    final endpoint = widget.data!.endpoint;
    final selectedId = _tab == 'blueprints'
        ? _selectedBlueprintId
        : _selectedRoleId;

    return ColoredBox(
      color: tokens.muted.withValues(alpha: 0.12),
      child: selectedId == null
          ? const Center(
              child: DesktopEmpty(
                '选择左侧专家查看配置与选用',
                detail: '点击任意专家团队或专家角色查看成员分工、推荐技能与协作规约。',
              ),
            )
          : _loadingDetail
          ? const Center(child: DesktopSpinner())
          : _detailError.isNotEmpty
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      _detailError,
                      style: DesktopType.caption.copyWith(
                        color: tokens.semantic(DesktopTone.danger).foreground,
                      ),
                    ),
                    const SizedBox(height: 10),
                    DesktopButton(
                      kind: DesktopButtonKind.secondary,
                      height: 28,
                      onPressed: _loadSelectedDetail,
                      child: const Text('重新加载详情'),
                    ),
                  ],
                ),
              ),
            )
          : _tab == 'blueprints' && _blueprintDetail != null
          ? TemplateBlueprintDetailCanvas(
              blueprint: _blueprintDetail!.blueprint,
              endpoint: endpoint,
              installedSkills: _installedSkillIds,
              onDelete: _blueprintDetail!.blueprint.source == 'custom'
                  ? () => _deleteBlueprint(_blueprintDetail!.blueprint)
                  : null,
              onApply: () => _applyBlueprint(
                _blueprintDetail!.blueprint,
                _blueprintDetail!.reusableBots,
              ),
            )
          : _tab == 'roles' && _roleDetail != null
          ? TemplateRoleDetailCanvas(
              role: _roleDetail!,
              endpoint: endpoint,
              installedSkills: _installedSkillIds,
              onDelete: _roleDetail!.source == 'custom'
                  ? () => _deleteRole(_roleDetail!)
                  : null,
              onEdit: () => setState(() {
                _creatingRole = false;
                _editingRole = _roleDetail;
              }),
              onHire: () => setState(() => _hiringRole = _roleDetail),
            )
          : const Center(child: DesktopSpinner()),
    );
  }
}

/// 等高双列栅格（使用 IntrinsicHeight 成对行避免固定纵横比裁剪文字）。
final class _TwoColumnCardGrid extends StatelessWidget {
  const _TwoColumnCardGrid({required this.cards});

  final List<Widget> cards;

  @override
  Widget build(BuildContext context) {
    final rowCount = (cards.length / 2).ceil();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var r = 0; r < rowCount; r++) ...[
          IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(child: cards[r * 2]),
                const SizedBox(width: 12),
                Expanded(
                  child: (r * 2 + 1) < cards.length
                      ? cards[r * 2 + 1]
                      : const SizedBox.shrink(),
                ),
              ],
            ),
          ),
          if (r + 1 < rowCount) const SizedBox(height: 12),
        ],
      ],
    );
  }
}

Future<bool> _confirmDelete(BuildContext context, String name) async {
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
                Text(
                  '删除自定义配置',
                  style: DesktopType.title.copyWith(fontSize: 15),
                ),
                const SizedBox(height: 8),
                Text(
                  '确定删除「$name」？已创建的智能体或协作群不受影响，此操作无法撤销。',
                  style: DesktopType.caption.copyWith(
                    color: tokens.textSecondary,
                  ),
                ),
                const SizedBox(height: 16),
                Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    DesktopButton(
                      kind: DesktopButtonKind.secondary,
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
