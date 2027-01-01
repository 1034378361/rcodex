/// 记忆共治中心左侧 240px 治理导航栏（1:1 对齐 Console memory-view.tsx）。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'memory_v2_models.dart';

enum MemorySection {
  inbox,
  staleConflicts,
  all,
  project,
  group,
  bot,
  user,
  dream,
  trash,
}

final class MemoryNavRail extends StatefulWidget {
  const MemoryNavRail({
    super.key,
    required this.section,
    required this.status,
    required this.selectedProjectId,
    required this.selectedGroupId,
    required this.selectedBotId,
    required this.dreamRunning,
    required this.onSelect,
    required this.onCreate,
  });

  final MemorySection section;
  final MemoryGovernanceStatusModel status;
  final String? selectedProjectId;
  final String? selectedGroupId;
  final String? selectedBotId;
  final bool dreamRunning;
  final void Function(
    MemorySection section, {
    String? projectId,
    String? groupId,
    String? botId,
  })
  onSelect;
  final VoidCallback onCreate;

  @override
  State<MemoryNavRail> createState() => _MemoryNavRailState();
}

class _MemoryNavRailState extends State<MemoryNavRail> {
  bool _projectsExpanded = true;
  bool _groupsExpanded = true;
  bool _botsExpanded = true;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final issueCount = widget.status.openConflicts + widget.status.staleEntries;
    final botTotalCount = widget.status.bots.fold<int>(
      0,
      (sum, b) => sum + b.totalCount,
    );

