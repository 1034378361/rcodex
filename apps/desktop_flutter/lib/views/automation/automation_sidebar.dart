import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/automation.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_view_parts.dart';

/// 左侧目录当前选中项（定时任务详情 或 通知渠道与插件）。
sealed class AutomationSelection {
  const AutomationSelection();
}

final class AutomationSelectionSchedule extends AutomationSelection {
  const AutomationSelectionSchedule(this.id);
  final String id;

  @override
  bool operator ==(Object other) =>
      other is AutomationSelectionSchedule && other.id == id;

  @override
  int get hashCode => id.hashCode;
}

final class AutomationSelectionChannels extends AutomationSelection {
  const AutomationSelectionChannels();

  @override
  bool operator ==(Object other) => other is AutomationSelectionChannels;

  @override
  int get hashCode => 0;
}

/// 1:1 复刻 Console `AutomationView` 左侧 256px 目录栏。
final class AutomationSidebar extends StatelessWidget {
  const AutomationSidebar({
    super.key,
    required this.schedules,
    required this.channelsCount,
    required this.loading,
    required this.selection,
    required this.onSelectSchedule,
    required this.onSelectChannels,
    required this.onCreate,
    required this.onRefresh,
  });

  final List<ScheduleItemModel> schedules;
  final int channelsCount;
  final bool loading;
  final AutomationSelection selection;
  final ValueChanged<String> onSelectSchedule;
  final VoidCallback onSelectChannels;
  final VoidCallback onCreate;
  final VoidCallback onRefresh;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final success = tokens.semantic(DesktopTone.success);

    return Container(
      width: 256,
      decoration: BoxDecoration(
        color: tokens.surfaceL1Rail,
        border: Border(right: BorderSide(color: tokens.drawerHairline)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            height: DesktopMetrics.header,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      '定时任务',
                      style: DesktopType.title.copyWith(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  DesktopIconAction(DesktopGlyph.plus, '新建定时任务', onCreate),
                  DesktopIconAction(DesktopGlyph.refresh, '刷新', onRefresh),
                ],
              ),
            ),
          ),
          Expanded(
            child: loading
                ? const Padding(
                    padding: EdgeInsets.all(12),
                    child: Column(
                      children: [
                        DesktopSkeleton(
                          width: double.infinity,
                          height: 44,
                          radius: DesktopRadius.lg,
                        ),
                        SizedBox(height: 8),
                        DesktopSkeleton(
                          width: double.infinity,
                          height: 44,
                          radius: DesktopRadius.lg,
                        ),
                      ],
                    ),
                  )
                : ListView(
                    primary: false,
                    padding: const EdgeInsets.fromLTRB(8, 0, 8, 16),
                    children: [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(10, 4, 10, 4),
                        child: Text(
                          '定时任务 (${schedules.length})',
                          style: DesktopType.micro.copyWith(
                            fontSize: 11,
                            fontWeight: FontWeight.w500,
                            color: tokens.textMuted,
                          ),
                        ),
                      ),
                      if (schedules.isEmpty)
                        Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 8,
                          ),
                          child: Text(
                            '暂无定时任务',
                            style: DesktopType.caption.copyWith(
                              fontSize: 12,
                              color: tokens.textMuted,
                            ),
                          ),
                        )
                      else
                        for (final item in schedules)
                          _ScheduleNavRow(
                            item: item,
                            selected:
                                selection is AutomationSelectionSchedule &&
                                (selection as AutomationSelectionSchedule).id ==
                                    item.id,
                            successColor: success.foreground,
                            onTap: () => onSelectSchedule(item.id),
                          ),
                      const SizedBox(height: 16),
                      Padding(
                        padding: const EdgeInsets.fromLTRB(10, 4, 10, 4),
                        child: Text(
                          '通知与消息渠道',
                          style: DesktopType.micro.copyWith(
                            fontSize: 11,
                            fontWeight: FontWeight.w500,
                            color: tokens.textMuted,
                          ),
                        ),
                      ),
                      _ChannelsNavRow(
                        selected: selection is AutomationSelectionChannels,
                        count: channelsCount,
                        onTap: onSelectChannels,
                      ),
                    ],
                  ),
          ),
        ],
      ),
    );
  }
}

