/// 群消息委派目标解析与回复/实时活动归属算法（1:1 对齐 Console `botgroup-delegation.ts`）。
library;

import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/models/taskbot.dart';

final _leadingAtRe = RegExp(r'^@+');

/// 按 handle、昵称或 botId 统一反查群成员。
BotGroupMemberModel? resolveGroupMemberByToken(
  String token,
  Iterable<BotGroupMemberModel> members,
) {
  final key = token.trim().replaceFirst(_leadingAtRe, '').toLowerCase();
  if (key.isEmpty) return null;
  for (final member in members) {
    if (member.handle.trim().toLowerCase() == key ||
        member.name.trim().toLowerCase() == key ||
        member.botId.trim().toLowerCase() == key) {
      return member;
    }
  }
  return null;
}

bool _matchesTargetIdentity({
  String? candidateBotId,
  String? candidateToken,
  String? targetBotId,
  String? normalizedTargetName,
  List<BotGroupMemberModel>? members,
}) {
  final botIdStr = candidateBotId?.trim() ?? '';
  if (targetBotId != null &&
      targetBotId.isNotEmpty &&
      botIdStr.isNotEmpty &&
      botIdStr == targetBotId) {
    return true;
  }

  final tokenStr = candidateToken?.trim() ?? '';
  if (tokenStr.isNotEmpty && members != null && members.isNotEmpty) {
    final resolved = resolveGroupMemberByToken(tokenStr, members);
    if (resolved != null) {
      if (targetBotId != null && resolved.botId == targetBotId) return true;
      if (normalizedTargetName != null &&
          resolved.name.trim().toLowerCase() == normalizedTargetName) {
        return true;
      }
    }
  }

  final normalizedToken = tokenStr
      .replaceFirst(_leadingAtRe, '')
      .trim()
      .toLowerCase();
  if (normalizedToken.isEmpty) return false;
  if (targetBotId != null &&
      normalizedToken == targetBotId.trim().toLowerCase()) {
    return true;
  }
  if (normalizedTargetName != null && normalizedToken == normalizedTargetName) {
    return true;
  }
  return false;
}

final class BotGroupDelegationTarget {
  const BotGroupDelegationTarget({
    this.botId,
    required this.name,
    this.role,
    this.focus = '',
    this.avatar,
    this.task = '',
  });

  final String? botId;
  final String name;
  final String? role;
  final String focus;
  final TaskBotAvatarConfig? avatar;
  final String task;
}

/// 从单条群消息提取委派目标（最多 3 条）：
/// - Bot 消息读取 `handoffs`；
/// - 用户消息读取 `claims` 或显式 `mentions`，并排除已走中途追加 `steeredBotIds` 或排队 `busyDeferredBotIds` 的成员。
List<BotGroupDelegationTarget> extractDelegationTargets(
  BotGroupMessageModel msg,
  List<BotGroupMemberModel> members,
) {
  if (msg.kind != 'chat') return const [];
  final memberById = {for (final m in members) m.botId: m};

  if (msg.senderType == 'user') {
    final handledByStatusBadgeIds = <String>{
      ...msg.steeredBotIds,
      ...msg.busyDeferredBotIds,
    };

    if (msg.claims.isNotEmpty) {
      final targets = <BotGroupDelegationTarget>[];
      for (final claim in msg.claims.take(3)) {
        if (handledByStatusBadgeIds.contains(claim.botId)) continue;
        final token = claim.handle.trim().isNotEmpty
            ? claim.handle
            : (claim.name.trim().isNotEmpty ? claim.name : claim.botId);
        final member =
            memberById[claim.botId] ??
            resolveGroupMemberByToken(token, members);
        targets.add(
          BotGroupDelegationTarget(
            botId: member?.botId ?? claim.botId,
            name: (member != null && member.displayName.isNotEmpty)
                ? member.displayName
                : (claim.name.trim().isNotEmpty ? claim.name : token),
            role: member == null
                ? null
                : (member.isLead ? 'lead' : (member.canWriteFiles ? 'dev' : 'specialist')),
            focus: member?.focus ?? '',
            avatar: member?.avatar,
            task: claim.note.trim(),
          ),
        );
      }
      return targets;
    }

    if (msg.mentions.isNotEmpty) {
      final seen = <String>{};
      final targets = <BotGroupDelegationTarget>[];
      for (final rawToken in msg.mentions) {
        final member = resolveGroupMemberByToken(rawToken, members);
        if (member == null ||
            !seen.add(member.botId) ||
            handledByStatusBadgeIds.contains(member.botId)) {
          continue;
        }
        targets.add(
          BotGroupDelegationTarget(
            botId: member.botId,
            name: member.displayName,
            role: member.isLead ? 'lead' : (member.canWriteFiles ? 'dev' : 'specialist'),
            focus: member.focus,
            avatar: member.avatar,
          ),
        );
        if (targets.length >= 3) break;
      }
      return targets;
    }

    return const [];
  }

  if (msg.handoffs.isEmpty) return const [];
  final targets = <BotGroupDelegationTarget>[];
  for (final handoff in msg.handoffs.take(3)) {
    final rawToken =
        (handoff.handle?.trim().isNotEmpty == true
                ? handoff.handle!
                : (handoff.name?.trim().isNotEmpty == true
                      ? handoff.name!
                      : (handoff.botId ?? '协作者')))
            .trim();
    final member =
        (handoff.botId != null ? memberById[handoff.botId!] : null) ??
        resolveGroupMemberByToken(rawToken, members);
    targets.add(
      BotGroupDelegationTarget(
        botId: member?.botId ?? handoff.botId,
        name: (member != null && member.displayName.isNotEmpty)
            ? member.displayName
            : rawToken,
        role: member == null
            ? null
            : (member.isLead
                  ? 'lead'
                  : (member.canWriteFiles ? 'dev' : 'specialist')),
        focus: member?.focus ?? '',
        avatar: member?.avatar,
        task: handoff.task.trim(),
      ),
    );
  }
  return targets;
}

