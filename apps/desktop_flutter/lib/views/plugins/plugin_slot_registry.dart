/// 插件全槽位提取、排序、LRU 队列与遥测轮询节流计算（1:1 对齐 Console plugin-slot-helpers.ts）。
library;

import 'package:rcodex_protocol/models/user_plugin.dart';

const int kMaxDrawerAlivePanels = 3;

const List<String> kAllPluginPlacements = [
  'workspace.header',
  'sidebar.nav',
  'sidebar.footer',
  'composer.toolbar',
  'message.actions',
  'status.bar',
];

const List<String> kSelectablePluginPlacements = [
  'workspace.header',
  'sidebar.nav',
  'sidebar.footer',
  'composer.toolbar',
  'status.bar',
];

String makePluginPanelSlotKey(String pluginId, String panelId) =>
    '$pluginId:$panelId';

/// 生成稳定的权限能力指纹，避免插件列表刷新触发沙箱重建。
String serializePluginCapabilitiesSignature(
  List<String>? approved,
  List<String>? declared,
) {
  String norm(List<String>? list) {
    if (list == null || list.isEmpty) return '';
    final sorted = list.toSet().toList()..sort();
    return sorted.join(',');
  }

  return '${norm(approved)}|${norm(declared)}';
}

bool isPluginRunnable(UserPluginModel plugin) =>
    plugin.enabled &&
    !plugin.circuitOpen &&
    !plugin.needsPermissionConfirm &&
    (plugin.manifestError?.trim().isEmpty ?? true);

bool hasPluginGrantedCapability(UserPluginModel plugin, String capability) {
  final granted = plugin.approvedCapabilities.isNotEmpty
      ? plugin.approvedCapabilities
      : (plugin.capabilities?.declaredCapabilities ?? const <String>[]);
  return granted.contains(capability);
}

String normalizePluginPanelLocation(String? raw) {
  if (raw == 'modal') return 'modal';
  if (raw == 'page' || raw == 'sidebar-tool') return 'page';
  return 'workspace-drawer';
}

String? normalizePluginPlacement(String? raw) {
  final t = raw?.trim() ?? '';
  if (kAllPluginPlacements.contains(t)) return t;
  return null;
}

String? normalizePluginOpenMode(String? raw) => switch (raw?.trim()) {
  'drawer' || 'modal' || 'page' || 'popover' => raw!.trim(),
  _ => null,
};

String? normalizePluginDisplayMode(String? raw) => switch (raw?.trim()) {
  'icon-only' || 'icon-label' => raw!.trim(),
  _ => null,
};

String defaultPluginDisplayModeForPlacement(String placement) {
  if (placement == 'sidebar.footer' ||
      placement == 'composer.toolbar' ||
      placement == 'message.actions') {
    return 'icon-only';
  }
  return 'icon-label';
}

({String placement, String openMode}) mapLegacyLocationToPlacementAndOpenMode(
  String? location,
) {
  final norm = normalizePluginPanelLocation(location);
  if (norm == 'modal') {
    return (placement: 'workspace.header', openMode: 'modal');
  }
  if (norm == 'page') {
    return (placement: 'sidebar.nav', openMode: 'page');
  }
  return (placement: 'workspace.header', openMode: 'drawer');
}

List<String> resolveAllowedPlacementsForPanel(PluginPanelDefModel panel) {
  final out = <String>[];
  for (final raw in panel.allowedPlacements) {
    final norm = normalizePluginPlacement(raw);
    if (norm != null && norm != 'message.actions' && !out.contains(norm)) {
      out.add(norm);
    }
  }
  return out.isNotEmpty ? out : List<String>.from(kSelectablePluginPlacements);
}

