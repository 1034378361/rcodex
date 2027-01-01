import '../../../widgets/app_icon_action.dart';
import '../../../theme/app_elevation_tokens.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../../../widgets/mobile_sheet_controls.dart';
import 'package:flutter/material.dart';
import '../../../models/auth_config.dart';
import '../../../models/taskbot.dart';
import '../../../services/gateway_api.dart';
import '../../../services/gateway_api_exception.dart';
import '../../../l10n/app_text.dart';
import '../../../widgets/app_dialog.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';

class TaskBotModelGroups extends StatefulWidget {
  const TaskBotModelGroups({
    super.key,
    required this.config,
    required this.api,
    required this.bots,
    required this.refresh,
  });
  final AuthConfig config;
  final GatewayApi api;
  final List<TaskBotModel> bots;
  final RefreshCallback refresh;
  @override
  State<TaskBotModelGroups> createState() => _GroupState();
}

class _GroupState extends State<TaskBotModelGroups> {
  List<TaskBotModelGroup>? groups;
  late List<TaskBotModel> bots = widget.bots;
  GatewayApi get api => widget.api;
  AuthConfig get config => widget.config;
  bool busy = false;
  String? error;
  @override
  void initState() {
    super.initState();
    run(reload);
  }

  Future<void> reload() async {
    final result = await api.fetchTaskBotModelGroups(config);
    if (mounted) setState(() => groups = result);
  }

