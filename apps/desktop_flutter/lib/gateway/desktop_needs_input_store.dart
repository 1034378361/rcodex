/// 全局「待我处理」单一事实源（SSOT）状态仓库：
/// - 主路径由 WS `needs-input-updated` 单调 revision 驱动；
/// - 侧栏角标、分域角标、抽屉明细与系统托盘严格同源；
/// - 内联提交具备 `resolvingIds` 防重入、乐观移除、失败回滚与 150ms 校平。
library;

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:rcodex_protocol/models/needs_input.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';

import '../views/needs_input/needs_input_policy.dart';
import 'desktop_data.dart';
import 'desktop_realtime.dart';

typedef NeedsInputSummaryFetcher = Future<NeedsInputSummaryModel> Function();
typedef NeedsInputResolver = Future<bool> Function(
  NeedsInputItemModel item, {
  required int index,
  String decision,
  Map<String, dynamic>? reviewBody,
});

typedef NeedsInputResolveResult = ({
  bool ok,
  bool alreadyResolved,
  String? error,
});

final class DesktopNeedsInputStore extends ChangeNotifier {
  DesktopNeedsInputStore({
    this.data,
    this._fetchSummary,
    this._resolveNeed,
    this.onCountChanged,
  });

  final DesktopData? data;
  final NeedsInputSummaryFetcher? _fetchSummary;
  final NeedsInputResolver? _resolveNeed;
  final ValueChanged<int>? onCountChanged;

  StreamSubscription<DesktopRealtimeEvent>? _realtimeSub;
  StreamSubscription<DesktopRealtimeStatus>? _statusSub;
  Timer? _reconcileTimer;
  Timer? _debounceRefreshTimer;

  int _revision = -1;
  int _totalPendingCount = 0;
  int _runningSummary = 0;
  bool _truncated = false;
  NeedsInputCountsModel _byDomain = const NeedsInputCountsModel();
  List<NeedsInputItemModel> _items = const [];
  final Set<String> _resolvingIds = {};

  bool _loading = false;
  bool _drawerOpen = false;
  bool _connected = true;
  bool _disposed = false;
  String? _error;
  String? _staleNotice;
  DateTime? _lastSyncAt;
  int _fetchEpoch = 0;
  Future<void>? _inFlightFetch;
  DesktopRealtimeStatus _lastStatus = DesktopRealtimeStatus.disconnected;

  int get revision => _revision;
  int get totalPendingCount => _totalPendingCount;
  int get runningSummary => _runningSummary;
  bool get truncated => _truncated;
  NeedsInputCountsModel get byDomain => _byDomain;
  List<NeedsInputItemModel> get items => _items;
  Set<String> get resolvingIds => Set.unmodifiable(_resolvingIds);
  bool get hasResolving => _resolvingIds.isNotEmpty;
  bool get loading => _loading;
  bool get connected => _connected;
  bool get drawerOpen => _drawerOpen;
  String? get error => _error;
  String? get staleNotice => _staleNotice;

  bool isResolving(String itemId) => _resolvingIds.contains(itemId);

  void clearStaleNotice() {
    if (_staleNotice == null) return;
    _staleNotice = null;
    _emit();
  }

  void setDrawerOpen(bool open) {
    if (_drawerOpen == open) return;
    _drawerOpen = open;
    if (open) {
      unawaited(refresh(force: true));
    }
    _emit();
  }

  void bindRealtime(DesktopRealtimeClient client) {
    unawaited(_realtimeSub?.cancel());
    unawaited(_statusSub?.cancel());
    _lastStatus = client.status;
    _connected = client.status == DesktopRealtimeStatus.connected;

    _realtimeSub = client.events.listen((event) {
      if (_disposed) return;
      if (event is NeedsInputUpdatedEvent) {
        applyRealtimeUpdate(event);
      }
    });
    _statusSub = client.statuses.listen((status) {
      if (_disposed) return;
      final wasDisconnected = _lastStatus != DesktopRealtimeStatus.connected;
      _lastStatus = status;
      final isNowConnected = status == DesktopRealtimeStatus.connected;
      if (_connected != isNowConnected) {
        _connected = isNowConnected;
        _emit();
      }
      if (isNowConnected && wasDisconnected) {
        unawaited(refresh(force: true));
      }
    });
  }

