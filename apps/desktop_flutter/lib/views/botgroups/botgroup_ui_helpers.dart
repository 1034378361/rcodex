/// 协作群 UI 共享格式化与协议适配辅助方法。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_avatar_resolver.dart';
export '../desktop_avatar_resolver.dart';

extension BotGroupActivityState on BotGroupLiveActivityModel {
  bool get hasPendingQuestion =>
      pendingInput != null &&
      (pendingInput!.isPending || pendingInput!.status.isEmpty);

  bool get waitingForInput => status == 'waiting_input' || hasPendingQuestion;

  bool get needsAttention => status == 'waiting_approval' || waitingForInput;
}

/// 统一 28×28 图标按钮，对齐 Console 顶栏/侧栏图标钮密度。
final class BotGroupIconBtn extends StatelessWidget {
  const BotGroupIconBtn({
    super.key,
    required this.glyph,
    required this.tooltip,
    required this.onPressed,
    this.size = 16,
    this.color,
  });

  final DesktopGlyph glyph;
  final String tooltip;
  final VoidCallback? onPressed;
  final double size;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return DesktopButton(
      tooltip: tooltip,
      kind: DesktopButtonKind.ghost,
      height: 28,
      padding: const EdgeInsets.symmetric(horizontal: 6),
      onPressed: onPressed,
      child: DesktopIcon(
        glyph,
        size: size,
        color: color ?? tokens.textSecondary,
      ),
    );
  }
}

const botGroupRoleLabels = <String, String>{
  'lead': '负责人',
  'dev': '研发',
  'specialist': '专家',
  'ops': '运维',
  'reviewer': '评审',
};

String formatBotGroupRole(String? role) {
  if (role == null || role.trim().isEmpty) return '成员';
  return botGroupRoleLabels[role.trim()] ?? role.trim();
}

/// 将正交 `isLead` / `canWriteFiles` 模型映射为兼容角色文案键。
String botGroupMemberRoleKey({
  required bool isLead,
  bool canWriteFiles = false,
}) => isLead ? 'lead' : (canWriteFiles ? 'dev' : 'specialist');

/// 将正交 `isLead` / `canWriteFiles` 模型映射为中文徽标文案。
String formatBotGroupMemberRole({
  required bool isLead,
  bool canWriteFiles = false,
}) => isLead ? '负责人' : (canWriteFiles ? '可写' : '只读');

/// 统一委托给全仓唯一的 `buildDesktopAvatarHeaders`（AV-02）。
Map<String, String>? buildGatewayImageHeaders(AuthConfig endpoint) =>
    buildDesktopAvatarHeaders(endpoint);

List<DesktopMentionTarget> buildDesktopMentionTargets(
  List<BotGroupMemberModel> members,
  AuthConfig endpoint,
) => [
  for (final member in members)
    DesktopMentionTarget(
      botId: member.botId,
      name: member.displayName,
      handle: member.handle,
      avatar: toDesktopAvatarConfig(member.avatar, endpoint),
    ),
];

String formatGroupListTime(String? iso) {
  if (iso == null || iso.trim().isEmpty) return '';
  final dt = DateTime.tryParse(iso)?.toLocal();
  if (dt == null) return '';
  final now = DateTime.now();
  if (dt.year == now.year && dt.month == now.month && dt.day == now.day) {
    final hh = dt.hour.toString().padLeft(2, '0');
    final mm = dt.minute.toString().padLeft(2, '0');
    return '$hh:$mm';
  }
  final m = dt.month.toString().padLeft(2, '0');
  final d = dt.day.toString().padLeft(2, '0');
  return '$m/$d';
}

String formatMessageClockTime(DateTime? dt) {
  if (dt == null) return '';
  final local = dt.toLocal();
  final hh = local.hour.toString().padLeft(2, '0');
  final mm = local.minute.toString().padLeft(2, '0');
  return '$hh:$mm';
}

String formatCompactTokens(int tokens) {
  if (tokens >= 1000000) {
    return '${(tokens / 1000000).toStringAsFixed(1)}M';
  }
  if (tokens >= 1000) {
    return '${(tokens / 1000).toStringAsFixed(1)}K';
  }
  return '$tokens';
}

String formatCompactSeconds(int seconds) {
  if (seconds < 60) return '${seconds < 1 ? 1 : seconds}s';
  final min = seconds ~/ 60;
  final rem = seconds % 60;
  return rem > 0 ? '${min}m ${rem}s' : '${min}m';
}
