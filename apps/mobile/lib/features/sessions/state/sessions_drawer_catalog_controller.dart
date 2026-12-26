import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:rcodex_protocol/models/leaderboard_board.dart';
import 'package:rcodex_protocol/models/leaderboard_settings.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/models/token_usage_dashboard.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';

import '../../usage/leaderboard/data/leaderboard_repository.dart';

/// 每个空间独立持有，切换时销毁旧实例，使旧请求和后续补刷同时失效。
class SessionsDrawerCatalogController extends ChangeNotifier {
  SessionsDrawerCatalogController({
    required this.namespaceId,
    required this.fetchBots,
    required this.fetchGroups,
    required this.fetchUsage,
    this.peekUsage,
    this.leaderboardIdentityKey,
    this.resolveLeaderboardVisibilitySync,
    this.loadLeaderboardFeatureOpenHint,
    this.saveLeaderboardFeatureOpenHint,
    this.peekUsageReport,
    this.fetchUsageReport,
    this.isUsageReportUnsupported,
    this.peekLeaderboardToday,
    this.fetchLeaderboardToday,
    this.isLeaderboardUnsupported,
    this.leaderboardInvalidations,
    this.onBots,
    this.onGroups,
    this.onBotsUnavailable,
    this.onGroupsUnavailable,
    this.pinRevision,
    this.syncPins,
  }) {
    final initialVis = resolveLeaderboardVisibilitySync?.call();
    if (initialVis != null) {
      // Clean-First：仅明确 open 时首帧展示 Zone B，hidden/unknown 均默认隐藏。
      _hideLeaderboardEntry = initialVis != LeaderboardFeatureVisibility.open;
    } else {
      _hideLeaderboardEntry = isLeaderboardUnsupported?.call() == true;
    }
    if (!_hideLeaderboardEntry) {
      _leaderboardTodayRank = extractPublicTodayRank(
        peekLeaderboardToday?.call(),
      );
    }
    _leaderboardInvalidationSub = leaderboardInvalidations?.listen(
      _handleLeaderboardInvalidation,
    );
    if (initialVis == LeaderboardFeatureVisibility.unknown &&
        loadLeaderboardFeatureOpenHint != null) {
      unawaited(_warmUpFeatureOpenHint());
    }
  }

  /// 零网络预热本地 1-bit 非敏感开放提示，使冷启动后首次展开抽屉可首帧直出。
  Future<void> _warmUpFeatureOpenHint() async {
    final hint = await loadLeaderboardFeatureOpenHint?.call();
    if (_disposed || hint != true) return;
    if (resolveLeaderboardVisibilitySync?.call() ==
            LeaderboardFeatureVisibility.open &&
        _hideLeaderboardEntry) {
      _hideLeaderboardEntry = false;
      notifyListeners();
    }
  }
  final String namespaceId;
  final Future<List<TaskBotModel>> Function() fetchBots;
  final Future<List<BotGroupModel>> Function() fetchGroups;
  final Future<TokenUsageDashboardModel> Function(bool) fetchUsage;
  final TokenUsageDashboardModel? Function()? peekUsage;
  final String? leaderboardIdentityKey;
  final LeaderboardFeatureVisibility Function()?
  resolveLeaderboardVisibilitySync;
  final Future<bool?> Function()? loadLeaderboardFeatureOpenHint;
  final Future<void> Function(bool open)? saveLeaderboardFeatureOpenHint;
  final UsageReportSettingsModel? Function()? peekUsageReport;
  final Future<UsageReportSettingsModel> Function({bool forceRefresh})?
  fetchUsageReport;
  final bool Function()? isUsageReportUnsupported;
  final LeaderboardBoardModel? Function()? peekLeaderboardToday;
  final Future<LeaderboardBoardModel> Function({bool forceRefresh})?
  fetchLeaderboardToday;
  final bool Function()? isLeaderboardUnsupported;
  final Stream<LeaderboardInvalidationEvent>? leaderboardInvalidations;
  final VoidCallback? onBotsUnavailable, onGroupsUnavailable;
  final ValueChanged<List<TaskBotModel>>? onBots;
  final ValueChanged<List<BotGroupModel>>? onGroups;
  final int Function()? pinRevision;
  final void Function(List<TaskBotModel>, int)? syncPins;
  final usage = ValueNotifier<TokenUsageDashboardModel?>(null);
  bool _disposed = false;
  bool loadingBots = false, loadingGroups = false, loadingUsage = false;
  bool _loadingLeaderboard = false;
  int _leaderboardEpoch = 0;
  int _leaderboardRequestSeq = 0;
  int? _leaderboardTodayRank;
  bool _hideLeaderboardEntry = false;
  bool _leaderboardZoneShown = false;
  StreamSubscription<LeaderboardInvalidationEvent>?
  _leaderboardInvalidationSub;
  bool botsLoaded = false, groupsLoaded = false, pinRefreshQueued = false;
  bool lastBotsLoadFailed = false, lastGroupsLoadFailed = false;
  List<TaskBotModel> _bots = const [];
  List<BotGroupModel> _groups = const [];
  List<TaskBotModel> get bots => _bots;
  List<BotGroupModel> get groups => _groups;
  int? get leaderboardTodayRank => _leaderboardTodayRank;
  bool get hideLeaderboardEntry => _hideLeaderboardEntry;
  final _deleted = <String>{};
  final _localBots = <String, TaskBotModel>{};
  final _snapshots = <String, List<TaskBotInteractionSnapshot>>{};

