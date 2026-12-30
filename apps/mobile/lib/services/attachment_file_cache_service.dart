import 'package:rcodex_protocol/services/gateway_api.dart'
    show GatewayFileCache, FileSnapshot;
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as path;

import '../models/attachment_file_cache_key.dart';
export '../models/attachment_file_cache_key.dart';

typedef AttachmentFileCacheUsage = ({int bytes, int fileCount});
typedef _Entry = ({File file, int size, DateTime modified});

class AttachmentFileCacheService {
  AttachmentFileCacheService({
    Future<Directory> Function()? rootDirectoryProvider,
    DateTime Function()? clock,
    this.maxBytes = defaultMaxBytes,
    this.maxFiles = defaultMaxFiles,
    this.maxSingleFileBytes = defaultMaxSingleFileBytes,
    this.maxAge = defaultMaxAge,
  }) : _root = rootDirectoryProvider ?? _temporary,
       _clock = clock ?? DateTime.now;

  static Future<Directory> _temporary() async => Directory.systemTemp;
  static const defaultMaxBytes = 256 * 1024 * 1024;
  static const defaultMaxFiles = 512;
  static const defaultMaxSingleFileBytes = 32 * 1024 * 1024;
  static const defaultMaxAge = Duration(days: 30);
  final Future<Directory> Function() _root;
  final DateTime Function() _clock;
  final int maxBytes, maxFiles, maxSingleFileBytes;
  final Duration maxAge;
  int _generation = 0;
  int get generation => _generation;
  Future<void>? _queue;
  DateTime? _lastPrune;
  int _knownBytes = 0, _knownFiles = 0, _addedBytes = 0, _addedFiles = 0;

  // 清理先同步推进代次，再排队删盘。单个失败不能毒化后续队列。
  Future<T> _serialize<T>(Future<T> Function() action) {
    final next = (_queue ?? Future<void>.value()).then((_) => action());
    final tail = next.then<void>((_) {}, onError: (Object _, StackTrace _) {});
    _queue = tail;
    tail.then((_) {
      if (identical(_queue, tail)) _queue = null;
    });
    return next;
  }

  String _hash(String value) =>
      sha256.convert(utf8.encode(value)).toString().substring(0, 32);
  Future<Directory> _directory([String? namespace]) async {
    final root = path.join((await _root()).path, 'attachment-files-v1');
    return Directory(
      namespace == null ? root : path.join(root, _hash(namespace)),
    );
  }

  Future<File> _file(AttachmentFileCacheKey key) async => File(
    path.join(
      (await _directory(key.namespaceId)).path,
      key.scope.name,
      _hash(key.targetId),
      '${_hash(key.attachmentId)}.bin',
    ),
  );

  bool _valid(int size) =>
      size > 0 && size <= maxSingleFileBytes && size <= maxBytes;
  bool _matches(AttachmentFileCacheKey key, int size) =>
      _valid(size) && (key.expectedSize == null || key.expectedSize == size);

  Future<File?> find(AttachmentFileCacheKey key) {
    final epoch = generation;
    return _serialize(() async {
      try {
        final file = await _file(key);
        final stat = await file.stat();
        if (stat.type != FileSystemEntityType.file) return null;
        final now = _clock();
        if (!_matches(key, stat.size) ||
            now.difference(stat.modified) >= maxAge) {
          await file.delete();
          return null;
        }
        await file.setLastModified(now);
        return epoch == generation ? file : null;
      } on FileSystemException {
        return null;
      }
    });
  }

  Future<File?> putFile(
    AttachmentFileCacheKey key,
    File sourceFile, {
    int? expectedGeneration,
  }) {
    return _put(key, sourceFile.length, (tmp, length) async {
      // 限制读取范围，即使源文件仍在增长，也不可能无限复制。
      await sourceFile.openRead(0, length).pipe(tmp.openWrite());
    }, expectedGeneration ?? generation);
  }

  Future<File?> putBytes(
    AttachmentFileCacheKey key,
    List<int> bytes, {
    int? expectedGeneration,
  }) {
    return _put(key, () async => bytes.length, (tmp, _) async {
      await tmp.writeAsBytes(bytes);
    }, expectedGeneration ?? generation);
  }

  Future<File?> _put(
    AttachmentFileCacheKey key,
    Future<int> Function() length,
    Future<void> Function(File, int) write,
    int epoch, [
    String? etag,
    String? contentType,
  ]) => _serialize(() async {
    if (epoch != generation || maxFiles < 1) return null;
    final size = await length();
    if (!_matches(key, size) || epoch != generation) return null;
    final file = await _file(key);
    await file.parent.create(recursive: true);
    final tmp = File('${file.path}.tmp');
    try {
      await write(tmp, size);
      if (await tmp.length() != size) return null;
      await tmp.setLastModified(_clock());
      if (epoch != generation) return null;
      final meta = File('${file.path}.meta.json');
      // 先撤掉旧校验器，落盘中断时不能拿旧 ETag 复用新正文。
      if (await meta.exists()) await meta.delete();
      await tmp.rename(file.path);
      if (etag != null && etag.isNotEmpty) {
        final json = jsonEncode({'etag': etag, 'contentType': contentType});
        if (size + utf8.encode(json).length > maxBytes) {
          await file.delete();
          return null;
        }
        await meta.writeAsString(json);
        _addedBytes += utf8.encode(json).length;
      }
      _addedFiles++;
      _addedBytes += size;
      if (_lastPrune == null ||
          _clock().difference(_lastPrune!) >= const Duration(minutes: 1) ||
          _addedBytes >= 8 * 1024 * 1024 ||
          _addedFiles >= 16 ||
          _knownBytes + _addedBytes > maxBytes ||
          _knownFiles + _addedFiles > maxFiles) {
        await _prune(file);
      }
      return epoch == generation ? file : null;
    } finally {
      if (await tmp.exists()) await tmp.delete();
    }
  });

