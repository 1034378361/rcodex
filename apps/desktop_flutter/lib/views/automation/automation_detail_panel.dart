import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/automation.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'automation_sidebar.dart';

/// 1:1 复刻 Console `AutomationView` 右栏执行详情 + 4 张柔灰概览卡 + 5 列执行历史表。
final class AutomationDetailPanel extends StatelessWidget {
  const AutomationDetailPanel({
    super.key,
    required this.schedule,
    required this.runs,
    required this.busy,
    required this.onRunOnce,
    required this.onEdit,
    required this.onTogglePause,
    required this.onDelete,
    required this.onOpenRunDetails,
  });

  final ScheduleItemModel schedule;
  final List<ScheduleRunItemModel> runs;
  final bool busy;
  final VoidCallback onRunOnce;
  final VoidCallback onEdit;
  final VoidCallback onTogglePause;
  final VoidCallback onDelete;
  final ValueChanged<ScheduleRunItemModel> onOpenRunDetails;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final success = tokens.semantic(DesktopTone.success);
    final running = schedule.isRunning;

    return Column(
      children: [
        DesktopPageHeader(
          title: Tooltip(
            message: schedule.name,
            child: Text(
              schedule.name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: DesktopType.title,
            ),
          ),
          actions: [
            _SoftSecondaryButton(
              icon: DesktopGlyph.zap,
              label: '立即执行',
              disabled: busy,
              onPressed: onRunOnce,
            ),
            DesktopButton(
              height: 30,
              padding: const EdgeInsets.symmetric(horizontal: 10),
              onPressed: busy ? null : onEdit,
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  DesktopIcon(
                    DesktopGlyph.pencil,
                    size: 13,
                    color: tokens.textSecondary,
                  ),
                  const SizedBox(width: 5),
                  const Text('编辑'),
                ],
              ),
            ),
            if (schedule.isActive)
              DesktopButton(
                height: 30,
                padding: const EdgeInsets.symmetric(horizontal: 10),
                onPressed: busy ? null : onTogglePause,
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    DesktopIcon(
                      DesktopGlyph.pause,
                      size: 13,
                      color: tokens.textSecondary,
                    ),
                    const SizedBox(width: 5),
                    const Text('暂停'),
                  ],
                ),
              )
            else
              DesktopButton(
                kind: DesktopButtonKind.primary,
                height: 30,
                padding: const EdgeInsets.symmetric(horizontal: 10),
                onPressed: busy ? null : onTogglePause,
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    DesktopIcon(
                      DesktopGlyph.play,
                      size: 13,
                      color: tokens.onPrimary,
                    ),
                    const SizedBox(width: 5),
                    const Text('恢复'),
                  ],
                ),
              ),
            _DangerHoverIconButton(
              tooltip: '删除定时任务',
              disabled: busy,
              onPressed: onDelete,
            ),
          ],
        ),
        Expanded(
          child: SingleChildScrollView(
            primary: false,
            padding: const EdgeInsets.all(24),
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 896),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Wrap(
                      children: [
                        if (running)
                          DesktopBadge(
                            '正在执行中',
                            tone: DesktopTone.success,
                            leading: AutomationStatusDot(
                              color: success.foreground,
                              pulsing: true,
                              size: 6,
                            ),
                          )
                        else if (schedule.isActive)
                          const DesktopBadge('调度中')
                        else if (schedule.status == 'paused')
                          const DesktopBadge('已暂停', outlined: true)
                        else
                          const DesktopBadge('已结束', outlined: true),
                      ],
                    ),
                    if ((schedule.description?.trim() ?? '').isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(
                        schedule.description!.trim(),
                        style: DesktopType.caption.copyWith(
                          fontSize: 12,
                          color: tokens.textMuted,
                        ),
                      ),
                    ],
                    const SizedBox(height: 24),

                    // 4 张无边框柔灰概览卡（4 列 / 窄屏 2 列）
                    LayoutBuilder(
                      builder: (context, constraints) {
                        final fourCols = constraints.maxWidth >= 640;
                        final cards = [
                          _OverviewCard(
                            label: '调度规则',
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  formatScheduleTrigger(schedule.trigger),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: DesktopType.code.copyWith(
                                    fontSize: 14,
                                    fontWeight: FontWeight.w500,
                                    color: tokens.textPrimary,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  schedule.trigger?.timezone ?? 'Asia/Shanghai',
                                  style: DesktopType.micro.copyWith(
                                    fontSize: 11,
                                    color: tokens.textMuted,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          _OverviewCard(
                            label: '下次计划执行',
                            child: Text(
                              formatScheduleDateTime(schedule.nextRunAt),
                              style: DesktopType.body.copyWith(
                                fontSize: 14,
                                fontWeight: FontWeight.w500,
                                fontFeatures: DesktopType.figures,
                              ),
                            ),
                          ),
                          _OverviewCard(
                            label: '执行目标',
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    if (schedule.executionMode ==
                                        'taskbot') ...[
                                      DesktopIcon(
                                        DesktopGlyph.bot,
                                        size: 14,
                                        color: tokens.primary,
                                      ),
                                      const SizedBox(width: 6),
                                    ] else if (schedule.executionMode ==
                                        'botgroup') ...[
                                      DesktopIcon(
                                        DesktopGlyph.group,
                                        size: 14,
                                        color: tokens.primary,
                                      ),
                                      const SizedBox(width: 6),
                                    ],
                                    Expanded(
                                      child: Text(
                                        schedule.modeLabel,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: DesktopType.body.copyWith(
                                          fontSize: 14,
                                          fontWeight: FontWeight.w500,
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                                if ((schedule.workspacePath?.trim() ?? '')
                                    .isNotEmpty) ...[
                                  const SizedBox(height: 3),
                                  Text(
                                    schedule.workspacePath!.trim(),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: DesktopType.code.copyWith(
                                      fontSize: 11,
                                      color: tokens.textMuted,
                                    ),
                                  ),
                                ],
                              ],
                            ),
                          ),
                          _OverviewCard(
                            label: '执行模型',
                            child: Row(
                              children: [
                                DesktopModelBrandIcon(
                                  modelId: schedule.model,
                                  provider:
                                      schedule.provider ??
                                      schedule.providerDisplayName,
                                  size: 14,
                                ),
                                const SizedBox(width: 6),
                                Expanded(
                                  child: Text(
                                    schedule.displayModel,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: DesktopType.code.copyWith(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w500,
                                      color: tokens.textPrimary,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ];

                        if (fourCols) {
                          return IntrinsicHeight(
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                for (var i = 0; i < cards.length; i++) ...[
                                  Expanded(child: cards[i]),
                                  if (i + 1 < cards.length)
                                    const SizedBox(width: 12),
                                ],
                              ],
                            ),
                          );
                        }
                        return Column(
                          children: [
                            IntrinsicHeight(
                              child: Row(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  Expanded(child: cards[0]),
                                  const SizedBox(width: 12),
                                  Expanded(child: cards[1]),
                                ],
                              ),
                            ),
                            const SizedBox(height: 12),
                            IntrinsicHeight(
                              child: Row(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  Expanded(child: cards[2]),
                                  const SizedBox(width: 12),
                                  Expanded(child: cards[3]),
                                ],
                              ),
                            ),
                          ],
                        );
                      },
                    ),
                    const SizedBox(height: 24),

                    // 任务指令无边框柔灰块
                    Text(
                      '任务指令',
                      style: DesktopType.caption.copyWith(
                        fontSize: 12,
                        fontWeight: FontWeight.w500,
                        color: tokens.textMuted,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.all(16),
                      decoration: BoxDecoration(
                        color: tokens.muted.withValues(alpha: 0.35),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: SelectableText(
                        schedule.prompt,
                        style: DesktopType.body.copyWith(
                          fontSize: 14,
                          height: 1.6,
                          color: tokens.textPrimary,
                        ),
                      ),
                    ),
                    const SizedBox(height: 24),

                    Divider(height: 1, color: tokens.drawerHairline),
                    const SizedBox(height: 24),

                    // 最近执行记录 5 列表
                    Text(
                      '最近执行记录（${runs.length}）',
                      style: DesktopType.title.copyWith(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 12),
                    if (runs.isEmpty)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 16),
                        child: Text(
                          '暂无执行历史',
                          style: DesktopType.body.copyWith(
                            fontSize: 14,
                            color: tokens.textMuted,
                          ),
                        ),
                      )
                    else
                      _RunsTable(runs: runs, onTapRow: onOpenRunDetails),
                  ],
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

final class _OverviewCard extends StatelessWidget {
  const _OverviewCard({required this.label, required this.child});

  final String label;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return DesktopSurface(
      elevation: DesktopElevation.l2,
      radius: DesktopRadius.xl,
      padding: const EdgeInsets.all(16),

      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            label,
            style: DesktopType.caption.copyWith(
              fontSize: 12,
              color: tokens.textMuted,
            ),
          ),
          const SizedBox(height: 6),
          child,
        ],
      ),
    );
  }
}

final class _RunsTable extends StatelessWidget {
  const _RunsTable({required this.runs, required this.onTapRow});

  final List<ScheduleRunItemModel> runs;
  final ValueChanged<ScheduleRunItemModel> onTapRow;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          height: 36,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          decoration: BoxDecoration(
            border: Border(bottom: BorderSide(color: tokens.drawerHairline)),
          ),
          child: Row(
            children: [
              SizedBox(
                width: 108,
                child: Text(
                  '触发时间',
                  style: DesktopType.caption.copyWith(
                    fontWeight: FontWeight.w500,
                    color: tokens.textMuted,
                  ),
                ),
              ),
              SizedBox(
                width: 96,
                child: Text(
                  '状态',
                  style: DesktopType.caption.copyWith(
                    fontWeight: FontWeight.w500,
                    color: tokens.textMuted,
                  ),
                ),
              ),
              SizedBox(
                width: 164,
                child: Text(
                  '模型',
                  style: DesktopType.caption.copyWith(
                    fontWeight: FontWeight.w500,
                    color: tokens.textMuted,
                  ),
                ),
              ),
              Expanded(
                child: Text(
                  '摘要',
                  style: DesktopType.caption.copyWith(
                    fontWeight: FontWeight.w500,
                    color: tokens.textMuted,
                  ),
                ),
              ),
              SizedBox(
                width: 80,
                child: Text(
                  '详情',
                  textAlign: TextAlign.right,
                  style: DesktopType.caption.copyWith(
                    fontWeight: FontWeight.w500,
                    color: tokens.textMuted,
                  ),
                ),
              ),
            ],
          ),
        ),
        for (final run in runs) _RunRow(run: run, onTap: () => onTapRow(run)),
      ],
    );
  }
}

