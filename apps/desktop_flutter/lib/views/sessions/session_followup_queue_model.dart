/// 会话追问队列纯状态机（对齐 Console `session-followup-queue.ts` 与 Wave 2 技术契约）。
/// - 严格按 `sessionId` 隔离，切会话绝不串队列；
/// - `consumeFollowUpQueueIfNew` 通过游标/指纹防历史快照回滚，避免已取消或已立即发送条目复活；
/// - `inFlightQueueIds` 同步防重入锁防止连点双发/双取消；
/// - 上限 `kMaxSessionFollowUpQueueItems = 10`；严禁客户端造假重排（修改走「取消并回填草稿」）。
library;

import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:rcodex_protocol/models/session_followup_queue.dart';

const int kMaxSessionFollowUpQueueItems = 10;

/// 生成客户端唯一追问消息 ID（供 `steerSessionWithReceipt` 幂等去重）。
String generateClientUserMessageId() {
  final random = Random.secure();
  final buf = StringBuffer('cli-');
  for (var i = 0; i < 16; i++) {
    buf.write(random.nextInt(16).toRadixString(16));
  }
  return buf.toString();
}

/// 生成队列快照消费指纹（结合事件游标/时间戳与内容摘要，防止重放旧快照回滚最新态）。
String buildFollowUpQueueFingerprint(
  SessionFollowUpQueueSnapshot snapshot, {
  String? eventCursor,
}) {
  final itemSig = snapshot.items
      .map((item) => '${item.queueId}:${item.clientUserMessageId ?? ''}:${item.position ?? ''}')
      .join(',');
  return '${eventCursor ?? ''}|${snapshot.reason ?? ''}|$itemSig';
}

/// 游标去重消费门禁：仅当 `snapshot` 与上次已消费游标/指纹不同时返回 `snapshot`，否则返回 `null`。
/// 当传入递增整型 `eventSeq` 时，凡 `eventSeq <= lastConsumedSeqBySession[sessionId]` 一律丢弃。
SessionFollowUpQueueSnapshot? consumeFollowUpQueueIfNew({
  required Map<String, int> lastConsumedSeqBySession,
  required Map<String, String> lastConsumedFingerprintBySession,
  required SessionFollowUpQueueSnapshot snapshot,
  int? eventSeq,
  String? eventCursor,
}) {
  final sid = snapshot.sessionId.trim();
  if (sid.isEmpty) return null;

  if (eventSeq != null && eventSeq > 0) {
    final prevSeq = lastConsumedSeqBySession[sid];
    if (prevSeq != null && eventSeq <= prevSeq) {
      return null;
    }
    lastConsumedSeqBySession[sid] = eventSeq;
  }

  final fingerprint = buildFollowUpQueueFingerprint(
    snapshot,
    eventCursor: eventCursor,
  );
  if (eventSeq == null &&
      lastConsumedFingerprintBySession[sid] == fingerprint) {
    return null;
  }
  lastConsumedFingerprintBySession[sid] = fingerprint;
  return snapshot;
}

/// 在现有列表末尾追加一条乐观入队摘要（按 `queueId` / `clientUserMessageId` 去重，硬限 10 条）。
List<QueuedInputSummary> appendOptimisticQueuedInput(
  List<QueuedInputSummary> current,
  QueuedInputSummary incoming, {
  int maxItems = kMaxSessionFollowUpQueueItems,
}) {
  if (incoming.queueId.trim().isEmpty) return current;
  final filtered = current.where((item) {
    if (item.queueId == incoming.queueId) return false;
    final incomingClientId = incoming.clientUserMessageId;
    if (incomingClientId != null &&
        incomingClientId.isNotEmpty &&
        item.clientUserMessageId == incomingClientId) {
      return false;
    }
    return true;
  }).toList();
  filtered.add(incoming);
  if (filtered.length > maxItems) {
    return List<QueuedInputSummary>.unmodifiable(
      filtered.sublist(filtered.length - maxItems),
    );
  }
  return List<QueuedInputSummary>.unmodifiable(filtered);
}

/// 单个会话的追问队列运行时状态（不可变快照）。
@immutable
final class SessionFollowUpQueueState {
  const SessionFollowUpQueueState({
    this.items = const [],
    this.reason,
    this.inFlightQueueIds = const {},
  });

  final List<QueuedInputSummary> items;
  final String? reason;
  final Set<String> inFlightQueueIds;

  bool get isEmpty => items.isEmpty;
  bool get isPausedOnError => reason == 'paused_on_error' && items.isNotEmpty;
  bool get isBusy => inFlightQueueIds.isNotEmpty;

