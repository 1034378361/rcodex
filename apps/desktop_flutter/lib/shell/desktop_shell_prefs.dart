/// 壳层 UI 偏好持久化模型与适配器（对齐 Wave 1 §3.1 键名与向后兼容默认值）。
library;

import '../platform/desktop_window.dart';

const String kPrefSidebarCollapsedGroups = 'sidebarCollapsedGroups';
const String kPrefQuotaStatusBarVisible = 'quotaStatusBarVisible';
const String kPrefDirectoryCollapsedByView = 'directoryCollapsedByView';
const String kPrefLauncherPrefsBySpace = 'launcherPrefsBySpace';
const String kPrefLauncherDraftBySpace = 'launcherDraftBySpace';

const List<String> kDesktopDirectoryViews = [
  'sessions',
  'bots',
  'botgroups',
  'localFiles',
];

final class DesktopShellPrefs {
  const DesktopShellPrefs({
    this.sidebarCollapsedGroups = const {},
    this.quotaStatusBarVisible = true,
    this.directoryCollapsedByView = const {},
    this.launcherPrefsBySpace = const {},
    this.launcherDraftBySpace = const {},
  });

  final Set<String> sidebarCollapsedGroups;
  final bool quotaStatusBarVisible;
  final Map<String, bool> directoryCollapsedByView;
  final Map<String, Map<String, dynamic>> launcherPrefsBySpace;
  final Map<String, Map<String, dynamic>> launcherDraftBySpace;

  bool isGroupCollapsed(String groupId) =>
      sidebarCollapsedGroups.contains(groupId);

  bool isDirectoryCollapsed(String viewKey) =>
      directoryCollapsedByView[viewKey] == true;

  DesktopShellPrefs withGroupCollapsed(String groupId, bool collapsed) {
    final next = Set<String>.from(sidebarCollapsedGroups);
    if (collapsed) {
      next.add(groupId);
    } else {
      next.remove(groupId);
    }
    return copyWith(sidebarCollapsedGroups: Set.unmodifiable(next));
  }

  DesktopShellPrefs withQuotaStatusBarVisible(bool visible) =>
      copyWith(quotaStatusBarVisible: visible);

  DesktopShellPrefs withDirectoryCollapsed(String viewKey, bool collapsed) {
    final next = Map<String, bool>.from(directoryCollapsedByView);
    next[viewKey] = collapsed;
    return copyWith(directoryCollapsedByView: Map.unmodifiable(next));
  }

  DesktopShellPrefs copyWith({
    Set<String>? sidebarCollapsedGroups,
    bool? quotaStatusBarVisible,
    Map<String, bool>? directoryCollapsedByView,
    Map<String, Map<String, dynamic>>? launcherPrefsBySpace,
    Map<String, Map<String, dynamic>>? launcherDraftBySpace,
  }) => DesktopShellPrefs(
    sidebarCollapsedGroups:
        sidebarCollapsedGroups ?? this.sidebarCollapsedGroups,
    quotaStatusBarVisible: quotaStatusBarVisible ?? this.quotaStatusBarVisible,
    directoryCollapsedByView:
        directoryCollapsedByView ?? this.directoryCollapsedByView,
    launcherPrefsBySpace: launcherPrefsBySpace ?? this.launcherPrefsBySpace,
    launcherDraftBySpace: launcherDraftBySpace ?? this.launcherDraftBySpace,
  );

  /// 兼容缺失/损坏/历史字段的宽容反序列化。
  factory DesktopShellPrefs.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const DesktopShellPrefs();
    final rawCollapsed = json[kPrefSidebarCollapsedGroups];
    final collapsedSet = <String>{};
    if (rawCollapsed is List) {
      for (final item in rawCollapsed) {
        if (item is String && item.trim().isNotEmpty) {
          collapsedSet.add(item.trim());
        }
      }
    }

    final rawDir = json[kPrefDirectoryCollapsedByView];
    final dirMap = <String, bool>{
      for (final view in kDesktopDirectoryViews) view: false,
    };
    if (rawDir is Map) {
      for (final entry in rawDir.entries) {
        final key = entry.key.toString();
        if (entry.value is bool) dirMap[key] = entry.value as bool;
      }
    }

    Map<String, Map<String, dynamic>> parseSpaceMap(Object? raw) {
      if (raw is! Map) return const {};
      final out = <String, Map<String, dynamic>>{};
      for (final entry in raw.entries) {
        final spaceKey = entry.key.toString().trim();
        if (spaceKey.isEmpty || entry.value is! Map) continue;
        out[spaceKey] = Map<String, dynamic>.from(
          (entry.value as Map).cast<String, dynamic>(),
        );
      }
      return Map.unmodifiable(out);
    }

