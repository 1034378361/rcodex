/// 人才市场 1:1 卡片（OrgBlueprintCard / RoleTemplateCard）与右栏无外框详情画布。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/template_library.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_avatar_resolver.dart';

const kTemplateCategoryOptions = <({String id, String label})>[
  (id: 'all', label: '全部分类'),
  (id: 'engineering', label: '研发工程'),
  (id: 'product-design', label: '产品设计'),
  (id: 'content-growth', label: '内容增长'),
  (id: 'general', label: '通用协作'),
];

String templateCategoryLabel(String? category) => switch (category) {
  'engineering' => '研发工程',
  'product-design' || 'product' => '产品设计',
  'content-growth' || 'content' => '内容增长',
  'ops' => '运维部署',
  _ => '通用协作',
};

String templateRoleLabel(String role) => switch (role.toLowerCase()) {
  'lead' || 'leader' || 'manager' => '负责人',
  'dev' || 'engineer' || 'developer' => '研发',
  'ops' || 'devops' => '运维',
  'reviewer' || 'qa' => '评审',
  _ => '专家',
};

DesktopTone templateRoleTone(String role) => switch (role.toLowerCase()) {
  'lead' || 'leader' || 'manager' => DesktopTone.info,
  'ops' || 'devops' => DesktopTone.warning,
  'reviewer' || 'qa' => DesktopTone.success,
  _ => DesktopTone.neutral,
};

String templateWorkspaceRequirementLabel(bool requiresWorkspace) =>
    requiresWorkspace ? '建议绑定目录' : '目录可选';

String templateWorktreeModeLabel(String? mode) =>
    mode == 'isolated' ? '独立工作副本' : '共享当前目录';

String templateExecutionModeLabel(String? mode) => switch (mode) {
  'direct' => '直接执行',
  'autonomous' => '自主协作',
  _ => '先规划后执行',
};

/// 对齐 Console `TemplateSourceBadge`：官方（珊瑚红底白字）/ 自定义（轻描边）。
final class TemplateSourceBadge extends StatelessWidget {
  const TemplateSourceBadge({super.key, required this.source});

  final String source;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (source == 'builtin') {
      return Container(
        height: 18,
        padding: const EdgeInsets.symmetric(horizontal: 6),
        decoration: BoxDecoration(
          color: tokens.brandDot,
          borderRadius: BorderRadius.circular(DesktopRadius.pill),
        ),
        child: const Column(
          mainAxisSize: MainAxisSize.min,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text(
              '官方',
              style: TextStyle(
                color: Colors.white,
                fontSize: 10,
                fontWeight: FontWeight.w500,
                height: 1.1,
              ),
            ),
          ],
        ),
      );
    }
    return Container(
      height: 18,
      padding: const EdgeInsets.symmetric(horizontal: 6),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(DesktopRadius.pill),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Text(
            '自定义',
            style: DesktopType.caption.copyWith(
              fontSize: 10,
              color: tokens.textMuted,
              height: 1.1,
            ),
          ),
        ],
      ),
    );
  }
}

/// 对齐 Console `BotGroupRoleBadge`。
final class TemplateRoleBadge extends StatelessWidget {
  const TemplateRoleBadge({super.key, required this.roleKind});

  final String roleKind;

  @override
  Widget build(BuildContext context) => DesktopBadge(
    templateRoleLabel(roleKind),
    tone: templateRoleTone(roleKind),
    outlined: true,
  );
}

/// 对齐 Console `SkillStatusPill`（绿点已安装 / 虚线框灰点未安装）。
final class TemplateSkillStatusPill extends StatelessWidget {
  const TemplateSkillStatusPill({
    super.key,
    required this.skillName,
    required this.installedSet,
  });

  final String skillName;
  final Set<String> installedSet;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final normalized = skillName.trim().toLowerCase();
    final installed =
        normalized.isNotEmpty && installedSet.contains(normalized);
    final success = tokens.semantic(DesktopTone.success);