({
  String placement,
  String openMode,
  String displayMode,
  String location,
}) resolvePluginPanelPresentation(
  PluginPanelDefModel panel,
  PluginUiOverrideModel? override,
) {
  final legacy = mapLegacyLocationToPlacementAndOpenMode(panel.location);
  final declaredPlacement = normalizePluginPlacement(panel.placement);
  final defaultPlacement =
      (declaredPlacement != null && declaredPlacement != 'message.actions')
      ? declaredPlacement
      : legacy.placement;
  final defaultOpenMode =
      normalizePluginOpenMode(panel.openMode) ?? legacy.openMode;
  final defaultDisplayMode =
      normalizePluginDisplayMode(panel.displayMode) ??
      defaultPluginDisplayModeForPlacement(defaultPlacement);

  final allowed = resolveAllowedPlacementsForPanel(panel);
  final rawOverridePlacement = override?.placement?.trim();
  final String placement;
  if (rawOverridePlacement == 'hidden') {
    placement = 'hidden';
  } else {
    final ov = normalizePluginPlacement(rawOverridePlacement);
    if (ov != null && (allowed.contains(ov) || ov == defaultPlacement)) {
      placement = ov;
    } else {
      placement = defaultPlacement;
    }
  }

  final openMode =
      normalizePluginOpenMode(override?.openMode) ?? defaultOpenMode;
  final displayMode =
      normalizePluginDisplayMode(override?.displayMode) ??
      (rawOverridePlacement != null &&
              normalizePluginDisplayMode(panel.displayMode) == null
          ? defaultPluginDisplayModeForPlacement(placement)
          : defaultDisplayMode);

  final location = switch (openMode) {
    'modal' => 'modal',
    'page' => 'page',
    _ => 'workspace-drawer',
  };

  return (
    placement: placement,
    openMode: openMode,
    displayMode: displayMode,
    location: location,
  );
}

bool matchesPluginWhenExpression(String? when, String? activeView) {
  final expr = when?.trim().toLowerCase() ?? '';
  if (expr.isEmpty || expr == 'always') return true;
  final view = (activeView ?? '').toLowerCase();
  if (expr == 'session' || expr == 'sessions') return view == 'sessions';
  if (expr == 'botgroup' || expr == 'botgroups') return view == 'botgroups';
  if (expr == 'workspace' || expr == 'workspace-open') {
    return view == 'sessions' || view == 'botgroups';
  }
  return true;
}

String? resolvePanelIdFromSlotAction({String? panelId, String? handler}) {
  if (panelId != null && panelId.trim().isNotEmpty) return panelId.trim();
  if (handler != null && handler.startsWith('panel:')) {
    final id = handler.substring('panel:'.length).trim();
    return id.isNotEmpty ? id : null;
  }
  return null;
}

/// 遥测低频轮询间隔：活跃可见且有运行中会话 2s，静默 8s，否则停止。
Duration? resolveTelemetryPollInterval({
  required bool hasActiveTelemetryPanels,
  required bool isVisible,
  required bool hasRunningSession,
}) {
  if (!hasActiveTelemetryPanels || !isVisible) return null;
  return hasRunningSession
      ? const Duration(seconds: 2)
      : const Duration(seconds: 8);
}

/// LRU 缓存最近激活的抽屉面板 key，最多保留 [maxAlive] 个实例避免内存膨胀。
List<String> touchPluginLruSlotKeys(
  List<String> current,
  String key, {
  int maxAlive = kMaxDrawerAlivePanels,
}) {
  final next = current.where((k) => k != key).toList(growable: true);
  next.add(key);
  if (next.length > maxAlive) {
    return next.sublist(next.length - maxAlive);
  }
  return next;
}

final class PluginPanelSlot {
  const PluginPanelSlot({
    required this.key,
    required this.plugin,
    required this.panel,
    required this.location,
    required this.placement,
    required this.openMode,
    required this.displayMode,
  });

  final String key;
  final UserPluginModel plugin;
  final PluginPanelDefModel panel;
  final String location;
  final String placement;
  final String openMode;
  final String displayMode;

  String get label =>
      panel.title.trim().isNotEmpty ? panel.title : plugin.name;
}

final class PluginCommandSlot {
  const PluginCommandSlot({
    required this.key,
    required this.plugin,
    required this.command,
  });

  final String key;
  final UserPluginModel plugin;
  final PluginCommandDefModel command;
}