/// 判断某条群聊消息是否实际为指定成员生成了独立派发卡片（排除 steered / busyDeferred）。
bool doesMessageDispatchTarget(
  BotGroupMessageModel msg,
  String? targetBotId,
  String? targetName, [
  List<BotGroupMemberModel>? members,
]) {
  if (msg.kind != 'chat') return false;
  final normalizedTargetName = targetName?.trim().toLowerCase();

  if (msg.senderType != 'user') {
    if (msg.handoffs.isEmpty) return false;
    for (final h in msg.handoffs.take(3)) {
      final token = (h.handle != null && h.handle!.trim().isNotEmpty)
          ? h.handle
          : h.name;
      if (_matchesTargetIdentity(
            candidateBotId: h.botId,
            candidateToken: token,
            targetBotId: targetBotId,
            normalizedTargetName: normalizedTargetName,
            members: members,
          ) ||
          (h.name != null &&
              _matchesTargetIdentity(
                candidateToken: h.name,
                targetBotId: targetBotId,
                normalizedTargetName: normalizedTargetName,
                members: members,
              ))) {
        return true;
      }
    }
    return false;
  }

  final handledByStatusBadgeIds = <String>{
    ...msg.steeredBotIds,
    ...msg.busyDeferredBotIds,
  };
  if (targetBotId != null && handledByStatusBadgeIds.contains(targetBotId)) {
    return false;
  }

  final claims = msg.claims.where((c) => c.botId.isNotEmpty).take(3).toList();
  if (claims.isNotEmpty) {
    for (final c in claims) {
      if (handledByStatusBadgeIds.contains(c.botId)) continue;
      final token = c.handle.trim().isNotEmpty ? c.handle : c.name;
      if (_matchesTargetIdentity(
            candidateBotId: c.botId,
            candidateToken: token,
            targetBotId: targetBotId,
            normalizedTargetName: normalizedTargetName,
            members: members,
          ) ||
          (c.name.isNotEmpty &&
              _matchesTargetIdentity(
                candidateToken: c.name,
                targetBotId: targetBotId,
                normalizedTargetName: normalizedTargetName,
                members: members,
              ))) {
        return true;
      }
    }
    return false;
  }

  if (msg.mentions.isEmpty) return false;
  if (members != null && members.isNotEmpty) {
    final seen = <String>{};
    var count = 0;
    for (final token in msg.mentions) {
      final member = resolveGroupMemberByToken(token, members);
      if (member == null ||
          !seen.add(member.botId) ||
          handledByStatusBadgeIds.contains(member.botId)) {
        continue;
      }
      count += 1;
      if ((targetBotId != null && member.botId == targetBotId) ||
          (normalizedTargetName != null &&
              member.name.trim().toLowerCase() == normalizedTargetName)) {
        return true;
      }
      if (count >= 3) break;
    }
    return false;
  }

  for (final token in msg.mentions.take(3)) {
    if (_matchesTargetIdentity(
      candidateToken: token,
      targetBotId: targetBotId,
      normalizedTargetName: normalizedTargetName,
    )) {
      return true;
    }
  }
  return false;
}

