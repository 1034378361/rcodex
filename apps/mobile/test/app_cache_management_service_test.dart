import 'dart:io';
import 'package:remote_vibecoding_mobile/services/attachment_file_cache_service.dart';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/app_cache_management_service.dart';
import 'package:remote_vibecoding_mobile/services/generated_image_cache_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  late Directory root;
  late Directory thumbRoot;
  late Directory originalRoot;
  late GeneratedImageCacheService imageCache;
  late GeneratedImageCacheService inlineThumbCache;
  late GeneratedImageCacheService inlineOriginalCache;
  late AttachmentFileCacheService files;
  AttachmentFileCacheKey key(String ns) => AttachmentFileCacheKey(
    namespaceId: ns,
    scope: AttachmentCacheScope.taskbot,
    targetId: 'bot',
    attachmentId: 'a',
  );

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    root = await Directory.systemTemp.createTemp('rcodex-app-cache-test-');
    thumbRoot = await Directory.systemTemp.createTemp('rcodex-thumb-cache-');
    originalRoot = await Directory.systemTemp.createTemp('rcodex-orig-cache-');
    files = AttachmentFileCacheService(rootDirectoryProvider: () async => root);
    imageCache = GeneratedImageCacheService(
      rootDirectoryProvider: () async => root,
    );
    inlineThumbCache = GeneratedImageCacheService(
      maxBytes: 100 * 1024 * 1024,
      rootDirectoryProvider: () async => thumbRoot,
    );
    inlineOriginalCache = GeneratedImageCacheService(
      maxBytes: 256 * 1024 * 1024,
      rootDirectoryProvider: () async => originalRoot,
    );
  });

  tearDown(() async {
    for (final dir in [root, thumbRoot, originalRoot]) {
      if (await dir.exists()) {
        await dir.delete(recursive: true);
      }
    }
  });

  test('聚合全局与当前空间缓存（含内联缩略图与原图）并只清理指定空间', () async {
    final clearedAt = DateTime.utc(2026, 7, 28, 8, 30);
    final service = AppCacheManagementService(
      attachmentCache: files,
      imageCache: imageCache,
      inlineThumbCache: inlineThumbCache,
      inlineOriginalCache: inlineOriginalCache,
      clock: () => clearedAt,
    );
    await _putImage(imageCache, 'space-a', [1, 2, 3]);
    await _putImage(imageCache, 'space-b', [4, 5, 6, 7]);
    await _putImage(inlineThumbCache, 'space-a', [10, 11]);
    await _putImage(inlineOriginalCache, 'space-a', [20, 21, 22, 23, 24]);
    await _putImage(inlineOriginalCache, 'space-b', [30, 31]);

    await files.putBytes(key('space-a'), [1, 2]);
    await files.putBytes(key('space-b'), [3]);
    final before = await service.loadUsage(namespaceId: 'space-a');
    expect(before.attachmentBytes, 3);
    expect(before.attachmentFileCount, 2);
    expect(before.currentNamespaceAttachmentFileCount, 1);
    expect(before.currentNamespaceAttachmentBytes, 2);
    expect(before.currentNamespaceBytes, before.currentNamespaceImageBytes + 2);
    expect(
      before.totalBytes,
      before.imageBytes + before.avatarBytes + before.faviconBytes + 3,
    );
    expect(
      before.totalFileCount,
      before.imageFileCount +
          before.avatarFileCount +
          before.faviconFileCount +
          2,
    );
    expect(before.imageFileCount, 5);
    expect(before.currentNamespaceImageFileCount, 3);
    expect(before.currentNamespaceImageBytes, 3 + 2 + 5);
    expect(before.lastClearedAt, isNull);

    await service.clearNamespace('space-a');

    final after = await service.loadUsage(namespaceId: 'space-a');
    expect(after.currentNamespaceBytes, 0);
    expect(after.attachmentBytes, 1);
    expect(after.currentNamespaceAttachmentFileCount, 0);
    expect(after.imageFileCount, 2);
    expect(after.imageBytes, 4 + 2);
    expect(after.lastClearedAt, clearedAt);
  });

  test('清理全部缓存（含原图）不影响 SharedPreferences 中的账号设置', () async {
    SharedPreferences.setMockInitialValues({'gateway_token': 'keep-me'});
    final service = AppCacheManagementService(
      attachmentCache: files,
      imageCache: imageCache,
      inlineThumbCache: inlineThumbCache,
      inlineOriginalCache: inlineOriginalCache,
    );
    await _putImage(imageCache, 'space-a', [8, 9]);
    await _putImage(inlineThumbCache, 'space-a', [12]);
    await _putImage(inlineOriginalCache, 'space-a', [13, 14, 15]);

    await files.putBytes(key('space-a'), [8, 9]);
    await service.clearAll();
    expect((await files.getUsage()).fileCount, 0);
    expect((await inlineOriginalCache.getUsage()).fileCount, 0);

    final usage = await service.loadUsage(namespaceId: 'space-a');
    final preferences = await SharedPreferences.getInstance();
    expect(usage.totalBytes, 0);
    expect(preferences.getString('gateway_token'), 'keep-me');
  });
}

Future<void> _putImage(
  GeneratedImageCacheService service,
  String namespaceId,
  List<int> bytes,
) async {
  await service.putBytes(
    namespaceId: namespaceId,
    sessionId: 'session',
    sha256Value: sha256.convert(bytes).toString(),
    mimeType: 'image/png',
    bytes: bytes,
  );
}