  /// 仅提取已公开入榜的今日真实排名，严禁外显 simulatedRank。
  static int? extractPublicTodayRank(LeaderboardBoardModel? board) {
    final me = board?.me;
    if (me == null || !me.publicOptIn) return null;
    final rank = me.rank;
    if (rank == null || rank <= 0) return null;
    return rank;
  }

  void _handleLeaderboardInvalidation(LeaderboardInvalidationEvent event) {
    if (_disposed) return;
    if (leaderboardIdentityKey != null &&
        event.identityKey != leaderboardIdentityKey) {
      return;
    }
    // 递增请求代际并释放旧在途锁，确保失效前发出的在途请求返回后不会回写过期排名。
    _leaderboardEpoch += 1;
    _loadingLeaderboard = false;
    switch (event.kind) {
      case LeaderboardInvalidationKind.telemetryDisabled:
        // 主动关闭匿名统计打破滞回，立即隐藏 Zone B 并清零排名。
        var changed = false;
        if (_leaderboardTodayRank != null) {
          _leaderboardTodayRank = null;
          changed = true;
        }
        if (!_hideLeaderboardEntry) {
          _hideLeaderboardEntry = true;
          changed = true;
        }
        unawaited(saveLeaderboardFeatureOpenHint?.call(false));
        if (changed) notifyListeners();
      case LeaderboardInvalidationKind.telemetryEnabled:
        // 主动重开匿名统计打破滞回，立即恢复 Zone B。
        final locked = peekUsageReport?.call()?.lockedByEnv == true;
        final nextHide = locked;
        var changed = false;
        if (_hideLeaderboardEntry != nextHide) {
          _hideLeaderboardEntry = nextHide;
          changed = true;
        }
        unawaited(saveLeaderboardFeatureOpenHint?.call(!locked));
        final nextRank = nextHide
            ? null
            : extractPublicTodayRank(peekLeaderboardToday?.call());
        if (nextRank != _leaderboardTodayRank) {
          _leaderboardTodayRank = nextRank;
          changed = true;
        }
        if (changed) notifyListeners();
      case LeaderboardInvalidationKind.identityCleared:
        var changed = false;
        if (_leaderboardTodayRank != null) {
          _leaderboardTodayRank = null;
          changed = true;
        }
        final vis = resolveLeaderboardVisibilitySync?.call();
        final nextHide = vis != null
            ? vis != LeaderboardFeatureVisibility.open
            : (isLeaderboardUnsupported?.call() == true);
        if (_hideLeaderboardEntry != nextHide) {
          _hideLeaderboardEntry = nextHide;
          changed = true;
        }
        if (changed) notifyListeners();
      case LeaderboardInvalidationKind.profileChanged:
      case LeaderboardInvalidationKind.synced:
      case LeaderboardInvalidationKind.rankFrozen:
        final nextRank = _hideLeaderboardEntry
            ? null
            : extractPublicTodayRank(peekLeaderboardToday?.call());
        if (nextRank != _leaderboardTodayRank) {
          _leaderboardTodayRank = nextRank;
          notifyListeners();
        }
    }
  }

