// ignore_for_file: depend_on_referenced_packages

import 'dart:io';

import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as path;
import 'package:rcodex_desktop/gateway/desktop_gateway.dart';
import 'package:rcodex_desktop/platform/desktop_tray.dart';
import 'package:rcodex_desktop/views/desktop_file_preview.dart';
import 'package:rcodex_desktop/views/desktop_media_preview.dart';
import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  group('parseDesktopFileTarget', () {
    test('支持 ~/ 展开、file://localhost 解码与锚点行号剥离', () {
      final homeTarget = parseDesktopFileTarget(
        '~/Documents/计划%20文档.md#L12-L20',
        homeDir: '/Users/tester',
      );
      expect(homeTarget.filePath, '/Users/tester/Documents/计划 文档.md');
      expect(homeTarget.line, 12);

      final localhostTarget = parseDesktopFileTarget(
        'file://localhost/tmp/%E4%B8%AD%E6%96%87%20file.dart?raw=1#L45',
      );
      expect(localhostTarget.filePath, '/tmp/中文 file.dart');
      expect(localhostTarget.line, 45);

      final colonTarget = parseDesktopFileTarget('`src/main.dart:88:5`');
      expect(colonTarget.filePath, 'src/main.dart');
      expect(colonTarget.line, 88);
    });
  });

  group('resolveDesktopLocalEntity', () {
    test('按绝对路径优先 -> 多候选根目录识别真实文件与目录', () async {
      final tmp = await Directory.systemTemp.createTemp('rcodex_file_preview_');
      addTearDown(() => tmp.delete(recursive: true));

      final outsideDir = Directory(path.join(tmp.path, 'outside'))..createSync();
      final outsideFile = File(path.join(outsideDir.path, '报告 1.txt'))
        ..writeAsStringSync('hello');

      final rootA = Directory(path.join(tmp.path, 'rootA'))..createSync();
      final rootB = Directory(path.join(tmp.path, 'rootB'))..createSync();
      final rootBFile = File(path.join(rootB.path, 'notes.md'))
        ..writeAsStringSync('# notes');

      final absFileHit = resolveDesktopLocalEntity(
        'file://${Uri.encodeFull(outsideFile.path)}#L3',
      );
      expect(absFileHit, isNotNull);
      expect(absFileHit!.kind, DesktopLocalEntityKind.file);
      expect(absFileHit.resolvedPath, path.normalize(outsideFile.path));
      expect(absFileHit.line, 3);

      final absDirHit = resolveDesktopLocalEntity(outsideDir.path);
      expect(absDirHit, isNotNull);
      expect(absDirHit!.kind, DesktopLocalEntityKind.directory);
      expect(absDirHit.resolvedPath, path.normalize(outsideDir.path));

      final relHit = resolveDesktopLocalEntity(
        'notes.md:7',
        candidateRoots: [rootA.path, rootB.path],
      );
      expect(relHit, isNotNull);
      expect(relHit!.kind, DesktopLocalEntityKind.file);
      expect(relHit.resolvedPath, path.normalize(rootBFile.path));
      expect(relHit.line, 7);

      expect(
        resolveDesktopLocalEntity('missing.txt', candidateRoots: [rootA.path]),
        isNull,
      );
    });
  });

  group('isDesktopBlockedAutoExecutePath', () {
    test('高危可执行与安装包后缀禁止自动执行', () {
      for (final blocked in const [
        '/tmp/run.sh',
        '/tmp/start.command',
        '/Applications/Foo.app',
        '/tmp/Sample.bundle',
        'C:/setup.exe',
        '/tmp/a.bat',
        '/tmp/b.cmd',
        '/tmp/pkg.dmg',
        '/tmp/pkg.pkg',
      ]) {
        expect(
          isDesktopBlockedAutoExecutePath(blocked),
          isTrue,
          reason: '$blocked 应被拦截',
        );
      }

      for (final safe in const [
        '/tmp/readme.md',
        '/tmp/report.pdf',
        '/tmp/main.dart',
      ]) {
        expect(isDesktopBlockedAutoExecutePath(safe), isFalse);
      }
    });

    test('macOS .app/.bundle 目录包在 Finder 定位时强制带 -R，避免直接启动', () {
      final appCmd = buildDesktopRevealCommand(
        '/Applications/Foo.app',
        isDirectory: true,
        isMacOS: true,
        isWindows: false,
      );
      expect(appCmd.executable, 'open');
      expect(appCmd.arguments, ['-R', '--', '/Applications/Foo.app']);

      final bundleCmd = buildDesktopRevealCommand(
        '/tmp/Plugin.bundle',
        isDirectory: true,
        isMacOS: true,
        isWindows: false,
      );
      expect(bundleCmd.executable, 'open');
      expect(bundleCmd.arguments, ['-R', '--', '/tmp/Plugin.bundle']);

      final dirCmd = buildDesktopRevealCommand(
        '/tmp/normal_dir',
        isDirectory: true,
        isMacOS: true,
        isWindows: false,
      );
      expect(dirCmd.executable, 'open');
      expect(dirCmd.arguments, ['--', '/tmp/normal_dir']);

      final fileCmd = buildDesktopRevealCommand(
        '/tmp/readme.md',
        isDirectory: false,
        isMacOS: true,
        isWindows: false,
      );
      expect(fileCmd.executable, 'open');
      expect(fileCmd.arguments, ['-R', '--', '/tmp/readme.md']);

      final dashOpenCmd = buildDesktopOpenCommand(
        '-flag.txt',
        isMacOS: true,
        isWindows: false,
      );
      expect(dashOpenCmd.executable, 'open');
      expect(dashOpenCmd.arguments, ['--', '-flag.txt']);
    });

    test('shouldAllowDesktopLocalDirectRead 仅允许本机环回直读，远程节点收紧', () {
      expect(
        shouldAllowDesktopLocalDirectRead(
          const AuthConfig(
            baseUrl: 'http://127.0.0.1:49200',
            username: 'u',
            token: 't',
          ),
        ),
        isTrue,
      );
      expect(
        shouldAllowDesktopLocalDirectRead(
          const AuthConfig(
            baseUrl: 'http://localhost:8787',
            username: 'u',
            token: 't',
          ),
        ),
        isTrue,
      );
      expect(
        shouldAllowDesktopLocalDirectRead(
          const AuthConfig(
            baseUrl: 'https://gw.example.com',
            username: 'u',
            token: 't',
          ),
        ),
        isFalse,
      );
      expect(
        shouldAllowDesktopLocalDirectRead(
          const AuthConfig(
            baseUrl: 'http://192.168.30.129:8787',
            username: 'u',
            token: 't',
          ),
        ),
        isFalse,
      );
    });
  });

  group('isDesktopLocalEndpoint', () {
    test('精准识别 127.0.0.1 / localhost / ::1 / 0.0.0.0 为本机模式，远程与空值为 false', () {
      for (final localUrl in const [
        'http://127.0.0.1:49200',
        'http://localhost:8787',
        'http://[::1]:8787',
        'http://0.0.0.0:8787',
      ]) {
        expect(
          isDesktopLocalEndpoint(
            AuthConfig(baseUrl: localUrl, username: 'u', token: 't'),
          ),
          isTrue,
          reason: '$localUrl 应判定为本机模式',
        );
      }

      expect(isDesktopLocalEndpoint(null), isFalse);
      for (final remoteUrl in const [
        '',
        'https://gw.example.com',
        'http://192.168.1.25:8787',
      ]) {
        expect(
          isDesktopLocalEndpoint(
            AuthConfig(baseUrl: remoteUrl, username: 'u', token: 't'),
          ),
          isFalse,
          reason: '$remoteUrl 不应判定为本机模式',
        );
      }
    });
  });

  group('desktopOpenHtmlInDefaultBrowser & 受控临时文件', () {
    test('本机 HTML 文件直达默认浏览器；内存 HTML 落盘受控目录并限额清理；高危后缀拒绝直开', () async {
      final tmp = await Directory.systemTemp.createTemp('rcodex_html_browser_');
      addTearDown(() => tmp.delete(recursive: true));

      final localHtml = File(path.join(tmp.path, 'report.html'))
        ..writeAsStringSync('<h1>Local Report</h1>');
      final launchedUris = <Uri>[];
      final okLocal = await desktopOpenHtmlInDefaultBrowser(
        localFilePath: localHtml.path,
        tempBaseDir: tmp,
        uriLauncher: (uri) async {
          launchedUris.add(uri);
          return true;
        },
      );
      expect(okLocal, isTrue);
      expect(launchedUris.single.toFilePath(), path.normalize(localHtml.path));

      final blockedScript = File(path.join(tmp.path, 'evil.sh'))
        ..writeAsStringSync('#!/bin/sh\necho hi');
      final okBlocked = await desktopOpenHtmlInDefaultBrowser(
        localFilePath: blockedScript.path,
        tempBaseDir: tmp,
        uriLauncher: (_) async => true,
      );
      expect(okBlocked, isFalse);

      // 内存 HTML 写入 rcodex-html-preview 且保留数量不超过 maxTempFiles
      for (var i = 0; i < 6; i++) {
        final written = await prepareDesktopHtmlBrowserFile(
          htmlContent: '<html><body>#$i</body></html>',
          fileName: 'report_$i',
          tempBaseDir: tmp,
          maxTempFiles: 3,
        );
        expect(written, isNotNull);
        expect(written!.path.endsWith('.html'), isTrue);
      }
      final previewDir = Directory(path.join(tmp.path, 'rcodex-html-preview'));
      final files = previewDir.listSync().whereType<File>().toList();
      expect(files.length, lessThanOrEqualTo(3));
    });

    test('resolveMacDefaultBrowserBundleIdFromLaunchServicesJson 优先 https 并回退 http', () {
      expect(
        resolveMacDefaultBrowserBundleIdFromLaunchServicesJson(
          '{"LSHandlers":[{"LSHandlerURLScheme":"http","LSHandlerRoleAll":"com.google.Chrome"},{"LSHandlerURLScheme":"https","LSHandlerRoleAll":"com.apple.Safari"}]}',
        ),
        'com.apple.Safari',
      );
      expect(
        resolveMacDefaultBrowserBundleIdFromLaunchServicesJson(
          '{"LSHandlers":[{"LSHandlerURLScheme":"http","LSHandlerRoleAll":"com.google.Chrome"}]}',
        ),
        'com.google.Chrome',
      );
      expect(
        resolveMacDefaultBrowserBundleIdFromLaunchServicesJson('not-json'),
        isNull,
      );
    });
  });

  group('copyToDesktopOpenCache 受控远端打开缓存', () {
    test('支持拷贝、数量上限清理、24h TTL 过期清理与高危/空文件/超限拦截', () async {
      final tmp = await Directory.systemTemp.createTemp('rcodex_open_cache_');
      addTearDown(() => tmp.delete(recursive: true));

      final src = File(path.join(tmp.path, 'spec.pdf'))
        ..writeAsBytesSync([1, 2, 3, 4]);
      final blocked = File(path.join(tmp.path, 'run.sh'))
        ..writeAsStringSync('#!/bin/sh\necho 1');
      final empty = File(path.join(tmp.path, 'empty.txt'))
        ..writeAsBytesSync(const []);

      expect(
        await copyToDesktopOpenCache(
          sourceFile: blocked,
          fileName: 'run.sh',
          tempBaseDir: tmp,
        ),
        isNull,
      );
      expect(
        await copyToDesktopOpenCache(
          sourceFile: empty,
          fileName: 'empty.txt',
          tempBaseDir: tmp,
        ),
        isNull,
      );
      expect(
        await copyToDesktopOpenCache(
          sourceFile: src,
          fileName: 'spec.pdf',
          tempBaseDir: tmp,
          maxBytes: 2,
        ),
        isNull,
      );

      final baseNow = DateTime(2026, 12, 30, 12, 0);
      final cacheDir = Directory(path.join(tmp.path, 'rcodex-open-cache'))
        ..createSync(recursive: true);
      final expired = File(path.join(cacheDir.path, 'old.pdf'))
        ..writeAsBytesSync([9]);
      expired.setLastModifiedSync(baseNow.subtract(const Duration(hours: 25)));

      for (var i = 0; i < 4; i++) {
        final saved = await copyToDesktopOpenCache(
          sourceFile: src,
          fileName: 'doc_$i.pdf',
          tempBaseDir: tmp,
          maxFiles: 3,
          now: baseNow.add(Duration(seconds: i)),
        );
        expect(saved, isNotNull);
        expect(saved!.existsSync(), isTrue);
      }

      expect(expired.existsSync(), isFalse);
      final cachedFiles = cacheDir.listSync().whereType<File>().toList();
      expect(cachedFiles.length, lessThanOrEqualTo(3));
    });
  });

  group('DesktopTextFilePreviewDialog 行号夹紧与高亮', () {
    testWidgets('超界行号安全夹紧并渲染目标行高亮 Key', (tester) async {
      await tester.binding.setSurfaceSize(const Size(1200, 800));
      addTearDown(() => tester.binding.setSurfaceSize(null));

      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.dark),
          home: const Scaffold(
            body: DesktopTextFilePreviewDialog(
              fileName: 'sample.dart',
              filePath: '/tmp/sample.dart',
              content: 'line 1\nline 2\nline 3',
              line: 99,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('第 3 行'), findsOneWidget);
      expect(find.byKey(const ValueKey('preview-line-3')), findsOneWidget);
    });
  });

  group('buildDesktopLocalFileContextMenuItems & 安全防呆', () {
    test('HTML 菜单按顺序含浏览与默认应用，高危后缀/目录包禁用直接拉起', () {
      final htmlItems = buildDesktopLocalFileContextMenuItems(
        filePath: '/tmp/preview.html',
        hasPreview: true,
        isMacOS: true,
      );
      expect(htmlItems.map((e) => e.action).toList(), const [
        DesktopLocalFileMenuAction.preview,
        DesktopLocalFileMenuAction.openInBrowser,
        DesktopLocalFileMenuAction.openInDefaultApp,
        DesktopLocalFileMenuAction.revealInFileManager,
        DesktopLocalFileMenuAction.copyPath,
      ]);
      expect(htmlItems.every((e) => e.enabled), isTrue);

      for (final danger in const [
        ('/Applications/Foo.app', true),
        ('/tmp/Demo.bundle', true),
        ('/tmp/run.sh', false),
        ('/tmp/install.pkg', false),
      ]) {
        final items = buildDesktopLocalFileContextMenuItems(
          filePath: danger.$1,
          isDirectory: danger.$2,
          isMacOS: true,
        );
        final openDefault = items.firstWhere(
          (e) => e.action == DesktopLocalFileMenuAction.openInDefaultApp,
        );
        expect(
          openDefault.enabled,
          isFalse,
          reason: '${danger.$1} 严禁允许用默认应用直接拉起',
        );
      }
    });
  });

  group('W1-C HTML 预览弹窗、下载显隐与右键菜单交互', () {
    testWidgets('本地模式隐藏下载按钮并展示「在默认浏览器中打开」，远程模式保留下载按钮', (
      tester,
    ) async {
      await tester.binding.setSurfaceSize(const Size(1280, 800));
      addTearDown(() => tester.binding.setSurfaceSize(null));

      var browserClicks = 0;
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.dark),
          home: Scaffold(
            body: DesktopHtmlPreviewDialog(
              fileName: 'index.html',
              htmlContent: '<h1>hello</h1>',
              onOpenInBrowser: () => browserClicks += 1,
              onDownload: null,
              webViewBuilder: (_, _, _) => const SizedBox(),
            ),
          ),
        ),
      );
      await tester.pump();
      expect(find.text('在默认浏览器中打开'), findsOneWidget);
      expect(find.byTooltip('下载 HTML'), findsNothing);
      await tester.tap(find.text('在默认浏览器中打开'));
      await tester.pump();
      expect(browserClicks, 1);

      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.light),
          home: Scaffold(
            body: DesktopHtmlPreviewDialog(
              fileName: 'remote.html',
              htmlContent: '<h1>remote</h1>',
              onOpenInBrowser: () {},
              onDownload: () {},
              webViewBuilder: (_, _, _) => const SizedBox(),
            ),
          ),
        ),
      );
      await tester.pump();
      expect(find.text('在默认浏览器中打开'), findsOneWidget);
      expect(find.byTooltip('下载 HTML'), findsOneWidget);
    });

    testWidgets('制品卡与消息附件支持本地隐藏下载与右键弹出统一菜单（零 Icons.*）', (
      tester,
    ) async {
      await tester.binding.setSurfaceSize(const Size(1200, 800));
      addTearDown(() => tester.binding.setSurfaceSize(null));

      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.dark),
          home: Scaffold(
            body: Builder(
              builder: (context) => Column(
                children: [
                  DesktopHtmlArtifactCard(
                    fileName: 'ui.html',
                    pathLabel: '/tmp/ui.html',
                    onPreview: () {},
                    onDownload: null,
                    onSecondaryTapDown: (details) =>
                        showDesktopLocalFileContextMenu(
                          context,
                          details.globalPosition,
                          filePath: '/tmp/ui.html',
                          isHtml: true,
                          onPreview: () {},
                        ),
                  ),
                  const DesktopFileArtifactCard(
                    fileName: 'readme.md',
                    onPreview: null,
                    onDownload: null,
                  ),
                ],
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      expect(find.byTooltip('下载'), findsNothing);
      expect(find.text('下载'), findsNothing);

      final cardCenter = tester.getCenter(find.text('ui.html'));
      await tester.tapAt(cardCenter, buttons: kSecondaryButton);
      await tester.pumpAndSettle();

      expect(find.text('预览'), findsOneWidget);
      expect(find.text('在默认浏览器中打开'), findsOneWidget);
      expect(find.text('用默认应用打开'), findsOneWidget);
      expect(find.text('复制路径'), findsOneWidget);
      expect(find.byType(Icon), findsNothing);
    });
  });

  group('W1-C 本机工作区文案去 Gateway 化', () {
    test('DesktopWorkerState 与 DesktopTray 在本机模式下不暴露本机 Gateway 与内部端口', () async {
      final managed = DesktopWorkerState(
        GatewayWorkerSnapshot(
          GatewayWorkerStatus.running,
          mode: GatewayWorkerMode.managed,
          address: Uri.parse('http://127.0.0.1:49321'),
        ),
      );
      expect(managed.space, '本机工作区');
      expect(managed.startStopLabel, '停用本机工作区');
      expect(managed.trayStartStopLabel, '停用本机工作区');
      expect(managed.space, isNot(contains('Gateway')));
      expect(managed.startStopLabel, isNot(contains('Gateway')));

      final crashedLocal = DesktopWorkerState(
        const GatewayWorkerSnapshot(
          GatewayWorkerStatus.failed,
          mode: GatewayWorkerMode.managed,
        ),
      );
      expect(crashedLocal.label, '本机工作区不可用');

      final remoteFailed = DesktopWorkerState(
        const GatewayWorkerSnapshot(
          GatewayWorkerStatus.failed,
          mode: GatewayWorkerMode.attached,
          isRemote: true,
        ),
      );
      expect(remoteFailed.space, '远程 Gateway');
      expect(remoteFailed.label, '远程连接不可用');

      final calls = <MethodCall>[];
      const channel = MethodChannel('tray_manager');
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            calls.add(call);
            return true;
          });
      addTearDown(
        () => TestDefaultBinaryMessengerBinding
            .instance
            .defaultBinaryMessenger
            .setMockMethodCallHandler(channel, null),
      );

      final tray = DesktopTray((_) {});
      await tray.initialize();
      await tray.update(
        managed,
        busy: false,
        approvals: 0,
        keep: true,
        autoStart: false,
      );
      final menuCall = calls.lastWhere((c) => c.method == 'setContextMenu');
      final encodedMenu = menuCall.arguments.toString();
      expect(encodedMenu, isNot(contains('Gateway')));
      expect(encodedMenu, isNot(contains(':49321')));
      expect(encodedMenu, contains('停用本机工作区'));
      expect(encodedMenu, contains('重启本机工作区'));
      expect(encodedMenu, contains('工作区与连接设置…'));
    });
  });
}
