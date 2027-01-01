part of 'botgroup_feed.dart';

class _MentionAvatar extends StatelessWidget {
  const _MentionAvatar({required this.name, required this.child, this.onTap});
  final String name;
  final Widget child;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => onTap == null
      ? child
      : Tooltip(
          message: '@ $name',
          child: InkWell(onTap: onTap, child: child),
        );
}

class GroupStreamingRow extends StatelessWidget {
  const GroupStreamingRow({
    super.key,
    required this.stream,
    required this.group,
    required this.endpoint,
    this.onMention,
  });
  final GroupStreamText stream;
  final BotGroupModel group;
  final AuthConfig endpoint;
  final ValueChanged<BotGroupMemberModel>? onMention;
  @override
  Widget build(BuildContext context) {
    final member = group.members
        .where((m) => m.botId == stream.botId)
        .firstOrNull;
    final name = stream.name.isEmpty
        ? member?.displayName ?? stream.botId
        : stream.name;
    return Padding(
      padding: const EdgeInsets.only(top: 20),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _MentionAvatar(
            name: name,
            onTap: member == null || onMention == null
                ? null
                : () => onMention!(member),
            child: DesktopBotAvatar(
              seed: stream.botId,
              avatar: toDesktopAvatarConfig(member?.avatar, endpoint),
              imageHeaders: buildGatewayImageHeaders(endpoint),
              size: DesktopAvatarSize.md,
              preferStatic: true,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: DesktopMessageKit(
              sender: name,
              model: stream.model,
              badges: [
                if (stream.lead) const DesktopBadge('负责人'),
                DesktopBadge(
                  stream.truncated ? '等待完整回复' : '生成中',
                  tone: DesktopTone.info,
                ),
              ],
              child: Text(stream.text, style: DesktopType.body),
            ),
          ),
        ],
      ),
    );
  }
}
