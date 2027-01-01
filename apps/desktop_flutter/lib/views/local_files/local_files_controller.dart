/// 「本地文件」一级视图控制器：多根分组、默认零展开懒加载分页（limit=200）、
/// 250ms 搜索防抖 + `requestEpoch` 防竞态、敏感文件分类与 Windows/macOS 路径拼接兼容。
library;

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:path/path.dart' as p;
import 'package:rcodex_protocol/models/directory_entry.dart';
import 'package:rcodex_protocol/models/workspace_directory_page.dart';
import 'package:rcodex_protocol/models/workspace_file_reference.dart';
import 'package:rcodex_protocol/models/workspace_roots.dart';

const int kLocalFilesPageLimit = 200;
const Duration kLocalFilesSearchDebounce = Duration(milliseconds: 250);

final RegExp _sensitiveNamePattern = RegExp(
  r'(^\.env($|\.)|\.pem$|\.key$|^id_rsa|^id_ed25519|credentials\.json$|\.pfx$|\.p12$)',
  caseSensitive: false,
);

bool isSensitiveLocalFileName(String name) =>
    _sensitiveNamePattern.hasMatch(name.trim());

/// 按根目录风格（Windows 盘符/UNC vs POSIX）安全拼接绝对路径，保留中文与盘符。
String joinLocalFilesystemPath(String rootPath, String relativePath) {
  final root = rootPath.trim();
  final rel = relativePath.trim();
  if (rel.isEmpty) return root;
  final isWin = root.startsWith(r'\\') ||
      root.startsWith('//') ||
      RegExp(r'^[A-Za-z]:[\\/]').hasMatch(root);
  if (isWin) {
    final normalizedRoot = root.replaceAll('/', '\\');
    final normalizedRel = rel.replaceAll('/', '\\');
    return p.windows.normalize(p.windows.join(normalizedRoot, normalizedRel));
  }
  return p.posix.normalize(p.posix.join(root, rel));
}

typedef LocalRootsLoader = Future<WorkspaceRootsModel> Function();
typedef LocalPlacesLoader = Future<List<FilesystemPlaceModel>> Function();
typedef LocalPageLoader = Future<WorkspaceDirectoryPageModel> Function({
  required String rootPath,
  required String path,
  required String sort,
  required int offset,
  required int limit,
  required bool refresh,
});
typedef LocalSearchLoader = Future<List<WorkspaceFileReferenceModel>> Function({
  required String rootPath,
  required String query,
});

final class LocalFolderNodeState {
  const LocalFolderNodeState({
    this.entries = const [],
    this.total = 0,
    this.hasMore = false,
    this.nextOffset,
    this.loading = false,
    this.error,
  });

  final List<DirectoryEntryModel> entries;
  final int total;
  final bool hasMore;
  final int? nextOffset;
  final bool loading;
  final String? error;
}

final class LocalFilesController extends ChangeNotifier {
  LocalFilesController({
    required this.loadRoots,
    required this.loadPlaces,
    required this.loadPage,
    required this.searchFiles,
  });

  final LocalRootsLoader loadRoots;
  final LocalPlacesLoader loadPlaces;
  final LocalPageLoader loadPage;
  final LocalSearchLoader searchFiles;

  WorkspaceRootsModel _roots = const WorkspaceRootsModel(roots: [], defaultRoot: '');
  List<FilesystemPlaceModel> _places = const [];
  String? _activeRoot;
  String _sort = 'name';
  String _searchQuery = '';
  bool _loadingRoots = false;
  bool _searching = false;
  String? _rootsError;
  String? _searchError;
  List<WorkspaceFileReferenceModel> _searchResults = const [];
  final Set<String> _expanded = {};
  final Map<String, LocalFolderNodeState> _nodes = {};
  DirectoryEntryModel? _selectedEntry;

  int _requestEpoch = 0;
  int _searchEpoch = 0;
  Timer? _searchDebounce;
  bool _disposed = false;

  WorkspaceRootsModel get roots => _roots;
  List<FilesystemPlaceModel> get places => _places;
  String? get activeRoot => _activeRoot;
  String get sort => _sort;
  String get searchQuery => _searchQuery;
  bool get loadingRoots => _loadingRoots;
  bool get searching => _searching;
  String? get rootsError => _rootsError;
  String? get searchError => _searchError;
  List<WorkspaceFileReferenceModel> get searchResults => _searchResults;
  Set<String> get expanded => Set.unmodifiable(_expanded);
  Map<String, LocalFolderNodeState> get nodes => Map.unmodifiable(_nodes);
  DirectoryEntryModel? get selectedEntry => _selectedEntry;

  /// 初始化根目录与快捷目录列表；**默认不自动展开或选中任何目录**，防止大目录冷启卡顿。
  Future<void> initialize() async {
    _loadingRoots = true;
    _rootsError = null;
    _emit();
    try {
      final results = await Future.wait<Object?>([
        loadRoots(),
        loadPlaces().catchError((Object _) => const <FilesystemPlaceModel>[]),
      ]);
      if (_disposed) return;
      _roots = results[0] as WorkspaceRootsModel;
      _places = results[1] as List<FilesystemPlaceModel>;
      _loadingRoots = false;
      _emit();
    } catch (err) {
      if (_disposed) return;
      _loadingRoots = false;
      _rootsError = err.toString().replaceFirst('Exception: ', '');
      _emit();
    }
  }

