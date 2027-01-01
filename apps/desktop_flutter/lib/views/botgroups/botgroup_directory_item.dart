part of 'botgroup_sidebar.dart';

class _BotGroupRailItem extends StatelessWidget {
  const _BotGroupRailItem({
    required this.group,
    required this.selected,
    required this.collapsed,
    required this.endpoint,
    required this.imageHeaders,
    required this.onTap,
  });

  final BotGroupModel group;
  final bool selected;
  final bool collapsed;
  final AuthConfig endpoint;
  final Map<String, String>? imageHeaders;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final stats = group.stats;
    final waitingCount =
        stats.pendingApprovalCount +
        stats.pendingInputCount +
        (stats.pendingAsk ? 1 : 0);
    final isRunning = stats.activeWorkerCount > 0;
    final avatarMembers = [
      for (final m in group.members.take(4))
        DesktopGroupAvatarMember(
          botId: m.botId,
          avatar: toDesktopAvatarConfig(m.avatar, endpoint),
        ),
    ];

    final (statusLabel, statusTone) = _resolvePriorityBadge(group);
    final subtitle = _resolveSubtitle(group);
    final timeLabel = formatGroupListTime(
      stats.lastMessageAt ?? group.updatedAt ?? group.createdAt,
    );

    if (collapsed) {
      final avatarWidget = SizedBox(
        width: 44,
        height: 44,
        child: Center(
          child: DesktopBotGroupAvatarStack(
            members: avatarMembers,
            busy: isRunning,
            waitingCount: waitingCount,
            frameless: true,
            dotRingColor: selected ? tokens.surfaceL2 : tokens.surfaceL1Rail,
            imageHeaders: imageHeaders,
          ),
        ),
      );
      return Tooltip(
        message:
            '${group.name}${timeLabel.isEmpty ? '' : ' · $timeLabel'}\n$subtitle',
        child: DesktopDirectoryRow(
          selected: selected,
          onTap: onTap,
          child: SizedBox.square(
            dimension: 48,
            child: Center(child: avatarWidget),
          ),
        ),
      );
    }

    final subtitleColor = waitingCount > 0
        ? tokens.semantic(DesktopTone.warning).foreground
        : isRunning
        ? tokens.semantic(DesktopTone.info).foreground
        : tokens.textMuted;

    final rowContent = Padding(
      padding: const EdgeInsets.fromLTRB(10, 9, 10, 9),
      child: Row(
        children: [
          DesktopBotGroupAvatarStack(
            members: avatarMembers,
            busy: isRunning,
            waitingCount: waitingCount,
            dotRingColor: selected ? tokens.surfaceL2 : tokens.surfaceL1Rail,
            imageHeaders: imageHeaders,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        group.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.body.copyWith(
                          fontSize: 13.5,
                          fontWeight: selected
                              ? FontWeight.w600
                              : FontWeight.w500,
                          color: tokens.textPrimary,
                        ),
                      ),
                    ),
                    if (statusLabel != null) ...[
                      const SizedBox(width: 4),
                      DesktopBadge(statusLabel, tone: statusTone),
                    ],
                    if ((group.scheduleSummary?.activeCount ?? 0) > 0) ...[
                      const SizedBox(width: 4),
                      DesktopIcon(
                        DesktopGlyph.clock,
                        size: 11,
                        color: tokens.textMuted,
                      ),
                    ],
                    if (timeLabel.isNotEmpty) ...[
                      const SizedBox(width: 4),
                      Text(
                        timeLabel,
                        style: DesktopType.code.copyWith(
                          fontSize: 11,
                          fontFeatures: DesktopType.figures,
                          color: tokens.textMuted,
                        ),
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 3),
                Text(
                  subtitle,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.caption.copyWith(
                    fontSize: 12,
                    fontWeight: (waitingCount > 0 || isRunning)
                        ? FontWeight.w500
                        : FontWeight.w400,
                    color: subtitleColor,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );

    return DesktopDirectoryRow(
      selected: selected,
      onTap: onTap,
      child: rowContent,
    );
  }

  static (String?, DesktopTone) _resolvePriorityBadge(BotGroupModel group) {
    final stats = group.stats;
    if (stats.pendingAsk) return ('待拍板', DesktopTone.warning);
    if (stats.pendingApprovalCount > 0) return ('待审批', DesktopTone.warning);
    if (stats.pendingInputCount > 0) return ('待回答', DesktopTone.warning);
    if (stats.activeWorkerCount > 0) return ('协作中', DesktopTone.info);
    if (!group.enabled) return ('已停用', DesktopTone.neutral);
    return (null, DesktopTone.neutral);
  }

  static String _resolveSubtitle(BotGroupModel group) {
    final stats = group.stats;
    if (stats.pendingAsk &&
        (stats.pendingAskQuestion?.trim().isNotEmpty ?? false)) {
      return stats.pendingAskQuestion!.trim();
    }
    if (stats.pendingApprovalCount > 0) {
      return '${stats.pendingApprovalCount} 项敏感操作待你审批';
    }
    if (stats.pendingInputCount > 0) {
      final summary = stats.activeWorkerSummary?.trim() ?? '';
      return summary.startsWith('等待你回答')
          ? summary
          : '${stats.pendingInputCount} 项提问待你回答';
    }
    if (stats.activeWorkerCount > 0 &&
        (stats.activeWorkerSummary?.trim().isNotEmpty ?? false)) {
      return stats.activeWorkerSummary!.trim();
    }
    if (stats.lastMessagePreview?.trim().isNotEmpty ?? false) {
      final sender = stats.lastMessageSenderName?.trim() ?? '';
      final preview = stats.lastMessagePreview!.trim();
      return sender.isNotEmpty ? '$sender：$preview' : preview;
    }
    return group.description.isNotEmpty
        ? group.description
        : '${group.members.length} 位成员';
  }
}