  /// 抽屉打开前同步滞回可见性与内存缓存：上次展开后首次探测到未开放/404 时，在本次打开才干净隐藏。
  void syncLeaderboardVisibilityOnOpen() {
    if (_disposed) return;
    final vis = resolveLeaderboardVisibilitySync?.call();
    final unsupported =
        isUsageReportUnsupported?.call() == true ||
        isLeaderboardUnsupported?.call() == true;
    final shouldHide = vis != null
        ? (unsupported || vis != LeaderboardFeatureVisibility.open)
        : unsupported;
    var changed = false;
    // 仅记录本次展开是否实际展示了 Zone B，供后续被动 404/未开放时滞回防上跳。
    _leaderboardZoneShown = !shouldHide;
    if (shouldHide) {
      if (!_hideLeaderboardEntry) {
        _hideLeaderboardEntry = true;
        changed = true;
      }
      if (_leaderboardTodayRank != null) {
        _leaderboardTodayRank = null;
        changed = true;
      }
    } else {
      if (_hideLeaderboardEntry) {
        _hideLeaderboardEntry = false;
        changed = true;
      }
      final cachedRank = extractPublicTodayRank(peekLeaderboardToday?.call());
      if (cachedRank != _leaderboardTodayRank) {
        _leaderboardTodayRank = cachedRank;
        changed = true;
      }
    }
    if (changed) notifyListeners();
  }

