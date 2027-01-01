/// Desktop 通用插件宿主控制器（对齐 Console plugin-host-provider.tsx）：
/// - 管理全槽位提取、LRU 抽屉页签（最多 3 个）、弹窗、轻浮层与页面跳转；
/// - 实时订阅 `data.realtime.events`（`plugins.changed` 与 `session.usage.updated`）；
/// - 按需激活低频 `telemetry.getLive` 轮询（运行中 2s / 静默 8s），遇 403/404 自动熔断。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/user_plugin.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../../gateway/desktop_realtime.dart';
import '../desktop_view_parts.dart';
import 'plugin_slot_registry.dart';

typedef PluginTelemetryListener =
    void Function(String eventName, Object? payload);

final class PluginHostController extends ChangeNotifier {
  PluginHostController({
    this.onNavigateView,
    this.onOpenPagePanel,
    this.onOpenFile,
  });

  final void Function(String view)? onNavigateView;
  final void Function(String pluginId, String panelId)? onOpenPagePanel;
  final FutureOr<void> Function(String relPath, {String? viewerId})?
  onOpenFile;

  DesktopData? _data;
  String _activeView = 'sessions';
  String? _activeWorkspaceId;
  bool _hasRunningSession = false;
  bool _isVisible = true;
  bool _backendRunningHint = false;

  List<UserPluginModel> _plugins = const [];
  ExtractedPluginSlots _slots = const ExtractedPluginSlots();

  bool _drawerOpen = false;
  String? _activeDrawerKey;
  List<String> _aliveDrawerKeys = const [];
  double _drawerWidth = 460;
  String? _modalSlotKey;
  String? _popoverSlotKey;
  final Map<String, Object?> _slotPayloads = {};
  final Map<String, int> _slotReloadSignals = {};

  DesktopRealtimeClient? _realtimeClient;
  StreamSubscription<DesktopRealtimeEvent>? _realtimeSub;
  final Map<String, Set<PluginTelemetryListener>> _telemetryListeners = {};
  final Set<String> _blockedTelemetryIds = {};
  Timer? _pollTimer;
  bool _pollingInFlight = false;
  DateTime? _lastPollTriggeredAt;

  DesktopData? get data => _data;
  String get activeView => _activeView;
  String? get activeWorkspaceId => _activeWorkspaceId;
  List<UserPluginModel> get plugins => _plugins;
  ExtractedPluginSlots get slots => _slots;
  bool get drawerOpen => _drawerOpen;
  String? get activeDrawerKey => _activeDrawerKey;
  List<String> get aliveDrawerKeys => _aliveDrawerKeys;
  double get drawerWidth => _drawerWidth;
  String? get modalSlotKey => _modalSlotKey;
  String? get popoverSlotKey => _popoverSlotKey;

  Object? payloadForSlot(String key) => _slotPayloads[key];
  int reloadSignalForSlot(String key) => _slotReloadSignals[key] ?? 0;

  bool isSlotActive(String key) =>
      (_drawerOpen && _activeDrawerKey == key) ||
      _modalSlotKey == key ||
      _popoverSlotKey == key;

  void attachData(DesktopData? nextData) {
    if (identical(_data, nextData)) return;
    _realtimeSub?.cancel();
    _realtimeSub = null;
    _realtimeClient?.dispose();
    _realtimeClient = null;
    _data = nextData;
    _blockedTelemetryIds.clear();
    if (nextData != null && nextData.endpoint.baseUrl.startsWith('http')) {
      final rt = DesktopRealtimeClient(nextData.endpoint);
      _realtimeClient = rt;
      _realtimeSub = rt.events.listen(handleRealtimeEvent);
      rt.connect();
    }
    _rescheduleTelemetryPolling();
  }

