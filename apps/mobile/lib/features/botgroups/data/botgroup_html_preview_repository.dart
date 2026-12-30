import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import '../../../models/auth_config.dart';
import '../../../services/gateway_endpoint.dart';
import '../../../services/relay_e2ee_http_client.dart';

const String htmlPreviewTokenHeader = 'X-RCodex-Preview-Token';
const int htmlPreviewMaxEntryBytes = 5 * 1024 * 1024;
const int htmlPreviewMaxAssetBytes = 8 * 1024 * 1024;
const int htmlPreviewMaxTotalBytes = 32 * 1024 * 1024;
const int htmlPreviewMaxAssets = 128;
const int htmlPreviewConcurrency = 4;

const Set<String> htmlPreviewAllowedMimes = {
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
  'text/css',
  'text/javascript',
  'font/woff',
  'font/woff2',
};

final RegExp _assetIdRe = RegExp(r'^[A-Za-z0-9_-]{1,128}$');

bool isAllowedHtmlPreviewScope(String? scope) =>
    scope == 'workspace' || scope == 'deliverables';

String normalizePreviewMime(String? raw) {
  final base = (raw ?? '').split(';').first.trim().toLowerCase();
  if (base == 'application/javascript' || base == 'application/x-javascript') {
    return 'text/javascript';
  }
  return base;
}