  Stream<_Entry> _entries({String? namespaceId, bool clean = false}) async* {
    final dir = await _directory(namespaceId);
    if (!await dir.exists()) return;
    await for (final item in dir.list(recursive: true, followLinks: false)) {
      if (item is! File) continue;
      final stat = await item.stat();
      if (stat.type != FileSystemEntityType.file) continue;
      if (item.path.endsWith('.bin.meta.json')) {
        if (clean &&
            !await File(
              item.path.substring(0, item.path.length - '.meta.json'.length),
            ).exists()) {
          await item.delete();
        }
        continue;
      }
      final meta = File('${item.path}.meta.json');
      if (!item.path.endsWith('.bin') ||
          !_valid(stat.size) ||
          _clock().difference(stat.modified) >= maxAge) {
        if (clean) {
          await item.delete();
          if (await meta.exists()) await meta.delete();
        }
        continue;
      }
      yield (
        file: item,
        size: stat.size + (await meta.exists() ? await meta.length() : 0),
        modified: stat.modified,
      );
    }
  }

  Future<void> _prune(File newest) async {
    final entries = await _entries(clean: true).toList();
    var count = entries.length;
    var bytes = entries.fold<int>(0, (sum, e) => sum + e.size);
    entries.sort((a, b) => a.modified.compareTo(b.modified));
    for (final entry in entries) {
      if (count <= maxFiles && bytes <= maxBytes) break;
      if (entry.file.path == newest.path) continue;
      await entry.file.delete();
      final meta = File('${entry.file.path}.meta.json');
      if (await meta.exists()) await meta.delete();
      bytes -= entry.size;
      count--;
    }
    _knownBytes = bytes;
    _knownFiles = count;
    _addedBytes = _addedFiles = 0;
    _lastPrune = _clock();
  }

  Future<AttachmentFileCacheUsage> getUsage({String? namespaceId}) =>
      _serialize(() async {
        var bytes = 0, count = 0;
        await for (final entry in _entries(
          namespaceId: namespaceId,
          clean: true,
        )) {
          bytes += entry.size;
          count++;
        }
        return (bytes: bytes, fileCount: count);
      });

  Future<void> clearNamespace(String namespaceId) => _clear(namespaceId);
  Future<void> clearAll() => _clear(null);
  Future<void> _clear(String? namespace) {
    _generation++;
    return _serialize(() async {
      _lastPrune = null;
      final dir = await _directory(namespace);
      if (await dir.exists()) await dir.delete(recursive: true);
    });
  }
}

class DiskGatewayFile implements GatewayFileCache {
  DiskGatewayFile(this.cache, this.key) : epoch = cache.generation;
  final AttachmentFileCacheService cache;
  final AttachmentFileCacheKey key;
  final int epoch;
  @override
  Future<FileSnapshot?> read() async {
    try {
      final file = await cache.find(key);
      if (file == null) return null;
      return await cache._serialize<FileSnapshot?>(() async {
        if (epoch != cache.generation) return null;
        String etag = '', contentType = '';
        if (key.scope == AttachmentCacheScope.taskbotFile ||
            key.scope == AttachmentCacheScope.botgroupFile) {
          final data =
              jsonDecode(await File('${file.path}.meta.json').readAsString())
                  as Map<String, Object?>;
          etag = data['etag'] as String;
          contentType = data['contentType'] as String;
          if (etag.isEmpty) return null;
        }
        final bytes = await file.readAsBytes();
        if (epoch != cache.generation || !cache._matches(key, bytes.length)) {
          return null;
        }
        return (bytes: bytes, etag: etag, contentType: contentType);
      });
    } catch (_) {
      return null;
    }
  }

  @override
  Future<void> write(List<int> bytes, String etag, String contentType) async {
    try {
      await cache._put(
        key,
        () async => bytes.length,
        (tmp, _) async {
          await tmp.writeAsBytes(bytes);
        },
        epoch,
        etag,
        contentType,
      );
    } catch (_) {
      /* 缓存不可用不影响预览 */
    }
  }

  @override
  Future<void> store(File file, String etag, String contentType) async {
    try {
      await cache._put(
        key,
        file.length,
        (tmp, size) => file.openRead(0, size).pipe(tmp.openWrite()),
        epoch,
        etag,
        contentType,
      );
    } catch (_) {
      /* 保留下载结果 */
    }
  }
}
