import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/generated_image_cache_service.dart';
import 'package:remote_vibecoding_mobile/services/inline_image_loader.dart';

void main() {
  late Directory thumbDir;
  late Directory origDir;
  late GeneratedImageCacheService thumbCache;
  late GeneratedImageCacheService origCache;
  const config = AuthConfig(
    baseUrl: 'https://example.invalid',
    username: 'u',
    token: 't',
  );

  setUp(() async {
    thumbDir = await Directory.systemTemp.createTemp('rcodex-inline-thumb-');
    origDir = await Directory.systemTemp.createTemp('rcodex-inline-orig-');
    thumbCache = GeneratedImageCacheService(
      maxBytes: 100 * 1024 * 1024,
      rootDirectoryProvider: () async => thumbDir,
    );
    origCache = GeneratedImageCacheService(
      maxBytes: 256 * 1024 * 1024,
      rootDirectoryProvider: () async => origDir,
    );
  });

  tearDown(() async {
    for (final d in [thumbDir, origDir]) {
      if (await d.exists()) await d.delete(recursive: true);
    }
  });

  test('原图（width=0）独立落盘命中、>2MB 允许缓存、>25MB 不落盘、修订变化失效', () async {
    var payload = Uint8List(3 * 1024 * 1024); // 3 MB > 2 MB 缩略图上限
    var fetchCount = 0;
    final loader = InlineImageLoader(
      const GatewayApi(),
      config,
      'space-1',
      'grp',
      null,
      null,
      thumbCache: thumbCache,
      originalCacheOverride: origCache,
      fetchInlineImageOverride: (cfg, root, locator, width, abort) async {
        fetchCount++;
        return (
          bytes: payload,
          mime: 'image/png',
          thumb: width != 0,
          gif: false,
          size: payload.length,
        );
      },
    );

    final fileV1 = {
      'scope': 'workspace',
      'relativePath': 'docs/hero.png',
      'etag': '"v1"',
      'size': payload.length,
    };
    final first = await loader.read(fileV1, 'docs/hero.png', 0, MediaJob());
    expect(first.bytes.length, payload.length);
    expect(fetchCount, 1);
    expect((await thumbCache.getUsage()).fileCount, 0);
    expect((await origCache.getUsage()).fileCount, 1);

    // 二次读取命中原图磁盘缓存，不再发起网络请求
    final second = await loader.read(fileV1, 'docs/hero.png', 0, MediaJob());
    expect(second.bytes.length, payload.length);
    expect(fetchCount, 1);

    // readCachedOriginalIfPresent 零网络请求秒出已缓存原图；未知修订返回 null
    final peekHit = await loader.readCachedOriginalIfPresent(
      fileV1,
      'docs/hero.png',
    );
    expect(peekHit?.bytes.length, payload.length);
    expect(peekHit?.thumb, isFalse);
    expect(fetchCount, 1);
    final peekMiss = await loader.readCachedOriginalIfPresent(
      {'scope': 'workspace', 'relativePath': 'docs/hero.png', 'etag': '"none"'},
      'docs/hero.png',
    );
    expect(peekMiss, isNull);
    expect(fetchCount, 1);

    // 修订变更失效，重新拉取
    final fileV2 = {
      'scope': 'workspace',
      'relativePath': 'docs/hero.png',
      'etag': '"v2"',
      'size': payload.length,
    };
    await loader.read(fileV2, 'docs/hero.png', 0, MediaJob());
    expect(fetchCount, 2);

    // >25 MB 原图允许预览但不落盘
    payload = Uint8List(25 * 1024 * 1024 + 1);
    final huge = {
      'scope': 'workspace',
      'relativePath': 'docs/huge.png',
      'etag': '"h1"',
      'size': payload.length,
    };
    final beforeHugeCount = (await origCache.getUsage()).fileCount;
    await loader.read(huge, 'docs/huge.png', 0, MediaJob());
    expect(fetchCount, 3);
    expect((await origCache.getUsage()).fileCount, beforeHugeCount);
  });

  test('清理原图缓存后，清缓存前发起的在途下载严禁回填', () async {
    final gate = Completer<void>();
    final loader = InlineImageLoader(
      const GatewayApi(),
      config,
      'space-1',
      'grp',
      null,
      null,
      thumbCache: thumbCache,
      originalCacheOverride: origCache,
      fetchInlineImageOverride: (cfg, root, locator, width, abort) async {
        await gate.future;
        return (
          bytes: Uint8List.fromList([1, 2, 3, 4]),
          mime: 'image/png',
          thumb: false,
          gif: false,
          size: 4,
        );
      },
    );
    final file = {
      'scope': 'workspace',
      'relativePath': 'docs/a.png',
      'etag': '"e1"',
      'size': 4,
    };

    final pending = loader.read(file, 'docs/a.png', 0, MediaJob());
    await origCache.clearAll();
    gate.complete();
    final result = await pending;
    expect(result.bytes.length, 4);
    expect((await origCache.getUsage()).fileCount, 0);
  });
}
