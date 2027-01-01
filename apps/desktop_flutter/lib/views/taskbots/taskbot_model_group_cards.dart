/// 智能体模型组卡片与未分组智能体折叠区组件（从 `taskbot_model_groups_panel.dart` 拆分保持单文件 ≤500 行）。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

final class ModelGroupDeckCard extends StatelessWidget {
  const ModelGroupDeckCard({
    super.key,
    required this.group,
    required this.members,
    required this.expanded,
    required this.hasConflict,
    required this.anim,
    required this.onToggleExpand,
    required this.onRefresh,
    required this.onEdit,
    required this.onDelete,
  });

  final TaskBotModelGroup group;
  final List<TaskBotModel> members;
  final bool expanded;
  final bool hasConflict;
  final Duration anim;
  final VoidCallback onToggleExpand;
  final VoidCallback onRefresh;
  final VoidCallback onEdit;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    return LayoutBuilder(
      builder: (context, constraints) {
        final wide = constraints.maxWidth >= 680;
        final titleRow = Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Flexible(
              child: Text(
                group.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.ui.copyWith(
                  fontWeight: FontWeight.w600,
                  color: tokens.textPrimary,
                ),
              ),
            ),
            const SizedBox(width: 8),
            Text(
              '${group.members.length} 人',
              style: DesktopType.micro.copyWith(
                color: tokens.textMuted,
                fontFeatures: DesktopType.figures,
              ),
            ),
            if (!group.isHealthy) ...[
              const SizedBox(width: 6),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                decoration: BoxDecoration(
                  color: warning.soft,
                  borderRadius: BorderRadius.circular(DesktopRadius.pill),
                ),
                child: Text(
                  '异常源',
                  style: DesktopType.micro.copyWith(color: warning.foreground),
                ),
              ),
            ],
          ],
        );
        final modelPill = DesktopSurface(
          elevation: DesktopElevation.l3,
          radius: DesktopRadius.md,
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
          child: Text(
            '${group.source} · ${group.model ?? '默认模型'}',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: DesktopType.caption.copyWith(color: tokens.textPrimary),
          ),
        );
        final effortPill = Text(
          group.reasoningEffort?.isNotEmpty == true
              ? '推理 ${group.reasoningEffort}'
              : '默认推理',
          style: DesktopType.micro.copyWith(color: tokens.textMuted),
        );
        final actions = Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            DesktopButton.icon(
              tooltip: expanded ? '收起成员' : '展开成员',
              onPressed: onToggleExpand,
              child: DesktopIcon(
                expanded ? DesktopGlyph.chevronUp : DesktopGlyph.chevronDown,
                size: 14,
              ),
            ),
            DesktopButton.icon(
              tooltip: '编辑分组',
              onPressed: onEdit,
              child: const DesktopIcon(DesktopGlyph.pencil, size: 13),
            ),
            DesktopButton.icon(
              tooltip: '删除分组',
              onPressed: onDelete,
              child: DesktopIcon(
                DesktopGlyph.trash2,
                size: 13,
                color: tokens.semantic(DesktopTone.danger).foreground,
              ),
            ),
          ],
        );

        return DesktopSurface(
          elevation: DesktopElevation.l2,
          radius: DesktopRadius.xl,
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (wide)
                Row(
                  children: [
                    Expanded(flex: 3, child: titleRow),
                    const SizedBox(width: 10),
                    Expanded(flex: 3, child: modelPill),
                    const SizedBox(width: 10),
                    effortPill,
                    const SizedBox(width: 8),
                    actions,
                  ],
                )
              else ...[
                Row(
                  children: [
                    Expanded(child: titleRow),
                    actions,
                  ],
                ),
                const SizedBox(height: 8),
                modelPill,
                const SizedBox(height: 6),
                effortPill,
              ],
              if (hasConflict) ...[
                const SizedBox(height: 8),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 10,
                    vertical: 6,
                  ),
                  decoration: BoxDecoration(
                    color: warning.soft,
                    borderRadius: BorderRadius.circular(DesktopRadius.md),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          '配置已在其他端更新，请先刷新。',
                          style: DesktopType.caption.copyWith(
                            color: warning.foreground,
                          ),
                        ),
                      ),
                      DesktopButton(
                        height: 24,
                        kind: DesktopButtonKind.ghost,
                        onPressed: onRefresh,
                        child: const Text('刷新最新配置'),
                      ),
                    ],
                  ),
                ),
              ],
              AnimatedSize(
                duration: anim,
                curve: DesktopMotion.easeOut,
                alignment: Alignment.topCenter,
                child: !expanded
                    ? const SizedBox.shrink()
                    : Padding(
                        padding: const EdgeInsets.only(top: 10),
                        child: DecoratedBox(
                          decoration: BoxDecoration(
                            border: Border(
                              top: BorderSide(color: tokens.borderSubtle),
                            ),
                          ),
                          child: Padding(
                            padding: const EdgeInsets.only(top: 8),
                            child: members.isEmpty
                                ? Text(
                                    '暂无成员',
                                    style: DesktopType.caption.copyWith(
                                      color: tokens.textMuted,
                                    ),
                                  )
                                : Column(
                                    children: [
                                      for (final m in members)
                                        Padding(
                                          padding: const EdgeInsets.symmetric(
                                            vertical: 3,
                                          ),
                                          child: Row(
                                            children: [
                                              Expanded(
                                                child: Text(
                                                  m.name,
                                                  style: DesktopType.caption
                                                      .copyWith(
                                                        color:
                                                            tokens.textPrimary,
                                                      ),
                                                ),
                                              ),
                                              Text(
                                                m.isRunning ? '运行中' : '空闲',
                                                style: DesktopType.micro
                                                    .copyWith(
                                                      color: m.isRunning
                                                          ? tokens
                                                                .semantic(
                                                                  DesktopTone
                                                                      .info,
                                                                )
                                                                .foreground
                                                          : tokens.textMuted,
                                                    ),
                                              ),
                                            ],
                                          ),
                                        ),
                                    ],
                                  ),
                          ),
                        ),
                      ),
              ),
            ],
          ),
        );
      },
    );
  }
}