/// 判断某次派发之后是否已出现新的话题重置、强制打断或面向同一成员的新派发卡片。
bool isDispatchSuperseded(
  int? dispatchSeq,
  String? targetBotId,
  String? targetName,
  List<BotGroupMessageModel>? messages, [
  List<BotGroupMemberModel>? members,
]) {
  if (dispatchSeq == null || messages == null || messages.isEmpty) {
    return false;
  }
  for (final msg in messages) {
    if (msg.seq <= dispatchSeq) continue;
    if (msg.kind == 'stage_event' && msg.metaAction == 'reset_context') {
      return true;
    }
    if (msg.senderType == 'user' && msg.forcedInterrupt) return true;
    if (doesMessageDispatchTarget(msg, targetBotId, targetName, members)) {
      return true;
    }
  }
  return false;
}

enum DelegationTerminalStatus { failed, skipped, interrupted }

({BotGroupMessageModel message, DelegationTerminalStatus status})?
findDelegationTerminal(
  int? dispatchSeq,
  String? targetBotId,
  String? targetName,
  List<BotGroupMessageModel>? messages, [
  List<BotGroupMemberModel>? members,
]) {
  if (dispatchSeq == null || messages == null) return null;
  final normalizedName = targetName?.trim().toLowerCase();
  for (final message in messages) {
    if (message.seq <= dispatchSeq) continue;
    if (message.kind == 'stage_event' &&
        message.metaAction == 'reset_context') {
      break;
    }
    if (message.senderType == 'user' && message.forcedInterrupt) break;
    final status = switch (message.handoffTerminal) {
      'failed' => DelegationTerminalStatus.failed,
      'skipped' => DelegationTerminalStatus.skipped,
      'interrupted' => DelegationTerminalStatus.interrupted,
      _
          when message.interrupted &&
              message.senderType == 'bot' &&
              message.kind == 'chat' =>
        DelegationTerminalStatus.interrupted,
      _ => null,
    };
    final sources = message.sourceMessageSeqs;
    if (status == null ||
        (sources != null &&
            sources.isNotEmpty &&
            !sources.contains(dispatchSeq))) {
      continue;
    }
    if (_matchesTargetIdentity(
      candidateBotId: message.metaBotId ?? message.senderBotId,
      candidateToken: message.senderName,
      targetBotId: targetBotId,
      normalizedTargetName: normalizedName,
      members: members,
    )) {
      return (message: message, status: status);
    }
  }
  return null;
}

/// 在派发消息之后查找被委派成员的对应回复。
BotGroupMessageModel? findDelegationReply(
  int? dispatchSeq,
  String? targetBotId,
  String? targetName,
  List<BotGroupMessageModel>? messages, [
  List<BotGroupMemberModel>? members,
]) {
  if (dispatchSeq == null || messages == null || messages.isEmpty) {
    return null;
  }
  final normalizedTargetName = targetName?.trim().toLowerCase();
  var hitNewerDispatch = false;

  for (final msg in messages) {
    if (msg.seq <= dispatchSeq) continue;
    if (msg.kind == 'stage_event' && msg.metaAction == 'reset_context') break;
    if (msg.senderType == 'user' && msg.forcedInterrupt) break;

    if (msg.senderType == 'bot' &&
        msg.kind == 'chat' &&
        msg.content.trim().isNotEmpty) {
      final botMatch = targetBotId != null && msg.senderBotId == targetBotId;
      final nameMatch =
          normalizedTargetName != null &&
          msg.senderName.trim().toLowerCase() == normalizedTargetName;
      if (botMatch || nameMatch) {
        final sourceSeqs = msg.sourceMessageSeqs;
        if (sourceSeqs != null && sourceSeqs.isNotEmpty) {
          if (sourceSeqs.contains(dispatchSeq)) return msg;
          continue;
        }
        if (hitNewerDispatch) break;
        return msg;
      }
    }

    if (doesMessageDispatchTarget(msg, targetBotId, targetName, members)) {
      hitNewerDispatch = true;
    }
  }
  return null;
}

/// 将群实时活动严格绑定到触发它的那一张派发卡片。
BotGroupLiveActivityModel? findDelegationLiveActivity(
  int? dispatchSeq,
  String? targetBotId,
  String? targetName,
  BotGroupLiveActivityModel? liveAct,
  List<BotGroupMessageModel>? messages, [
  List<BotGroupMemberModel>? members,
]) {
  if (liveAct == null) return null;
  final sourceSeqs = liveAct.sourceMessageSeqs;
  if (sourceSeqs != null) {
    return (dispatchSeq != null && sourceSeqs.contains(dispatchSeq))
        ? liveAct
        : null;
  }
  if (isDispatchSuperseded(
    dispatchSeq,
    targetBotId,
    targetName,
    messages,
    members,
  )) {
    return null;
  }
  return liveAct;
}