    return Tooltip(
      message: installed ? '当前环境已安装该技能' : '当前环境未安装，组建后仍可正常使用',
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          color: installed
              ? success.soft
              : tokens.muted.withValues(alpha: 0.45),
          borderRadius: BorderRadius.circular(DesktopRadius.pill),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: installed ? success.base : tokens.textMuted,
              ),
            ),
            const SizedBox(width: 6),
            Text(
              skillName,
              style: DesktopType.code.copyWith(
                fontSize: 11,
                color: installed ? success.foreground : tokens.textMuted,
              ),
            ),
            if (!installed) ...[
              const SizedBox(width: 4),
              Text(
                '未安装',
                style: DesktopType.caption.copyWith(
                  fontSize: 10,
                  color: tokens.textMuted,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// 对齐 Console `OrgBlueprintCard`（TPL-P0-3）。
final class TemplateBlueprintCard extends StatelessWidget {
  const TemplateBlueprintCard({
    super.key,
    required this.blueprint,
    required this.endpoint,
    required this.selected,
    required this.onSelect,
  });

  final OrgBlueprintSummaryModel blueprint;
  final AuthConfig endpoint;
  final bool selected;
  final VoidCallback onSelect;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final previews = blueprint.memberPreviews.take(4).toList(growable: false);
    final extraCount = (blueprint.memberCount - previews.length).clamp(0, 99);
    final memberNames = previews
        .map(
          (m) => m.name.trim().isNotEmpty
              ? m.name
              : templateRoleLabel(
                  m.isLead ? 'lead' : (m.canWriteFiles ? 'dev' : 'specialist'),
                ),
        )
        .join(' · ');

    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 178),
      child: DesktopSurface(
        animate: true,
        onTap: onSelect,
        padding: const EdgeInsets.all(16),
        color: selected
            ? Color.alphaBlend(
                tokens.primary.withValues(alpha: 0.05),
                tokens.card,
              )
            : null,
        borderColor: selected
            ? tokens.primary.withValues(alpha: tokens.dark ? 0.55 : 0.35)
            : null,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    Expanded(
                      child: Row(
                        children: [
                          Flexible(
                            child: Text(
                              blueprint.name,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: DesktopType.body.copyWith(
                                fontSize: 14,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ),
                          const SizedBox(width: 6),
                          TemplateSourceBadge(source: blueprint.source),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    DesktopBadge('${blueprint.memberCount} 名成员'),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  blueprint.description.isEmpty
                      ? '暂无描述'
                      : blueprint.description,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.caption.copyWith(
                    color: tokens.textMuted,
                    height: 1.5,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: _AvatarStack(
                        blueprintId: blueprint.id,
                        endpoint: endpoint,
                        previews: previews,
                        extraCount: extraCount,
                      ),
                    ),
                    const SizedBox(width: 8),
                    DesktopBadge(templateCategoryLabel(blueprint.category)),
                    const SizedBox(width: 6),
                    DesktopIcon(
                      DesktopGlyph.folderGit2,
                      size: 12,
                      color: tokens.textMuted,
                    ),
                    const SizedBox(width: 3),
                    Text(
                      templateWorkspaceRequirementLabel(
                        blueprint.requiresWorkspace,
                      ),
                      style: DesktopType.caption.copyWith(
                        fontSize: 11,
                        color: tokens.textMuted,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Container(
                  padding: const EdgeInsets.only(top: 8),
                  decoration: BoxDecoration(
                    border: Border(
                      top: BorderSide(color: tokens.drawerHairline),
                    ),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          memberNames,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: DesktopType.caption.copyWith(
                            fontSize: 11,
                            color: tokens.textMuted,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

final class _AvatarStack extends StatelessWidget {
  const _AvatarStack({
    required this.blueprintId,
    required this.endpoint,
    required this.previews,
    required this.extraCount,
  });

  final String blueprintId;
  final AuthConfig endpoint;
  final List<OrgBlueprintMemberPreviewModel> previews;
  final int extraCount;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final totalSlots = previews.length + (extraCount > 0 ? 1 : 0);
    if (totalSlots == 0) return const SizedBox(height: 24);
    const itemSize = 24.0;
    const step = 18.0;
    final width = itemSize + (totalSlots - 1) * step;

    return SizedBox(
      height: itemSize,
      child: Align(
        alignment: Alignment.centerLeft,
        child: SizedBox(
          width: width,
          height: itemSize,
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              for (var i = 0; i < previews.length; i++)
                Positioned(
                  left: i * step,
                  child: Tooltip(
                    message:
                        '${previews[i].name} · ${templateRoleLabel(previews[i].isLead ? 'lead' : (previews[i].canWriteFiles ? 'dev' : 'specialist'))}',
                    child: Container(
                      width: itemSize,
                      height: itemSize,
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(7),
                        boxShadow: [
                          BoxShadow(color: tokens.card, spreadRadius: 2),
                        ],
                      ),
                      child: DesktopBotAvatar(
                        seed:
                            '$blueprintId:${previews[i].memberKey.isNotEmpty ? previews[i].memberKey : previews[i].name}:$i',
                        avatar: toDesktopAvatarConfig(
                          previews[i].avatar,
                          endpoint,
                        ),
                        imageHeaders: buildDesktopAvatarHeaders(endpoint),
                        customDimension: 20,
                        customRadius: 5,
                        preferStatic: true,
                      ),
                    ),
                  ),
                ),
              if (extraCount > 0)
                Positioned(
                  left: previews.length * step,
                  child: Container(
                    width: itemSize,
                    height: itemSize,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: tokens.muted,
                      borderRadius: BorderRadius.circular(7),
                      boxShadow: [
                        BoxShadow(color: tokens.card, spreadRadius: 2),
                      ],
                    ),
                    child: Text(
                      '+$extraCount',
                      style: DesktopType.code.copyWith(
                        fontSize: 9.5,
                        fontWeight: FontWeight.w600,
                        color: tokens.textMuted,
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 对齐 Console `RoleTemplateCard`（TPL-P0-4）。
final class TemplateRoleCard extends StatelessWidget {
  const TemplateRoleCard({
    super.key,
    required this.role,
    required this.endpoint,
    required this.selected,
    required this.onSelect,
  });

  final RoleTemplateSummaryModel role;
  final AuthConfig endpoint;
  final bool selected;
  final VoidCallback onSelect;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final visibleSkills = role.recommendedSkills
        .take(2)
        .toList(growable: false);

    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 0),
      child: DesktopSurface(
        animate: true,
        onTap: onSelect,
        padding: const EdgeInsets.all(14),
        color: selected
            ? Color.alphaBlend(
                tokens.primary.withValues(alpha: 0.05),
                tokens.card,
              )
            : null,
        borderColor: selected
            ? tokens.primary.withValues(alpha: tokens.dark ? 0.55 : 0.35)
            : null,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    DesktopBotAvatar(
                      seed: role.id,
                      avatar: toDesktopAvatarConfig(role.avatar, endpoint),
                      imageHeaders: buildDesktopAvatarHeaders(endpoint),
                      customDimension: 36,
                      customRadius: 8,
                      preferStatic: true,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Wrap(
                            spacing: 6,
                            runSpacing: 2,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              Text(
                                role.name,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: DesktopType.body.copyWith(
                                  fontSize: 13.5,
                                  fontWeight: FontWeight.w500,
                                ),
                              ),
                              if ((role.defaultHandle ?? '').trim().isNotEmpty)
                                Text(
                                  '@${role.defaultHandle!.trim()}',
                                  style: DesktopType.code.copyWith(
                                    fontSize: 11,
                                    color: tokens.textMuted,
                                  ),
                                ),
                            ],
                          ),
                          const SizedBox(height: 4),
                          Wrap(
                            spacing: 4,
                            runSpacing: 4,
                            children: [
                              TemplateRoleBadge(
                                roleKind: role.defaultIsLead
                                    ? 'lead'
                                    : (role.defaultCanWriteFiles
                                          ? 'dev'
                                          : 'specialist'),
                              ),
                              TemplateSourceBadge(source: role.source),
                              DesktopBadge(
                                templateCategoryLabel(role.category),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Text(
                  role.description.isEmpty ? '暂无描述' : role.description,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.caption.copyWith(
                    color: tokens.textMuted,
                    height: 1.5,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.only(top: 8),
              decoration: BoxDecoration(
                border: Border(top: BorderSide(color: tokens.drawerHairline)),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Wrap(
                      spacing: 4,
                      runSpacing: 4,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        for (final skill in visibleSkills)
                          Container(
                            constraints: const BoxConstraints(maxWidth: 116),
                            padding: const EdgeInsets.symmetric(
                              horizontal: 6,
                              vertical: 2,
                            ),
                            decoration: BoxDecoration(
                              borderRadius: BorderRadius.circular(
                                DesktopRadius.pill,
                              ),
                            ),
                            child: Text(
                              skill,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: DesktopType.code.copyWith(
                                fontSize: 10,
                                color: tokens.textMuted,
                              ),
                            ),
                          ),
                        if (role.knowledgeFileCount > 0 &&
                            visibleSkills.length < 2)
                          Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              DesktopIcon(
                                DesktopGlyph.fileText,
                                size: 11,
                                color: tokens.textMuted,
                              ),
                              const SizedBox(width: 3),
                              Text(
                                '${role.knowledgeFileCount} 篇参考',
                                style: DesktopType.caption.copyWith(
                                  fontSize: 10,
                                  color: tokens.textMuted,
                                ),
                              ),
                            ],
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                  Text(
                    '用此新建',
                    style: DesktopType.caption.copyWith(
                      fontSize: 11,
                      fontWeight: FontWeight.w500,
                      color: tokens.primary,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// 右栏无外框团队蓝图详情画布 + 吸底动作栏（TPL-P0-5）。
final class TemplateBlueprintDetailCanvas extends StatefulWidget {
  const TemplateBlueprintDetailCanvas({
    super.key,
    required this.blueprint,
    required this.endpoint,
    required this.installedSkills,
    required this.onApply,
    this.onDelete,
  });

  final OrgBlueprintModel blueprint;
  final AuthConfig endpoint;
  final Set<String> installedSkills;
  final VoidCallback onApply;
  final VoidCallback? onDelete;

  @override
  State<TemplateBlueprintDetailCanvas> createState() =>
      _TemplateBlueprintDetailCanvasState();
}

final class _TemplateBlueprintDetailCanvasState
    extends State<TemplateBlueprintDetailCanvas> {
  bool _guidelinesExpanded = true;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final bp = widget.blueprint;
    final guidelines = bp.orchestration.guidelines.trim();
    final knowledgeItems = <({String memberName, String path})>[
      for (final m in bp.members)
        for (final file in m.knowledgeFiles)
          (memberName: m.name, path: file.path),
    ];

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Expanded(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(
                      bp.name,
                      style: DesktopType.title.copyWith(
                        fontSize: 16,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    TemplateSourceBadge(source: bp.source),
                    DesktopBadge(templateCategoryLabel(bp.category)),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  bp.description.isEmpty ? '暂无详细描述' : bp.description,
                  style: DesktopType.caption.copyWith(
                    color: tokens.textMuted,
                    height: 1.55,
                  ),
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  children: [
                    _MetaPill(
                      icon: DesktopGlyph.folderGit2,
                      label: templateWorkspaceRequirementLabel(
                        bp.requiresWorkspace,
                      ),
                    ),
                    _MetaPill(
                      label: templateWorktreeModeLabel(bp.defaultWorktreeMode),
                    ),
                    _MetaPill(
                      label: bp.orchestration.autonomousEnabled
                          ? '允许成员自主接力'
                          : '按需人工确认',
                    ),
                  ],
                ),
                const SizedBox(height: 18),
                Text(
                  '成员分工（${bp.members.length} 位）',
                  style: DesktopType.caption.copyWith(
                    fontWeight: FontWeight.w600,
                    color: tokens.textPrimary,
                  ),
                ),
                const SizedBox(height: 8),
                for (final member in bp.members)
                  Container(
                    margin: const EdgeInsets.only(bottom: 8),
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: tokens.card,
                      borderRadius: BorderRadius.circular(DesktopRadius.xl),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            DesktopBotAvatar(
                              seed:
                                  '${bp.id}:${member.memberKey.isNotEmpty ? member.memberKey : member.handle}',
                              avatar: toDesktopAvatarConfig(
                                member.avatar,
                                widget.endpoint,
                              ),
                              imageHeaders: buildDesktopAvatarHeaders(
                                widget.endpoint,
                              ),
                              customDimension: 32,
                              customRadius: 8,
                              preferStatic: true,
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Wrap(
                                    spacing: 6,
                                    runSpacing: 4,
                                    crossAxisAlignment:
                                        WrapCrossAlignment.center,
                                    children: [
                                      Text(
                                        member.name,
                                        style: DesktopType.caption.copyWith(
                                          fontWeight: FontWeight.w600,
                                          color: tokens.textPrimary,
                                        ),
                                      ),
                                      Text(
                                        '@${member.handle}',
                                        style: DesktopType.code.copyWith(
                                          fontSize: 11,
                                          color: tokens.textMuted,
                                        ),
                                      ),
                                      TemplateRoleBadge(
                                        roleKind: member.isLead
                                            ? 'lead'
                                            : (member.canWriteFiles
                                                  ? 'dev'
                                                  : 'specialist'),
                                      ),
                                    ],
                                  ),
                                  if (member.focus.trim().isNotEmpty) ...[
                                    const SizedBox(height: 4),
                                    Text(
                                      member.focus,
                                      style: DesktopType.caption.copyWith(
                                        color: tokens.textMuted,
                                        height: 1.5,
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                            ),
                          ],
                        ),
                        if (member.recommendedSkills.isNotEmpty) ...[
                          const SizedBox(height: 8),
                          Padding(
                            padding: const EdgeInsets.only(left: 42),
                            child: Wrap(
                              spacing: 6,
                              runSpacing: 6,
                              children: [
                                for (final skill in member.recommendedSkills)
                                  TemplateSkillStatusPill(
                                    skillName: skill,
                                    installedSet: widget.installedSkills,
                                  ),
                              ],
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                if (guidelines.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  InkWell(
                    onTap: () => setState(
                      () => _guidelinesExpanded = !_guidelinesExpanded,
                    ),
                    borderRadius: BorderRadius.circular(DesktopRadius.md),
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 9,
                      ),
                      decoration: BoxDecoration(
                        color: tokens.card,
                        borderRadius: BorderRadius.circular(DesktopRadius.md),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              '群协作规约',
                              style: DesktopType.caption.copyWith(
                                fontWeight: FontWeight.w600,
                                color: tokens.textPrimary,
                              ),
                            ),
                          ),
                          DesktopIcon(
                            _guidelinesExpanded
                                ? DesktopGlyph.chevronUp
                                : DesktopGlyph.chevronDown,
                            size: 14,
                            color: tokens.textMuted,
                          ),
                        ],
                      ),
                    ),
                  ),
                  if (_guidelinesExpanded) ...[
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: tokens.card,
                        borderRadius: BorderRadius.circular(DesktopRadius.md),
                      ),
                      child: SelectableText(
                        guidelines,
                        style: DesktopType.caption.copyWith(
                          color: tokens.textMuted,
                          height: 1.55,
                        ),
                      ),
                    ),
                  ],
                ],
                if (knowledgeItems.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  _KnowledgeFilesCard(
                    title: '附带 ${knowledgeItems.length} 份参考文档',
                    labels: [
                      for (final item in knowledgeItems)
                        '${item.memberName} · ${item.path}',
                    ],
                  ),
                ],
              ],
            ),
          ),
        ),
        _DetailStickyFooter(
          onDelete: widget.onDelete,
          primaryLabel: '一键组建',
          onPrimary: widget.onApply,
        ),
      ],
    );
  }
}

/// 右栏无外框专家角色详情画布 + 吸底动作栏（TPL-P0-5）。
final class TemplateRoleDetailCanvas extends StatelessWidget {
  const TemplateRoleDetailCanvas({
    super.key,
    required this.role,
    required this.endpoint,
    required this.installedSkills,
    required this.onHire,
    this.onEdit,
    this.onDelete,
  });

  final RoleTemplateModel role;
  final AuthConfig endpoint;
  final Set<String> installedSkills;
  final VoidCallback onHire;
  final VoidCallback? onEdit;
  final VoidCallback? onDelete;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Expanded(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    DesktopBotAvatar(
                      seed: role.id,
                      avatar: toDesktopAvatarConfig(role.avatar, endpoint),
                      imageHeaders: buildDesktopAvatarHeaders(endpoint),
                      customDimension: 44,
                      customRadius: 12,
                      preferStatic: true,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Wrap(
                            spacing: 8,
                            runSpacing: 4,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              Text(
                                role.name,
                                style: DesktopType.title.copyWith(
                                  fontSize: 16,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                              if ((role.defaultHandle ?? '').trim().isNotEmpty)
                                Text(
                                  '@${role.defaultHandle!.trim()}',
                                  style: DesktopType.code.copyWith(
                                    fontSize: 12,
                                    color: tokens.textMuted,
                                  ),
                                ),
                              TemplateRoleBadge(
                                roleKind: role.defaultIsLead
                                    ? 'lead'
                                    : (role.defaultCanWriteFiles
                                          ? 'dev'
                                          : 'specialist'),
                              ),
                              TemplateSourceBadge(source: role.source),
                            ],
                          ),
                          const SizedBox(height: 6),
                          Text(
                            role.description.isEmpty
                                ? '暂无详细描述'
                                : role.description,
                            style: DesktopType.caption.copyWith(
                              color: tokens.textMuted,
                              height: 1.55,
                            ),
                          ),
                          const SizedBox(height: 8),
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            children: [
                              DesktopBadge(
                                templateCategoryLabel(role.category),
                              ),
                              DesktopBadge(
                                templateExecutionModeLabel(role.executionMode),
                                outlined: true,
                              ),
                              if ((role.worktreeMode ?? '').trim().isNotEmpty)
                                DesktopBadge(
                                  templateWorktreeModeLabel(role.worktreeMode),
                                  outlined: true,
                                ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                if (role.recommendedSkills.isNotEmpty) ...[
                  const SizedBox(height: 16),
                  Text(
                    '推荐技能',
                    style: DesktopType.caption.copyWith(
                      fontWeight: FontWeight.w600,
                      color: tokens.textPrimary,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      for (final skill in role.recommendedSkills)
                        TemplateSkillStatusPill(
                          skillName: skill,
                          installedSet: installedSkills,
                        ),
                    ],
                  ),
                ],
                if (role.identity.trim().isNotEmpty) ...[
                  const SizedBox(height: 16),
                  _SectionTextCard(title: '角色身份与职责', body: role.identity),
                ],
                if (role.soul.trim().isNotEmpty) ...[
                  const SizedBox(height: 14),
                  _SectionTextCard(title: '工作原则', body: role.soul),
                ],
                if (role.knowledgeFiles.isNotEmpty) ...[
                  const SizedBox(height: 14),
                  _KnowledgeFilesCard(
                    title: '附带 ${role.knowledgeFiles.length} 份参考文档',
                    labels: [for (final f in role.knowledgeFiles) f.path],
                  ),
                ],
              ],
            ),
          ),
        ),
        _DetailStickyFooter(
          onDelete: onDelete,
          secondaryAction: onEdit != null
              ? DesktopButton(
                  kind: DesktopButtonKind.secondary,
                  height: 30,
                  onPressed: onEdit,
                  child: Text(role.readonly ? '查看详情' : '编辑'),
                )
              : null,
          primaryLabel: '聘用为智能体',
          onPrimary: onHire,
        ),
      ],
    );
  }
}

final class _MetaPill extends StatelessWidget {
  const _MetaPill({this.icon, required this.label});

  final DesktopGlyph? icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: tokens.card,
        borderRadius: BorderRadius.circular(DesktopRadius.md),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            DesktopIcon(icon!, size: 12, color: tokens.textMuted),
            const SizedBox(width: 4),
          ],
          Text(
            label,
            style: DesktopType.caption.copyWith(
              fontSize: 11,
              color: tokens.textMuted,
            ),
          ),
        ],
      ),
    );
  }
}

final class _SectionTextCard extends StatelessWidget {
  const _SectionTextCard({required this.title, required this.body});

  final String title;
  final String body;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          title,
          style: DesktopType.caption.copyWith(
            fontWeight: FontWeight.w600,
            color: tokens.textPrimary,
          ),
        ),
        const SizedBox(height: 6),
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: tokens.card,
            borderRadius: BorderRadius.circular(DesktopRadius.md),
          ),
          child: SelectableText(
            body,
            style: DesktopType.caption.copyWith(
              color: tokens.textMuted,
              height: 1.55,
            ),
          ),
        ),
      ],
    );
  }
}

final class _KnowledgeFilesCard extends StatelessWidget {
  const _KnowledgeFilesCard({required this.title, required this.labels});

  final String title;
  final List<String> labels;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: tokens.card,
        borderRadius: BorderRadius.circular(DesktopRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              DesktopIcon(
                DesktopGlyph.fileText,
                size: 13,
                color: tokens.textPrimary,
              ),
              const SizedBox(width: 6),
              Text(
                title,
                style: DesktopType.caption.copyWith(
                  fontWeight: FontWeight.w600,
                  color: tokens.textPrimary,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final label in labels)
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 3,
                  ),
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(DesktopRadius.pill),
                  ),
                  child: Text(
                    label,
                    style: DesktopType.code.copyWith(
                      fontSize: 10,
                      color: tokens.textMuted,
                    ),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

final class _DetailStickyFooter extends StatelessWidget {
  const _DetailStickyFooter({
    required this.primaryLabel,
    required this.onPrimary,
    this.secondaryAction,
    this.onDelete,
  });

  final String primaryLabel;
  final VoidCallback onPrimary;
  final Widget? secondaryAction;
  final VoidCallback? onDelete;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 12),
      decoration: BoxDecoration(
        color: tokens.card,
        border: Border(top: BorderSide(color: tokens.drawerHairline)),
      ),
      child: Row(
        children: [
          if (onDelete != null)
            DesktopButton(
              kind: DesktopButtonKind.ghost,
              height: 30,
              onPressed: onDelete,
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  DesktopIcon(
                    DesktopGlyph.trash2,
                    size: 13,
                    color: danger.foreground,
                  ),
                  const SizedBox(width: 6),
                  Text('删除自定义', style: TextStyle(color: danger.foreground)),
                ],
              ),
            ),
          const Spacer(),
          if (secondaryAction != null) ...[
            secondaryAction!,
            const SizedBox(width: 8),
          ],
          DesktopButton(
            kind: DesktopButtonKind.primary,
            height: 32,
            onPressed: onPrimary,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(primaryLabel),
                const SizedBox(width: 5),
                DesktopIcon(
                  DesktopGlyph.open,
                  size: 13,
                  color: tokens.onPrimary,
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