  void applyRealtimeUpdate(NeedsInputUpdatedEvent event) {
    if (event.revision < _revision ||
        (event.revision == _revision && _revision > 0)) {
      return;
    }
    final prevTotal = _totalPendingCount;
    _revision = event.revision;
    _totalPendingCount = event.totalPendingCount;
    _runningSummary = event.runningSummary;
    _byDomain = event.byDomain;
    if (prevTotal != _totalPendingCount) {
      onCountChanged?.call(_totalPendingCount);
    }
    if (_drawerOpen) {
      unawaited(refresh(force: true));
    }
    _emit();
  }

  void onForegroundChanged(bool foreground) {
    _reconcileTimer?.cancel();
    _reconcileTimer = null;
    if (!foreground) return;
    final last = _lastSyncAt;
    if (last == null || DateTime.now().difference(last) >= const Duration(seconds: 3)) {
      unawaited(refresh(force: true));
    }
  }

  Future<void> refresh({bool force = false}) {
    final active = _inFlightFetch;
    if (active != null && !force) return active;
    final last = _lastSyncAt;
    if (!force &&
        last != null &&
        DateTime.now().difference(last) < const Duration(seconds: 3)) {
      return Future.value();
    }
    final future = _performFetch();
    _inFlightFetch = future;
    return future.whenComplete(() {
      if (identical(_inFlightFetch, future)) _inFlightFetch = null;
    });
  }

  Future<void> _performFetch() async {
    final fetcher = _fetchSummary ?? _defaultFetchSummary;
    if (fetcher == null) return;
    final epoch = ++_fetchEpoch;
    _loading = _items.isEmpty;
    _error = null;
    _emit();

    try {
      final summary = await fetcher();
      if (_disposed || epoch != _fetchEpoch) return;
      if (_revision > 0 && summary.revision < _revision) {
        // HTTP 慢响应落后于已收到的 WS revision，丢弃过期快照防止计数/列表倒退。
        _loading = false;
        _error = null;
        _emit();
        return;
      }
      final prevTotal = _totalPendingCount;
      _revision = summary.revision >= _revision ? summary.revision : _revision;
      _totalPendingCount = summary.totalPendingCount;
      _runningSummary = summary.runningSummary;
      _truncated = summary.truncated;
      _byDomain = summary.byDomain;
      _items = summary.items;
      _loading = false;
      _error = null;
      _lastSyncAt = DateTime.now();
      if (prevTotal != _totalPendingCount) {
        onCountChanged?.call(_totalPendingCount);
      }
      _emit();
    } catch (err) {
      if (_disposed || epoch != _fetchEpoch) return;
      _loading = false;
      _error = err.toString().replaceFirst('Exception: ', '');
      _emit();
    }
  }

  NeedsInputSummaryFetcher? get _defaultFetchSummary {
    final d = data;
    if (d == null) return null;
    return () => d.api.fetchNeedsInputSummary(d.endpoint);
  }

  NeedsInputResolver? get _defaultResolveNeed {
    final d = data;
    if (d == null) return null;
    return (
      NeedsInputItemModel item, {
      required int index,
      String decision = '',
      Map<String, dynamic>? reviewBody,
    }) => d.api.resolveNeedItem(
      d.endpoint,
      item,
      index: index,
      decision: decision,
      reviewBody: reviewBody,
    );
  }