  void updateWorkspaceState({
    String? activeView,
    String? activeWorkspaceId,
    bool? hasRunningSession,
    bool? isVisible,
  }) {
    var changed = false;
    var slotsDirty = false;
    if (activeView != null && activeView != _activeView) {
      _activeView = activeView;
      slotsDirty = true;
      changed = true;
    }
    if (activeWorkspaceId != null && activeWorkspaceId != _activeWorkspaceId) {
      _activeWorkspaceId = activeWorkspaceId;
      changed = true;
    }
    if (hasRunningSession != null && hasRunningSession != _hasRunningSession) {
      _hasRunningSession = hasRunningSession;
      changed = true;
    }
    if (isVisible != null && isVisible != _isVisible) {
      _isVisible = isVisible;
      changed = true;
    }
    if (slotsDirty) {
      _slots = extractActivePluginSlots(_plugins, activeView: _activeView);
    }
    if (changed) {
      _rescheduleTelemetryPolling();
      notifyListeners();
    }
  }

  void setPlugins(List<UserPluginModel> next) {
    _plugins = List<UserPluginModel>.unmodifiable(next);
    _blockedTelemetryIds.clear();
    _slots = extractActivePluginSlots(_plugins, activeView: _activeView);

    final validKeys = _slots.allPanels.map((p) => p.key).toSet();
    _aliveDrawerKeys = _aliveDrawerKeys.where(validKeys.contains).toList();
    if (_activeDrawerKey != null && !validKeys.contains(_activeDrawerKey)) {
      _activeDrawerKey = _aliveDrawerKeys.lastOrNull;
      if (_activeDrawerKey == null) _drawerOpen = false;
    }
    if (_modalSlotKey != null && !validKeys.contains(_modalSlotKey)) {
      _modalSlotKey = null;
    }
    if (_popoverSlotKey != null && !validKeys.contains(_popoverSlotKey)) {
      _popoverSlotKey = null;
    }
    _rescheduleTelemetryPolling();
    notifyListeners();
  }

  Future<void> refreshPlugins() async {
    final data = _data;
    if (data == null) return;
    try {
      final res = await desktopSharedApi(data).fetchUserPlugins(data.endpoint);
      setPlugins(res.plugins);
    } catch (_) {}
  }

  void openPanel(
    String pluginId,
    String panelId, {
    String? openMode,
    Object? payload,
  }) {
    final key = makePluginPanelSlotKey(pluginId, panelId);
    final slot = _slots.findByKey(key);
    if (slot == null) return;
    if (payload != null) {
      _slotPayloads[key] = payload;
    }
    final mode = openMode ?? slot.openMode;
    if (mode == 'page') {
      _popoverSlotKey = null;
      _modalSlotKey = null;
      _drawerOpen = false;
      onOpenPagePanel?.call(pluginId, panelId);
      notifyListeners();
      return;
    }
    if (mode == 'modal') {
      _popoverSlotKey = null;
      _modalSlotKey = key;
      notifyListeners();
      return;
    }
    if (mode == 'popover') {
      _popoverSlotKey = _popoverSlotKey == key ? null : key;
      notifyListeners();
      return;
    }
    // 默认侧栏抽屉（LRU 最多保活 3 个面板）
    _popoverSlotKey = null;
    _aliveDrawerKeys = touchPluginLruSlotKeys(_aliveDrawerKeys, key);
    _activeDrawerKey = key;
    _drawerOpen = true;
    notifyListeners();
  }

  void selectDrawerTab(String key) {
    if (!_aliveDrawerKeys.contains(key)) return;
    _activeDrawerKey = key;
    _drawerOpen = true;
    notifyListeners();
  }

  void closeDrawerTab(String key) {
    _aliveDrawerKeys = _aliveDrawerKeys.where((k) => k != key).toList();
    if (_activeDrawerKey == key) {
      _activeDrawerKey = _aliveDrawerKeys.lastOrNull;
      if (_activeDrawerKey == null) _drawerOpen = false;
    }
    notifyListeners();
  }

  void closeDrawer() {
    if (!_drawerOpen) return;
    _drawerOpen = false;
    notifyListeners();
  }

  void toggleDrawerWidth() {
    _drawerWidth = _drawerWidth > 520 ? 460 : 620;
    notifyListeners();
  }

  void promoteDrawerToModal(String key) {
    _drawerOpen = false;
    _modalSlotKey = key;
    notifyListeners();
  }

  void closeModal() {
    if (_modalSlotKey == null) return;
    _modalSlotKey = null;
    notifyListeners();
  }

  void closePopover() {
    if (_popoverSlotKey == null) return;
    _popoverSlotKey = null;
    notifyListeners();
  }