  SessionFollowUpQueueState copyWith({
    List<QueuedInputSummary>? items,
    String? reason,
    bool clearReason = false,
    Set<String>? inFlightQueueIds,
  }) => SessionFollowUpQueueState(
    items: items ?? this.items,
    reason: clearReason ? null : (reason ?? this.reason),
    inFlightQueueIds: inFlightQueueIds ?? this.inFlightQueueIds,
  );
}

/// 会话级追问队列控制器（内部以 `sessionId` Map 严格隔离）。
final class SessionFollowUpQueueController extends ChangeNotifier {
  final Map<String, SessionFollowUpQueueState> _states = {};
  final Map<String, int> _lastSeq = {};
  final Map<String, String> _lastFingerprint = {};

  SessionFollowUpQueueState stateFor(String sessionId) =>
      _states[sessionId] ?? const SessionFollowUpQueueState();

  /// 应用来自事件流的 `session-followup-queue` 快照（经游标防回滚门禁）。
  bool applySnapshot(
    SessionFollowUpQueueSnapshot snapshot, {
    int? eventSeq,
    String? eventCursor,
  }) {
    final accepted = consumeFollowUpQueueIfNew(
      lastConsumedSeqBySession: _lastSeq,
      lastConsumedFingerprintBySession: _lastFingerprint,
      snapshot: snapshot,
      eventSeq: eventSeq,
      eventCursor: eventCursor,
    );
    if (accepted == null) return false;

    final prev = stateFor(accepted.sessionId);
    final capped = accepted.items.length > kMaxSessionFollowUpQueueItems
        ? List<QueuedInputSummary>.unmodifiable(
            accepted.items.sublist(0, kMaxSessionFollowUpQueueItems),
          )
        : accepted.items;
    _states[accepted.sessionId] = prev.copyWith(
      items: capped,
      reason: accepted.reason,
      clearReason: accepted.reason == null,
    );
    notifyListeners();
    return true;
  }

  /// 直接以权威接口回执替换指定会话队列（不回退游标）。
  void replaceFromReceipt(
    String sessionId,
    List<QueuedInputSummary> items, {
    String? reason,
    bool clearReason = false,
  }) {
    final prev = stateFor(sessionId);
    final capped = items.length > kMaxSessionFollowUpQueueItems
        ? List<QueuedInputSummary>.unmodifiable(
            items.sublist(0, kMaxSessionFollowUpQueueItems),
          )
        : List<QueuedInputSummary>.unmodifiable(items);
    _states[sessionId] = prev.copyWith(
      items: capped,
      reason: reason,
      clearReason: clearReason || capped.isEmpty,
    );
    final sid = sessionId.trim();
    if (sid.isNotEmpty) {
      _lastFingerprint[sid] = buildFollowUpQueueFingerprint(
        SessionFollowUpQueueSnapshot(
          sessionId: sid,
          items: capped,
          reason: clearReason || capped.isEmpty ? null : (reason ?? prev.reason),
        ),
      );
    }
    notifyListeners();
  }

  /// 乐观追加一条排队追问（如 `steerSessionWithReceipt` 返回 `queuedInput`）。
  void appendOptimistic(String sessionId, QueuedInputSummary item) {
    final prev = stateFor(sessionId);
    final nextItems = appendOptimisticQueuedInput(prev.items, item);
    _states[sessionId] = prev.copyWith(items: nextItems);
    notifyListeners();
  }

  /// 尝试获取指定会话某队列项的并发操作锁（返回 false 表示已在途）。
  bool tryLock(String sessionId, String queueId) {
    final prev = stateFor(sessionId);
    if (prev.inFlightQueueIds.contains(queueId)) return false;
    _states[sessionId] = prev.copyWith(
      inFlightQueueIds: Set<String>.unmodifiable({
        ...prev.inFlightQueueIds,
        queueId,
      }),
    );
    notifyListeners();
    return true;
  }

  /// 释放指定队列项并发操作锁。
  void releaseLock(String sessionId, String queueId) {
    final prev = stateFor(sessionId);
    if (!prev.inFlightQueueIds.contains(queueId)) return;
    final next = {...prev.inFlightQueueIds}..remove(queueId);
    _states[sessionId] = prev.copyWith(
      inFlightQueueIds: Set<String>.unmodifiable(next),
    );
    notifyListeners();
  }

  /// 清理单个会话缓存状态（如会话被删除）。
  void clearSession(String sessionId) {
    final removed = _states.remove(sessionId) != null;
    _lastSeq.remove(sessionId);
    _lastFingerprint.remove(sessionId);
    if (removed) notifyListeners();
  }
}