    return Container(
      width: 240,
      decoration: BoxDecoration(
        color: tokens.surfaceL1Rail,
        border: Border(right: BorderSide(color: tokens.drawerHairline)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          DesktopPageHeader(
            title: const Text('记忆共治', style: DesktopType.title),
          ),
          Padding(
            padding: const EdgeInsets.all(12),
            child: DesktopButton(
              kind: DesktopButtonKind.primary,
              height: 32,
              onPressed: widget.onCreate,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  DesktopIcon(
                    DesktopGlyph.plus,
                    size: 14,
                    color: tokens.onPrimary,
                  ),
                  const SizedBox(width: 6),
                  const Text('新建记忆'),
                ],
              ),
            ),
          ),
          Expanded(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(8, 0, 8, 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const _SectionHeader('待处理队列'),
                  _NavItem(
                    glyph: DesktopGlyph.listChecks,
                    label: '待审晋升',
                    selected: widget.section == MemorySection.inbox,
                    badge: widget.status.pendingProposals > 0
                        ? widget.status.pendingProposals
                        : null,
                    badgeTone: DesktopTone.danger,
                    onTap: () => widget.onSelect(MemorySection.inbox),
                  ),
                  _NavItem(
                    glyph: DesktopGlyph.alertTriangle,
                    label: '冲突与过期',
                    selected: widget.section == MemorySection.staleConflicts,
                    badge: issueCount > 0 ? issueCount : null,
                    badgeTone: DesktopTone.warning,
                    onTap: () => widget.onSelect(MemorySection.staleConflicts),
                  ),
                  const SizedBox(height: 16),
                  const _SectionHeader('四域知识库'),
                  _NavItem(
                    glyph: DesktopGlyph.brain,
                    label: '全部生效记忆',
                    selected: widget.section == MemorySection.all,
                    badge: widget.status.totalEntries,
                    badgeTone: DesktopTone.neutral,
                    alwaysShowBadge: true,
                    onTap: () => widget.onSelect(MemorySection.all),
                  ),
                  _NavGroupToggle(
                    glyph: DesktopGlyph.folderGit2,
                    label: '项目共享',
                    expanded: _projectsExpanded,
                    hasChildren: widget.status.projects.isNotEmpty,
                    selected:
                        widget.section == MemorySection.project &&
                        widget.selectedProjectId == null,
                    onTap: () => widget.onSelect(MemorySection.project),
                    onToggle: () =>
                        setState(() => _projectsExpanded = !_projectsExpanded),
                  ),
                  if (_projectsExpanded)
                    for (final project in widget.status.projects)
                      _NavSubItem(
                        label: project.name,
                        count: project.activeCount,
                        staleCount: project.staleCount,
                        selected:
                            widget.section == MemorySection.project &&
                            widget.selectedProjectId == project.id,
                        onTap: () => widget.onSelect(
                          MemorySection.project,
                          projectId: project.id,
                        ),
                      ),
                  _NavGroupToggle(
                    glyph: DesktopGlyph.group,
                    label: '协作群',
                    expanded: _groupsExpanded,
                    hasChildren: widget.status.groups.isNotEmpty,
                    selected:
                        widget.section == MemorySection.group &&
                        widget.selectedGroupId == null,
                    onTap: () => widget.onSelect(MemorySection.group),
                    onToggle: () =>
                        setState(() => _groupsExpanded = !_groupsExpanded),
                  ),
                  if (_groupsExpanded)
                    for (final group in widget.status.groups)
                      _NavSubItem(
                        label: group.name,
                        count: group.activeCount,
                        selected:
                            widget.section == MemorySection.group &&
                            widget.selectedGroupId == group.id,
                        onTap: () => widget.onSelect(
                          MemorySection.group,
                          groupId: group.id,
                        ),
                      ),
                  _NavItem(
                    glyph: DesktopGlyph.user,
                    label: '用户全局偏好',
                    selected: widget.section == MemorySection.user,
                    onTap: () => widget.onSelect(MemorySection.user),
                  ),
                  const SizedBox(height: 16),
                  const _SectionHeader('Bot 个人经验'),
                  _NavGroupToggle(
                    glyph: DesktopGlyph.bot,
                    label: '全部 Bot 经验',
                    expanded: _botsExpanded,
                    hasChildren: widget.status.bots.isNotEmpty,
                    trailingCount: botTotalCount > 0 ? botTotalCount : null,
                    selected:
                        widget.section == MemorySection.bot &&
                        widget.selectedBotId == null,
                    onTap: () => widget.onSelect(MemorySection.bot),
                    onToggle: () =>
                        setState(() => _botsExpanded = !_botsExpanded),
                  ),
                  if (_botsExpanded)
                    for (final bot in widget.status.bots)
                      _NavSubItem(
                        label: bot.name,
                        count: bot.totalCount,
                        selected:
                            widget.section == MemorySection.bot &&
                            widget.selectedBotId == bot.id,
                        onTap: () =>
                            widget.onSelect(MemorySection.bot, botId: bot.id),
                      ),
                ],
              ),
            ),
          ),
          Container(
            padding: const EdgeInsets.all(8),
            decoration: BoxDecoration(
              border: Border(
                top: BorderSide(color: tokens.border.withValues(alpha: 0.6)),
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _NavItem(
                  glyph: DesktopGlyph.layers,
                  label: '记忆整理',
                  selected: widget.section == MemorySection.dream,
                  trailingDot: widget.dreamRunning,
                  onTap: () => widget.onSelect(MemorySection.dream),
                ),
                _NavItem(
                  glyph: DesktopGlyph.trash2,
                  label: '回收站',
                  selected: widget.section == MemorySection.trash,
                  badge: widget.status.forgottenEntries > 0
                      ? widget.status.forgottenEntries
                      : null,
                  badgeTone: DesktopTone.neutral,
                  onTap: () => widget.onSelect(MemorySection.trash),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

final class _SectionHeader extends StatelessWidget {
  const _SectionHeader(this.title);

  final String title;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(10, 4, 10, 4),
      child: Text(
        title,
        style: DesktopType.caption.copyWith(
          fontSize: 11,
          fontWeight: FontWeight.w500,
          color: tokens.textMuted,
        ),
      ),
    );
  }
}

final class _NavItem extends StatelessWidget {
  const _NavItem({
    required this.glyph,
    required this.label,
    required this.selected,
    required this.onTap,
    this.badge,
    this.badgeTone = DesktopTone.neutral,
    this.alwaysShowBadge = false,
    this.trailingDot = false,
  });

  final DesktopGlyph glyph;
  final String label;
  final bool selected;
  final VoidCallback onTap;
  final int? badge;
  final DesktopTone badgeTone;
  final bool alwaysShowBadge;
  final bool trailingDot;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final showBadge = badge != null && (alwaysShowBadge || badge! > 0);
    final rowContent = SizedBox(
      height: 32,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10),
        child: Row(
          children: [
            DesktopIcon(
              glyph,
              size: 14,
              color: selected ? tokens.brandDot : tokens.textMuted,
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.caption.copyWith(
                  fontSize: 12.5,
                  fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
                  color: tokens.textPrimary,
                ),
              ),
            ),
            if (trailingDot) ...[
              const SizedBox(width: 6),
              Container(
                width: 7,
                height: 7,
                decoration: BoxDecoration(
                  color: tokens.semantic(DesktopTone.info).base,
                  shape: BoxShape.circle,
                ),
              ),
            ],
            if (showBadge) ...[
              const SizedBox(width: 6),
              _CountPill(count: badge!, tone: badgeTone),
            ],
          ],
        ),
      ),
    );
    return DesktopDirectoryRow(
      selected: selected,
      onTap: onTap,
      child: rowContent,
    );
  }
}