String? normalizeRelativePreviewAssetPath(String raw) {
  var value = raw.trim();
  if (value.isEmpty) return null;
  if (value.startsWith('//') ||
      value.startsWith('/') ||
      value.startsWith(r'\')) {
    return null;
  }
  if (RegExp(r'^[a-zA-Z][a-zA-Z0-9+.-]*:').hasMatch(value)) return null;
  value = value.split('#').first.split('?').first;
  if (value.isEmpty) return null;
  try {
    value = Uri.decodeComponent(value);
  } catch (_) {
    return null;
  }
  value = value.replaceAll(r'\', '/');
  if (value.startsWith('/') || RegExp(r'^[a-zA-Z]:').hasMatch(value)) {
    return null;
  }
  final out = <String>[];
  for (final part in value.split('/')) {
    if (part.isEmpty || part == '.') continue;
    if (part == '..') {
      if (out.isEmpty) return null;
      out.removeLast();
      continue;
    }
    if (part.contains('\u0000')) return null;
    out.add(part);
  }
  return out.isEmpty ? null : out.join('/');
}

class BotGroupHtmlPreviewTarget {
  const BotGroupHtmlPreviewTarget({
    required this.groupId,
    required this.scope,
    required this.path,
  });

  final String groupId;
  final String scope;
  final String path;

  bool get isEligible =>
      groupId.trim().isNotEmpty &&
      isAllowedHtmlPreviewScope(scope) &&
      path.trim().isNotEmpty;

  @override
  bool operator ==(Object other) =>
      other is BotGroupHtmlPreviewTarget &&
      other.groupId == groupId &&
      other.scope == scope &&
      other.path == path;

  @override
  int get hashCode => Object.hash(groupId, scope, path);
}

class HtmlPreviewAssetItem {
  const HtmlPreviewAssetItem({
    required this.id,
    required this.path,
    required this.mime,
    required this.size,
  });

  final String id;
  final String path;
  final String mime;
  final int size;
}

class HtmlPreviewLoadedAsset {
  const HtmlPreviewLoadedAsset({
    required this.id,
    required this.path,
    required this.mime,
    required this.size,
    required this.bytes,
  });

  final String id;
  final String path;
  final String mime;
  final int size;
  final Uint8List bytes;
}

class HtmlPreviewBundle {
  const HtmlPreviewBundle({
    required this.html,
    required this.assets,
    required this.partial,
    required this.expiresAt,
  });

  final String html;
  final List<HtmlPreviewLoadedAsset> assets;
  final bool partial;
  final String expiresAt;
}

class HtmlPreviewAccessDeniedException implements Exception {
  const HtmlPreviewAccessDeniedException(this.statusCode, this.message);
  final int statusCode;
  final String message;

  @override
  String toString() => message;
}

class HtmlPreviewLoadResult {
  const HtmlPreviewLoadResult.enhanced(HtmlPreviewBundle this.bundle)
    : fallbackReason = null;
  const HtmlPreviewLoadResult.fallback(String this.fallbackReason)
    : bundle = null;

  final HtmlPreviewBundle? bundle;
  final String? fallbackReason;
  bool get isEnhanced => bundle != null;
}

typedef HtmlPreviewClientFactory = http.Client Function();

/// 群设计稿多文件 HTML 预览仓库（纯 Dart，不依赖 Flutter UI）。
/// - 经由既有 `createRelayE2eeClient()` 透明支持 Relay E2EE；
/// - 预览票据仅保留在调用栈局部变量中，绝不写入 URL、日志、DOM 或持久存储。
class BotGroupHtmlPreviewRepository {
  const BotGroupHtmlPreviewRepository({this.clientFactory});

  final HtmlPreviewClientFactory? clientFactory;

  http.Client _newClient() => (clientFactory ?? createRelayE2eeClient)();

  Map<String, String> _authHeaders(AuthConfig config) => {
    if (config.token.trim().isNotEmpty) 'Authorization': 'Bearer ${config.token}',
  };

  bool _shouldFallback(int status) =>
      status == 404 || status == 405 || status == 501 || status == 413;

  bool _shouldRetry(int status) => status == 409 || status == 410;

  Future<HtmlPreviewLoadResult> load({
    required AuthConfig config,
    required BotGroupHtmlPreviewTarget target,
    required http.Client client,
    bool Function()? isCancelled,
  }) async {
    if (!target.isEligible) {
      return const HtmlPreviewLoadResult.fallback('unsupported');
    }
    final basePath =
        '/botgroups/${Uri.encodeComponent(target.groupId)}/files/html-preview';
    final effectiveConfig = config;

    for (var attempt = 0; attempt < 2; attempt++) {
      if (isCancelled?.call() == true) {
        throw const _Cancelled();
      }
      final uri = GatewayEndpoint.buildHttpUri(effectiveConfig, basePath);
      final resp = await client.post(
        uri,
        headers: {
          ..._authHeaders(effectiveConfig),
          'Accept': 'application/json',
          'Content-Type': 'application/json',
        },
        body: jsonEncode({'scope': target.scope, 'path': target.path}),
      );
      if (isCancelled?.call() == true) throw const _Cancelled();
      if (resp.statusCode == 401 || resp.statusCode == 403) {
        throw HtmlPreviewAccessDeniedException(
          resp.statusCode,
          '无权限预览该文件',
        );
      }
      if (_shouldRetry(resp.statusCode) && attempt == 0) continue;
      if (_shouldFallback(resp.statusCode)) {
        return HtmlPreviewLoadResult.fallback(
          resp.statusCode == 413 ? 'oversize' : 'unsupported',
        );
      }
      if (resp.statusCode < 200 || resp.statusCode >= 300) {
        throw StateError('HTTP ${resp.statusCode}');
      }

      final decoded = jsonDecode(utf8.decode(resp.bodyBytes));
      if (decoded is! Map) {
        throw const FormatException('invalid manifest');
      }
      final html = decoded['html'];
      final token = decoded['previewToken'];
      final rawAssets = decoded['assets'];
      if (html is! String ||
          token is! String ||
          token.trim().isEmpty ||
          rawAssets is! List) {
        throw const FormatException('invalid manifest fields');
      }
      if (utf8.encode(html).length > htmlPreviewMaxEntryBytes) {
        return const HtmlPreviewLoadResult.fallback('oversize');
      }

      var partial = decoded['partial'] == true;
      final seenPath = <String>{};
      final seenId = <String>{};
      final manifest = <HtmlPreviewAssetItem>[];
      for (final raw in rawAssets) {
        if (manifest.length >= htmlPreviewMaxAssets) {
          partial = true;
          break;
        }
        if (raw is! Map) {
          partial = true;
          continue;
        }
        final id = (raw['id'] is String) ? (raw['id'] as String).trim() : '';
        final path = (raw['path'] is String)
            ? normalizeRelativePreviewAssetPath(raw['path'] as String)
            : null;
        final mime = normalizePreviewMime(raw['mime'] as String?);
        final size = (raw['size'] is num) ? (raw['size'] as num).toInt() : -1;
        if (!_assetIdRe.hasMatch(id) ||
            path == null ||
            !htmlPreviewAllowedMimes.contains(mime) ||
            size < 0 ||
            size > htmlPreviewMaxAssetBytes) {
          partial = true;
          continue;
        }
        if (!seenPath.add(path) || !seenId.add(id)) continue;
        manifest.add(
          HtmlPreviewAssetItem(id: id, path: path, mime: mime, size: size),
        );
      }

      if (manifest.isEmpty) {
        return HtmlPreviewLoadResult.enhanced(
          HtmlPreviewBundle(
            html: html,
            assets: const [],
            partial: partial,
            expiresAt: (decoded['expiresAt'] as String?) ?? '',
          ),
        );
      }

      final result = await _fetchAssets(
        config: effectiveConfig,
        basePath: basePath,
        previewToken: token,
        manifest: manifest,
        client: client,
        isCancelled: isCancelled,
      );
      if (result.retry) {
        if (attempt == 0) continue;
        return const HtmlPreviewLoadResult.fallback('unsupported');
      }
      return HtmlPreviewLoadResult.enhanced(
        HtmlPreviewBundle(
          html: html,
          assets: result.loaded,
          partial: partial || result.partial,
          expiresAt: (decoded['expiresAt'] as String?) ?? '',
        ),
      );
    }
    return const HtmlPreviewLoadResult.fallback('unsupported');
  }

  Future<({List<HtmlPreviewLoadedAsset> loaded, bool partial, bool retry})>
  _fetchAssets({
    required AuthConfig config,
    required String basePath,
    required String previewToken,
    required List<HtmlPreviewAssetItem> manifest,
    required http.Client client,
    bool Function()? isCancelled,
  }) async {
    final loaded = List<HtmlPreviewLoadedAsset?>.filled(manifest.length, null);
    var nextIndex = 0;
    var totalBytes = 0;
    var partial = false;
    var retry = false;
    Object? authError;

    Future<void> worker() async {
      while (!retry && authError == null && isCancelled?.call() != true) {
        final idx = nextIndex++;
        if (idx >= manifest.length) return;
        final item = manifest[idx];
        if (totalBytes + item.size > htmlPreviewMaxTotalBytes) {
          partial = true;
          continue;
        }
        try {
          final uri = GatewayEndpoint.buildHttpUri(
            config,
            '$basePath/assets/${Uri.encodeComponent(item.id)}',
          );
          final resp = await client.get(
            uri,
            headers: {
              ..._authHeaders(config),
              'Accept': item.mime,
              htmlPreviewTokenHeader: previewToken,
            },
          );
          if (isCancelled?.call() == true) return;
          if (resp.statusCode == 401 || resp.statusCode == 403) {
            authError = HtmlPreviewAccessDeniedException(
              resp.statusCode,
              '无权限读取预览资源',
            );
            return;
          }
          if (_shouldRetry(resp.statusCode)) {
            retry = true;
            return;
          }
          if (resp.statusCode < 200 || resp.statusCode >= 300) {
            partial = true;
            continue;
          }
          final actualMime = normalizePreviewMime(
            resp.headers['content-type'] ?? item.mime,
          );
          final bytes = resp.bodyBytes;
          if (actualMime != item.mime ||
              !htmlPreviewAllowedMimes.contains(actualMime) ||
              bytes.length > htmlPreviewMaxAssetBytes ||
              totalBytes + bytes.length > htmlPreviewMaxTotalBytes) {
            partial = true;
            continue;
          }
          totalBytes += bytes.length;
          loaded[idx] = HtmlPreviewLoadedAsset(
            id: item.id,
            path: item.path,
            mime: actualMime,
            size: bytes.length,
            bytes: bytes,
          );
        } catch (_) {
          if (isCancelled?.call() == true) return;
          partial = true;
        }
      }
    }

    final workers = manifest.length < htmlPreviewConcurrency
        ? manifest.length
        : htmlPreviewConcurrency;
    await Future.wait([for (var i = 0; i < workers; i++) worker()]);
    if (isCancelled?.call() == true) throw const _Cancelled();
    if (authError != null) throw authError!;
    return (
      loaded: loaded.whereType<HtmlPreviewLoadedAsset>().toList(growable: false),
      partial: partial,
      retry: retry,
    );
  }

  http.Client openClient() => _newClient();
}

class _Cancelled implements Exception {
  const _Cancelled();
}

bool isHtmlPreviewCancelled(Object error) => error is _Cancelled;
