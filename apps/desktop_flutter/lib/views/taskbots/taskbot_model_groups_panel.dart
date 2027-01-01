/// 智能体模型组管理面板（对齐 Wave 2 UI 规范 2.1 与 UX 2.1）。
/// - 仅通过 `fetchTaskBotModelGroups` 与 `fetchProviders` 读取配置，零 CLI `/quota` 热路径探测；
/// - 宽屏 `≥680px` 单行 4 区横排，窄屏 `<680px` 折流为 3 行；
/// - 包含异常源置顶迁移横幅、409 冲突刷新条、未分组智能体折叠批量纳管与新建/编辑/删除弹窗。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/agent_provider_config.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';
import 'model_group_batch_switch_dialog.dart';
import 'taskbot_model_group_cards.dart';
import 'taskbot_model_group_controller.dart';

final class TaskBotModelGroupsPanel extends StatefulWidget {
  const TaskBotModelGroupsPanel({
    super.key,
    required this.data,
    required this.bots,
    required this.onBack,
    required this.onBotsChanged,
  });

  final DesktopData data;
  final List<TaskBotModel> bots;
  final VoidCallback onBack;
  final VoidCallback onBotsChanged;

  @override
  State<TaskBotModelGroupsPanel> createState() =>
      _TaskBotModelGroupsPanelState();
}