    final rawQuotaVisible = json[kPrefQuotaStatusBarVisible];
    return DesktopShellPrefs(
      sidebarCollapsedGroups: Set.unmodifiable(collapsedSet),
      quotaStatusBarVisible: rawQuotaVisible is bool ? rawQuotaVisible : true,
      directoryCollapsedByView: Map.unmodifiable(dirMap),
      launcherPrefsBySpace: parseSpaceMap(json[kPrefLauncherPrefsBySpace]),
      launcherDraftBySpace: parseSpaceMap(json[kPrefLauncherDraftBySpace]),
    );
  }

  Map<String, dynamic> toJson() => {
    kPrefSidebarCollapsedGroups: sidebarCollapsedGroups.toList(growable: false),
    kPrefQuotaStatusBarVisible: quotaStatusBarVisible,
    kPrefDirectoryCollapsedByView: {
      for (final view in kDesktopDirectoryViews)
        view: directoryCollapsedByView[view] == true,
      for (final entry in directoryCollapsedByView.entries)
        if (!kDesktopDirectoryViews.contains(entry.key))
          entry.key: entry.value,
    },
    if (launcherPrefsBySpace.isNotEmpty)
      kPrefLauncherPrefsBySpace: launcherPrefsBySpace,
    if (launcherDraftBySpace.isNotEmpty)
      kPrefLauncherDraftBySpace: launcherDraftBySpace,
  };

  /// 从 [DesktopWindow] 扩展偏好空间读取。
  static DesktopShellPrefs loadFromWindow(DesktopWindow? window) {
    if (window == null) return const DesktopShellPrefs();
    return DesktopShellPrefs.fromJson({
      kPrefSidebarCollapsedGroups:
          window.readExtraPreference(kPrefSidebarCollapsedGroups),
      kPrefQuotaStatusBarVisible:
          window.readExtraPreference(kPrefQuotaStatusBarVisible),
      kPrefDirectoryCollapsedByView:
          window.readExtraPreference(kPrefDirectoryCollapsedByView),
      kPrefLauncherPrefsBySpace:
          window.readExtraPreference(kPrefLauncherPrefsBySpace),
      kPrefLauncherDraftBySpace:
          window.readExtraPreference(kPrefLauncherDraftBySpace),
    });
  }

  /// 写回 [DesktopWindow] 原子落盘队列。
  void saveToWindow(DesktopWindow? window) {
    if (window == null) return;
    final json = toJson();
    window.writeExtraPreference(
      kPrefSidebarCollapsedGroups,
      json[kPrefSidebarCollapsedGroups],
    );
    window.writeExtraPreference(
      kPrefQuotaStatusBarVisible,
      json[kPrefQuotaStatusBarVisible],
    );
    window.writeExtraPreference(
      kPrefDirectoryCollapsedByView,
      json[kPrefDirectoryCollapsedByView],
    );
    if (launcherPrefsBySpace.isNotEmpty) {
      window.writeExtraPreference(
        kPrefLauncherPrefsBySpace,
        json[kPrefLauncherPrefsBySpace],
      );
    }
    if (launcherDraftBySpace.isNotEmpty) {
      window.writeExtraPreference(
        kPrefLauncherDraftBySpace,
        json[kPrefLauncherDraftBySpace],
      );
    }
  }
}

/// 分组折叠态聚合计数与圆点优先级（warning/badge > danger > accent > info）。
enum DesktopGroupBadgeTone { none, info, accent, danger, warning }

typedef DesktopGroupCollapsedSummary = ({
  int count,
  bool showDot,
  DesktopGroupBadgeTone dotTone,
});

DesktopGroupCollapsedSummary summarizeCollapsedNavGroup({
  required Iterable<({int badgeCount, bool warningDot, DesktopGroupBadgeTone tone})>
      items,
}) {
  var totalPending = 0;
  var itemCount = 0;
  var bestTone = DesktopGroupBadgeTone.none;

  void promote(DesktopGroupBadgeTone candidate) {
    if (candidate.index > bestTone.index) bestTone = candidate;
  }

  for (final item in items) {
    itemCount += 1;
    if (item.badgeCount > 0) {
      totalPending += item.badgeCount;
      promote(DesktopGroupBadgeTone.warning);
    }
    if (item.warningDot) {
      promote(
        item.tone == DesktopGroupBadgeTone.none
            ? DesktopGroupBadgeTone.warning
            : item.tone,
      );
    }
  }

  return (
    count: totalPending > 0 ? totalPending : itemCount,
    showDot: bestTone != DesktopGroupBadgeTone.none,
    dotTone: bestTone,
  );
}
