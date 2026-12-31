/// 系统存储管理与托管工作区根目录协议模型（对齐 Gateway `/console-api/system/storage/*` 与 `/managed-workspace-root`）。
library;

import 'dart:math' as math;

class StorageDiskModel {
  const StorageDiskModel({
    this.lowSpace = false,
    this.checkedAt = '',
    this.path = '',
    this.label = '',
    this.totalBytes = 0,
    this.usedBytes = 0,
    this.freeBytes = 0,
    this.usedPercent = 0,
  });

  final bool lowSpace;
  final String checkedAt;
  final String path;
  final String label;
  final int totalBytes;
  final int usedBytes;
  final int freeBytes;
  final double usedPercent;

  factory StorageDiskModel.fromJson(Map<String, dynamic> json) =>
      StorageDiskModel(
        lowSpace: json['lowSpace'] == true,
        checkedAt: json['checkedAt']?.toString().trim() ?? '',
        path: json['path']?.toString().trim() ?? '',
        label: json['label']?.toString().trim() ?? '',
        totalBytes: _nonNegBytes(json['totalBytes']),
        usedBytes: _nonNegBytes(json['usedBytes']),
        freeBytes: _nonNegBytes(json['freeBytes']),
        usedPercent: json['usedPercent'] is num
            ? (json['usedPercent'] as num).toDouble().clamp(0, 100)
            : 0,
      );
}

class StoragePolicyModel {
  const StoragePolicyModel({
    this.autoReclaimWorktrees = false,
    this.worktreeIdleDays = 14,
    this.keepPluginVersions = 2,
    this.compressColdArchives = false,
  });

  final bool autoReclaimWorktrees;
  final int worktreeIdleDays;
  final int keepPluginVersions;
  final bool compressColdArchives;

  Map<String, dynamic> toJson() => {
    'autoReclaimWorktrees': autoReclaimWorktrees,
    'worktreeIdleDays': worktreeIdleDays,
    'keepPluginVersions': keepPluginVersions,
    'compressColdArchives': compressColdArchives,
  };

  factory StoragePolicyModel.fromJson(Map<String, dynamic> json) =>
      StoragePolicyModel(
        autoReclaimWorktrees: json['autoReclaimWorktrees'] == true,
        worktreeIdleDays: _intOr(json['worktreeIdleDays'], 14).clamp(1, 365),
        keepPluginVersions: _intOr(json['keepPluginVersions'], 2).clamp(1, 20),
        compressColdArchives: json['compressColdArchives'] == true,
      );
}

class StorageCategoryTopItemModel {
  const StorageCategoryTopItemModel({
    required this.id,
    required this.label,
    required this.path,
    required this.bytes,
    this.version,
    this.lastModifiedAt,
    this.active = false,
  });

  final String id;
  final String label;
  final String path;
  final int bytes;
  final String? version;
  final String? lastModifiedAt;
  final bool active;

  factory StorageCategoryTopItemModel.fromJson(Map<String, dynamic> json) =>
      StorageCategoryTopItemModel(
        id: json['id']?.toString().trim() ?? '',
        label: json['label']?.toString().trim() ?? '',
        path: json['path']?.toString().trim() ?? '',
        bytes: _nonNegBytes(json['bytes']),
        version: json['version']?.toString().trim(),
        lastModifiedAt: json['lastModifiedAt']?.toString().trim(),
        active: json['active'] == true,
      );
}

class StorageCategoryModel {
  const StorageCategoryModel({
    required this.id,
    required this.label,
    required this.bytes,
    this.fileCount = 0,
    this.reclaimableBytes = 0,
    this.autoCleanable = false,
    this.riskLevel = 'caution',
    this.topItems = const [],
  });

  final String id;
  final String label;
  final int bytes;
  final int fileCount;
  final int reclaimableBytes;
  final bool autoCleanable;
  final String riskLevel;
  final List<StorageCategoryTopItemModel> topItems;

  /// 安全清理白名单判定：仅 autoCleanable && safe && 可回收 > 0 允许勾选。
  bool get isSafeCleanCandidate =>
      autoCleanable && riskLevel == 'safe' && reclaimableBytes > 0;

  factory StorageCategoryModel.fromJson(Map<String, dynamic> json) =>
      StorageCategoryModel(
        id: json['id']?.toString().trim() ?? '',
        label: json['label']?.toString().trim() ?? '',
        bytes: _nonNegBytes(json['bytes']),
        fileCount: _nonNegBytes(json['fileCount']),
        reclaimableBytes: _nonNegBytes(json['reclaimableBytes']),
        autoCleanable: json['autoCleanable'] == true,
        riskLevel: json['riskLevel']?.toString().trim() ?? 'caution',
        topItems: json['topItems'] is List
            ? (json['topItems'] as List)
                  .whereType<Map>()
                  .map(
                    (e) => StorageCategoryTopItemModel.fromJson(
                      Map<String, dynamic>.from(e),
                    ),
                  )
                  .toList(growable: false)
            : const [],
      );
}