  /// 先判功能开放态再按需异步懒读今日榜（复用 30s 缓存、单飞与 5m 404 负缓存）；失败静默降级不抛错。
  Future<void> loadLeaderboardToday({bool forceRefresh = false}) async {
    if (_disposed || _loadingLeaderboard || fetchLeaderboardToday == null) {
      return;
    }
    final requestEpoch = _leaderboardEpoch;
    final requestSeq = ++_leaderboardRequestSeq;
    _loadingLeaderboard = true;
    try {
      if (!forceRefresh &&
          (isUsageReportUnsupported?.call() == true ||
              isLeaderboardUnsupported?.call() == true)) {
        unawaited(saveLeaderboardFeatureOpenHint?.call(false));
        var changed = false;
        if (_leaderboardTodayRank != null) {
          _leaderboardTodayRank = null;
          changed = true;
        }
        if (!_leaderboardZoneShown && !_hideLeaderboardEntry) {
          _hideLeaderboardEntry = true;
          changed = true;
        }
        if (changed) notifyListeners();
        return;
      }

      // 若尚未探测，先预热 1-bit 非敏感本地 hint。
      if (resolveLeaderboardVisibilitySync?.call() ==
              LeaderboardFeatureVisibility.unknown &&
          loadLeaderboardFeatureOpenHint != null) {
        final hint = await loadLeaderboardFeatureOpenHint!();
        if (_disposed || requestEpoch != _leaderboardEpoch) return;
        if (hint == true && !_leaderboardZoneShown && _hideLeaderboardEntry) {
          _hideLeaderboardEntry = false;
          _leaderboardZoneShown = true;
          notifyListeners();
        }
      }

      // 优先探测 usage-report；未开放时直接收口，不再发多余 /leaderboard 请求。
      if (fetchUsageReport != null) {
        try {
          final report = await fetchUsageReport!(forceRefresh: forceRefresh);
          if (_disposed || requestEpoch != _leaderboardEpoch) return;
          final open = report.enabled && !report.lockedByEnv;
          unawaited(saveLeaderboardFeatureOpenHint?.call(open));
          if (!open) {
            var changed = false;
            if (_leaderboardTodayRank != null) {
              _leaderboardTodayRank = null;
              changed = true;
            }
            if (!_leaderboardZoneShown && !_hideLeaderboardEntry) {
              _hideLeaderboardEntry = true;
              changed = true;
            }
            if (changed) notifyListeners();
            return;
          }
          if (!_leaderboardZoneShown && _hideLeaderboardEntry) {
            _hideLeaderboardEntry = false;
            _leaderboardZoneShown = true;
            notifyListeners();
          }
        } on GatewayApiException catch (error) {
          if (_disposed || requestEpoch != _leaderboardEpoch) return;
          if (error.statusCode == 404) {
            unawaited(saveLeaderboardFeatureOpenHint?.call(false));
            var changed = false;
            if (_leaderboardTodayRank != null) {
              _leaderboardTodayRank = null;
              changed = true;
            }
            if (!_leaderboardZoneShown && !_hideLeaderboardEntry) {
              _hideLeaderboardEntry = true;
              changed = true;
            }
            if (changed) notifyListeners();
          }
          // 503/超时等非 404 异常保底不变，不覆写 hint、不弹红错。
          return;
        } catch (_) {
          return;
        }
      }

      final cached = peekLeaderboardToday?.call();
      if (cached != null) {
        final cachedRank = extractPublicTodayRank(cached);
        if (cachedRank != _leaderboardTodayRank) {
          _leaderboardTodayRank = cachedRank;
          notifyListeners();
        }
      }

      final board = await fetchLeaderboardToday!(forceRefresh: forceRefresh);
      if (_disposed || requestEpoch != _leaderboardEpoch) return;
      final boardOpen = board.telemetryEnabled && !board.lockedByEnv;
      unawaited(saveLeaderboardFeatureOpenHint?.call(boardOpen));
      final nextRank = boardOpen ? extractPublicTodayRank(board) : null;
      var changed = false;
      if (!boardOpen) {
        if (!_leaderboardZoneShown && !_hideLeaderboardEntry) {
          _hideLeaderboardEntry = true;
          changed = true;
        }
      } else if (!_leaderboardZoneShown && _hideLeaderboardEntry) {
        _hideLeaderboardEntry = false;
        _leaderboardZoneShown = true;
        changed = true;
      }
      if (nextRank != _leaderboardTodayRank) {
        _leaderboardTodayRank = nextRank;
        changed = true;
      }
      if (changed) notifyListeners();
    } on GatewayApiException catch (error) {
      if (_disposed || requestEpoch != _leaderboardEpoch) return;
      var changed = false;
      if (error.statusCode == 404) {
        unawaited(saveLeaderboardFeatureOpenHint?.call(false));
        if (_leaderboardTodayRank != null) {
          _leaderboardTodayRank = null;
          changed = true;
        }
        // 已展开给用户看过时当次不折叠防 CLS 上跳，下次打开抽屉时隐藏。
        if (!_leaderboardZoneShown && !_hideLeaderboardEntry) {
          _hideLeaderboardEntry = true;
          changed = true;
        }
      }
      if (changed) notifyListeners();
    } catch (_) {
      // 离线/503/超时静默降级，不弹红错。
    } finally {
      if (_leaderboardRequestSeq == requestSeq) {
        _loadingLeaderboard = false;
      }
    }
  }

  Future<void> loadUsage({bool forceRefresh = false}) async {
    if (_disposed || loadingUsage) return;
    loadingUsage = true;
    try {
      usage.value = peekUsage?.call() ?? usage.value;
      notifyListeners();
      final data = await fetchUsage(forceRefresh);
      if (!_disposed) usage.value = data;
    } catch (_) {
      // 摘要失败时保留缓存，看板提供重试。
    } finally {
      loadingUsage = false;
      if (!_disposed) notifyListeners();
    }
  }

  Future<void>? _botsRequest;
  // 深链与抽屉共用在途请求，避免深链在列表返回前误判目标不存在。
  Future<void> loadBots() => _botsRequest ??= _loadBots().whenComplete(() {
    _botsRequest = null;
  });

