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
// 空串不可能是有效标签，避免与用户自定义的 __ungrouped__ 同名。
Map<String, List<TaskBotModel>> tagBuckets(
  List<TaskBotModel> bots,
  List<String> pool, {
  String? filter,
  String query = '',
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
  final keys =
      pool.map((s) => s.toLowerCase()).where(buckets.containsKey).toList()
        ..sort((a, b) {
          final order = buckets[b]!.length.compareTo(buckets[a]!.length);
          return order == 0 ? a.compareTo(b) : order;
        });
  return {
    for (final key in [pinnedBucket, ...keys, ''])
      if (buckets.containsKey(key)) key: buckets[key]!,
  };
}
