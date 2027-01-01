// ignore_for_file: depend_on_referenced_packages

import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/views/desktop_clipboard_image.dart';
import 'package:rcodex_desktop/views/desktop_inspector.dart';
import 'package:rcodex_desktop/views/desktop_media_preview.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  test('tryExtractClipboardImagePath 纯文本剪贴板跳过提取', () async {
    var processCalled = false;
    final result = await tryExtractClipboardImagePath(
      isMacOS: true,
      readClipboard: (_) async => const ClipboardData(text: '普通文本'),
      runProcess: (exe, args) async {
        processCalled = true;
        return ProcessResult(0, 0, 'none', '');
      },
    );
    expect(result, isNull);
    expect(processCalled, isFalse);
  });

  test('tryExtractClipboardImagePath 支持 PNGf、Finder 单行图片名放行与超限临时文件清理', () async {
    final tmp = await Directory.systemTemp.createTemp('rcodex_clip_test_');
    addTearDown(() => tmp.delete(recursive: true));

    final pngResult = await tryExtractClipboardImagePath(
      isMacOS: true,
      tempDir: tmp,
      readClipboard: (_) async => null,
      runProcess: (exe, args) async {
        // 验证通过 argv 传参（'--' 后带 3 个路径），不拼接路径进脚本
        final sepIdx = args.indexOf('--');
        expect(sepIdx, greaterThan(0));
        final pngPath = args[sepIdx + 1];
        await File(pngPath).writeAsBytes([0x89, 0x50, 0x4E, 0x47, 1, 2, 3]);
        return ProcessResult(0, 0, 'png\n', '');
      },
    );
    expect(pngResult, isNotNull);
    expect(pngResult!.endsWith('.png'), isTrue);

    // Finder 复制图片时，kTextPlain 会带单行图片文件名，不应早退
    final finderImage = File('${tmp.path}/screenshot.webp')
      ..writeAsBytesSync([1, 2, 3, 4]);
    final finderResult = await tryExtractClipboardImagePath(
      isMacOS: true,
      tempDir: tmp,
      readClipboard: (_) async => const ClipboardData(text: 'screenshot.webp'),
      runProcess: (exe, args) async =>
          ProcessResult(0, 0, 'file:${finderImage.path}\n', ''),
    );
    expect(finderResult, finderImage.path);

    // 临时文件为空（校验失败）时自动清理临时文件
    String? emptyTempPath;
    final emptyResult = await tryExtractClipboardImagePath(
      isMacOS: true,
      tempDir: tmp,
      readClipboard: (_) async => null,
      runProcess: (exe, args) async {
        final sepIdx = args.indexOf('--');
        emptyTempPath = args[sepIdx + 1];
        await File(emptyTempPath!).writeAsBytes(const []);
        return ProcessResult(0, 0, 'png\n', '');
      },
    );
    expect(emptyResult, isNull);
    expect(emptyTempPath, isNotNull);
    expect(File(emptyTempPath!).existsSync(), isFalse);

    // data:image/png;base64 直接解码落盘（对齐 Console clipboard-files.ts）
    final dataUriResult = await tryExtractClipboardImagePath(
      isMacOS: true,
      tempDir: tmp,
      readClipboard: (_) async => const ClipboardData(
        text:
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      ),
      runProcess: (_, _) async => ProcessResult(0, 0, 'none', ''),
    );
    expect(dataUriResult, isNotNull);
    expect(dataUriResult!.endsWith('.png'), isTrue);
    expect(File(dataUriResult).existsSync(), isTrue);
  });

  test('revertPastedFilenameIfNeeded 还原 Finder 文件名、data URI 与 blob URI，不误清普通草稿', () {
    final controller = TextEditingController(text: '请看截图 screenshot.webp');
    addTearDown(controller.dispose);
    revertPastedFilenameIfNeeded(
      controller: controller,
      textBeforePaste: '请看截图 ',
      selectionBeforePaste: const TextSelection.collapsed(offset: 5),
      extractedImagePath: '/Users/demo/screenshot.webp',
    );
    expect(controller.text, '请看截图 ');
    expect(controller.selection.baseOffset, 5);

    // data:image/...;base64,... 插入到已有草稿中间时，仅回退新插入的 data URI，保留原有草稿
    const dataUri =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    controller.text = '前置草稿 $dataUri后置草稿';
    revertPastedFilenameIfNeeded(
      controller: controller,
      textBeforePaste: '前置草稿 后置草稿',
      selectionBeforePaste: const TextSelection.collapsed(offset: 5),
      extractedImagePath: '/tmp/rcodex-paste-123.png',
    );
    expect(controller.text, '前置草稿 后置草稿');
    expect(controller.selection.baseOffset, 5);

    // blob:... URL 插入时同样清除并还原选区
    controller.text = 'blob:https://example.com/1234-5678';
    revertPastedFilenameIfNeeded(
      controller: controller,
      textBeforePaste: '',
      selectionBeforePaste: const TextSelection.collapsed(offset: 0),
      extractedImagePath: '/tmp/rcodex-paste-456.png',
    );
    expect(controller.text, isEmpty);
    expect(controller.selection.baseOffset, 0);

    // 若新增的是普通用户文字，绝不误清
    controller.text = '原有草稿 用户手打补充';
    revertPastedFilenameIfNeeded(
      controller: controller,
      textBeforePaste: '原有草稿 ',
      selectionBeforePaste: const TextSelection.collapsed(offset: 5),
      extractedImagePath: '/tmp/rcodex-paste-789.png',
    );
    expect(controller.text, '原有草稿 用户手打补充');
  });

  testWidgets('DesktopInspector 展示红绿改动统计、状态徽章与双栏/单栏 Diff 切换', (
    tester,
  ) async {
    final client = MockClient((request) async {
      if (request.url.path == '/sessions/s1/changes') {
        return http.Response(
          jsonEncode({
            'changes': {
              'changedFilesCount': 2,
              'insertions': 18,
              'deletions': 4,
              'hasLargeDiff': false,
              'files': [
                {
                  'path': 'lib/main.dart',
                  'status': 'modified',
                  'insertions': 12,
                  'deletions': 4,
                  'hasLargeDiff': false,
                  'summary': '',
                },
                {
                  'path': 'lib/new_widget.dart',
                  'status': 'added',
                  'insertions': 6,
                  'deletions': 0,
                  'hasLargeDiff': false,
                  'summary': '',
                },
              ],
            },
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (request.url.path == '/sessions/s2/changes') {
        return http.Response(
          jsonEncode({
            'changes': {
              'changedFilesCount': 1,
              'insertions': 3,
              'deletions': 1,
              'hasLargeDiff': false,
              'files': [
                {
                  'path': 'lib/other.dart',
                  'status': 'added',
                  'insertions': 3,
                  'deletions': 1,
                  'hasLargeDiff': false,
                  'summary': '',
                },
              ],
            },
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (request.url.path == '/sessions/s1/changes/diff') {
        return http.Response(
          jsonEncode({
            'diff': {
              'path': 'lib/main.dart',
              'diff': '@@ -1,2 +1,2 @@\n-old line\n+new line',
              'cursor': 0,
              'nextCursor': null,
              'truncated': false,
              'maxLines': 300,
            },
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      return http.Response('{}', 200);
    });
    addTearDown(client.close);

    final data = DesktopData(
      const AuthConfig(
        baseUrl: 'http://127.0.0.1:8787',
        username: 'tester',
        token: 'tok',
      ),
      api: GatewayApi(environment: _TestEnv(client)),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: Scaffold(
          body: SizedBox(
            width: 480,
            height: 700,
            child: DesktopInspector(
              data: data,
              section: DesktopSection.sessions,
              entry: const DesktopEntry(
                id: 's1',
                title: '测试会话',
                subtitle: '',
                workspace: '/tmp/ws',
                canSend: true,
              ),
              onClose: () {},
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('代码改动审阅'), findsOneWidget);
    expect(find.text('2 个文件有改动'), findsOneWidget);
    expect(find.text('lib/main.dart'), findsOneWidget);
    expect(find.text('+12'), findsOneWidget);
    expect(find.text('−4'), findsNWidgets(2));
    expect(find.text('修改'), findsOneWidget);
    expect(find.text('新增'), findsOneWidget);

    await tester.tap(find.text('lib/main.dart'));
    await tester.pumpAndSettle();

    expect(find.text('双栏'), findsOneWidget);
    expect(find.text('统一'), findsOneWidget);
    await tester.tap(find.text('统一'));
    await tester.pump();
    final diffBlock = tester.widget<DesktopDiffBlock>(
      find.byType(DesktopDiffBlock),
    );
    expect(diffBlock.split, isFalse);

    // 切换 session entry 后自动重置 diff 状态并加载新会话改动列表
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: Scaffold(
          body: SizedBox(
            width: 480,
            height: 700,
            child: DesktopInspector(
              data: data,
              section: DesktopSection.sessions,
              entry: const DesktopEntry(
                id: 's2',
                title: '会话二',
                subtitle: '',
                workspace: '/tmp/ws2',
                canSend: true,
              ),
              onClose: () {},
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('1 个文件有改动'), findsOneWidget);
    expect(find.text('lib/other.dart'), findsOneWidget);
    expect(find.text('lib/main.dart'), findsNothing);
  });

  group('Windows 剪贴板贴图提取', () {
    test('支持纯文本早退、ContainsImage 落盘 PNG、单图 FileDropList 与异常清理', () async {
      final tmp = await Directory.systemTemp.createTemp('rcodex_win_clip_');
      addTearDown(() => tmp.delete(recursive: true));

      var called = false;
      expect(
        await tryExtractClipboardImagePath(
          isMacOS: false,
          isWindows: true,
          tempDir: tmp,
          readClipboard: (_) async => const ClipboardData(text: '普通多字文本'),
          runProcess: (_, _) async {
            called = true;
            return ProcessResult(0, 0, 'none', '');
          },
        ),
        isNull,
      );
      expect(called, isFalse);

      final pngResult = await tryExtractClipboardImagePath(
        isMacOS: false,
        isWindows: true,
        tempDir: tmp,
        readClipboard: (_) async => null,
        runProcess: (exe, args) async {
          expect(exe, 'powershell');
          expect(args, contains('-STA'));
          final script = args.last;
          final match = RegExp(r"\.Save\('([^']+)'").firstMatch(script);
          expect(match, isNotNull);
          await File(match!.group(1)!).writeAsBytes([0x89, 0x50, 0x4E, 0x47]);
          return ProcessResult(0, 0, 'png\r\n', '');
        },
      );
      expect(pngResult, isNotNull);
      expect(pngResult!.endsWith('.png'), isTrue);

      final dropImg = File('${tmp.path}/截图 测试/中文图片.png')
        ..createSync(recursive: true)
        ..writeAsBytesSync([1, 2, 3, 4]);
      final dropResult = await tryExtractClipboardImagePath(
        isMacOS: false,
        isWindows: true,
        tempDir: tmp,
        readClipboard: (_) async => const ClipboardData(text: '中文图片.png'),
        runProcess: (_, _) async =>
            ProcessResult(0, 0, 'file:${dropImg.path}\r\n', ''),
      );
      expect(dropResult, dropImg.path);

      // 非图片扩展名文件在 FileDropList 中应被忽略，不删原文件
      final dropTxt = File('${tmp.path}/note.txt')..writeAsStringSync('hi');
      final ignoredDrop = await tryExtractClipboardImagePath(
        isMacOS: false,
        isWindows: true,
        tempDir: tmp,
        readClipboard: (_) async => null,
        runProcess: (_, _) async =>
            ProcessResult(0, 0, 'file:${dropTxt.path}\r\n', ''),
      );
      expect(ignoredDrop, isNull);
      expect(dropTxt.existsSync(), isTrue);

      // 校验失败的临时 PNG 自动清理
      String? emptyPng;
      final emptyResult = await tryExtractClipboardImagePath(
        isMacOS: false,
        isWindows: true,
        tempDir: tmp,
        readClipboard: (_) async => null,
        runProcess: (_, args) async {
          final match = RegExp(r"\.Save\('([^']+)'").firstMatch(args.last);
          emptyPng = match!.group(1)!;
          await File(emptyPng!).writeAsBytes(const []);
          return ProcessResult(0, 0, 'png\r\n', '');
        },
      );
      expect(emptyResult, isNull);
      expect(emptyPng, isNotNull);
      expect(File(emptyPng!).existsSync(), isFalse);
    });
  });

  group('WebView2 运行时检测与优雅降级', () {
    test('parseWebView2VersionFromRegQuery 正确解析有效版本与拒绝 0.0.0.0', () {
      expect(
        parseWebView2VersionFromRegQuery(
          'HKEY_LOCAL_MACHINE\\SOFTWARE\\...\r\n    pv    REG_SZ    128.0.2739.79\r\n',
        ),
        '128.0.2739.79',
      );
      expect(
        parseWebView2VersionFromRegQuery('    pv    REG_SZ    0.0.0.0\r\n'),
        isNull,
      );
      expect(parseWebView2VersionFromRegQuery(''), isNull);
    });

    test('refreshDesktopWebView2Availability 清空旧缓存后重新探测（false -> true）', () {
      var available = false;
      var probeCalls = 0;
      setDesktopWebView2AvailableOverride(null);
      setDesktopWebView2ProbeOverride(() {
        probeCalls += 1;
        return available;
      });
      addTearDown(() {
        setDesktopWebView2ProbeOverride(null);
        setDesktopWebView2AvailableOverride(null);
      });

      expect(isDesktopWebView2AvailableSync(), isFalse);
      expect(probeCalls, 1);

      available = true;
      // 未刷新时命中缓存仍返回 false
      expect(isDesktopWebView2AvailableSync(), isFalse);
      expect(probeCalls, 1);

      // 强制刷新后重新探测并返回 true
      expect(refreshDesktopWebView2Availability(), isTrue);
      expect(probeCalls, 2);
      expect(isDesktopWebView2AvailableSync(), isTrue);
      expect(probeCalls, 2);
    });

    testWidgets('WebView2 不可用时 DesktopHtmlSandboxBody 展示降级引导且源码模式仍可用', (
      tester,
    ) async {
      setDesktopWebView2AvailableOverride(false);
      addTearDown(() => setDesktopWebView2AvailableOverride(null));

      var browserCalls = 0;
      var sourceCalls = 0;
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.dark),
          home: Scaffold(
            body: DesktopHtmlSandboxBody(
              htmlContent: '<h1>demo</h1>',
              fileName: 'demo.html',
              onOpenInBrowser: () => browserCalls += 1,
              onSwitchToSource: () => sourceCalls += 1,
            ),
          ),
        ),
      );
      await tester.pump();
      expect(find.text('无法内嵌预览「demo.html」'), findsOneWidget);
      expect(find.text('安装 WebView2 运行时'), findsOneWidget);
      await tester.tap(find.text('在默认浏览器中打开'));
      await tester.tap(find.text('查看源码'));
      expect(browserCalls, 1);
      expect(sourceCalls, 1);
    });
  });
}

final class _TestEnv extends GatewayApiEnvironment {
  _TestEnv(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}
