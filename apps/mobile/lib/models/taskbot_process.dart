import 'dart:async';
import 'dart:collection';

import 'package:flutter/foundation.dart';

typedef TaskBotProcessReader =
    Future<Map<String, dynamic>> Function(String turnId, int after);

/// 只保留 Gateway 投影的公开说明和步骤标题。
class TaskBotProcessItem {
  const TaskBotProcessItem(
    this.id,
    this.kind,
    this.text,
    this.status, {
    this.at,
    this.detail,
  });
  final String id;
  final String kind;
  final String text;
  final String status;
  final String? at;
  final String? detail;

  static final _whitespaceRe = RegExp(r'\s+');
  static final _redundantToolPrefixRe = RegExp(
    r'^tool\s+',
    caseSensitive: false,
  );

  /// 纯展示层单行标题清洗：压平换行与连续空白、剥离 tool 行冗余 `Tool ` 前缀、还原 `\"` 为 `"`（不污染原始 detail）。
  static String compactDisplayTitle(String kind, String raw) {
    var cleaned = raw.replaceAll(_whitespaceRe, ' ').trim();
    if (kind == 'tool') {
      cleaned = cleaned.replaceFirst(_redundantToolPrefixRe, '').trimLeft();
    }
    if (cleaned.contains(r'\"')) {
      cleaned = cleaned.replaceAll(r'\"', '"');
    }
    return cleaned;
  }

  /// 归档态总耗时：取所有步骤首尾有效 `at` 时间戳差值；无有效时间戳或差值 < 1s 返回 null。
  static Duration? computeArchivedDuration(
    Iterable<TaskBotProcessItem> items,
  ) {
    DateTime? earliest;
    DateTime? latest;
    for (final item in items) {
      final rawAt = item.at;
      if (rawAt == null || rawAt.trim().isEmpty) continue;
      final parsed = DateTime.tryParse(rawAt.trim());
      if (parsed == null) continue;
      if (earliest == null || parsed.isBefore(earliest)) {
        earliest = parsed;
      }
      if (latest == null || parsed.isAfter(latest)) {
        latest = parsed;
      }
    }
    if (earliest == null || latest == null) return null;
    final diff = latest.difference(earliest);
    return diff >= const Duration(seconds: 1) ? diff : null;
  }
}

class TaskBotProcess extends ChangeNotifier {
  TaskBotProcess(this.turnId, this._read);

  final String turnId;
  final TaskBotProcessReader _read;
  final _items = <String, TaskBotProcessItem>{};
  bool _busy = false;
  bool _again = false;
  bool _closed = false;
  bool _archived = false;
  int _cursor = 0;
  bool failed = false;
  List<TaskBotProcessItem> _rows = const [];

  /// 是否正在拉取过程分页（用于归档首载骨架与防重复触发）。
  bool get isLoading => _busy;

  List<TaskBotProcessItem> rows([String? answer]) {
    if (answer == null || answer.trim().isEmpty) return _rows;
    final last = _rows.lastIndexWhere((row) => row.kind == 'text');
    if (last < 0) return _rows;
    final item = _rows[last];
    if (item.status == 'commentary' || item.text.trim() != answer.trim()) {
      return _rows;
    }
    return [..._rows.take(last), ..._rows.skip(last + 1)];
  }

  Future<void> refreshLive() {
    _archived = false;
    return refresh();
  }

  void ensureArchive() {
    if (_archived) return;
    _archived = true;
    unawaited(refresh());
  }

  Future<void> refresh() async {
    if (_closed) return;
    if (_busy) {
      _again = true;
      return;
    }
    _busy = true;
    var notifiedThisPage = false;
    try {
      do {
        _again = false;
        notifiedThisPage = false;
        final page = await _read(turnId, _cursor);
        if (_closed) return;
        notifiedThisPage = _apply(page);
        _again = _again || page['hasMore'] == true;
      } while (_again && !_closed);
    } catch (_) {
      if (!_closed) {
        _busy = false;
        failed = true;
        notifiedThisPage = true;
        notifyListeners();
      }
    } finally {
      final wasBusy = _busy;
      _busy = false;
      // 若本次拉取以空结果结束且未触发增量通知，需主动通知离开首载骨架态。
      if (!_closed && wasBusy && !notifiedThisPage) {
        notifyListeners();
      }
    }
  }

