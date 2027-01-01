import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/session_plan_snapshot.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

final class BotGroupPlan extends StatefulWidget {
  const BotGroupPlan({super.key, required this.plan});

  final SessionPlanSnapshotModel plan;

  @override
  State<BotGroupPlan> createState() => _BotGroupPlanState();
}

class _BotGroupPlanState extends State<BotGroupPlan> {
  bool _open = false;

  @override
  Widget build(BuildContext context) {
    final plan = widget.plan;
    if (plan.isEmpty) return const SizedBox.shrink();
    final tokens = RcodexDesktopTokens.of(context);
    final completed = plan.completedCount;
    final label = completed == plan.totalCount
        ? '任务清单 · 已完成'
        : plan.interrupted
        ? '任务清单 · 已中断'
        : '任务清单 · 未全部完成';
    return CallbackShortcuts(
      bindings: {
        if (_open)
          const SingleActivator(LogicalKeyboardKey.escape): () =>
              setState(() => _open = false),
      },
      child: Container(
        decoration: BoxDecoration(
          color: tokens.muted.withValues(alpha: .4),
          borderRadius: BorderRadius.circular(10),
        ),
        margin: const EdgeInsets.symmetric(vertical: 6),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            InkWell(
              onTap: () => setState(() => _open = !_open),
              child: Row(
                children: [
                  Expanded(child: Text(label, style: DesktopType.caption)),
                  Text(
                    '$completed / ${plan.totalCount}',
                    style: DesktopType.caption,
                  ),
                  DesktopIcon(
                    _open ? DesktopGlyph.chevronUp : DesktopGlyph.chevronDown,
                    size: 16,
                  ),
                ],
              ),
            ),
            if (_open) ...[
              if (plan.explanation case final explanation?)
                Text(
                  explanation,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.caption,
                ),
              ConstrainedBox(
                constraints: const BoxConstraints(maxHeight: 208),
                child: ListView.builder(
                  primary: false,
                  shrinkWrap: true,
                  padding: EdgeInsets.zero,
                  itemCount: plan.totalCount,
                  itemBuilder: (context, index) {
                    final step = plan.steps[index];
                    return Padding(
                      padding: const EdgeInsets.only(top: 6),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          DesktopIcon(
                            step.isCompleted
                                ? DesktopGlyph.checkCircle2
                                : DesktopGlyph.clock,
                            size: 14,
                            color: step.isCompleted
                                ? tokens.semantic(DesktopTone.success).base
                                : tokens.textMuted,
                          ),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              step.step,
                              style: DesktopType.caption.copyWith(
                                color: step.isInProgress
                                    ? tokens.textPrimary
                                    : tokens.textMuted,
                                decoration: step.isCompleted
                                    ? TextDecoration.lineThrough
                                    : null,
                              ),
                            ),
                          ),
                        ],
                      ),
                    );
                  },
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