class StorageSummaryModel {
  const StorageSummaryModel({
    this.scannedAt = '',
    this.scanning = false,
    this.stale = false,
    this.disk,
    this.rcodexTotalBytes = 0,
    this.reclaimableBytes = 0,
    this.categories = const [],
    this.policy = const StoragePolicyModel(),
  });

  final String scannedAt;
  final bool scanning;
  final bool stale;
  final StorageDiskModel? disk;
  final int rcodexTotalBytes;
  final int reclaimableBytes;
  final List<StorageCategoryModel> categories;
  final StoragePolicyModel policy;

  factory StorageSummaryModel.fromJson(Map<String, dynamic> json) =>
      StorageSummaryModel(
        scannedAt: json['scannedAt']?.toString().trim() ?? '',
        scanning: json['scanning'] == true,
        stale: json['stale'] == true,
        disk: json['disk'] is Map
            ? StorageDiskModel.fromJson(
                Map<String, dynamic>.from(json['disk'] as Map),
              )
            : null,
        rcodexTotalBytes: _nonNegBytes(json['rcodexTotalBytes']),
        reclaimableBytes: _nonNegBytes(json['reclaimableBytes']),
        categories: json['categories'] is List
            ? (json['categories'] as List)
                  .whereType<Map>()
                  .map(
                    (e) => StorageCategoryModel.fromJson(
                      Map<String, dynamic>.from(e),
                    ),
                  )
                  .toList(growable: false)
            : const [],
        policy: json['policy'] is Map
            ? StoragePolicyModel.fromJson(
                Map<String, dynamic>.from(json['policy'] as Map),
              )
            : const StoragePolicyModel(),
      );
}

class StorageCleanupPlannedItemModel {
  const StorageCleanupPlannedItemModel({
    required this.categoryId,
    required this.label,
    required this.path,
    required this.bytes,
  });

  final String categoryId;
  final String label;
  final String path;
  final int bytes;

  factory StorageCleanupPlannedItemModel.fromJson(Map<String, dynamic> json) =>
      StorageCleanupPlannedItemModel(
        categoryId: json['categoryId']?.toString().trim() ?? '',
        label: json['label']?.toString().trim() ?? '',
        path: json['path']?.toString().trim() ?? '',
        bytes: _nonNegBytes(json['bytes']),
      );
}

class StorageCleanupResponseModel {
  const StorageCleanupResponseModel({
    required this.mode,
    this.estimatedBytes = 0,
    this.reclaimedBytes = 0,
    this.deletedCount = 0,
    this.plannedItems = const [],
    this.totalPlannedCount = 0,
    this.errors = const [],
  });

  final String mode;
  final int estimatedBytes;
  final int reclaimedBytes;
  final int deletedCount;
  final List<StorageCleanupPlannedItemModel> plannedItems;
  final int totalPlannedCount;
  final List<String> errors;

  factory StorageCleanupResponseModel.fromJson(Map<String, dynamic> json) =>
      StorageCleanupResponseModel(
        mode: json['mode']?.toString().trim() ?? 'dry_run',
        estimatedBytes: _nonNegBytes(json['estimatedBytes']),
        reclaimedBytes: _nonNegBytes(json['reclaimedBytes']),
        deletedCount: _nonNegBytes(json['deletedCount']),
        plannedItems: json['plannedItems'] is List
            ? (json['plannedItems'] as List)
                  .whereType<Map>()
                  .map(
                    (e) => StorageCleanupPlannedItemModel.fromJson(
                      Map<String, dynamic>.from(e),
                    ),
                  )
                  .toList(growable: false)
            : const [],
        totalPlannedCount: _nonNegBytes(json['totalPlannedCount']),
        errors: json['errors'] is List
            ? (json['errors'] as List).map((e) => e.toString()).toList()
            : const [],
      );
}

class ManagedWorkspaceRootSnapshotModel {
  const ManagedWorkspaceRootSnapshotModel({
    this.managedWorkspaceRoot,
    this.defaultDataDir = '',
    this.effectiveRoot = '',
    this.isDefault = true,
    this.writable = true,
    this.freeBytes = 0,
    this.totalBytes = 0,
    this.historicalRoots = const [],
    this.updatedAt = '',
  });

  final String? managedWorkspaceRoot;
  final String defaultDataDir;
  final String effectiveRoot;
  final bool isDefault;
  final bool writable;
  final int freeBytes;
  final int totalBytes;
  final List<String> historicalRoots;
  final String updatedAt;