final class UngroupedBotsSection extends StatelessWidget {
  const UngroupedBotsSection({
    super.key,
    required this.bots,
    required this.groups,
    required this.expanded,
    required this.selectedIds,
    required this.anim,
    required this.onToggleExpand,
    required this.onToggleBot,
    required this.onAssignToGroup,
  });

  final List<TaskBotModel> bots;
  final List<TaskBotModelGroup> groups;
  final bool expanded;
  final Set<String> selectedIds;
  final Duration anim;
  final VoidCallback onToggleExpand;
  final ValueChanged<String> onToggleBot;
  final ValueChanged<TaskBotModelGroup> onAssignToGroup;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return DesktopSurface(
      elevation: DesktopElevation.l1Rail,
      radius: DesktopRadius.xl,
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          InkWell(
            onTap: onToggleExpand,
            borderRadius: BorderRadius.circular(DesktopRadius.md),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      '未分组智能体 (${bots.length})',
                      style: DesktopType.ui.copyWith(
                        fontWeight: FontWeight.w600,
                        color: tokens.textPrimary,
                        fontFeatures: DesktopType.figures,
                      ),
                    ),
                  ),
                  DesktopIcon(
                    expanded
                        ? DesktopGlyph.chevronUp
                        : DesktopGlyph.chevronDown,
                    size: 14,
                    color: tokens.textMuted,
                  ),
                ],
              ),
            ),
          ),
          AnimatedSize(
            duration: anim,
            curve: DesktopMotion.easeOut,
            alignment: Alignment.topCenter,
            child: !expanded
                ? const SizedBox.shrink()
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const SizedBox(height: 6),
                      for (final bot in bots)
                        CheckboxListTile(
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          value: selectedIds.contains(bot.id),
                          onChanged: (_) => onToggleBot(bot.id),
                          title: Text(
                            bot.name,
                            style: DesktopType.caption.copyWith(
                              color: tokens.textPrimary,
                            ),
                          ),
                        ),
                      if (selectedIds.isNotEmpty && groups.isNotEmpty)
                        Wrap(
                          spacing: 6,
                          runSpacing: 6,
                          children: [
                            for (final g in groups.take(4))
                              DesktopButton(
                                height: 26,
                                kind: DesktopButtonKind.secondary,
                                onPressed: () => onAssignToGroup(g),
                                child: Text('纳管至 ${g.name}'),
                              ),
                          ],
                        ),
                    ],
                  ),
          ),
        ],
      ),
    );
  }
}