final class _RunRow extends StatefulWidget {
  const _RunRow({required this.run, required this.onTap});

  final ScheduleRunItemModel run;
  final VoidCallback onTap;

  @override
  State<_RunRow> createState() => _RunRowState();
}

final class _RunRowState extends State<_RunRow> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final success = tokens.semantic(DesktopTone.success);
    final run = widget.run;
    final tone = switch (run.status) {
      'succeeded' || 'running' => DesktopTone.success,
      'failed' => DesktopTone.danger,
      _ => DesktopTone.neutral,
    };
    final outlined =
        run.status != 'succeeded' &&
        run.status != 'running' &&
        run.status != 'failed';

    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: widget.onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: 42),
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
          decoration: BoxDecoration(
            color: _hovered
                ? tokens.muted.withValues(alpha: 0.40)
                : Colors.transparent,
            border: Border(bottom: BorderSide(color: tokens.drawerHairline)),
          ),
          child: Row(
            children: [
              SizedBox(
                width: 108,
                child: Text(
                  formatScheduleDateTime(run.displayTimestampIso),
                  style: DesktopType.caption.copyWith(
                    fontSize: 12,
                    fontFeatures: DesktopType.figures,
                  ),
                ),
              ),
              SizedBox(
                width: 96,
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: DesktopBadge(
                    run.statusLabelZh,
                    tone: tone,
                    outlined: outlined,
                    leading: run.status == 'running'
                        ? AutomationStatusDot(
                            color: success.foreground,
                            pulsing: true,
                            size: 6,
                          )
                        : null,
                  ),
                ),
              ),
              SizedBox(
                width: 164,
                child: Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: Text(
                    run.displayModel,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: DesktopType.code.copyWith(
                      fontSize: 12,
                      color: tokens.textMuted,
                    ),
                  ),
                ),
              ),
              Expanded(
                child: Text(
                  run.displaySummary,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.caption.copyWith(
                    fontSize: 12,
                    color: tokens.textMuted,
                  ),
                ),
              ),
              SizedBox(
                width: 80,
                child: Align(
                  alignment: Alignment.centerRight,
                  child: DesktopButton(
                    height: 24,
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    onPressed: widget.onTap,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        DesktopIcon(
                          DesktopGlyph.fileText,
                          size: 13,
                          color: tokens.textSecondary,
                        ),
                        const SizedBox(width: 4),
                        const Text('查看'),
                      ],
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

final class _SoftSecondaryButton extends StatefulWidget {
  const _SoftSecondaryButton({
    required this.icon,
    required this.label,
    required this.disabled,
    required this.onPressed,
  });

  final DesktopGlyph icon;
  final String label;
  final bool disabled;
  final VoidCallback onPressed;

  @override
  State<_SoftSecondaryButton> createState() => _SoftSecondaryButtonState();
}

final class _SoftSecondaryButtonState extends State<_SoftSecondaryButton> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Opacity(
      opacity: widget.disabled ? 0.5 : 1,
      child: MouseRegion(
        cursor: widget.disabled
            ? SystemMouseCursors.basic
            : SystemMouseCursors.click,
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.disabled ? null : widget.onPressed,
          child: Container(
            height: 30,
            padding: const EdgeInsets.symmetric(horizontal: 10),
            decoration: BoxDecoration(
              color: _hovered ? tokens.hover : tokens.secondary,
              borderRadius: BorderRadius.circular(DesktopRadius.md),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                DesktopIcon(widget.icon, size: 13, color: tokens.textPrimary),
                const SizedBox(width: 5),
                Text(
                  widget.label,
                  style: DesktopType.caption.copyWith(
                    fontWeight: FontWeight.w500,
                    color: tokens.textPrimary,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

final class _DangerHoverIconButton extends StatefulWidget {
  const _DangerHoverIconButton({
    required this.tooltip,
    required this.disabled,
    required this.onPressed,
  });

  final String tooltip;
  final bool disabled;
  final VoidCallback onPressed;

  @override
  State<_DangerHoverIconButton> createState() => _DangerHoverIconButtonState();
}

final class _DangerHoverIconButtonState extends State<_DangerHoverIconButton> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    return Tooltip(
      message: widget.tooltip,
      child: Opacity(
        opacity: widget.disabled ? 0.5 : 1,
        child: MouseRegion(
          cursor: widget.disabled
              ? SystemMouseCursors.basic
              : SystemMouseCursors.click,
          onEnter: (_) => setState(() => _hovered = true),
          onExit: (_) => setState(() => _hovered = false),
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: widget.disabled ? null : widget.onPressed,
            child: Container(
              width: 30,
              height: 30,
              decoration: BoxDecoration(
                color: _hovered ? danger.soft : Colors.transparent,
                borderRadius: BorderRadius.circular(DesktopRadius.md),
              ),
              child: Center(
                child: DesktopIcon(
                  DesktopGlyph.trash2,
                  size: 14,
                  color: _hovered ? danger.foreground : tokens.textMuted,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
