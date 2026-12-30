import '../../../models/taskbot.dart';

String? taskBotTagError(List<String> tags, String input) {
  final value = sanitizeTaskBotTag(input);
  if (value.isEmpty) return '请输入标签';
  if (value.runes.length > 16) return '标签不能超过 16 个字';
  if (tags.any((t) => t.toLowerCase() == value.toLowerCase())) return '标签已存在';
  if (tags.length >= 5) return '最多添加 5 个标签';
  return null;
}

List<String> taskBotTagPool(List<TaskBotModel> bots) {
  final labels = <String, String>{};
  final counts = <String, int>{};
  for (final bot in bots) {
    for (final tag in bot.tags) {
      final key = tag.toLowerCase();
      labels[key] ??= tag;
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  final keys = labels.keys.toList()
    ..sort((a, b) {
      final order = counts[b]!.compareTo(counts[a]!);
      return order == 0 ? a.compareTo(b) : order;
    });
  return [for (final key in keys) labels[key]!];
}

// 标签会过滤控制字符，保留独立折叠键，避免与用户的“置顶”标签冲突。
const pinnedBucket = '\u0000pinned';
bool taskBotWaiting(TaskBotModel bot) =>
    bot.stats.pendingInputCount > 0 ||
    bot.pendingApprovalCount > 0 ||
    bot.stats.awaitingConfirmation > 0;

bool taskBotRunning(TaskBotModel bot) =>
    bot.runningChatCount > 0 ||
    bot.stats.activeTasks > 0 ||
    bot.stats.runningScheduleCount > 0 ||
    (bot.scheduleSummary?.runningCount ?? 0) > 0 ||
    (bot.heartbeatState?.running ?? false);

// 空串不可能是有效标签，避免与用户自定义的 __ungrouped__ 同名。
Map<String, List<TaskBotModel>> tagBuckets(
  List<TaskBotModel> bots,
  List<String> pool, {
  String? filter,
  String query = '',
  bool grouped = true,
}) {
  final buckets = <String, List<TaskBotModel>>{};
  final q = query.trim().toLowerCase();
  for (final bot in bots) {
    final tags = bot.tags.map((t) => t.toLowerCase());
    if (filter != null &&
        (filter.isEmpty ? tags.isNotEmpty : !tags.contains(filter))) {
      continue;
    }
    if (q.isNotEmpty &&
        ![
          bot.name,
          bot.description,
          bot.id,
          bot.model,
          bot.workspacePath,
          bot.activeSummary,
          bot.lastMessagePreview,
          ...tags,
        ].any((s) => s?.toLowerCase().contains(q) ?? false)) {
      continue;
    }
    (buckets[bot.isPinned ? pinnedBucket : tags.firstOrNull ?? ''] ??= []).add(
      bot,
    );
  }
  if (!grouped) return buckets;
  final order = {
    for (final (index, tag) in pool.indexed) tag.toLowerCase(): index,
  };
  final ranked = <({String key, int status, int latest})>[];
  for (final entry in buckets.entries) {
    if (entry.key == pinnedBucket) continue;
    var status = 0, latest = 0;
    for (final bot in entry.value) {
      // 待办和运行分别只看有无，不让大组靠人数抢占优先级。
      if (taskBotWaiting(bot)) status |= 2;
      if (taskBotRunning(bot)) status |= 1;
      final activity = taskBotActivityMs(bot);
      if (activity > latest) latest = activity;
    }
    ranked.add((key: entry.key, status: status, latest: latest));
  }
  ranked.sort((a, b) {
    if (a.status != b.status) return b.status.compareTo(a.status);
    if (a.latest != b.latest) return b.latest.compareTo(a.latest);
    if (a.key.isEmpty != b.key.isEmpty) return a.key.isEmpty ? 1 : -1;
    final byPool = (order[a.key] ?? pool.length).compareTo(
      order[b.key] ?? pool.length,
    );
    if (byPool != 0) return byPool;
    final count = buckets[b.key]!.length.compareTo(buckets[a.key]!.length);
    return count != 0 ? count : a.key.compareTo(b.key);
  });
  return {
    if (buckets.containsKey(pinnedBucket)) pinnedBucket: buckets[pinnedBucket]!,
    for (final row in ranked) row.key: buckets[row.key]!,
  };
}
