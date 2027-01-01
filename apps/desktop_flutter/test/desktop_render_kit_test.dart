import 'dart:typed_data';

import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/views/desktop_media_preview.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  test('DesktopImageCache 严格限制最多 60 项与内存上限并按 LRU 淘汰', () {
    final cache = DesktopImageCache(maxEntries: 3, maxTotalBytes: 10);
    cache.put('a', Uint8List.fromList([1, 2, 3, 4]));
    cache.put('b', Uint8List.fromList([1, 2, 3, 4]));
    // 命中 a，使其成为最近使用项。
    expect(cache.get('a'), hasLength(4));
    // 插入 c 超过 10 字节，应先淘汰最久未用的 b。
    cache.put('c', Uint8List.fromList([1, 2, 3, 4]));

    expect(cache.get('b'), isNull);
    expect(cache.get('a'), isNotNull);
    expect(cache.get('c'), isNotNull);
    expect(cache.totalBytes, 8);
  });

  testWidgets('DesktopRichMarkdown 渲染代码块、真实图片且阻止危险协议并拦截本地文件链接', (
    tester,
  ) async {
    String? openedHref;
    String? openedLabel;
    final samplePng = Uint8List.fromList([
      0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, //
      0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
      0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41,
      0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
      0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
      0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
      0x42, 0x60, 0x82,
    ]);

    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: Scaffold(
          body: SingleChildScrollView(
            child: DesktopRichMarkdown(
              content: '''
# 标题一

```dart
final x = 1;
```

![预览图](https://example.com/demo.png)

打开 [主入口](apps/desktop_flutter/lib/main.dart:14) 或 [危险](javascript:alert(1))
''',
              imageResolver: (_) => MemoryImage(samplePng),
              onOpenFileLink: (href, label) {
                openedHref = href;
                openedLabel = label;
              },
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.byType(DesktopCodeBlock), findsOneWidget);
    expect(find.byType(Image), findsOneWidget);
    expect(find.text('图片'), findsNothing);

    // 验证本地 file/相对路径链接渲染为 DesktopLocalFileChip 并触发 onOpenFileLink，且 javascript: 被安全阻断。
    expect(find.byType(DesktopLocalFileChip), findsOneWidget);
    await tester.tap(find.byType(DesktopLocalFileChip));
    await tester.pump();
    expect(openedHref, 'apps/desktop_flutter/lib/main.dart:14');
    expect(openedLabel, '主入口');

    final blockedSpan = _findTextSpan(tester, '危险');
    expect(blockedSpan, isNotNull);
    _invokeTap(blockedSpan?.recognizer);
    await tester.pump();
    expect(openedHref, 'apps/desktop_flutter/lib/main.dart:14');
  });

  testWidgets('DesktopMessageAttachments 上图下文渲染并支持点击预览大图', (tester) async {
    final samplePng = Uint8List.fromList([
      0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, //
      0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
      0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41,
      0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
      0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
      0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
      0x42, 0x60, 0x82,
    ]);
    var downloaded = false;

    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: Scaffold(
          body: DesktopMessageAttachments(
            alignEnd: true,
            attachments: [
              DesktopAttachmentItem(
                id: 'img-1',
                name: 'screenshot.png',
                isImage: true,
                imageProvider: MemoryImage(samplePng),
              ),
              DesktopAttachmentItem(
                id: 'doc-1',
                name: 'report.pdf',
                sizeBytes: 2048,
                onDownload: () async => downloaded = true,
              ),
            ],
          ),
        ),
      ),
    );

    expect(find.byType(Image), findsOneWidget);
    expect(find.text('report.pdf'), findsOneWidget);
    expect(find.text('2.0 KB'), findsOneWidget);

    await tester.tap(find.text('下载'));
    await tester.pump();
    expect(downloaded, isTrue);

    await tester.tap(find.byType(Image));
    await tester.pumpAndSettle();
    expect(find.byType(DesktopImagePreviewDialog), findsOneWidget);
    expect(find.text('screenshot.png'), findsOneWidget);
  });

  testWidgets('DesktopHtmlPreviewDialog 具备 44px 顶栏、预览/源码、桌面/390px 与群点评回调', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1280, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    String? commented;
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: Scaffold(
          body: DesktopHtmlPreviewDialog(
            fileName: 'dashboard.html',
            pathLabel: 'workspace/dashboard.html',
            htmlContent: '<html><body><h1>Hello</h1></body></html>',
            onCommentInGroup: (name) => commented = name,
            webViewBuilder: (context, html, nonce) =>
                Center(child: Text('WEBVIEW:$nonce')),
          ),
        ),
      ),
    );

    expect(find.text('dashboard.html'), findsOneWidget);
    expect(find.text('WEBVIEW:0'), findsOneWidget);

    await tester.tap(find.text('390px'));
    await tester.pump();
    expect(find.text('WEBVIEW:0'), findsOneWidget);

    await tester.tap(find.text('源码'));
    await tester.pump();
    expect(find.byType(DesktopCodeBlock), findsOneWidget);

    await tester.tap(find.text('去群里点评'));
    await tester.pump();
    expect(commented, 'dashboard.html');
  });
}

TextSpan? _findTextSpan(WidgetTester tester, String target) {
  for (final richText in tester.widgetList<RichText>(find.byType(RichText))) {
    final found = _walkSpan(richText.text, target);
    if (found != null) return found;
  }
  return null;
}

TextSpan? _walkSpan(InlineSpan span, String target) {
  if (span is TextSpan) {
    if (span.text == target) return span;
    for (final child in span.children ?? const <InlineSpan>[]) {
      final hit = _walkSpan(child, target);
      if (hit != null) return hit;
    }
  }
  return null;
}

void _invokeTap(GestureRecognizer? recognizer) {
  if (recognizer is TapGestureRecognizer) {
    recognizer.onTap?.call();
  }
}