  /// 内联处理待办：防重入 + L3/资格守卫 + 乐观移除 + 失败完整回滚 + 150ms 防抖校平。
  /// 传 `deferRemove: true` 时在成功路径保留条目，供抽屉先渲染 350ms 绿勾退场再调用 [completeDeferredRemoval]。
  Future<NeedsInputResolveResult> resolve(
    NeedsInputItemModel item, {
    required int index,
    String decision = '',
    Map<String, dynamic>? reviewBody,
    bool deferRemove = false,
  }) async {
    if (_resolvingIds.contains(item.id)) {
      return (ok: false, alreadyResolved: false, error: '正在提交中');
    }
    if (!NeedsInputPolicy.canInlineResolve(
      item,
      decision: decision,
      optionIndex: item.kind == 'approval' ? null : index,
    )) {
      return (ok: false, alreadyResolved: false, error: '该操作不支持直接内联处理');
    }
    final resolver = _resolveNeed ?? _defaultResolveNeed;
    if (resolver == null) {
      return (ok: false, alreadyResolved: false, error: '当前未连接服务');
    }

    _resolvingIds.add(item.id);
    _error = null;
    _emit();

    final prevItems = _items;
    final prevCounts = _byDomain;
    final prevTotal = _totalPendingCount;

    try {
      final body = reviewBody ??
          NeedsInputPolicy.buildBotGroupAskReviewBody(item, index);
      final resolved = await resolver(
        item,
        index: index,
        decision: decision,
        reviewBody: body,
      );
      if (_disposed) {
        return (ok: true, alreadyResolved: !resolved, error: null);
      }

      if (!resolved) {
        _removeLocalItem(item);
        _staleNotice = '已在其他设备处理或已失效';
        _scheduleSilentReconcile();
      } else if (!deferRemove) {
        _removeLocalItem(item);
        _scheduleSilentReconcile();
      }
      return (ok: true, alreadyResolved: !resolved, error: null);
    } catch (err) {
      if (!_disposed) {
        _items = prevItems;
        _byDomain = prevCounts;
        _totalPendingCount = prevTotal;
        onCountChanged?.call(_totalPendingCount);
        _error = err.toString().replaceFirst('Exception: ', '');
      }
      return (
        ok: false,
        alreadyResolved: false,
        error: err.toString().replaceFirst('Exception: ', ''),
      );
    } finally {
      _resolvingIds.remove(item.id);
      _emit();
    }
  }

  /// 完成延迟移除（抽屉 350ms 绿勾反馈结束或抽屉关闭时调用）并触发 150ms 静默校平。
  void completeDeferredRemoval(NeedsInputItemModel item) {
    if (_disposed) return;
    _removeLocalItem(item);
    _scheduleSilentReconcile();
    _emit();
  }

  void _removeLocalItem(NeedsInputItemModel item) {
    final nextItems = _items.where((e) => e.id != item.id).toList(growable: false);
    if (nextItems.length == _items.length) return;
    _items = nextItems;
    _byDomain = NeedsInputCountsModel(
      session: item.domain == 'session' && _byDomain.session > 0
          ? _byDomain.session - 1
          : _byDomain.session,
      taskbot: item.domain == 'taskbot' && _byDomain.taskbot > 0
          ? _byDomain.taskbot - 1
          : _byDomain.taskbot,
      botgroup: item.domain == 'botgroup' && _byDomain.botgroup > 0
          ? _byDomain.botgroup - 1
          : _byDomain.botgroup,
    );
    _totalPendingCount = _totalPendingCount > 0 ? _totalPendingCount - 1 : 0;
    onCountChanged?.call(_totalPendingCount);
  }

  void _scheduleSilentReconcile() {
    _debounceRefreshTimer?.cancel();
    _debounceRefreshTimer = Timer(const Duration(milliseconds: 150), () {
      if (!_disposed) unawaited(refresh(force: true));
    });
  }

  void _emit() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _reconcileTimer?.cancel();
    _debounceRefreshTimer?.cancel();
    unawaited(_realtimeSub?.cancel());
    unawaited(_statusSub?.cancel());
    super.dispose();
  }
}