  void reloadSlot(String key) {
    _slotReloadSignals[key] = (_slotReloadSignals[key] ?? 0) + 1;
    notifyListeners();
  }

  Future<void> executeCommand(
    BuildContext context,
    PluginCommandSlot slot, {
    Object? args,
  }) async {
    final cmd = slot.command;
    final panelId = resolvePanelIdFromSlotAction(
      panelId: cmd.panelId,
      handler: cmd.handler,
    );
    if (panelId != null) {
      openPanel(slot.plugin.id, panelId, payload: args);
      return;
    }
    final data = _data;
    if (data == null) return;
    try {
      await desktopSharedApi(data).invokePluginRpc(
        data.endpoint,
        slot.plugin.id,
        method: 'command.${cmd.id}',
        params: args is Map ? args.cast<String, dynamic>() : const {},
      );
      if (context.mounted) {
        desktopToast(context, '已执行「${cmd.title}」', tone: DesktopTone.success);
      }
    } catch (err) {
      if (context.mounted) {
        desktopToast(context, '执行失败：$err');
      }
    }
  }

  Future<void> runCommandById(
    BuildContext context,
    String commandId,
    Object? args,
  ) async {
    for (final cmd in _slots.commands) {
      if (cmd.command.id == commandId || cmd.key == commandId) {
        await executeCommand(context, cmd, args: args);
        return;
      }
    }
  }

  /// 注册沙箱遥测监听器（仅在沙箱就绪且已授权 `telemetry:read` 时调用）。
  VoidCallback registerTelemetryListener(
    String pluginId,
    PluginTelemetryListener listener,
  ) {
    final bucket = _telemetryListeners.putIfAbsent(pluginId, () => {});
    bucket.add(listener);
    _blockedTelemetryIds.remove(pluginId);
    _rescheduleTelemetryPolling(triggerImmediate: true);

    return () {
      final cur = _telemetryListeners[pluginId];
      if (cur == null) return;
      cur.remove(listener);
      if (cur.isEmpty) {
        _telemetryListeners.remove(pluginId);
      }
      _rescheduleTelemetryPolling();
    };
  }

  List<String> get _activeTelemetryIds {
    final out = <String>[];
    for (final id in _telemetryListeners.keys) {
      if (_blockedTelemetryIds.contains(id)) continue;
      final matched = _plugins.where((p) => p.id == id).firstOrNull;
      if (matched != null &&
          isPluginRunnable(matched) &&
          hasPluginGrantedCapability(matched, 'telemetry:read')) {
        out.add(id);
      }
    }
    return out;
  }

  void handleRealtimeEvent(DesktopRealtimeEvent event) {
    if (event is PluginsChangedEvent) {
      unawaited(refreshPlugins());
      return;
    }
    if (event is ConsoleSessionsUpdateEvent ||
        event is BotGroupUpdateEvent ||
        event is TaskBotUpdateEvent) {
      // 会话/群状态变化时做 500ms 节流合并拉取，保证任务完成或新建时 liveSnapshot 立即同步
      _triggerCoalescedTelemetryPoll();
      return;
    }
    if (event is SessionUsageUpdatedEvent) {
      final activeIds = _activeTelemetryIds;
      if (activeIds.isEmpty) return;
      final isTerminalStatus =
          event.status != null &&
          event.status != 'running' &&
          event.status != 'starting';
      if ((event.currentTps ?? 0) > 0 && !_backendRunningHint && !isTerminalStatus) {
        _backendRunningHint = true;
        _rescheduleTelemetryPolling();
      }
      final usageMap = <String, dynamic>{
        if (event.totalTokens != null) 'total': event.totalTokens,
        if (event.inputTokens != null) 'input': event.inputTokens,
        if (event.cachedInputTokens != null)
          'cachedInput': event.cachedInputTokens,
        if (event.outputTokens != null) 'output': event.outputTokens,
        if (event.reasoningTokens != null) 'reasoning': event.reasoningTokens,
      };
      final effectiveUpdatedAt = (event.updatedAt?.isNotEmpty ?? false)
          ? event.updatedAt!
          : event.timestamp;
      final payload = <String, dynamic>{
        'sessionId': event.sessionId,
        if (effectiveUpdatedAt.isNotEmpty) 'updatedAt': effectiveUpdatedAt,
        if (event.status != null && event.status!.isNotEmpty)
          'status': event.status,
        if (event.model != null) 'model': event.model,
        if (event.provider != null) 'provider': event.provider,
        if (event.currentTps != null) 'currentTps': event.currentTps,
        if (event.peakTps != null) 'peakTps': event.peakTps,
        if (event.avgTps != null) 'avgTps': event.avgTps,
        if (event.deltaOutputTokens != null)
          'deltaOutputTokens': event.deltaOutputTokens,
        if (usageMap.isNotEmpty) 'usage': usageMap,
      };
      for (final pluginId in activeIds) {
        final listeners = _telemetryListeners[pluginId];
        if (listeners == null) continue;
        for (final fn in listeners.toList()) {
          fn('session.usage.updated', payload);
        }
      }
      if (isTerminalStatus) {
        _triggerCoalescedTelemetryPoll();
      }
    }
  }