final class _TaskBotModelGroupsPanelState
    extends State<TaskBotModelGroupsPanel> {
  final _controller = TaskBotModelGroupController();
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _controller.addListener(_onChanged);
    _controller.updateSnapshot(bots: widget.bots);
    unawaited(_load());
  }

  @override
  void didUpdateWidget(covariant TaskBotModelGroupsPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.bots, widget.bots)) {
      _controller.updateSnapshot(bots: widget.bots);
    }
    if (!identical(oldWidget.data, widget.data)) {
      unawaited(_load());
    }
  }

  @override
  void dispose() {
    _controller.removeListener(_onChanged);
    _controller.dispose();
    super.dispose();
  }

  void _onChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final api = desktopSharedApi(widget.data);
      // 严禁在此处调用 fetchProviderQuotaSummary(refresh: true) 或任何 CLI 配额探测。
      final results = await Future.wait<Object?>([
        api.fetchTaskBotModelGroups(widget.data.endpoint),
        api.fetchProviders(widget.data.endpoint)
            .catchError((Object _) => <AgentProviderConfigModel>[]),
      ]);
      if (!mounted) return;
      _controller.updateSnapshot(
        groups: results[0] as List<TaskBotModelGroup>,
        providers: results[1] as List<AgentProviderConfigModel>,
        bots: widget.bots,
      );
      widget.onBotsChanged();
    } catch (error) {
      if (mounted) {
        setState(
          () => _error = '加载模型组失败：${error.toString().replaceFirst('Exception: ', '')}',
        );
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _openBatchSwitch({String? sourceProviderConfigId}) async {
    await ModelGroupBatchSwitchDialog.show(
      context,
      data: widget.data,
      groups: _controller.groups,
      bots: _controller.bots,
      providers: _controller.providers,
      initialSourceProviderConfigId: sourceProviderConfigId,
      onSynced: _load,
    );
  }

  Future<void> _openEditGroup([TaskBotModelGroup? existing]) async {
    final nameCtrl = TextEditingController(text: existing?.name ?? '');
    final descCtrl = TextEditingController(text: existing?.description ?? '');
    final enabledProviders = _controller.providers
        .where((p) => p.enabled)
        .toList(growable: false);
    String selectedProviderId = existing?.providerConfigId.isNotEmpty == true
        ? existing!.providerConfigId
        : (enabledProviders.isNotEmpty ? enabledProviders.first.id : '');

    final ok = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (context, setModalState) {
          final tokens = RcodexDesktopTokens.of(context);
          return Dialog(
            backgroundColor: Colors.transparent,
            child: DesktopSurface(
              elevation: DesktopElevation.l4,
              radius: DesktopRadius.xxl,
              padding: const EdgeInsets.all(20),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 420),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(existing == null ? '新建模型组' : '编辑模型组', style: DesktopType.title.copyWith(color: tokens.textPrimary)),
                    const SizedBox(height: 12),
                    TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: '分组名称')),
                    const SizedBox(height: 10),
                    TextField(controller: descCtrl, maxLines: 2, decoration: const InputDecoration(labelText: '分组说明（可选）')),
                    if (existing == null && enabledProviders.isNotEmpty) ...[
                      const SizedBox(height: 10),
                      DropdownButtonFormField<String>(
                        initialValue: selectedProviderId.isEmpty ? null : selectedProviderId,
                        decoration: const InputDecoration(labelText: '默认模型源'),
                        items: [for (final p in enabledProviders) DropdownMenuItem(value: p.id, child: Text(p.displayName))],
                        onChanged: (v) => setModalState(() => selectedProviderId = v ?? ''),
                      ),
                    ],
                    const SizedBox(height: 18),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.end,
                      children: [
                        DesktopButton(height: 32, kind: DesktopButtonKind.secondary, onPressed: () => Navigator.of(dialogContext).pop(false), child: const Text('取消')),
                        const SizedBox(width: 8),
                        DesktopButton(
                          height: 32,
                          kind: DesktopButtonKind.primary,
                          onPressed: () =>
                              Navigator.of(dialogContext).pop(true),
                          child: const Text('保存'),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
    final name = nameCtrl.text.trim();
    final desc = descCtrl.text.trim();
    nameCtrl.dispose();
    descCtrl.dispose();
    if (ok != true || name.isEmpty || !mounted) return;
    try {
      final matched = _controller.providers
          .where((p) => p.id == selectedProviderId)
          .firstOrNull;
      await desktopSharedApi(widget.data).saveTaskBotModelGroup(
        widget.data.endpoint,
        existing,
        name,
        desc,
        target: existing == null && matched != null
            ? {
                'provider': matched.sessionProvider,
                'providerConfigId': matched.id,
                if (matched.defaultModel?.trim().isNotEmpty == true)
                  'model': matched.defaultModel!.trim(),
              }
            : null,
      );
      await _load();
    } catch (error) {
      if (mounted) {
        if (error.toString().contains('409') && existing != null) {
          _controller.markConflict(existing.id);
        }
        desktopToast(context, '保存失败：$error');
      }
    }
  }

  Future<void> _deleteGroup(TaskBotModelGroup group) async {
    final tokens = RcodexDesktopTokens.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => Dialog(
        backgroundColor: Colors.transparent,
        child: DesktopSurface(
          elevation: DesktopElevation.l4,
          radius: DesktopRadius.xxl,
          padding: const EdgeInsets.all(20),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 400),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  '删除模型组「${group.name}」？',
                  style: DesktopType.title.copyWith(color: tokens.textPrimary),
                ),
                const SizedBox(height: 8),
                Text(
                  '仅删除模型组，组内智能体将完整保留并自动转入未分组。',
                  style: DesktopType.caption.copyWith(
                    color: tokens.textSecondary,
                  ),
                ),
                const SizedBox(height: 18),
                Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    DesktopButton(
                      height: 32,
                      kind: DesktopButtonKind.secondary,
                      onPressed: () => Navigator.of(dialogContext).pop(false),
                      child: const Text('取消'),
                    ),
                    const SizedBox(width: 8),
                    DesktopHoldConfirmButton(
                      label: '长按删除分组',
                      height: 32,
                      onConfirmed: () => Navigator.of(dialogContext).pop(true),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (confirmed != true || !mounted) return;
    if (!_controller.tryLock('del-${group.id}')) return;
    try {
      await desktopSharedApi(widget.data)
          .deleteTaskBotModelGroup(widget.data.endpoint, group);
      await _load();
    } catch (error) {
      if (mounted) desktopToast(context, '删除失败：$error');
    } finally {
      _controller.releaseLock('del-${group.id}');
    }
  }

  Future<void> _assignSelectedToGroup(TaskBotModelGroup group) async {
    final ids = _controller.selectedUngroupedIds.toList(growable: false);
    if (ids.isEmpty || !_controller.tryLock('assign-${group.id}')) return;
    try {
      await desktopSharedApi(widget.data).changeTaskBotMembership(
        widget.data.endpoint,
        group,
        add: ids,
        remove: const [],
      );
      _controller.clearUngroupedSelection();
      await _load();
    } catch (error) {
      if (mounted) {
        if (error.toString().contains('409')) {
          _controller.markConflict(group.id);
        }
        desktopToast(context, '纳管成员失败：$error');
      }
    } finally {
      _controller.releaseLock('assign-${group.id}');
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    final groups = _controller.filteredGroups;
    final unhealthy = _controller.unhealthySources;
    final ungrouped = _controller.ungroupedBots;
    final botById = {for (final b in _controller.bots) b.id: b};
    final anim = DesktopMotion.resolve(context, DesktopMotion.standard);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          height: 52,
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: Row(
            children: [
              DesktopButton.icon(
                tooltip: '返回智能体对话',
                onPressed: widget.onBack,
                child: const DesktopIcon(DesktopGlyph.chevronLeft, size: 16),
              ),
              const SizedBox(width: 6),
              Text(
                '模型组',
                style: DesktopType.title.copyWith(color: tokens.textPrimary),
              ),
              const Spacer(),
              DesktopButton.icon(
                tooltip: '刷新模型组',
                onPressed: _loading ? null : () => unawaited(_load()),
                child: const DesktopIcon(DesktopGlyph.refresh, size: 14),
              ),
              const SizedBox(width: 6),
              DesktopButton(
                height: 30,
                kind: DesktopButtonKind.secondary,
                onPressed: _controller.groups.isEmpty
                    ? null
                    : () => unawaited(_openBatchSwitch()),
                child: const Text('批量换源'),
              ),
              const SizedBox(width: 6),
              DesktopButton(
                height: 30,
                kind: DesktopButtonKind.primary,
                onPressed: () => unawaited(_openEditGroup()),
                child: const Text('新建分组'),
              ),
            ],
          ),
        ),
        Divider(height: 1, color: tokens.borderSubtle),
        Expanded(
          child: _loading && _controller.groups.isEmpty
              ? const Center(child: DesktopLoading(rows: 4))
              : _error != null
              ? DesktopEmpty(
                  _error!,
                  action: DesktopButton(
                    onPressed: () => unawaited(_load()),
                    child: const Text('重试'),
                  ),
                )
              : DesktopScrollEdgeFade(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        for (final src in unhealthy) ...[
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 16,
                              vertical: 12,
                            ),
                            decoration: BoxDecoration(
                              color: warning.soft,
                              borderRadius: BorderRadius.circular(
                                DesktopRadius.xl,
                              ),
                              border: Border.all(color: warning.border),
                            ),
                            child: Row(
                              children: [
                                DesktopIcon(
                                  DesktopGlyph.alertTriangle,
                                  size: 16,
                                  color: warning.foreground,
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Text(
                                    '异常源「${src.displayName}」影响 ${src.groupCount} 个分组、${src.memberCount} 位智能体',
                                    style: DesktopType.caption.copyWith(
                                      color: warning.foreground,
                                      fontWeight: FontWeight.w500,
                                      fontFeatures: DesktopType.figures,
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 10),
                                DesktopButton(
                                  height: 28,
                                  kind: DesktopButtonKind.secondary,
                                  onPressed: () => unawaited(
                                    _openBatchSwitch(
                                      sourceProviderConfigId:
                                          src.providerConfigId,
                                    ),
                                  ),
                                  child: const Text('批量换源'),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 10),
                        ],
                        if (groups.isEmpty)
                          DesktopEmpty(
                            '尚未创建模型组，可先新建分组集中管理模型与推理强度。',
                            action: DesktopButton(
                              kind: DesktopButtonKind.primary,
                              onPressed: () => unawaited(_openEditGroup()),
                              child: const Text('新建分组'),
                            ),
                          )
                        else
                          for (final group in groups) ...[
                            ModelGroupDeckCard(
                              group: group,
                              members: group.members
                                  .map((id) => botById[id])
                                  .whereType<TaskBotModel>()
                                  .toList(growable: false),
                              expanded:
                                  _controller.expandedGroupIds.contains(
                                    group.id,
                                  ),
                              hasConflict:
                                  _controller.conflictGroupIds.contains(
                                    group.id,
                                  ),
                              anim: anim,
                              onToggleExpand: () =>
                                  _controller.toggleGroupExpanded(group.id),
                              onRefresh: () {
                                _controller.clearConflict(group.id);
                                unawaited(_load());
                              },
                              onEdit: () => unawaited(_openEditGroup(group)),
                              onDelete: () => unawaited(_deleteGroup(group)),
                            ),
                            const SizedBox(height: 10),
                          ],
                        if (ungrouped.isNotEmpty)
                          UngroupedBotsSection(
                            bots: ungrouped,
                            groups: _controller.groups,
                            expanded: _controller.ungroupedExpanded,
                            selectedIds: _controller.selectedUngroupedIds,
                            anim: anim,
                            onToggleExpand: _controller.toggleUngroupedExpanded,
                            onToggleBot: _controller.toggleUngroupedSelection,
                            onAssignToGroup: (g) =>
                                unawaited(_assignSelectedToGroup(g)),
                          ),
                      ],
                    ),
                  ),
                ),
        ),
      ],
    );
  }
}
