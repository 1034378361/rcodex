import 'package:path/path.dart' as p;

import '../constants/default_paths.dart';

/// 文件系统授权根目录元数据条目（兼容旧 Gateway 仅返回 `roots: String[]`）。
class FilesystemRootItemModel {
  const FilesystemRootItemModel({
    required this.path,
    this.label = '',
    this.kind = 'configured',
    this.removable = false,
    this.writable = false,
  });

  final String path;
  final String label;
  final String kind;
  final bool removable;
  final bool writable;

  String get displayLabel {
    final trimmed = label.trim();
    if (trimmed.isNotEmpty) return trimmed;
    final clean = path.replaceAll('\\', '/').replaceAll(RegExp(r'/+$'), '');
    final parts = clean.split('/').where((s) => s.isNotEmpty).toList();
    return parts.isNotEmpty ? parts.last : path;
  }

  factory FilesystemRootItemModel.fromJson(Map<String, dynamic> json) {
    final rawPath = WorkspaceRootsModel.workspaceInputPath(
      json['path']?.toString() ?? '',
    );
    return FilesystemRootItemModel(
      path: rawPath,
      label: json['label']?.toString().trim() ?? '',
      kind: json['kind']?.toString().trim().isNotEmpty == true
          ? json['kind'].toString().trim()
          : 'configured',
      removable: json['removable'] == true,
      writable: json['writable'] == true,
    );
  }
}

class WorkspaceRootsModel {
  const WorkspaceRootsModel({
    required this.roots,
    required this.defaultRoot,
    this.items = const [],
    this.configuredRoots = const [],
  });

  final List<String> roots;
  final String defaultRoot;
  final List<FilesystemRootItemModel> items;
  final List<String> configuredRoots;

  bool coversPath(String path) =>
      roots.any((root) => rootCoversPath(root, path));

  // Gateway 和手机可能运行在不同系统，按远端根目录格式比较目录段。
  static bool rootCoversPath(String root, String path) {
    final windows = _isWindowsPath(root);
    if (windows != _isWindowsPath(path)) return false;
    final style = windows ? p.windows : p.posix;
    if (windows) {
      root = root.replaceAll('/', '\\');
      path = path.replaceAll('/', '\\');
    }
    if (!style.isAbsolute(root) ||
        !style.isAbsolute(path) ||
        style.isRootRelative(path)) {
      return false;
    }
    // 含上级跳转的路径可能穿过符号链接，只信任网关给出的真实路径。
    if (style.split(path).contains('..') || style.split(root).contains('..')) {
      return false;
    }
    return style.equals(root, path) || style.isWithin(root, path);
  }

  static bool _isWindowsPath(String path) =>
      path.startsWith('//') ||
      (p.windows.isAbsolute(path) && !p.windows.isRootRelative(path));

  // 保留绝对路径尾部属于目录名的空格；兼容旧网关带前后填充的路径。
  static String workspaceInputPath(String value) =>
      value.trimLeft() == value ? value : value.trim();

  factory WorkspaceRootsModel.fromJson(Map<String, dynamic> json) {
    final roots = ((json['roots'] as List?) ?? const [])
        .whereType<String>()
        .map(workspaceInputPath)
        .where((item) => item.trim().isNotEmpty)
        .toList(growable: false);
    final configuredRoots = ((json['configuredRoots'] as List?) ?? const [])
        .whereType<String>()
        .map(workspaceInputPath)
        .where((item) => item.trim().isNotEmpty)
        .toList(growable: false);
    final rawItems = json['items'];
    final parsedItems = rawItems is List
        ? rawItems
              .whereType<Map>()
              .map(
                (e) => FilesystemRootItemModel.fromJson(
                  e.cast<String, dynamic>(),
                ),
              )
              .where((item) => item.path.trim().isNotEmpty)
              .toList(growable: false)
        : [
            for (final root in roots)
              FilesystemRootItemModel(
                path: root,
                kind: configuredRoots.contains(root) ? 'configured' : 'builtin',
                removable: configuredRoots.contains(root),
              ),
          ];
    final effectiveRoots = roots.isNotEmpty
        ? roots
        : parsedItems.map((e) => e.path).toList(growable: false);
    final rawDefaultRoot = workspaceInputPath(
      json['defaultRoot'] as String? ?? '',
    );
    final defaultRoot = rawDefaultRoot.trim().isNotEmpty
        ? rawDefaultRoot
        : effectiveRoots.isNotEmpty
        ? effectiveRoots.first
        : defaultWorkspacePath;

    return WorkspaceRootsModel(
      roots: effectiveRoots,
      defaultRoot: defaultRoot,
      items: parsedItems,
      configuredRoots: configuredRoots.isNotEmpty
          ? configuredRoots
          : parsedItems
                .where((e) => e.removable)
                .map((e) => e.path)
                .toList(growable: false),
    );
  }

  factory WorkspaceRootsModel.fallback() {
    return const WorkspaceRootsModel(
      roots: [defaultWorkspacePath],
      defaultRoot: defaultWorkspacePath,
    );
  }

  factory WorkspaceRootsModel.fromRoots(List<String> roots) {
    return WorkspaceRootsModel.fromJson({'roots': roots});
  }
}