  bool _apply(Map<String, dynamic> page) {
    final events = page['events'];
    if (page['turnId'] != turnId || events is! List) {
      throw const FormatException();
    }
    // 整页校验后再提交游标，断线重放不会把半页增量追加两次。
    final updates = <String, TaskBotProcessItem>{};
    final buffers = <String, StringBuffer>{};
    var seq = _cursor;
    for (final event in events.cast<Map<String, dynamic>>()) {
      final next = event['seq'] as int;
      if (next <= seq) continue;
      final id = event['itemId'] as String;
      if (next != seq + 1 || id.isEmpty) throw const FormatException();
      seq = next;
      final kind = event['kind'] as String;
      final rawAt = event['at'];
      final parsedAt = rawAt is String && rawAt.trim().isNotEmpty
          ? rawAt.trim()
          : null;
      final prev = updates[id] ?? _items[id];
      if (kind == 'text') {
        // 同页的增量一次拼接，避免逐字反复复制长正文。
        final buffer = buffers.putIfAbsent(
          id,
          () =>
              StringBuffer(_items[id]?.kind == 'text' ? _items[id]!.text : ''),
        );
        if (event['op'] != 'append') buffer.clear();
        buffer.write(event['text'] as String);
        updates[id] = TaskBotProcessItem(
          id,
          kind,
          '',
          event['phase'] as String? ?? 'unknown',
          at: parsedAt ?? prev?.at,
        );
      } else if (const {'command', 'tool', 'file'}.contains(kind)) {
        final rawDetail = event['detail'];
        final parsedDetail = rawDetail is String && rawDetail.trim().isNotEmpty
            ? rawDetail
            : null;
        updates[id] = TaskBotProcessItem(
          id,
          kind,
          event['title'] as String,
          event['status'] as String,
          at: parsedAt ?? prev?.at,
          detail: parsedDetail ?? prev?.detail,
        );
      }
    }
    if (seq != page['nextCursor'] ||
        (page['hasMore'] == true && seq == _cursor)) {
      throw const FormatException();
    }
    _cursor = seq;
    if (updates.isEmpty && !failed) return false;
    for (final item in updates.values) {
      _items[item.id] = item.kind == 'text'
          ? TaskBotProcessItem(
              item.id,
              item.kind,
              buffers[item.id]!.toString(),
              item.status,
              at: item.at,
            )
          : item;
    }
    _rows = _items.values.toList(growable: false);
    failed = false;
    notifyListeners();
    return true;
  }

  @override
  void dispose() {
    _closed = true;
    super.dispose();
  }
}

/// 仅在当前智能体页面内复用。历史列表按需挂载，最多三个分页读取并行。
class TaskBotProcessBook {
  TaskBotProcessBook(this._read);
  final TaskBotProcessReader _read;
  final _turns = <String, TaskBotProcess>{};
  final _waiting = Queue<Completer<void>>();
  int _running = 0;
  bool _closed = false;

  TaskBotProcess turn(String id) =>
      _turns.putIfAbsent(id, () => TaskBotProcess(id, _limited));
  Future<Map<String, dynamic>> _limited(String id, int after) async {
    if (_running >= 3) {
      final gate = Completer<void>();
      _waiting.add(gate);
      await gate.future;
    } else {
      _running++;
    }
    try {
      if (_closed) throw StateError('closed');
      return await _read(id, after);
    } finally {
      if (_waiting.isEmpty) {
        _running--;
      } else {
        _waiting.removeFirst().complete();
      }
    }
  }

  void retryFailed() {
    for (final turn in _turns.values) {
      if (turn.failed) unawaited(turn.refresh());
    }
  }

  void dispose() {
    _closed = true;
    for (final turn in _turns.values) {
      turn.dispose();
    }
    _turns.clear();
  }
}
