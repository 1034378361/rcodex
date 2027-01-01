/// 协作群消息与实时活动有界 LRU 缓存（最多 10 个群 × 每群 160 条消息）。
library;

import 'package:rcodex_protocol/models/botgroup.dart';

final class BotGroupFeedCacheEntry {
  const BotGroupFeedCacheEntry({
    required this.group,
    required this.messages,
    required this.liveActivities,
    required this.latestSeq,
    required this.hasMore,
  });

  final BotGroupModel group;
  final List<BotGroupMessageModel> messages;
  final List<BotGroupLiveActivityModel> liveActivities;
  final int latestSeq;
  final bool hasMore;

  BotGroupFeedCacheEntry copyWith({
    BotGroupModel? group,
    List<BotGroupMessageModel>? messages,
    List<BotGroupLiveActivityModel>? liveActivities,
    int? latestSeq,
    bool? hasMore,
  }) => BotGroupFeedCacheEntry(
    group: group ?? this.group,
    messages: messages ?? this.messages,
    liveActivities: liveActivities ?? this.liveActivities,
    latestSeq: latestSeq ?? this.latestSeq,
    hasMore: hasMore ?? this.hasMore,
  );
}

final class BotGroupFeedCache {
  static const maxGroups = 10;
  static const maxMessagesPerGroup = 160;

  final _entries = <String, BotGroupFeedCacheEntry>{};

  int get length => _entries.length;

  BotGroupFeedCacheEntry? get(String groupId) {
    final entry = _entries.remove(groupId);
    if (entry == null) return null;
    // 访问命中后提升至 LRU 队列尾部
    _entries[groupId] = entry;
    return entry;
  }

  /// 写入完整或分页拉取到的群时间线快照，并执行每群 160 条与总群数 10 个的有界淘汰。
  BotGroupFeedCacheEntry putTimeline(
    BotGroupTimelineResponse timeline, {
    bool mergeExisting = true,
  }) {
    final groupId = timeline.group.id;
    final existing = mergeExisting ? _entries.remove(groupId) : null;
    final merged = _mergeAndBoundMessages(
      existing?.messages ?? const [],
      timeline.messages,
    );
    final computedLatest = merged.isNotEmpty ? merged.last.seq : 0;
    final entry = BotGroupFeedCacheEntry(
      group: timeline.group,
      messages: merged,
      liveActivities: List.unmodifiable(timeline.liveActivities),
      latestSeq: timeline.latestSeq > computedLatest
          ? timeline.latestSeq
          : computedLatest,
      hasMore: timeline.hasMore,
    );
    _insertWithEviction(groupId, entry);
    return entry;
  }

  /// 增量合并单条或多条实时消息与最新活动快照。
  BotGroupFeedCacheEntry? mergeIncremental(
    String groupId, {
    BotGroupModel? group,
    List<BotGroupMessageModel> messages = const [],
    List<BotGroupLiveActivityModel>? liveActivities,
    int? latestSeq,
  }) {
    final existing = _entries.remove(groupId);
    if (existing == null) return null;
    final merged = messages.isEmpty
        ? existing.messages
        : _mergeAndBoundMessages(existing.messages, messages);
    var nextLatest = existing.latestSeq;
    if (latestSeq != null && latestSeq > nextLatest) {
      nextLatest = latestSeq;
    }
    if (merged.isNotEmpty && merged.last.seq > nextLatest) {
      nextLatest = merged.last.seq;
    }
    final next = existing.copyWith(
      group: group,
      messages: merged,
      liveActivities: liveActivities != null
          ? List.unmodifiable(liveActivities)
          : null,
      latestSeq: nextLatest,
    );
    _insertWithEviction(groupId, next);
    return next;
  }

  /// 游标对账：若推送序号与本地最新序号存在跳号空洞，触发整页重同步。
  bool hasSeqGap(String groupId, int incomingSeq) {
    final entry = _entries[groupId];
    if (entry == null || entry.latestSeq <= 0) return false;
    return incomingSeq > entry.latestSeq + 1;
  }

  void remove(String groupId) => _entries.remove(groupId);

  void clear() => _entries.clear();

  void _insertWithEviction(String groupId, BotGroupFeedCacheEntry entry) {
    _entries.remove(groupId);
    _entries[groupId] = entry;
    while (_entries.length > maxGroups) {
      _entries.remove(_entries.keys.first);
    }
  }

  static List<BotGroupMessageModel> _mergeAndBoundMessages(
    List<BotGroupMessageModel> existing,
    List<BotGroupMessageModel> incoming,
  ) {
    final bySeq = <int, BotGroupMessageModel>{
      for (final m in existing) m.seq: m,
    };
    for (final m in incoming) {
      bySeq[m.seq] = m;
    }
    final sorted = bySeq.values.toList()
      ..sort((a, b) => a.seq.compareTo(b.seq));
    if (sorted.length <= maxMessagesPerGroup) {
      return List.unmodifiable(sorted);
    }
    return List.unmodifiable(
      sorted.sublist(sorted.length - maxMessagesPerGroup),
    );
  }
}