final class _NavGroupToggle extends StatelessWidget {
  const _NavGroupToggle({
    required this.glyph,
    required this.label,
    required this.expanded,
    required this.hasChildren,
    required this.selected,
    required this.onTap,
    required this.onToggle,
    this.trailingCount,
  });

  final DesktopGlyph glyph;
  final String label;
  final bool expanded;
  final bool hasChildren;
  final bool selected;
  final VoidCallback onTap;
  final VoidCallback onToggle;
  final int? trailingCount;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final rowContent = SizedBox(
      height: 32,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10),
        child: Row(
          children: [
            DesktopIcon(
              glyph,
              size: 14,
              color: selected ? tokens.brandDot : tokens.textMuted,
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.caption.copyWith(
                  fontSize: 12.5,
                  fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
                  color: tokens.textPrimary,
                ),
              ),
            ),
            if (trailingCount != null) ...[
              DesktopMetaText('$trailingCount'),
              const SizedBox(width: 4),
            ],
            if (hasChildren)
              InkWell(
                onTap: onToggle,
                borderRadius: BorderRadius.circular(DesktopRadius.sm),
                child: Padding(
                  padding: const EdgeInsets.all(2),
                  child: DesktopIcon(
                    expanded
                        ? DesktopGlyph.chevronDown
                        : DesktopGlyph.chevronRight,
                    size: 13,
                    color: tokens.textMuted,
                  ),
                ),
              ),
          ],
        ),
      ),
    );
    return DesktopDirectoryRow(
      selected: selected,
      onTap: onTap,
      child: rowContent,
    );
  }
}

final class _NavSubItem extends StatelessWidget {
  const _NavSubItem({
    required this.label,
    required this.selected,
    required this.onTap,
    this.count = 0,
    this.staleCount = 0,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;
  final int count;
  final int staleCount;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    return DesktopDirectoryRow(
      selected: selected,
      onTap: onTap,
      child: SizedBox(
        height: 29,
        child: Padding(
          padding: const EdgeInsets.only(left: 32, right: 10),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.caption.copyWith(
                    fontSize: 12,
                    fontWeight: selected ? FontWeight.w500 : FontWeight.w400,
                    color: selected ? tokens.textPrimary : tokens.textMuted,
                  ),
                ),
              ),
              if (staleCount > 0) ...[
                const SizedBox(width: 4),
                Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(
                    color: warning.base,
                    shape: BoxShape.circle,
                  ),
                ),
              ],
              if (count > 0) ...[
                const SizedBox(width: 6),
                Text(
                  '$count',
                  style: DesktopType.caption.copyWith(
                    fontSize: 11,
                    color: selected ? tokens.textPrimary : tokens.textMuted,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

final class _CountPill extends StatelessWidget {
  const _CountPill({required this.count, required this.tone});

  final int count;
  final DesktopTone tone;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (tone == DesktopTone.danger) {
      final danger = tokens.semantic(DesktopTone.danger);
      return Container(
        constraints: const BoxConstraints(minWidth: 18),
        height: 18,
        padding: const EdgeInsets.symmetric(horizontal: 5),
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: danger.base,
          borderRadius: BorderRadius.circular(DesktopRadius.pill),
        ),
        child: Text(
          '$count',
          style: DesktopType.caption.copyWith(
            fontSize: 10.5,
            fontWeight: FontWeight.w600,
            color: Colors.white,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      );
    }
    if (tone == DesktopTone.warning) {
      final warning = tokens.semantic(DesktopTone.warning);
      return Container(
        constraints: const BoxConstraints(minWidth: 18),
        height: 18,
        padding: const EdgeInsets.symmetric(horizontal: 5),
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: warning.soft,
          borderRadius: BorderRadius.circular(DesktopRadius.pill),
          border: Border.all(color: warning.border),
        ),
        child: Text(
          '$count',
          style: DesktopType.caption.copyWith(
            fontSize: 10.5,
            fontWeight: FontWeight.w600,
            color: warning.foreground,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      );
    }
    return Text(
      '$count',
      style: DesktopType.caption.copyWith(
        fontSize: 11,
        color: tokens.textMuted,
        fontFeatures: const [FontFeature.tabularFigures()],
      ),
    );
  }
}