  Future<void> run(Future<void> Function() action) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action();
    } catch (e) {
      if (mounted) {
        setState(
          () => error = context.tr(switch (e is GatewayApiException
              ? e.code
              : null) {
            'model_group_name_conflict' => '分组名称已存在',
            'model_group_limit_reached' => '最多创建 30 个分组',
            'model_group_revision_conflict' ||
            'model_group_source_revision_conflict' ||
            'model_group_member_already_grouped' => '分组已变化，请刷新后重试',
            'model_group_provider_not_found' ||
            'model_group_provider_not_ready' ||
            'model_group_provider_type_mismatch' ||
            'model_group_provider_disabled' => '模型来源不可用',
            _ => '操作失败，请刷新后重试',
          }),
        );
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> sync() async {
    // 写入成功后仅采用服务端快照，刷新失败时禁止用旧版本继续修改。
    if (!mounted) return;
    setState(() => groups = null);
    final (nextGroups, nextBots, _) = await (
      api.fetchTaskBotModelGroups(config),
      api.fetchTaskBots(config),
      widget.refresh(),
    ).wait;
    if (mounted) {
      setState(() {
        groups = nextGroups;
        bots = nextBots;
      });
    }
  }

  Future<T?> sheet<T>(WidgetBuilder builder) => showAppModalBottomSheet<T>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: builder,
  );

  Future<({String source, String? model, String label})?> target() async {
    final catalog = await api.fetchRuntimeModels(config);
    if (!mounted) return null;
    final sources = catalog.providers
        .where((s) => s.enabled && (s.providerConfigId ?? '').isNotEmpty)
        .toList();
    if (sources.isEmpty) {
      setState(() => error = context.tr('模型来源不可用'));
      return null;
    }
    final source = await sheet<int>(
      (ctx) => ListView.builder(
        shrinkWrap: true,
        itemCount: sources.length,
        itemBuilder: (_, i) => SheetRow(
          title: Text(sources[i].label),
          onTap: () => Navigator.pop(ctx, i),
        ),
      ),
    );
    if (!mounted || source == null) return null;
    final provider = sources[source];
    final model = await sheet<int>(
      (ctx) => ListView.builder(
        shrinkWrap: true,
        itemCount: provider.models.length + 1,
        itemBuilder: (_, i) => SheetRow(
          title: Text(i == 0 ? ctx.tr('默认模型') : provider.models[i - 1].label),
          onTap: () => Navigator.pop(ctx, i),
        ),
      ),
    );
    if (!mounted || model == null) return null;
    final id = model == 0 ? null : provider.models[model - 1].id;
    return (
      source: provider.providerConfigId!,
      model: id,
      label: '${provider.label} · ${id ?? context.tr("默认模型")}',
    );
  }

  Future<void> edit([TaskBotModelGroup? group]) async {
    final selected = group == null ? await target() : null;
    if (!mounted || (group == null && selected == null)) return;
    var name = group?.name ?? '', description = group?.description ?? '';
    final save = await sheet<bool>(
      (ctx) => StatefulBuilder(
        builder: (ctx, update) => ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.all(16),
          children: [
            Text(
              selected?.label ?? ctx.tr('编辑分组'),
              style: Theme.of(ctx).textTheme.titleMedium,
            ),
            TextFormField(
              initialValue: name,
              maxLength: 40,
              decoration: InputDecoration(labelText: ctx.tr('分组名称')),
              onChanged: (v) => update(() => name = v),
            ),
            TextFormField(
              initialValue: description,
              maxLength: 200,
              maxLines: 3,
              decoration: InputDecoration(labelText: ctx.tr('简介')),
              onChanged: (v) => description = v,
            ),
            FilledButton(
              onPressed: name.trim().isEmpty
                  ? null
                  : () => Navigator.pop(ctx, true),
              child: Text(ctx.tr('保存')),
            ),
          ],
        ),
      ),
    );
    if (save != true || !mounted) return;
    await api.saveTaskBotModelGroup(
      config,
      group,
      name.trim(),
      description.trim(),
      target: selected == null
          ? null
          : {'providerConfigId': selected.source, 'model': selected.model},
    );
    await sync();
  }

  Future<void> change(TaskBotModelGroup group) async {
    final selected = await target();
    if (!mounted || selected == null) return;
    final body = {'providerConfigId': selected.source, 'model': selected.model};
    final impact = await api.previewTaskBotSwitch(config, group, body);
    if (!mounted) return;
    final confirmed = await showAppConfirmDialog(
      context,
      title: context.tr('切换模型'),
      message:
          '${group.name} → ${selected.label}\n${context.tr("将更新")} ${impact.affected} / ${impact.total} · ${context.tr("运行中")} ${impact.running}\n${context.tr("运行中的智能体将在下一轮使用新模型。")}',
      confirmLabel: context.tr('确认切换'),
    );
    if (!mounted || !confirmed) return;
    await api.switchTaskBotModelGroup(config, group, body);
    await sync();
  }

  Future<void> members(TaskBotModelGroup group, {TaskBotModel? join}) async {
    final selected = {...group.members};
    final owners = {
      for (final g in groups!)
        for (final id in g.members) id: g,
    };
    if (join != null) {
      selected.add(join.id);
    } else {
      final save = await sheet<bool>(
        (ctx) => StatefulBuilder(
          builder: (ctx, update) => Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              SheetRow(
                title: Text(group.name),
                trailing: TextButton(
                  onPressed: () => Navigator.pop(ctx, true),
                  child: Text(ctx.tr('保存')),
                ),
              ),
              Flexible(
                child: ListView.builder(
                  shrinkWrap: true,
                  itemCount: bots.length,
                  itemBuilder: (_, i) {
                    final b = bots[i];
                    return SheetRow(
                      leading: TaskBotAvatar(avatar: b.avatar, size: 34),
                      title: Text(b.name),
                      subtitle: Text(owners[b.id]?.name ?? ctx.tr('未分组')),
                      selected: selected.contains(b.id),
                      onTap: () => update(() {
                        if (!selected.remove(b.id)) selected.add(b.id);
                      }),
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      );
      if (!mounted || save != true) return;
    }
    final add = selected.difference(group.members).toList(),
        remove = group.members.difference(selected).toList();
    if (add.isEmpty && remove.isEmpty) return;
    try {
      await api.changeTaskBotMembership(
        config,
        group,
        add: add,
        remove: remove,
      );
    } on GatewayApiException catch (e) {
      if (e.statusCode != 409 ||
          e.code != 'model_group_member_already_grouped') {
        rethrow;
      }
      // 单组冲突不含原组详情，重新读取并锁定用户实际确认的来源版本。
      final latest = await api.fetchTaskBotModelGroups(config);
      final origins = {
        for (final g in latest)
          for (final id in g.members) id: g,
      };
      final names = {for (final b in bots) b.id: b.name};
      final moving = add.where((id) => origins.containsKey(id)).toList();
      if (moving.isEmpty ||
          !latest.any(
            (g) => g.id == group.id && g.revision == group.revision,
          )) {
        rethrow;
      }
      if (!mounted) return;
      final accepted = await showAppConfirmDialog(
        context,
        title: context.tr('确认迁移成员'),
        message: moving
            .map(
              (id) =>
                  '${names[id] ?? id} · ${origins[id]!.name} → ${group.name}',
            )
            .join('\n'),
        confirmLabel: context.tr('确认迁移'),
      );
      if (!mounted || !accepted) return;
      await api.changeTaskBotMembership(
        config,
        group,
        add: add,
        remove: remove,
        confirmedSources: {
          for (final id in moving) origins[id]!.id: origins[id]!.revision,
        },
      );
    }
    await sync();
  }

  Future<void> actions(TaskBotModelGroup group) async {
    final action = await sheet<int>(
      (ctx) => ListView(
        shrinkWrap: true,
        children: [
          for (final (i, label) in ['管理成员', '编辑分组', '切换模型', '删除分组'].indexed)
            SheetRow(
              title: Text(ctx.tr(label)),
              onTap: () => Navigator.pop(ctx, i),
            ),
        ],
      ),
    );
    if (!mounted) return;
    switch (action) {
      case 0:
        await members(group);
      case 1:
        await edit(group);
      case 2:
        await change(group);
      case 3:
        if (await showAppConfirmDialog(
              context,
              title: context.tr('删除分组'),
              message: '${group.name}\n${context.tr("成员将回到未分组，智能体不会被删除。")}',
              destructive: true,
            ) &&
            mounted) {
          await api.deleteTaskBotModelGroup(config, group);
          await sync();
        }
    }
  }

  Future<void> join(TaskBotModel bot) async {
    final g = await sheet<TaskBotModelGroup>(
      (ctx) => ListView(
        shrinkWrap: true,
        children: [
          for (final group in groups!)
            SheetRow(
              title: Text(group.name),
              onTap: () => Navigator.pop(ctx, group),
            ),
        ],
      ),
    );
    if (mounted && g != null) await members(g, join: bot);
  }

  @override
  Widget build(BuildContext context) {
    final list = groups;
    final owners = {
      for (final g in list ?? <TaskBotModelGroup>[])
        for (final id in g.members) id: g,
    };
    final buckets = <TaskBotModelGroup?, List<TaskBotModel>>{};
    for (final b in bots) {
      (buckets[owners[b.id]] ??= []).add(b);
    }
    final rows = <Object?>[
      if (list != null)
        for (final group in [...list, null]) ...[group, ...?buckets[group]],
    ];
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        SheetRow(
          title: Text(context.tr('模型分组')),
          trailing: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              IconButton(
                onPressed: busy ? null : () => run(sync),
                tooltip: context.tr('刷新'),
                icon: const Icon(Icons.refresh),
              ),
              AppIconAction(
                onPressed: busy || list == null ? null : () => run(edit),
                tooltip: context.tr('新建分组'),
                icon: Icons.add_rounded,
              ),
            ],
          ),
        ),
        if (busy && ModalRoute.isCurrentOf(context) == true)
          const LinearProgressIndicator(),
        if (error != null)
          Text(
            error!,
            style: TextStyle(color: Theme.of(context).colorScheme.error),
          ),
        if (list != null && list.isEmpty)
          TextButton(
            onPressed: busy ? null : () => run(edit),
            child: Text(context.tr('新建分组')),
          ),
        Flexible(
          child: AppSurfaceBox(
            level: AppElevationLevel.well,
            child: ListView.separated(
              separatorBuilder: (ctx, _) => divided(ctx, indent: 16),
              shrinkWrap: true,
              itemCount: rows.length,
              itemBuilder: (ctx, i) {
                final row = rows[i];
                if (row is TaskBotModel) {
                  return SheetRow(
                    title: Text(row.name),
                    onTap: busy ? null : () => Navigator.pop(ctx, row),
                    trailing: owners[row.id] == null && list!.isNotEmpty
                        ? TextButton(
                            onPressed: busy ? null : () => run(() => join(row)),
                            child: Text(ctx.tr('加入分组')),
                          )
                        : null,
                    leading: TaskBotAvatar(avatar: row.avatar, size: 34),
                  );
                }
                final g = row as TaskBotModelGroup?;
                return SheetRow(
                  title: Text(
                    '${g?.name ?? ctx.tr("未分组")} · ${g?.members.length ?? buckets[null]?.length ?? 0}',
                  ),
                  subtitle: g == null
                      ? null
                      : Text(
                          [
                            if (g.description.isNotEmpty) g.description,
                            g.source,
                            g.model ?? ctx.tr('默认模型'),
                          ].join(' · '),
                        ),
                  trailing: g == null
                      ? null
                      : IconButton(
                          tooltip: ctx.tr('管理分组'),
                          icon: const Icon(Icons.more_horiz),
                          onPressed: busy ? null : () => run(() => actions(g)),
                        ),
                );
              },
            ),
          ),
        ),
      ],
    );
  }
}
