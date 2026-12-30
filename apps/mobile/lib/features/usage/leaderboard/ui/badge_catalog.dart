part of 'badge_sculpture.dart';

const String kLeaderboardBadgeCatalogAssetPath =
    'assets/leaderboard/catalog.json';

/// 允许渲染的 SVG 白名单标签（与 Console V3 矢量表严格同源）。
const Set<String> _kAllowedSvgTags = <String>{
  'defs',
  'linearGradient',
  'stop',
  'polygon',
  'path',
  'circle',
  'ellipse',
  'rect',
};

/// React 驼峰属性名到标准 SVG 属性名的映射表。
const Map<String, String> _kSvgAttrMapping = <String, String>{
  'id': 'id',
  'offset': 'offset',
  'stopColor': 'stop-color',
  'stopOpacity': 'stop-opacity',
  'x1': 'x1',
  'y1': 'y1',
  'x2': 'x2',
  'y2': 'y2',
  'gradientUnits': 'gradientUnits',
  'gradientTransform': 'gradientTransform',
  'points': 'points',
  'd': 'd',
  'cx': 'cx',
  'cy': 'cy',
  'r': 'r',
  'rx': 'rx',
  'ry': 'ry',
  'x': 'x',
  'y': 'y',
  'width': 'width',
  'height': 'height',
  'fill': 'fill',
  'fillOpacity': 'fill-opacity',
  'fillRule': 'fill-rule',
  'stroke': 'stroke',
  'strokeWidth': 'stroke-width',
  'strokeLinecap': 'stroke-linecap',
  'strokeLinejoin': 'stroke-linejoin',
  'strokeOpacity': 'stroke-opacity',
  'strokeDasharray': 'stroke-dasharray',
  'opacity': 'opacity',
  'transform': 'transform',
};

/// 单个矢量节点定义。
class LeaderboardSvgNode {
  const LeaderboardSvgNode({
    required this.tag,
    required this.attrs,
    required this.children,
  });

  final String tag;
  final Map<String, String> attrs;
  final List<int> children;

  bool get isLargeDetailOnly => attrs['className'] == 'rcb-detail-lg';
}

/// 单个荣誉/段位/王冠图案及其全部帧索引。
class LeaderboardBadgeShape {
  const LeaderboardBadgeShape({
    required this.id,
    required this.index,
    required this.name,
    required this.frames,
  });

  final String id;
  final int index;
  final String name;
  final List<List<int>> frames;
}

/// 排行榜 V3 雕塑本地同源目录（按需加载一次，支持测试注入）。
class LeaderboardBadgeCatalog {
  LeaderboardBadgeCatalog._({
    required this.sourceSha256,
    required this.nodes,
    required this.shapes,
  });

  final String sourceSha256;
  final List<LeaderboardSvgNode> nodes;
  final Map<String, LeaderboardBadgeShape> shapes;

  final Map<String, String> _svgSourceCache = <String, String>{};
  static const int _maxSvgSourceCacheEntries = 96;

  static Future<LeaderboardBadgeCatalog>? _sharedFuture;
  static LeaderboardBadgeCatalog? _sharedLoaded;

  static LeaderboardBadgeCatalog? get loaded => _sharedLoaded;

  static Future<LeaderboardBadgeCatalog> loadShared({AssetBundle? bundle}) {
    if (_sharedLoaded != null && bundle == null) {
      return Future<LeaderboardBadgeCatalog>.value(_sharedLoaded!);
    }
    if (_sharedFuture != null && bundle == null) {
      return _sharedFuture!;
    }
    final future = (bundle ?? rootBundle)
        .loadString(kLeaderboardBadgeCatalogAssetPath)
        .then(LeaderboardBadgeCatalog.fromJsonString);
    if (bundle == null) {
      _sharedFuture = future.then((catalog) {
        _sharedLoaded = catalog;
        return catalog;
      });
      return _sharedFuture!;
    }
    return future;
  }

