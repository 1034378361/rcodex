part of 'desktop_taskbots_view.dart';

final class _BotListTile extends StatelessWidget {
  const _BotListTile({
    required this.bot,
    required this.selected,
    required this.endpoint,
    required this.headers,
    required this.onTap,
  });

  final TaskBotModel bot;
  final bool selected;
  final AuthConfig endpoint;
  final Map<String, String>? headers;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final statusColor = bot.isRunning
        ? tokens.semantic(DesktopTone.info).foreground
        : bot.needsAttention
        ? tokens.semantic(DesktopTone.warning).foreground
        : bot.enabled
        ? tokens.semantic(DesktopTone.success).foreground
        : tokens.textMuted;
    final rowContent = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
      child: Row(
        children: [
          Stack(
            clipBehavior: Clip.none,
            children: [
              DesktopBotAvatar(
                seed: bot.id,
                avatar: toDesktopAvatarConfig(bot.avatar, endpoint),
                size: DesktopAvatarSize.md,
                imageHeaders: headers,
              ),
              Positioned(
                right: -2,
                bottom: -2,
                child: Container(
                  width: 9,
                  height: 9,
                  decoration: BoxDecoration(
                    color: statusColor,
                    shape: BoxShape.circle,
                    border: Border.all(
                      color: selected ? tokens.surfaceL2 : tokens.surfaceL1Rail,
                      width: 1.5,
                    ),
                  ),
                ),
              ),
            ],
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
                        bot.name,
                        style: DesktopType.ui.copyWith(
                          fontWeight: selected
                              ? FontWeight.w600
                              : FontWeight.w500,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    if (desktopBotPending(bot) > 0)
                      DesktopBadge(
                        '${desktopBotPending(bot)}',
                        tone: DesktopTone.warning,
                      ),
                  ],
                ),
                if (bot.description.trim().isNotEmpty)
                  Text(
                    bot.description.trim(),
                    style: DesktopType.micro.copyWith(color: tokens.textMuted),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
              ],
            ),
          ),
        ],
      ),
    );
    return DesktopDirectoryRow(selected:selected,onTap:onTap,child:rowContent);
  }
}
