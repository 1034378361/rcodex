import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/session_plan_snapshot.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

final class DesktopPlanChecklist extends StatelessWidget {
  const DesktopPlanChecklist({
    super.key,
    required this.plan,
    this.onToggle,
    this.expanded = true,
    this.member,
  });

  final SessionPlanSnapshotModel plan;
  final VoidCallback? onToggle;
  final bool expanded;
  final Widget? member;

  @override
  Widget build(BuildContext context) {
    if (plan.isEmpty) return const SizedBox.shrink();
    final tokens = RcodexDesktopTokens.of(context);
    final docked = onToggle != null;
    final done = plan.completedCount;
    final complete = done == plan.totalCount;
    final color = tokens
        .semantic(complete ? DesktopTone.success : DesktopTone.info)
        .base;
    final muted = DesktopType.caption.copyWith(color: tokens.textMuted);
    final header = Row(
      children: [
        if (member != null)
          member!
        else
          DesktopIcon(DesktopGlyph.listChecks, size: 14, color: color),
        if (docked || member == null) ...[
          SizedBox(width: docked && member == null ? 8 : 6),
          Text(
            '任务清单',
            style: member != null
                ? muted
                : DesktopType.caption.copyWith(
                    color: tokens.textPrimary,
                    fontWeight: FontWeight.w500,
                  ),
          ),
        ],
        if (docked) ...[
          Padding(
            padding: EdgeInsets.symmetric(horizontal: member == null ? 8 : 6),
            child: Text('·', style: muted),
          ),
          Expanded(
            child: Text(
              complete ? '已全部完成' : plan.activeStep?.step ?? '',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: muted,
            ),
          ),
        ] else
          const Spacer(),
        const SizedBox(width: 8),
        Text(
          '$done / ${plan.totalCount}',
          style: muted.copyWith(
            fontSize: docked || member != null ? 12 : 11,
            fontFeatures: DesktopType.figures,
          ),
        ),
        if (docked) ...[
          const SizedBox(width: 6),
          DesktopIcon(
            expanded ? DesktopGlyph.chevronUp : DesktopGlyph.chevronDown,
            size: 14,
            color: tokens.textMuted,
          ),
        ],
      ],
    );
    final content = Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (docked)
          InkWell(
            onTap: onToggle,
            child: Container(
              constraints: const BoxConstraints(minHeight: 36),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              child: header,
            ),
          )
        else ...[
          header,
          const SizedBox(height: 6),
        ],
        // Console 只裁剪轨道外沿，填充端保持平直，不显示 Material 的间隙和终点圆点。
        ClipRRect(
          borderRadius: BorderRadius.circular(docked ? 0 : DesktopRadius.pill),
          child: LinearProgressIndicator(
            value: (done * 100 / plan.totalCount).round() / 100,
            minHeight: docked ? 2.5 : 3,
            borderRadius: BorderRadius.zero,
            trackGap: 0,
            stopIndicatorRadius: 0,
            backgroundColor: tokens.muted,
            color: color,
            semanticsLabel: '任务清单',
          ),
        ),
        AnimatedSize(
          duration: DesktopMotion.resolve(context, DesktopMotion.standard),
          curve: DesktopMotion.easeOut,
          alignment: Alignment.topCenter,
          child: expanded
              ? Padding(
                  padding: docked
                      ? const EdgeInsets.fromLTRB(12, 8, 12, 10)
                      : const EdgeInsets.only(top: 6),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxHeight: 160),
                    child: ListView.separated(
                      primary: false,
                      shrinkWrap: true,
                      padding: EdgeInsets.zero,
                      itemCount: plan.totalCount,
                      separatorBuilder: (_, _) => const SizedBox(height: 6),
                      itemBuilder: (context, index) {
                        final step = plan.steps[index];
                        return Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Padding(
                              padding: const EdgeInsets.only(top: 2),
                              child: step.isInProgress
                                  ? DesktopSpinner(
                                      size: 14,
                                      color: tokens
                                          .semantic(DesktopTone.info)
                                          .base,
                                    )
                                  : step.isCompleted
                                  ? DesktopIcon(
                                      DesktopGlyph.checkCircle2,
                                      size: 14,
                                      color: tokens
                                          .semantic(DesktopTone.success)
                                          .base,
                                    )
                                  : DesktopIcon(
                                      DesktopGlyph.circle,
                                      size: 14,
                                      color: tokens.textMuted.withValues(
                                        alpha: .45,
                                      ),
                                    ),
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                step.step,
                                style: muted.copyWith(
                                  height: 1.625,
                                  color: step.isInProgress
                                      ? tokens.textPrimary
                                      : tokens.textMuted,
                                  fontWeight: step.isInProgress
                                      ? FontWeight.w500
                                      : FontWeight.w400,
                                  decoration: step.isCompleted
                                      ? TextDecoration.lineThrough
                                      : null,
                                ),
                              ),
                            ),
                          ],
                        );
                      },
                    ),
                  ),
                )
              : const SizedBox.shrink(),
        ),
      ],
    );
    if (!docked) return content;
    return DesktopSurface(
      elevation: DesktopElevation.l3,
      radius: DesktopRadius.xl,
      clipBehavior: Clip.antiAlias,
      child: content,
    );
  }
}