final class _ScheduleNavRow extends StatelessWidget {
  const _ScheduleNavRow({
    required this.item,
    required this.selected,
    required this.successColor,
    required this.onTap,
  });

  final ScheduleItemModel item;
  final bool selected;
  final Color successColor;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final running = item.isRunning;
    final active = item.isActive;
    final dotColor = running
        ? successColor
        : active
        ? successColor.withValues(alpha: 0.8)
        : tokens.textMuted.withValues(alpha: 0.4);
    return DesktopDirectoryRow(
      selected: selected,
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        child: Row(
          children: [
            AutomationStatusDot(color: dotColor, pulsing: running, size: 8),
            const SizedBox(width: 8),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          item.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: DesktopType.body.copyWith(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w600,
                            color: tokens.textPrimary,
                          ),
                        ),
                      ),
                      if (running) ...[
                        const SizedBox(width: 4),
                        Text(
                          '运行中',
                          style: DesktopType.micro.copyWith(
                            fontSize: 10,
                            fontWeight: FontWeight.w500,
                            color: successColor,
                          ),
                        ),
                      ],
                    ],
                  ),
                  const SizedBox(height: 2),
                  Row(
                    children: [
                      Flexible(
                        child: Text(
                          item.modeLabel,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: DesktopType.micro.copyWith(
                            fontSize: 11,
                            color: tokens.textMuted,
                          ),
                        ),
                      ),
                      Text(
                        ' · ',
                        style: DesktopType.micro.copyWith(
                          fontSize: 11,
                          color: tokens.textMuted,
                        ),
                      ),
                      Flexible(
                        child: Text(
                          formatScheduleTrigger(item.trigger),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: DesktopType.code.copyWith(
                            fontSize: 11,
                            fontFeatures: DesktopType.figures,
                            color: tokens.textMuted,
                          ),
                        ),
                      ),
                    ],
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

final class _ChannelsNavRow extends StatelessWidget {
  const _ChannelsNavRow({
    required this.selected,
    required this.count,
    required this.onTap,
  });

  final bool selected;
  final int count;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return DesktopDirectoryRow(
      selected: selected,
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        child: Row(
          children: [
            DesktopIcon(DesktopGlyph.bell, size: 16, color: tokens.textMuted),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                '通知渠道与插件',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.body.copyWith(
                  fontSize: 13.5,
                  fontWeight: FontWeight.w500,
                  color: selected
                      ? tokens.textPrimary
                      : tokens.textPrimary.withValues(alpha: 0.85),
                ),
              ),
            ),
            const SizedBox(width: 6),
            DesktopBadge('$count'),
          ],
        ),
      ),
    );
  }
}

/// 静态或呼吸脉冲状态圆点（运行态自动启用柔和呼吸）。
final class AutomationStatusDot extends StatefulWidget {
  const AutomationStatusDot({
    super.key,
    required this.color,
    this.pulsing = false,
    this.size = 8,
  });

  final Color color;
  final bool pulsing;
  final double size;

  @override
  State<AutomationStatusDot> createState() => _AutomationStatusDotState();
}

final class _AutomationStatusDotState extends State<AutomationStatusDot>
    with SingleTickerProviderStateMixin {
  AnimationController? _controller;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncAnimation();
  }

  @override
  void didUpdateWidget(covariant AutomationStatusDot oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.pulsing != widget.pulsing) _syncAnimation();
  }

  void _syncAnimation() {
    if (widget.pulsing && DesktopMotion.shouldRunAmbientLoop(context)) {
      _controller ??= AnimationController(
        vsync: this,
        duration: const Duration(milliseconds: 1100),
      )..repeat(reverse: true);
    } else {
      _controller?.dispose();
      _controller = null;
    }
  }

  @override
  void dispose() {
    _controller?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final ctrl = _controller;
    if (ctrl == null) {
      return Container(
        width: widget.size,
        height: widget.size,
        decoration: BoxDecoration(color: widget.color, shape: BoxShape.circle),
      );
    }
    return AnimatedBuilder(
      animation: ctrl,
      builder: (_, _) => Container(
        width: widget.size,
        height: widget.size,
        decoration: BoxDecoration(
          color: widget.color.withValues(alpha: 0.4 + ctrl.value * 0.6),
          shape: BoxShape.circle,
        ),
      ),
    );
  }
}
