import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/data/botgroup_html_preview_repository.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/data/html_preview_shell.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';

const _auth = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'test',
  token: 'auth-token',
);

void main() {
  test('normalizeRelativePreviewAssetPath 过滤越界与协议路径', () {
    expect(
      normalizeRelativePreviewAssetPath('./shots/img%201.png?v=1#top'),
      'shots/img 1.png',
    );
    expect(normalizeRelativePreviewAssetPath('sub/../hero.svg'), 'hero.svg');
    expect(normalizeRelativePreviewAssetPath('../secret.png'), isNull);
    expect(normalizeRelativePreviewAssetPath('/etc/passwd'), isNull);
    expect(normalizeRelativePreviewAssetPath('https://evil.com/x.png'), isNull);
    expect(normalizeRelativePreviewAssetPath('//cdn.example.com/a.js'), isNull);
  });

  test('prepareMobileEnhancedPreviewHtml 移除 base 并注入 CSP 与 no-referrer', () {
    final prepared = prepareMobileEnhancedPreviewHtml(
      '<!DOCTYPE html><html><head><base href="https://evil.example/"><link rel="stylesheet" href="./a.css"></head><body><img src="./shots/01.png"><script src="./app.js"></script><script>const x="./shots/02.png";</script></body></html>',
    );
    expect(prepared.toLowerCase().contains('<base '), isFalse);
    expect(prepared, contains('name="referrer" content="no-referrer"'));
    expect(prepared, contains('data-rcx-style="./a.css"'));
    expect(prepared, contains('data-rcx-src="./shots/01.png"'));
    expect(prepared, contains('data-rcx-script="./app.js"'));
    expect(
      prepared,
      contains('type="text/rcx-deferred" data-rcx-inline="1">const x="./shots/02.png";</script>'),
    );
    expect(prepared, contains('intercept(n,"src",s)===2'));
  });

  test('buildAssetFeedScripts 按块拆分大字节数组并保持完成标记', () {
    final bytes = Uint8List.fromList(List<int>.generate(500, (i) => i % 256));
    final scripts = buildAssetFeedScripts(
      id: 'a1',
      path: 'shots/01.png',
      mime: 'image/png',
      bytes: bytes,
      chunkSize: 200,
    );
    expect(scripts.length, 3);
    expect(scripts[0], endsWith(',false);'));
    expect(scripts[1], endsWith(',false);'));
    expect(scripts[2], endsWith(',true);'));
  });

  test('仓库并发上限 4、票据仅走请求头、自动去重且不泄露至 HTML/URL', () async {
    var active = 0;
    var maxActive = 0;
    final seenTokenHeaders = <String>[];
    final seenUrls = <String>[];
    final assets = [
      for (var i = 0; i < 10; i++)
        {'id': 'asset_$i', 'path': './shots/$i.png', 'mime': 'image/png', 'size': 4},
    ];
    final client = MockClient((req) async {
      seenUrls.add(req.url.toString());
      if (req.method == 'POST') {
        return http.Response(
          jsonEncode({
            'html': '<html><head></head><body>ok</body></html>',
            'previewToken': 'secret-preview-tok',
            'expiresAt': DateTime.now().toUtc().toIso8601String(),
            'assets': [...assets, assets.first],
            'partial': false,
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      seenTokenHeaders.add(req.headers[htmlPreviewTokenHeader] ?? '');
      active++;
      if (active > maxActive) maxActive = active;
      await Future<void>.delayed(const Duration(milliseconds: 5));
      active--;
      return http.Response.bytes(
        [1, 2, 3, 4],
        200,
        headers: {'content-type': 'image/png'},
      );
    });
    addTearDown(client.close);

    const repo = BotGroupHtmlPreviewRepository();
    final res = await repo.load(
      config: _auth,
      target: const BotGroupHtmlPreviewTarget(
        groupId: 'g1',
        scope: 'workspace',
        path: 'audit.html',
      ),
      client: client,
    );
    expect(res.isEnhanced, isTrue);
    expect(maxActive, lessThanOrEqualTo(4));
    expect(res.bundle!.assets.length, 10);
    expect(res.bundle!.partial, isFalse);
    expect(res.bundle!.html.contains('secret-preview-tok'), isFalse);
    expect(seenUrls.every((u) => !u.contains('secret-preview-tok')), isTrue);
    expect(seenTokenHeaders.every((h) => h == 'secret-preview-tok'), isTrue);
  });

  test('遇 409/410 整会话最多重建一次且不混用版本', () async {
    var manifestCalls = 0;
    final client = MockClient((req) async {
      if (req.method == 'POST') {
        manifestCalls++;
        return http.Response(
          jsonEncode({
            'html': '<html><body>v$manifestCalls</body></html>',
            'previewToken': 'tok-$manifestCalls',
            'expiresAt': DateTime.now().toUtc().toIso8601String(),
            'assets': [
              {'id': 'a_$manifestCalls', 'path': 'a.png', 'mime': 'image/png', 'size': 2},
            ],
            'partial': false,
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (req.url.path.endsWith('a_1')) {
        return http.Response('{"error":"expired"}', 410);
      }
      return http.Response.bytes([9, 9], 200, headers: {'content-type': 'image/png'});
    });
    addTearDown(client.close);

    const repo = BotGroupHtmlPreviewRepository();
    final res = await repo.load(
      config: _auth,
      target: const BotGroupHtmlPreviewTarget(
        groupId: 'g1',
        scope: 'deliverables',
        path: 'preview.html',
      ),
      client: client,
    );
    expect(manifestCalls, 2);
    expect(res.bundle!.html, contains('v2'));
    expect(res.bundle!.assets.map((e) => e.id).toList(), ['a_2']);
  });

  test('404/413 回退单文件，403 严格拒绝不绕过，MIME 异常标 partial=true', () async {
    const repo = BotGroupHtmlPreviewRepository();
    const target = BotGroupHtmlPreviewTarget(
      groupId: 'g1',
      scope: 'workspace',
      path: 'audit.html',
    );

    final c404 = MockClient((_) async => http.Response('{"error":"nf"}', 404));
    final r404 = await repo.load(config: _auth, target: target, client: c404);
    expect(r404.isEnhanced, isFalse);
    expect(r404.fallbackReason, 'unsupported');

    final c413 = MockClient((_) async => http.Response('{"error":"big"}', 413));
    final r413 = await repo.load(config: _auth, target: target, client: c413);
    expect(r413.isEnhanced, isFalse);
    expect(r413.fallbackReason, 'oversize');

    final c403 = MockClient((_) async => http.Response('{"error":"deny"}', 403));
    await expectLater(
      repo.load(config: _auth, target: target, client: c403),
      throwsA(isA<HtmlPreviewAccessDeniedException>()),
    );

    final cMime = MockClient((req) async {
      if (req.method == 'POST') {
        return http.Response(
          jsonEncode({
            'html': '<html><body>hi</body></html>',
            'previewToken': 'tok',
            'expiresAt': DateTime.now().toUtc().toIso8601String(),
            'assets': [
              {'id': 'ok_1', 'path': 'ok.svg', 'mime': 'image/svg+xml', 'size': 6},
              {'id': 'bad_1', 'path': 'bad.png', 'mime': 'image/png', 'size': 6},
            ],
            'partial': false,
          }),
          200,
        );
      }
      if (req.url.path.endsWith('bad_1')) {
        return http.Response('<html/>', 200, headers: {'content-type': 'text/html'});
      }
      return http.Response('<svg/>', 200, headers: {'content-type': 'image/svg+xml'});
    });
    final rMime = await repo.load(config: _auth, target: target, client: cMime);
    expect(rMime.isEnhanced, isTrue);
    expect(rMime.bundle!.partial, isTrue);
    expect(rMime.bundle!.assets.map((e) => e.id).toList(), ['ok_1']);
  });
}