  void _triggerCoalescedTelemetryPoll() {
    if (_data == null || !_isVisible || _activeTelemetryIds.isEmpty) return;
    final now = DateTime.now();
    if (_lastPollTriggeredAt != null &&
        now.difference(_lastPollTriggeredAt!) <
            const Duration(milliseconds: 500)) {
      return;
    }
    unawaited(_pollTelemetryOnce());
  }

  void _rescheduleTelemetryPolling({bool triggerImmediate = false}) {
    _pollTimer?.cancel();
    _pollTimer = null;
    final activeIds = _activeTelemetryIds;
    final interval = resolveTelemetryPollInterval(
      hasActiveTelemetryPanels: activeIds.isNotEmpty,
      isVisible: _isVisible,
      hasRunningSession: _hasRunningSession || _backendRunningHint,
    );
    if (interval == null || _data == null) return;
    if (triggerImmediate) {
      unawaited(_pollTelemetryOnce());
    }
    _pollTimer = Timer.periodic(interval, (_) {
      unawaited(_pollTelemetryOnce());
    });
  }

  Future<void> _pollTelemetryOnce() async {
    if (_pollingInFlight) return;
    final data = _data;
    final activeIds = _activeTelemetryIds;
    if (data == null || activeIds.isEmpty) return;
    _pollingInFlight = true;
    _lastPollTriggeredAt = DateTime.now();
    var sawRunning = false;
    try {
      for (final pluginId in activeIds) {
        try {
          final live = await desktopSharedApi(data).invokePluginRpc(
            data.endpoint,
            pluginId,
            method: 'telemetry.getLive',
            params: const {'limit': 20},
          );
          if (live is Map) {
            final map = live.cast<String, dynamic>();
            final sessions = map['sessions'] is List
                ? map['sessions'] as List
                : const [];
            if (sessions.any(
                  (s) =>
                      s is Map &&
                      (s['status'] == 'running' || s['status'] == 'starting'),
                ) ||
                (map['liveTps'] is num && (map['liveTps'] as num) > 0)) {
              sawRunning = true;
            }
            final listeners = _telemetryListeners[pluginId];
            if (listeners != null) {
              for (final fn in listeners.toList()) {
                fn('session.usage.updated', {'liveSnapshot': map});
              }
            }
          }
        } on GatewayApiException catch (err) {
          if (err.statusCode == 403 || err.statusCode == 404) {
            _blockedTelemetryIds.add(pluginId);
          }
        } catch (_) {}
      }
      if (sawRunning != _backendRunningHint) {
        _backendRunningHint = sawRunning;
        _rescheduleTelemetryPolling();
      }
    } finally {
      _pollingInFlight = false;
    }
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    _realtimeSub?.cancel();
    _realtimeClient?.dispose();
    _telemetryListeners.clear();
    super.dispose();
  }
}

final class PluginHostScope extends InheritedNotifier<PluginHostController> {
  const PluginHostScope({
    super.key,
    required PluginHostController controller,
    required super.child,
  }) : super(notifier: controller);

  static PluginHostController? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<PluginHostScope>()?.notifier;
}
