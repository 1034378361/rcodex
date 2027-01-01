/// 智能体跨群调度纯逻辑与防重入/幂等键工具（对齐 Console `taskbot-group-dispatch.ts`）。
library;

import 'dart:math';

import 'package:rcodex_protocol/models/taskbot.dart';

/// 生成跨群调度幂等键（`dsp_<16-hex>`）。
/// 原地重试时必须复用同一个键；仅在用户修改目标群、正文、@成员或附件时重置。
String generateDispatchIdempotencyKey() {
  final rand = Random.secure();
  final buf = StringBuffer('dsp_');
  for (var i = 0; i < 16; i++) {
    buf.write(rand.nextInt(16).toRadixString(16));
  }
  return buf.toString();
}

/// 跨群调度同步防重入锁（按 proposalId / messageId 隔离，防连点双发或并发取消）。
final class DispatchLockGuard {
  final Set<String> _inFlight = {};

  bool isLocked(String key) => _inFlight.contains(key);

  bool tryAcquire(String key) => _inFlight.add(key);

  void release(String key) => _inFlight.remove(key);
}

/// 仅展示成员真实昵称，缺失时回退句柄。
String resolveDispatchMemberLabel(
  BotGroupDispatchTargetSummary group,
  String handle,
) {
  final clean = handle.trim();
  if (clean.isEmpty) return '';
  if (clean == 'all') return '全体成员';
  final name = group.members[clean]?.trim();
  return (name != null && name.isNotEmpty) ? name : clean;
}

/// 错误码/异常文案人话映射。
String formatDispatchError(Object error) {
  final raw = error.toString();
  final lower = raw.toLowerCase();
  if (lower.contains('timeout') || lower.contains('timed out')) {
    return '加载协作群超时，请检查网络后重试';
  }
  if (lower.contains('404') || lower.contains('not found')) {
    return '目标协作群已不可用，请重新选择';
  }
  if (lower.contains('409') || lower.contains('conflict')) {
    return '该转发提议已被其他端处理，请刷新状态';
  }
  if (lower.contains('403') || lower.contains('forbidden')) {
    return '当前智能体未被授权向该协作群转发';
  }
  return raw.replaceFirst(RegExp(r'^Exception:\s*'), '');
}