  /// 从离线生成的紧凑 JSON 解析并执行白名单与索引边界校验。
  factory LeaderboardBadgeCatalog.fromJsonString(String rawJson) {
    final decoded = jsonDecode(rawJson);
    if (decoded is! Map) {
      throw const FormatException('Invalid leaderboard badge catalog root');
    }
    final root = decoded.cast<String, dynamic>();
    final sha = root['sourceSha256']?.toString().trim() ?? 'v1';
    final rawNodes = root['nodes'];
    final rawShapes = root['shapes'];
    if (rawNodes is! List || rawShapes is! Map) {
      throw const FormatException('Missing nodes or shapes in badge catalog');
    }

    final parsedNodes = <LeaderboardSvgNode>[];
    for (final item in rawNodes) {
      if (item is! List || item.length < 2) {
        throw const FormatException('Invalid vector node entry');
      }
      final tag = item[0]?.toString() ?? '';
      if (!_kAllowedSvgTags.contains(tag)) {
        throw FormatException('Disallowed SVG tag: $tag');
      }
      final rawAttrs = item[1];
      final attrs = <String, String>{};
      if (rawAttrs is Map) {
        for (final entry in rawAttrs.entries) {
          attrs[entry.key.toString()] = entry.value.toString();
        }
      }
      final children = <int>[];
      if (item.length >= 3 && item[2] is List) {
        for (final child in item[2] as List) {
          if (child is int) children.add(child);
        }
      }
      parsedNodes.add(
        LeaderboardSvgNode(
          tag: tag,
          attrs: Map<String, String>.unmodifiable(attrs),
          children: List<int>.unmodifiable(children),
        ),
      );
    }

    // 校验所有子节点索引在合法范围内。
    for (var i = 0; i < parsedNodes.length; i += 1) {
      for (final c in parsedNodes[i].children) {
        if (c < 0 || c >= parsedNodes.length) {
          throw FormatException('Out-of-range child index $c at node $i');
        }
      }
    }

    final parsedShapes = <String, LeaderboardBadgeShape>{};
    var shapeIdx = 0;
    for (final entry in rawShapes.entries) {
      final id = entry.key.toString();
      final val = entry.value;
      if (val is! Map) continue;
      final name = val['name']?.toString() ?? id;
      final rawFrames = val['frames'];
      if (rawFrames is! List || rawFrames.isEmpty) continue;
      final frames = <List<int>>[];
      for (final frameRaw in rawFrames) {
        if (frameRaw is! List) continue;
        final indices = frameRaw
            .whereType<int>()
            .where((idx) => idx >= 0 && idx < parsedNodes.length)
            .toList(growable: false);
        if (indices.isNotEmpty) {
          frames.add(List<int>.unmodifiable(indices));
        }
      }
      if (frames.isNotEmpty) {
        parsedShapes[id] = LeaderboardBadgeShape(
          id: id,
          index: shapeIdx++,
          name: name,
          frames: List<List<int>>.unmodifiable(frames),
        );
      }
    }

    return LeaderboardBadgeCatalog._(
      sourceSha256: sha,
      nodes: List<LeaderboardSvgNode>.unmodifiable(parsedNodes),
      shapes: Map<String, LeaderboardBadgeShape>.unmodifiable(parsedShapes),
    );
  }

  int get totalFrameCount =>
      shapes.values.fold<int>(0, (sum, s) => sum + s.frames.length);

  /// 根据图案、阶段/预警与尺寸（<=24dp 过滤 rcb-detail-lg 子树）生成独立且带缓存的 SVG 文本。
  String? buildSvg({
    required String id,
    int stage = 1,
    bool warning = false,
    required double size,
  }) {
    final shape = shapes[id];
    if (shape == null) return null;
    final rawFrameIndex = shape.frames.length == 2
        ? (warning ? 1 : 0)
        : math.max(0, stage - 1);
    final frameIndex = rawFrameIndex < shape.frames.length ? rawFrameIndex : 0;
    final smallMode = size <= 24;
    final key = cacheKey(id: id, frameIndex: frameIndex, smallMode: smallMode);
    final existing = _svgSourceCache[key];
    if (existing != null) return existing;

    final prefix = 'h${shape.index}f$frameIndex';
    final buffer = StringBuffer()
      ..write(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">',
      );
    final visiting = <int>{};
    for (final rootIdx in shape.frames[frameIndex]) {
      _writeNode(
        buffer,
        rootIdx,
        prefix: prefix,
        smallMode: smallMode,
        visiting: visiting,
      );
    }
    buffer.write('</svg>');
    final svg = buffer.toString();
    if (_svgSourceCache.length >= _maxSvgSourceCacheEntries) {
      _svgSourceCache.remove(_svgSourceCache.keys.first);
    }
    _svgSourceCache[key] = svg;
    return svg;
  }

  String cacheKey({
    required String id,
    required int frameIndex,
    required bool smallMode,
  }) => '$sourceSha256|$id|$frameIndex|${smallMode ? 1 : 0}';

  int resolveFrameIndex({
    required String id,
    int stage = 1,
    bool warning = false,
  }) {
    final shape = shapes[id];
    if (shape == null) return 0;
    final raw = shape.frames.length == 2
        ? (warning ? 1 : 0)
        : math.max(0, stage - 1);
    return raw < shape.frames.length ? raw : 0;
  }