  Future<void> _loadBots() async {
    if (_disposed || loadingBots) return;
    final revision = pinRevision?.call() ?? 0;
    loadingBots = true;
    notifyListeners();
    try {
      final data = await fetchBots();
      if (_disposed) return;
      // 请求期间的详情更新比该次快照新，按目标合并后再排序。
      final merged = _localBots.isEmpty
          ? data
          : [
              ..._localBots.values,
              for (final bot in data)
                if (!_localBots.containsKey(bot.id)) bot,
            ];
      _bots = List.unmodifiable(
        sortTaskBotsLikeConsole([
          for (final bot in merged)
            if (_snapshots[bot.id] case final snapshots?)
              snapshots.fold<TaskBotModel>(bot, updateBot)
            else
              bot,
        ]),
      );
      botsLoaded = true;
      lastBotsLoadFailed = false;
      syncPins?.call(_bots, revision);
      onBots?.call(_bots);
    } catch (_) {
      lastBotsLoadFailed = true;
      if (!_disposed) onBotsUnavailable?.call();
    } finally {
      _snapshots.clear();
      _localBots.clear();
      loadingBots = false;
      if (!_disposed) {
        notifyListeners();
        if (pinRefreshQueued || revision != (pinRevision?.call() ?? 0)) {
          pinRefreshQueued = false;
          if (!_disposed) await _loadBots();
        }
      }
    }
  }

  Future<void>? _groupsRequest;
  // 深链与抽屉共用在途请求，避免深链在列表返回前误判目标不存在。
  Future<void> loadGroups() =>
      _groupsRequest ??= _loadGroups().whenComplete(() {
        _groupsRequest = null;
      });

  Future<void> _loadGroups() async {
    if (_disposed || loadingGroups) return;
    loadingGroups = true;
    notifyListeners();
    try {
      final data = await fetchGroups();
      if (_disposed) return;
      _groups = List.unmodifiable(data.where((g) => !_deleted.contains(g.id)));
      groupsLoaded = true;
      lastGroupsLoadFailed = false;
      onGroups?.call(_groups);
    } catch (_) {
      lastGroupsLoadFailed = true;
      if (!_disposed) onGroupsUnavailable?.call();
    } finally {
      _deleted.clear();
      loadingGroups = false;
      if (!_disposed) notifyListeners();
    }
  }

  Future<BotGroupModel?> findGroup(String id) async {
    return (await findGroupResult(id)).item;
  }

  Future<({BotGroupModel? item, bool loadFailed})> findGroupResult(
    String id,
  ) async {
    final existing = _groups.where((g) => g.id == id).firstOrNull;
    if (existing != null) return (item: existing, loadFailed: false);
    await loadGroups();
    final matched = _groups.where((g) => g.id == id).firstOrNull;
    return (item: matched, loadFailed: matched == null && lastGroupsLoadFailed);
  }

  Future<TaskBotModel?> findBot(String id) async {
    return (await findBotResult(id)).item;
  }

  Future<({TaskBotModel? item, bool loadFailed})> findBotResult(
    String id,
  ) async {
    final existing = _bots.where((b) => b.id == id).firstOrNull;
    if (existing != null) return (item: existing, loadFailed: false);
    await loadBots();
    final matched = _bots.where((b) => b.id == id).firstOrNull;
    return (item: matched, loadFailed: matched == null && lastBotsLoadFailed);
  }

  void removeGroup(String id) {
    if (_disposed) return;
    if (loadingGroups) _deleted.add(id);
    _groups = List.unmodifiable(_groups.where((g) => g.id != id));
    notifyListeners();
  }

  void mergeBots(List<TaskBotModel> updates) {
    if (_disposed) return;
    if (loadingBots) {
      for (final bot in updates) {
        _localBots[bot.id] = bot;
        _snapshots.remove(bot.id);
      }
    }
    final ids = updates.map((b) => b.id).toSet();
    _bots = List.unmodifiable(
      sortTaskBotsLikeConsole([
        ...updates,
        ..._bots.where((b) => !ids.contains(b.id)),
      ]),
    );
    notifyListeners();
  }

  static TaskBotModel updateBot(
    TaskBotModel item,
    TaskBotInteractionSnapshot snapshot,
  ) {
    return snapshot.applyTo(item);
  }

  void applySnapshot(String id, TaskBotInteractionSnapshot snapshot) {
    if (_disposed) return;
    if (loadingBots) (_snapshots[id] ??= []).add(snapshot);
    _bots = List.unmodifiable(
      sortTaskBotsLikeConsole([
        for (final item in _bots)
          item.id == id ? updateBot(item, snapshot) : item,
      ]),
    );
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    unawaited(_leaderboardInvalidationSub?.cancel());
    usage.dispose();
    super.dispose();
  }
}
