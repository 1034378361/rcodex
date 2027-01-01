import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/gateway/desktop_gateway.dart';
import 'package:rcodex_desktop/shell/desktop_shell.dart';
import 'package:rcodex_desktop/shell/desktop_shell_nav.dart';
import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

const out = String.fromEnvironment('PARITY_DIR');
const groups = bool.fromEnvironment('GROUP_PARITY');
const needle = groups ? '请确认导航方案' : '先说导航';
void main() {
  if (out.isNotEmpty) {
    setUpAll(() async {
      for (final pair in {
        DesktopType.uiFamily: 'Geist.ttf',
        'packages/rcodex_ui_kit/JetBrains Mono': 'JetBrainsMono-Regular.ttf',
        'PingFang SC':
            Platform.environment['CJK_FONT'] ??
            '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
      }.entries) {
        final path = pair.value.contains('/')
            ? pair.value
            : '../../packages/rcodex_ui_kit/assets/fonts/${pair.value}';
        await (FontLoader(pair.key)..addFont(
              Future.value(ByteData.sublistView(File(path).readAsBytesSync())),
            ))
            .load();
      }
    });
  }
  for (final mode in Brightness.values) {
    for (final size in [
      const Size(1440, 900),
      const Size(1280, 800),
      const Size(1024, 768),
    ]) {
      final name = '${mode.name}-${size.width.toInt()}';
      testWidgets('整窗 $name', (tester) async {
        final previous = HttpOverrides.current;
        HttpOverrides.global = null;
        addTearDown(() => HttpOverrides.global = previous);
        final original = debugDisableShadows;
        debugDisableShadows = false;
        tester.view.devicePixelRatio = 1;
        tester.view.physicalSize = size;
        addTearDown(() {
          tester.view.reset();
          debugDisableShadows = original;
        });
        final fixtures =
            jsonDecode(
                  File('test/visual_parity/sessions.json').readAsStringSync(),
                )
                as Map;
        if (groups) {
          fixtures.addAll(
            jsonDecode(
                  File('test/visual_parity/botgroups.json').readAsStringSync(),
                )
                as Map,
          );
        }
        final sockets = <WebSocket>[];
        late HttpServer server;
        await tester.runAsync(() async {
          server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
          server.listen((request) async {
            if (WebSocketTransformer.isUpgradeRequest(request)) {
              final socket = await WebSocketTransformer.upgrade(request);
              sockets.add(socket);
              socket.listen((_) {});
              return;
            }
            await request.drain<void>();
            request.response.headers.contentType = ContentType.json;
            request.response.write(
              jsonEncode(
                fixtures[request.uri.path] ??
                    {
                      'items': [],
                      'requests': [],
                      'approvals': [],
                      'plugins': [],
                      'groups': [],
                      'bots': [],
                      'events': [],
                      'hasMore': false,
                    },
              ),
            );
            await request.response.close();
          });
        });
        addTearDown(() async {
          for (final s in sockets) {
            unawaited(s.close());
          }
          await server.close(force: true);
        });
        final endpoint = AuthConfig(
          baseUrl: 'http://127.0.0.1:${server.port}',
          username: '林晓',
          token: 'fixture',
        );
        final key = GlobalKey();
        await tester.pumpWidget(
          RepaintBoundary(
            key: key,
            child: MaterialApp(
              debugShowCheckedModeBanner: false,
              theme: rcodexDesktopTheme(mode),
              home: DesktopShell(
                data: DesktopData(endpoint),
                worker: DesktopWorkerState(
                  GatewayWorkerSnapshot(
                    GatewayWorkerStatus.running,
                    address: Uri.parse(endpoint.baseUrl),
                  ),
                ),
                busy: false,
                history: const [],
                actions: (
                  startStop: () {},
                  restart: () {},
                  attach: () {},
                  log: () {},
                  copy: () {},
                  console: () {},
                ),
                closeWindow: () {},
                quit: () {},
                theme: mode == Brightness.dark
                    ? ThemeMode.dark
                    : ThemeMode.light,
                onTheme: (_) {},
                onApprovalsChanged: (_) {},
              ),
            ),
          ),
        );
        if (groups) {
          await tester.pump();
          await tester.tap(find.byKey(const ValueKey('nav-groups')));
        }
        for (int i = 0; i < 80; i++) {
          await tester.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 12)),
          );
          await tester.pump(const Duration(milliseconds: 40));
          if (i > 14 &&
              find
                  .textContaining(needle, findRichText: true)
                  .evaluate()
                  .isNotEmpty) {
            break;
          }
        }
        await tester.pump(const Duration(milliseconds: 500));
        expect(tester.takeException(), isNull);
        expect(tester.getSize(find.byType(DesktopShellNavigation)).width, 200);
        expect(
          tester
              .getSize(
                find
                    .ancestor(
                      of: find.descendant(
                        of: find.byType(DesktopTrailDirectory),
                        matching: find.text(groups ? '协作群' : '会话'),
                      ),
                      matching: find.byWidgetPredicate(
                        (w) => w is SizedBox && w.height == 52,
                      ),
                    )
                    .first,
              )
              .height,
          52,
        );
        expect(tester.getSize(find.byType(DesktopPageHeader)).height, 52);
        expect(find.byType(DesktopComposerShell), findsOneWidget);
        expect(find.textContaining(needle, findRichText: true), findsWidgets);
        if (groups) {
          expect(find.byType(DesktopDirectoryRow), findsWidgets);
          expect(
            tester
                .widget<DesktopComposerShell>(find.byType(DesktopComposerShell))
                .busy,
            isTrue,
          );
        }
        if (out.isNotEmpty) {
          final boundary =
              key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
          await tester.runAsync(() async {
            final image = await boundary.toImage();
            try {
              final bytes = await image.toByteData(
                format: ui.ImageByteFormat.png,
              );
              await Directory(out).create(recursive: true);
              await File(
                '$out/$name.png',
              ).writeAsBytes(bytes!.buffer.asUint8List());
            } finally {
              image.dispose();
            }
          });
        }
        await tester.pumpWidget(const SizedBox.shrink());
        for (int i = 0; i < 5; i++) {
          await tester.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 20)),
          );
          await tester.pump(const Duration(milliseconds: 40));
        }
        await tester.pump(const Duration(seconds: 25));
        debugDisableShadows = original;
      });
    }
  }
}
