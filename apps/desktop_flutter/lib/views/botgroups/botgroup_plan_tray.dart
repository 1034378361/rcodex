import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_plan_checklist.dart';
import 'botgroup_ui_helpers.dart';

final class GroupPlanTray extends StatefulWidget {
  const GroupPlanTray({
    super.key,
    required this.activities,
    required this.endpoint,
    required this.waitingApproval,
  });
  final List<BotGroupLiveActivityModel> activities;
  final AuthConfig endpoint;
  final bool waitingApproval;

  @override
  State<GroupPlanTray> createState() => _GroupPlanTrayState();
}

class _GroupPlanTrayState extends State<GroupPlanTray> {
  bool expanded = false;
  String? selectedId;

  @override
  void didUpdateWidget(covariant GroupPlanTray oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!widget.activities.any((item) => item.botId == selectedId)) {
      selectedId = null;
    }
    if (widget.waitingApproval && !oldWidget.waitingApproval) {
      expanded = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    return CallbackShortcuts(
      bindings: {
        if (expanded)
          const SingleActivator(LogicalKeyboardKey.escape): () =>
              setState(() => expanded = false),
      },
      child: _buildTray(context),
    );
  }

  Widget _buildTray(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final activities = widget.activities;
    final focus =
        activities
            .where((activity) => activity.botId == selectedId)
            .firstOrNull ??
        activities.reduce(
          (left, right) =>
              left.plan!.updatedAt.compareTo(right.plan!.updatedAt) >= 0
              ? left
              : right,
        );
    final headers = buildGatewayImageHeaders(widget.endpoint);
    void toggle() => setState(() => expanded = !expanded);
    Widget member(BotGroupLiveActivityModel activity, double size) => Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        DesktopBotAvatar(
          seed: activity.botId,
          avatar: toDesktopAvatarConfig(activity.botAvatar, widget.endpoint),
          imageHeaders: headers,
          customDimension: size,
          customRadius: 4,
          preferStatic: true,
        ),
        const SizedBox(width: 6),
        ConstrainedBox(
          constraints: BoxConstraints(maxWidth: size == 18 ? 112 : 96),
          child: Text(
            activity.botName,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: DesktopType.caption.copyWith(
              fontWeight: FontWeight.w500,
              color: tokens.textPrimary,
            ),
          ),
        ),
      ],
    );
    if (activities.length == 1) {
      return DesktopPlanChecklist(
        plan: focus.plan!,
        expanded: expanded,
        onToggle: toggle,
        member: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            member(focus, 18),
            const SizedBox(width: 6),
            Text(
              '·',
              style: DesktopType.caption.copyWith(color: tokens.textMuted),
            ),
          ],
        ),
      );
    }
    return DesktopSurface(
      elevation: DesktopElevation.l3,
      radius: DesktopRadius.xl,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          SizedBox(
            height: 40,
            child: Row(
              children: [
                DesktopIcon(
                  DesktopGlyph.listChecks,
                  size: 14,
                  color: tokens.textMuted,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      spacing: 6,
                      children: [
                        for (final activity in activities)
                          DesktopButton(
                            height: 28,
                            selected: activity == focus,
                            onPressed: () => setState(() {
                              selectedId = activity.botId;
                              expanded = true;
                            }),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              spacing: 6,
                              children: [
                                member(activity, 16),
                                Text(
                                  '${activity.plan!.completedCount}/${activity.plan!.totalCount}',
                                  style: DesktopType.caption.copyWith(
                                    fontSize: 11,
                                    color: tokens.textMuted,
                                    fontFeatures: DesktopType.figures,
                                  ),
                                ),
                                DesktopIcon(
                                  DesktopGlyph.circleFilled,
                                  size: 6,
                                  color: activity.plan!.isCompleted
                                      ? tokens
                                            .semantic(DesktopTone.success)
                                            .base
                                      : tokens.primary,
                                ),
                              ],
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
                DesktopButton(
                  height: 28,
                  onPressed: toggle,
                  child: DesktopIcon(
                    expanded
                        ? DesktopGlyph.chevronUp
                        : DesktopGlyph.chevronDown,
                    size: 14,
                  ),
                ),
              ],
            ),
          ),
          if (expanded) ...[
            Divider(height: 1, color: tokens.drawerHairline),
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: DesktopPlanChecklist(
                plan: focus.plan!,
                member: member(focus, 16),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