  /// 切换当前根目录：递增 `requestEpoch` 丢弃在途旧响应并重置搜索与展开态。
  Future<void> selectRoot(String rootPath) async {
    final trimmed = rootPath.trim();
    if (trimmed.isEmpty) return;
    _requestEpoch++;
    _searchEpoch++;
    _searchDebounce?.cancel();
    _activeRoot = trimmed;
    _searchQuery = '';
    _searchResults = const [];
    _searchError = null;
    _searching = false;
    _expanded.clear();
    _nodes.clear();
    _selectedEntry = null;
    await loadDirectory('', refresh: false);
  }

  void setSort(String nextSort) {
    if (nextSort == _sort) return;
    _sort = nextSort;
    if (_activeRoot != null) {
      _requestEpoch++;
      _nodes.clear();
      _expanded.clear();
      unawaited(loadDirectory('', refresh: true));
    } else {
      _emit();
    }
  }

  void collapseAll() {
    _expanded.clear();
    _emit();
  }

  void selectEntry(DirectoryEntryModel entry) {
    _selectedEntry = entry;
    _emit();
  }

  Future<void> toggleFolder(String relativePath) async {
    if (_expanded.remove(relativePath)) {
      _emit();
      return;
    }
    _expanded.add(relativePath);
    if (!_nodes.containsKey(relativePath)) {
      await loadDirectory(relativePath);
    } else {
      _emit();
    }
  }

  Future<void> loadDirectory(
    String relativePath, {
    bool loadMore = false,
    bool refresh = false,
  }) async {
    final root = _activeRoot;
    if (root == null) return;
    final epoch = _requestEpoch;
    final prev = _nodes[relativePath] ?? const LocalFolderNodeState();
    final offset = loadMore ? (prev.nextOffset ?? prev.entries.length) : 0;
    _nodes[relativePath] = LocalFolderNodeState(
      entries: loadMore ? prev.entries : const [],
      total: prev.total,
      hasMore: prev.hasMore,
      nextOffset: prev.nextOffset,
      loading: true,
    );
    _emit();

    try {
      final page = await loadPage(
        rootPath: root,
        path: relativePath,
        sort: _sort,
        offset: offset,
        limit: kLocalFilesPageLimit,
        refresh: refresh,
      );
      if (_disposed || epoch != _requestEpoch || _activeRoot != root) return;
      _nodes[relativePath] = LocalFolderNodeState(
        entries: loadMore ? [...prev.entries, ...page.entries] : page.entries,
        total: page.total,
        hasMore: page.hasMore,
        nextOffset: page.nextOffset,
        loading: false,
      );
      _emit();
    } catch (err) {
      if (_disposed || epoch != _requestEpoch || _activeRoot != root) return;
      _nodes[relativePath] = LocalFolderNodeState(
        entries: prev.entries,
        total: prev.total,
        hasMore: prev.hasMore,
        nextOffset: prev.nextOffset,
        loading: false,
        error: classifySensitiveOrReadError(err),
      );
      _emit();
    }
  }

  void updateSearchQuery(String query) {
    _searchDebounce?.cancel();
    _searchEpoch++;
    _searchQuery = query;
    final trimmed = query.trim();
    if (trimmed.isEmpty) {
      _searchResults = const [];
      _searchError = null;
      _searching = false;
      _emit();
      return;
    }
    _searching = true;
    _emit();
    final rootEpoch = _requestEpoch;
    final searchEpoch = _searchEpoch;
    _searchDebounce = Timer(kLocalFilesSearchDebounce, () {
      unawaited(_runSearch(trimmed, rootEpoch, searchEpoch));
    });
  }

  Future<void> _runSearch(String query, int rootEpoch, int searchEpoch) async {
    final root = _activeRoot;
    if (root == null ||
        _disposed ||
        rootEpoch != _requestEpoch ||
        searchEpoch != _searchEpoch) {
      return;
    }
    try {
      final hits = await searchFiles(rootPath: root, query: query);
      if (_disposed ||
          rootEpoch != _requestEpoch ||
          searchEpoch != _searchEpoch ||
          _activeRoot != root) {
        return;
      }
      _searchResults = hits;
      _searchError = null;
      _searching = false;
      _emit();
    } catch (err) {
      if (_disposed ||
          rootEpoch != _requestEpoch ||
          searchEpoch != _searchEpoch ||
          _activeRoot != root) {
        return;
      }
      _searchError = err.toString().replaceFirst('Exception: ', '');
      _searching = false;
      _emit();
    }
  }

  static String classifySensitiveOrReadError(Object error) {
    final msg = error.toString().replaceFirst('Exception: ', '');
    final lower = msg.toLowerCase();
    if (lower.contains('sensitive') ||
        lower.contains('forbidden') ||
        lower.contains('403') ||
        msg.contains('敏感')) {
      return '受安全策略保护，该目录或文件禁止读取。';
    }
    return msg;
  }

  void applyUpdatedRoots(WorkspaceRootsModel updated, {String? removedPath}) {
    _roots = updated;
    if (removedPath != null && _activeRoot == removedPath) {
      _activeRoot = null;
      _expanded.clear();
      _nodes.clear();
      _selectedEntry = null;
    }
    _emit();
  }

  void _emit() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _searchDebounce?.cancel();
    super.dispose();
  }
}
