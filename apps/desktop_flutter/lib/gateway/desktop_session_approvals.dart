import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';

import 'desktop_data.dart';
import 'desktop_realtime.dart';

final class DesktopSessionApprovals {
  DesktopSessionApprovals(this.data, this.client, this.onChanged) {
    _events = client.events.listen(_observe);
    _statuses = client.statuses.listen((status) {
      if (status == DesktopRealtimeStatus.reconnecting) {
        _disconnected = true;
        reconcile();
      } else if (status == DesktopRealtimeStatus.connected && _disconnected) {
        _disconnected = false;
        reconcile();
      }
    });
  }

  final DesktopData data;
  final DesktopRealtimeClient client;
  final ValueChanged<int> onChanged;
  late final StreamSubscription<DesktopRealtimeEvent> _events;
  late final StreamSubscription<DesktopRealtimeStatus> _statuses;
  Map<String, int> _pending = {};
  Set<String> _pageIds = {};
  final _offPagePending = <String>{};
  String? _cursor;
  int _other = 0;
  Map<String, int>? _duringLoad;
  bool _disconnected = false;
  bool _disposed = false;
  bool _dirty = false;
  Timer? _timer;

  int get total =>
      _other + _pending.values.fold(0, (sum, count) => sum + count);

  DesktopEntry project(DesktopEntry entry) =>
      entry.withActivity(count: _pending[entry.id] ?? 0);

  void _replace(Map<String, int> counts, int other) {
    if (other == _other && mapEquals(_pending, counts)) return;
    _pending = counts;
    _other = other;
    if (other == 0) _offPagePending.clear();
    onChanged(total);
  }

  void _observe(DesktopRealtimeEvent event) {
    if (_disposed) return;
    if (event is ConsoleSnapshotEvent) {
      final counts = event.approvals;
      if (counts == null) {
        reconcile();
      } else {
        _duringLoad = null;
        _dirty = false;
        _replace({
          for (final item in counts.entries)
            if (item.value > 0) item.key: item.value,
        }, 0);
      }
      return;
    }
    if (event is! ConsoleSessionsUpdateEvent) return;
    if (event.requiresReconcile ||
        event.approvalNotices.any(
          (id) => !event.approvals.containsKey(id) || !_pageIds.contains(id),
        )) {
      reconcile();
    }
    _apply(event.approvals);
  }

  void report(String id, int count) => _apply({id: count});

  void _apply(Map<String, int> counts) {
    if (_disposed) return;
    var changed = false;
    for (final item in counts.entries) {
      if (_other > 0 &&
          !_pageIds.contains(item.key) &&
          !_pending.containsKey(item.key)) {
        final transition = item.value > 0
            ? _offPagePending.add(item.key)
            : _offPagePending.remove(item.key);
        if (transition) reconcile();
        continue;
      }
      if (_pageIds.contains(item.key) ||
          _pageIds.isEmpty ||
          (_pending[item.key] ?? 0) != item.value) {
        _duringLoad?[item.key] = item.value;
      }
      if ((_pending[item.key] ?? 0) == item.value) continue;
      if (item.value > 0) {
        _pending[item.key] = item.value;
      } else {
        _pending.remove(item.key);
      }
      changed = true;
    }
    if (changed) onChanged(total);
  }

  Future<DesktopDirectoryPage> loadPage(String? cursor) async {
    _timer?.cancel();
    _timer = null;
    final updates = _duringLoad = <String, int>{};
    try {
      final page = await data.directory(
        DesktopSection.sessions,
        cursor: cursor,
      );
      if (_disposed || updates != _duringLoad) return page;
      _cursor = cursor;
      _pageIds = {for (final entry in page.entries) entry.id};
      final pending = <String, int>{};
      var visible = 0;
      for (final entry in page.entries) {
        visible += entry.pendingApprovals;
        final count = updates[entry.id] ?? entry.pendingApprovals;
        if (count > 0) pending[entry.id] = count;
      }
      final other = math.max(0, page.approvals - visible);
      if (updates.keys.any((id) => !_pageIds.contains(id))) {
        _dirty = true;
      } else {
        _replace(pending, other);
      }
      return page;
    } finally {
      if (updates == _duringLoad) {
        _duringLoad = null;
        if (_dirty) {
          _dirty = false;
          reconcile();
        }
      }
    }
  }

  void reconcile() {
    if (_disposed) return;
    if (_duringLoad != null) {
      _dirty = true;
      return;
    }
    _timer ??= Timer(const Duration(milliseconds: 350), () async {
      _timer = null;
      try {
        await loadPage(_cursor);
      } catch (_) {
        if (!_disposed) {
          _timer = Timer(const Duration(seconds: 4), () {
            _timer = null;
            reconcile();
          });
        }
      }
    });
  }

  void dispose() {
    _disposed = true;
    _timer?.cancel();
    _events.cancel();
    _statuses.cancel();
  }
}