  void _writeNode(
    StringBuffer buffer,
    int index, {
    required String prefix,
    required bool smallMode,
    required Set<int> visiting,
  }) {
    if (index < 0 || index >= nodes.length || visiting.contains(index)) return;
    final node = nodes[index];
    if (smallMode && node.isLargeDetailOnly) return;

    visiting.add(index);
    buffer.write('<${node.tag}');
    for (final entry in node.attrs.entries) {
      if (entry.key == 'className') continue;
      final svgAttr = _kSvgAttrMapping[entry.key];
      if (svgAttr == null) continue;
      var value = entry.value;
      if ((svgAttr == 'id' || svgAttr == 'fill' || svgAttr == 'stroke') &&
          value.contains('@')) {
        value = value.replaceAll('@', prefix);
      }
      buffer
        ..write(' ')
        ..write(svgAttr)
        ..write('="')
        ..write(_escapeXmlAttr(value))
        ..write('"');
    }
    if (node.children.isEmpty) {
      buffer.write('/>');
    } else {
      buffer.write('>');
      for (final childIdx in node.children) {
        _writeNode(
          buffer,
          childIdx,
          prefix: prefix,
          smallMode: smallMode,
          visiting: visiting,
        );
      }
      buffer.write('</${node.tag}>');
    }
    visiting.remove(index);
  }
}

/// 带引用计数的缓存 Picture 句柄，避免 LRU 淘汰时误销毁仍在屏组件持有的 ui.Picture。
class LeaderboardPictureHandle {
  LeaderboardPictureHandle._(this.key, this.info);

  final String key;
  final PictureInfo info;
  int _refCount = 0;
  bool _evicted = false;
  bool _disposed = false;

  int get refCount => _refCount;
  bool get isEvicted => _evicted;
  bool get isDisposed => _disposed;

  void _retain() {
    assert(!_disposed, 'Cannot retain a disposed LeaderboardPictureHandle');
    _refCount += 1;
  }

  /// 释放一份持有引用；若句柄已从缓存淘汰且无剩余持有者则立即销毁底层 Picture。
  void release() {
    if (_refCount > 0) _refCount -= 1;
    if (_refCount == 0 && _evicted && !_disposed) {
      _disposeNow();
    }
  }

  void _markEvicted() {
    _evicted = true;
    if (_refCount == 0 && !_disposed) {
      _disposeNow();
    }
  }

  void _disposeNow() {
    if (_disposed) return;
    _disposed = true;
    info.picture.dispose();
  }
}

/// 有界解析图 LRU 缓存（上限 48 项；采用引用计数延迟释放，杜绝渲染期 Use-After-Free）。
class LeaderboardPictureCache {
  LeaderboardPictureCache({this.maxEntries = 48});

  final int maxEntries;
  final LinkedHashMap<String, LeaderboardPictureHandle> _entries =
      LinkedHashMap<String, LeaderboardPictureHandle>();
  final Map<String, Future<LeaderboardPictureHandle>> _inFlight =
      <String, Future<LeaderboardPictureHandle>>{};

  int get length => _entries.length;

  /// 同步命中并增加 1 次引用计数；调用方必须在换 key 或 dispose 时调用 handle.release()。
  LeaderboardPictureHandle? acquireSync(String key) {
    final hit = _entries.remove(key);
    if (hit != null) {
      _entries[key] = hit;
      hit._retain();
    }
    return hit;
  }

  /// 异步获取或加载并增加 1 次引用计数；调用方必须在不再使用时调用 handle.release()。
  Future<LeaderboardPictureHandle> acquireOrLoad(
    String key,
    String svgSource,
  ) async {
    final hit = acquireSync(key);
    if (hit != null) return hit;

    var future = _inFlight[key];
    if (future == null) {
      future = vg
          .loadPicture(SvgStringLoader(svgSource), null)
          .then(
            (info) {
              final handle = LeaderboardPictureHandle._(key, info);
              _inFlight.remove(key);
              _put(key, handle);
              return handle;
            },
            onError: (Object error, StackTrace stack) {
              _inFlight.remove(key);
              Error.throwWithStackTrace(error, stack);
            },
          );
      _inFlight[key] = future;
    }

    final handle = await future;
    if (handle.isDisposed) {
      return acquireOrLoad(key, svgSource);
    }
    handle._retain();
    return handle;
  }

  PictureInfo? getSync(String key) {
    final hit = _entries.remove(key);
    if (hit != null) {
      _entries[key] = hit;
    }
    return hit?.info;
  }

  Future<PictureInfo> getOrLoad(String key, String svgSource) async {
    final handle = await acquireOrLoad(key, svgSource);
    final info = handle.info;
    handle.release();
    return info;
  }

  void _put(String key, LeaderboardPictureHandle handle) {
    final previous = _entries.remove(key);
    if (previous != null && !identical(previous, handle)) {
      previous._markEvicted();
    }
    _entries[key] = handle;
    while (_entries.length > maxEntries) {
      final oldestKey = _entries.keys.first;
      final evicted = _entries.remove(oldestKey);
      evicted?._markEvicted();
    }
  }

  void clear() {
    for (final handle in _entries.values) {
      handle._markEvicted();
    }
    _entries.clear();
  }
}

/// 进程级默认解析图缓存，可通过构造参数替换以便测试隔离。
final LeaderboardPictureCache defaultLeaderboardPictureCache =
    LeaderboardPictureCache(maxEntries: 48);