final class ExtractedPluginSlots {
  const ExtractedPluginSlots({
    this.drawerPanels = const [],
    this.modalPanels = const [],
    this.pagePanels = const [],
    this.workspaceHeaderPanels = const [],
    this.sidebarNavPanels = const [],
    this.sidebarFooterPanels = const [],
    this.composerToolbarPanels = const [],
    this.statusBarPanels = const [],
    this.allPanels = const [],
    this.commands = const [],
  });

  final List<PluginPanelSlot> drawerPanels;
  final List<PluginPanelSlot> modalPanels;
  final List<PluginPanelSlot> pagePanels;
  final List<PluginPanelSlot> workspaceHeaderPanels;
  final List<PluginPanelSlot> sidebarNavPanels;
  final List<PluginPanelSlot> sidebarFooterPanels;
  final List<PluginPanelSlot> composerToolbarPanels;
  final List<PluginPanelSlot> statusBarPanels;
  final List<PluginPanelSlot> allPanels;
  final List<PluginCommandSlot> commands;

  PluginPanelSlot? findByKey(String? key) {
    if (key == null || key.isEmpty) return null;
    for (final slot in allPanels) {
      if (slot.key == key) return slot;
    }
    return null;
  }
}

ExtractedPluginSlots extractActivePluginSlots(
  List<UserPluginModel> plugins, {
  String? activeView,
}) {
  final drawerPanels = <PluginPanelSlot>[];
  final modalPanels = <PluginPanelSlot>[];
  final pagePanels = <PluginPanelSlot>[];
  final workspaceHeaderPanels = <PluginPanelSlot>[];
  final sidebarNavPanels = <PluginPanelSlot>[];
  final sidebarFooterPanels = <PluginPanelSlot>[];
  final composerToolbarPanels = <PluginPanelSlot>[];
  final statusBarPanels = <PluginPanelSlot>[];
  final allPanels = <PluginPanelSlot>[];
  final commands = <PluginCommandSlot>[];

  for (final plugin in plugins) {
    if (!isPluginRunnable(plugin)) continue;
    final caps = plugin.capabilities;
    if (caps == null) continue;
    final overrides = plugin.uiOverrides;

    for (final panel in caps.panels) {
      final key = makePluginPanelSlotKey(plugin.id, panel.id);
      final pres = resolvePluginPanelPresentation(panel, overrides[panel.id]);
      final slot = PluginPanelSlot(
        key: key,
        plugin: plugin,
        panel: panel,
        location: pres.location,
        placement: pres.placement,
        openMode: pres.openMode,
        displayMode: pres.displayMode,
      );
      allPanels.add(slot);

      if (pres.location == 'modal') {
        modalPanels.add(slot);
      } else if (pres.location == 'page') {
        pagePanels.add(slot);
      } else {
        drawerPanels.add(slot);
      }

      switch (pres.placement) {
        case 'workspace.header':
          workspaceHeaderPanels.add(slot);
        case 'sidebar.nav':
          sidebarNavPanels.add(slot);
        case 'sidebar.footer':
          sidebarFooterPanels.add(slot);
        case 'composer.toolbar':
          composerToolbarPanels.add(slot);
        case 'status.bar':
          statusBarPanels.add(slot);
      }
    }

    for (final cmd in caps.commands) {
      if (!matchesPluginWhenExpression(cmd.when, activeView)) continue;
      commands.add(
        PluginCommandSlot(
          key: '${plugin.id}:${cmd.id}',
          plugin: plugin,
          command: cmd,
        ),
      );
    }
  }

  return ExtractedPluginSlots(
    drawerPanels: drawerPanels,
    modalPanels: modalPanels,
    pagePanels: pagePanels,
    workspaceHeaderPanels: workspaceHeaderPanels,
    sidebarNavPanels: sidebarNavPanels,
    sidebarFooterPanels: sidebarFooterPanels,
    composerToolbarPanels: composerToolbarPanels,
    statusBarPanels: statusBarPanels,
    allPanels: allPanels,
    commands: commands,
  );
}