  factory ManagedWorkspaceRootSnapshotModel.fromJson(
    Map<String, dynamic> json,
  ) {
    final disk = json['disk'] is Map
        ? Map<String, dynamic>.from(json['disk'] as Map)
        : null;
    final rawManaged = json['managedWorkspaceRoot']?.toString().trim();
    return ManagedWorkspaceRootSnapshotModel(
      managedWorkspaceRoot: rawManaged != null && rawManaged.isNotEmpty
          ? rawManaged
          : null,
      defaultDataDir: json['defaultDataDir']?.toString().trim() ?? '',
      effectiveRoot: json['effectiveRoot']?.toString().trim() ?? '',
      isDefault: json['isDefault'] != false,
      writable: json['writable'] != false,
      freeBytes: disk != null ? _nonNegBytes(disk['freeBytes']) : 0,
      totalBytes: disk != null ? _nonNegBytes(disk['totalBytes']) : 0,
      historicalRoots: json['historicalRoots'] is List
          ? (json['historicalRoots'] as List)
                .map((e) => e.toString().trim())
                .where((e) => e.isNotEmpty)
                .toList(growable: false)
          : const [],
      updatedAt: json['updatedAt']?.toString().trim() ?? '',
    );
  }
}

/// 等宽友好的磁盘容量格式化。
String formatDiskSpaceLabel(int bytes) {
  final safe = math.max(0, bytes);
  if (safe < 1024) return '$safe B';
  final kb = safe / 1024;
  if (kb < 1024) return '${kb.toStringAsFixed(1)} KB';
  final mb = kb / 1024;
  if (mb < 1024) return '${mb.toStringAsFixed(1)} MB';
  final gb = mb / 1024;
  if (gb < 1024) return '${gb.toStringAsFixed(2)} GB';
  return '${(gb / 1024).toStringAsFixed(2)} TB';
}

final RegExp _winDriveAbsRe = RegExp(r'^[A-Za-z]:[\\/]');
final RegExp _winPureDriveRe = RegExp(r'^[A-Za-z]:[\\/]*$');
final RegExp _winUncRe = RegExp(r'^(\\\\|//)');
final RegExp _winForbiddenRe = RegExp(
  r'^[A-Za-z]:[\\/](windows|program files|program files \(x86\)|programdata)([\\/]|$)',
  caseSensitive: false,
);
const List<String> _posixForbidden = [
  '/etc',
  '/usr',
  '/bin',
  '/sbin',
  '/lib',
  '/lib64',
  '/var',
  '/proc',
  '/sys',
  '/dev',
  '/boot',
  '/root',
  '/System',
  '/Library',
  '/Applications',
];

/// 跨平台托管工作区路径规范化与安全校验（兼容 Windows 盘符/反斜杠、UNC、macOS POSIX 与中文路径）。
({String? normalized, String? error}) normalizeManagedWorkspacePath(String raw) {
  final trimmed = raw.trim();
  if (trimmed.isEmpty) return (normalized: null, error: '路径不能为空');
  if (trimmed.length > 4096) return (normalized: null, error: '路径长度超过限制');
  if (trimmed.contains('\u0000')) {
    return (normalized: null, error: '路径包含非法控制字符');
  }
  if (_winUncRe.hasMatch(trimmed)) {
    final cleaned = trimmed.replaceAll('/', '\\').replaceAll(RegExp(r'\\+$'), '');
    final parts = cleaned
        .replaceFirst(RegExp(r'^\\+'), '')
        .split('\\')
        .where((e) => e.isNotEmpty)
        .toList();
    if (parts.length < 2) {
      return (normalized: null, error: 'UNC 路径至少需包含 \\\\主机\\共享目录');
    }
    return (normalized: cleaned, error: null);
  }
  if (_winDriveAbsRe.hasMatch(trimmed)) {
    var win = trimmed.replaceAll('/', '\\');
    if (_winPureDriveRe.hasMatch(win)) {
      return (normalized: null, error: '不能直接使用纯盘符根目录，请指定一级子目录（如 D:\\rCodex）');
    }
    win = win.replaceAll(RegExp(r'\\+$'), '');
    if (_winForbiddenRe.hasMatch(win)) {
      return (normalized: null, error: '不能使用 Windows 系统敏感目录');
    }
    return (normalized: win, error: null);
  }
  if (trimmed.startsWith('/')) {
    var posix = trimmed.replaceAll(RegExp(r'/+$'), '');
    if (posix.isEmpty) return (normalized: null, error: '不能直接使用根目录 /');
    for (final bad in _posixForbidden) {
      if (posix == bad || posix.startsWith('$bad/')) {
        return (normalized: null, error: '不能使用系统敏感目录 $bad');
      }
    }
    return (normalized: posix, error: null);
  }
  return (normalized: null, error: '请输入绝对路径（如 /data/rCodex 或 D:\\rCodex）');
}

int _nonNegBytes(Object? raw) {
  final val = _intOr(raw, 0);
  return val < 0 ? 0 : val;
}

int _intOr(Object? raw, int fallback) {
  if (raw is int) return raw;
  if (raw is num) return raw.round();
  return int.tryParse(raw?.toString() ?? '') ?? fallback;
}
