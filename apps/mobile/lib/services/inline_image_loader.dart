import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/group_generated_image.dart';
import '../models/auth_config.dart';
import 'gateway_api.dart';
import 'generated_image_cache_service.dart';

export 'gateway_api.dart' show InlineBytes, InlineImageFailure;

class MediaJob {
  static int _running = 0;
  static final _waiting = <Completer<void>>[];
  final _abort = Completer<void>();
  Future<void> get abort => _abort.future;
  bool refresh = false;
  bool get cancelled => _abort.isCompleted;
  void cancel() {
    if (!cancelled) _abort.complete();
  }

  void check() {
    if (cancelled) throw const InlineImageFailure(0);
  }

  Future<T> run<T>(Future<T> Function() task) async {
    check();
    if (_running >= 4) {
      final slot = Completer<void>();
      _waiting.add(slot);
      await Future.any([slot.future, abort]);
      if (_waiting.remove(slot)) throw const InlineImageFailure(0);
    } else {
      _running++;
    }
    try {
      check();
      return await task();
    } finally {
      if (_waiting.isEmpty) {
        _running--;
      } else {
        _waiting.removeAt(0).complete();
      }
    }
  }
}

Future<bool> onCellular() async {
  try {
    return await const MethodChannel(
          'rcodex/network',
        ).invokeMethod<bool>('cellular') ??
        false;
  } catch (_) {
    return false;
  }
}

class InlineImageLoader {
  InlineImageLoader(
    this.api,
    this.config,
    this.namespace,
    this.group,
    this.bot,
    this.session, {
    GeneratedImageCacheService? thumbCache,
    GeneratedImageCacheService? originalCacheOverride,
    this.fetchInlineImageOverride,
  }) : _thumbCache = thumbCache ?? cache,
       _originalCache = originalCacheOverride ?? originalCache;

  static const int maxThumbFileBytes = 2 * 1024 * 1024;
  static const int maxOriginalFileBytes = 25 * 1024 * 1024;

  final GatewayApi api;
  final AuthConfig config;
  final String? namespace, group, bot, session;
  final GeneratedImageCacheService _thumbCache;
  final GeneratedImageCacheService _originalCache;
  final Future<InlineBytes> Function(
    AuthConfig config,
    String root,
    Map<String, String> locator,
    int width,
    Future<void> abort,
  )? fetchInlineImageOverride;

  static final cache = GeneratedImageCacheService(
    maxBytes: 100 * 1024 * 1024,
    rootDirectoryProvider: () async =>
        Directory('${Directory.systemTemp.path}/inline-thumbs'),
  );
  // 原图与缩略图独立分槽，避免大原图挤爆缩略图缓存池。
  static final originalCache = GeneratedImageCacheService(
    maxBytes: 256 * 1024 * 1024,
    rootDirectoryProvider: () async =>
        Directory('${Directory.systemTemp.path}/inline-originals'),
  );
  String get root => (group ?? '').isNotEmpty
      ? '/botgroups/${Uri.encodeComponent(group!)}/files'
      : '/taskbots/${Uri.encodeComponent(bot!)}/workspace-files';
  late final identity = sha256
      .convert(
        utf8.encode(
          jsonEncode([
            config.baseUrl,
            config.activeRemoteNodeId,
            config.token,
            namespace,
            root,
            session,
          ]),
        ),
      )
      .toString();

  Future<Map<String, dynamic>> resolve(String href, MediaJob job) async {
    job.check();
    final generated =
        group != null &&
        Uri.decodeComponent(href).contains('.rcodex/generated-images/');
    if (generated &&
        groupGeneratedImage(config, group!, session, href) == null) {
      throw const InlineImageFailure(403);
    }
    return api.resolveInlineImage(config, root, href, job.abort);
  }

  /// 仅查询磁盘原图缓存池（绝不发起网络请求），用于大图查看器秒出已缓存原图。
  Future<InlineBytes?> readCachedOriginalIfPresent(
    Map<String, dynamic> file,
    String href,
  ) async {
    final revision = file['etag'] ?? file['modifiedAt'];
    if (revision == null) return null;
    final ns = namespace ?? identity;
    final key = jsonEncode([href, 0, revision, file['size']]);
    try {
      final meta = await _originalCache.readMetadata(
        namespaceId: ns,
        sessionId: identity,
        key: key,
      );
      if (meta == null) return null;
      final hit = await _originalCache.find(
        namespaceId: ns,
        sessionId: identity,
        sha256Value: meta['hash'],
        mimeType: meta['mime'],
      );
      if (hit == null) return null;
      return (
        bytes: await hit.readAsBytes(),
        mime: meta['mime'] as String,
        thumb: meta['thumb'] as bool,
        gif: meta['gif'] as bool,
        size: meta['size'] as int,
      );
    } catch (_) {
      return null;
    }
  }

  Future<InlineBytes> read(
    Map<String, dynamic> file,
    String href,
    int width,
    MediaJob job,
  ) async {
    job.check();
    final locator = file['fileToken'] is String
        ? {'fileToken': file['fileToken'] as String}
        : {
            'scope': file['scope'] as String,
            'path': file['relativePath'] as String,
          };
    final ns = namespace ?? identity;
    // 重新解析验证权限和修订后才能使用磁盘缓存，不把短时令牌或路径写入索引。
    final revision = file['etag'] ?? file['modifiedAt'];
    final key = jsonEncode([href, width, revision, file['size']]);
    final isOriginal = width == 0;
    final targetCache = isOriginal ? _originalCache : _thumbCache;
    final maxFileBytes = isOriginal ? maxOriginalFileBytes : maxThumbFileBytes;
    final canCache = revision != null;
    final generation = targetCache.generation;
    if (canCache && !job.refresh) {
      try {
        final meta = await targetCache.readMetadata(
          namespaceId: ns,
          sessionId: identity,
          key: key,
        );
        if (meta != null) {
          final hit = await targetCache.find(
            namespaceId: ns,
            sessionId: identity,
            sha256Value: meta['hash'],
            mimeType: meta['mime'],
          );
          if (hit != null) {
            return (
              bytes: await hit.readAsBytes(),
              mime: meta['mime'] as String,
              thumb: meta['thumb'] as bool,
              gif: meta['gif'] as bool,
              size: meta['size'] as int,
            );
          }
        }
      } catch (_) {
        /* 缓存损坏时重新请求 */
      }
    }
    job.check();
    final image = fetchInlineImageOverride != null
        ? await fetchInlineImageOverride!(
            config,
            root,
            locator,
            width,
            job.abort,
          )
        : await api.fetchInlineImage(
            config,
            root,
            locator,
            width,
            job.abort,
          );
    job.check();
    if (canCache && image.bytes.length <= maxFileBytes) {
      try {
        final hash = sha256.convert(image.bytes).toString();
        await targetCache.putBytes(
          namespaceId: ns,
          sessionId: identity,
          sha256Value: hash,
          mimeType: image.mime,
          bytes: image.bytes,
          expectedGeneration: generation,
        );
        await targetCache.writeMetadata(
          namespaceId: ns,
          sessionId: identity,
          key: key,
          expectedGeneration: generation,
          value: {
            'hash': hash,
            'mime': image.mime,
            'thumb': image.thumb,
            'gif': image.gif,
            'size': image.size,
          },
        );
      } catch (_) {
        /* 空间不足或缓存已清理时仍可预览 */
      }
    }
    return image;
  }
}
