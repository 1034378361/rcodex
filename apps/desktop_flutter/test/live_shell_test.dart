// 当前桌面 app 通过 rcodex_protocol 间接提供测试 HTTP 客户端，根 pubspec 已冻结。
// ignore_for_file: depend_on_referenced_packages

import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'dart:io';
import 'dart:async';
import 'package:rcodex_desktop/views/desktop_sessions_view.dart';
import 'package:rcodex_desktop/views/desktop_botgroups_view.dart';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/views/desktop_taskbots_view.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';

import 'dart:ui' as ui;
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_desktop/gateway/desktop_gateway.dart';
import 'package:rcodex_desktop/shell/desktop_shell.dart';
import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';

// 仅在显式指定截图目录时连接本机网关。截图包含实际业务内容，禁止入库。
const out = String.fromEnvironment('LIVE_SHELL_DIR');

final class _TestEnvironment extends GatewayApiEnvironment {
  _TestEnvironment(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}

final class _ReadOnly extends http.BaseClient {
  final inner = http.Client();
  final names = <String, String>{};
  final counts = <String, int>{};
  @override
  Future<http.StreamedResponse> send(http.BaseRequest r) async {
    if (r.method != 'GET' || r.url.origin != 'http://127.0.0.1:8787') {
      throw StateError('仅限本地只读');
    }
    r.followRedirects = false;
    final res = await inner.send(r);
    final path = r.url.path;
    if (!['/sessions', '/taskbots', '/botgroups'].contains(path)) return res;
    final bytes = await res.stream.toBytes();
    if (res.statusCode == 200) {
      final json = jsonDecode(utf8.decode(bytes));
      final rows = json['items'] ?? json['bots'] ?? json['groups'];
      names[path] ??= rows.first['title'] ?? rows.first['name'];
      debugPrint('LIVE $path rows=${rows.length}');
    }
    counts[path] = (counts[path] ?? 0) + 1;
    return http.StreamedResponse(
      Stream.value(bytes),
      res.statusCode,
      headers: res.headers,
      request: r,
    );
  }
}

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
  for (final mode in Brightness.values.reversed) {
    for (final size in [const Size(1440, 900), const Size(1024, 768)]) {
      final prefix = '${mode.name}-${size.width.toInt()}';
      testWidgets('整窗 $prefix', (tester) async {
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
        final config = AuthConfig(
          baseUrl: 'http://127.0.0.1:8787',
          username: Platform.environment['GATEWAY_AUTH_USERNAME']!,
          token: Platform.environment['GATEWAY_AUTH_TOKEN']!,
        );
        final client = _ReadOnly();
        addTearDown(client.inner.close);
        final data = DesktopData(
          config,
          api: GatewayApi(environment: _TestEnvironment(client)),
        );
        final endpoint = config;
        final key = GlobalKey();
        await tester.pumpWidget(
          RepaintBoundary(
            key: key,
            child: MaterialApp(
              debugShowCheckedModeBanner: false,
              theme: rcodexDesktopTheme(mode),
              home: DesktopShell(
                data: data,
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

        final rt = tester
            .widget<DesktopSessionsView>(find.byType(DesktopSessionsView))
            .approvals
            .client;
        final sub = rt.events.listen(
          (e) => debugPrint('LIVE event ${e.runtimeType}'),
        );
        Future<void> tick() async {
          await tester.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 65)),
          );
          await tester.pump(const Duration(milliseconds: 65));
        }

        final saved = <String, State>{};
        for (final section in [
          'sessions',
          'bots',
          'groups',
          'sessions',
          'bots',
          'groups',
        ]) {
          final path = {
            'sessions': '/sessions',
            'bots': '/taskbots',
            'groups': '/botgroups',
          }[section]!;
          final type = {
            'sessions': DesktopSessionsView,
            'bots': DesktopTaskBotsView,
            'groups': DesktopBotGroupsView,
          }[section]!;
          final oldCount = client.counts[path] ?? 0;
          if (saved.isNotEmpty) {
            await tester.tap(find.byKey(ValueKey('nav-$section')));
          }
          for (int i = 0; i < 80; i++) {
            await tick();
            if (i > 17 && (client.counts[path] ?? 0) > oldCount) break;
          }
          expect(client.counts[path], greaterThan(oldCount));
          final name = '$prefix-$section';
          final state = tester.state(find.byType(type));
          for (final page in [
            DesktopSessionsView,
            DesktopTaskBotsView,
            DesktopBotGroupsView,
          ]) {
            for (final element
                in find.byType(page, skipOffstage: false).evaluate()) {
              final foreground = switch (element.widget) {
                DesktopSessionsView(:final foreground) => foreground,
                DesktopTaskBotsView(:final foreground) => foreground,
                DesktopBotGroupsView(:final foreground) => foreground,
                _ => throw StateError('未知页面'),
              };
              expect(foreground, page == type);
            }
          }
          final search = find.descendant(
            of: find.byType(DesktopTrailDirectory),
            matching: find.byType(TextField),
          );
          expect(find.byType(DesktopTrailEmptyStage), findsNothing);
          if (saved.containsKey(section)) {
            expect(state, same(saved[section]));
            expect(
              tester.widget<TextField>(search).controller!.text,
              client.names[path],
            );
            debugPrint('LIVE preserved $name');
            continue;
          }
          saved[section] = state;
          if (section == "sessions") {
            final before = client.counts[path]!;
            await tester.tap(
              find.descendant(
                of: find.byType(DesktopTrailDirectory),
                matching: find.byTooltip("刷新"),
              ),
            );
            for (int i = 0; i < 15; i++) {
              await tick();
            }
            expect(client.counts[path], greaterThan(before));
            debugPrint("LIVE manual ok");
          }
          Future<void> capture(String name) async {
            final boundary =
                key.currentContext!.findRenderObject()!
                    as RenderRepaintBoundary;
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

          await capture(name);
          if (section == 'sessions' || section == 'bots') {
            expect(find.byType(DesktopMessageKit), findsWidgets);
            expect(
              tester.getSize(find.byType(DesktopPageHeader).first).height,
              52,
            );
          }
          final emptyName = Platform.environment['LIVE_EMPTY_BOT'];
          if (section == 'bots' && emptyName != null && emptyName.isNotEmpty) {
            await tester.enterText(search, emptyName);
            await tester.pump();
            final row = find
                .descendant(
                  of: find.byType(DesktopDirectoryRow),
                  matching: find.text(emptyName),
                )
                .first;
            await tester.tap(row);
            for (int i = 0; i < 22; i++) {
              await tick();
            }
            expect(find.byType(DesktopTrailEmptyStage), findsOneWidget);
            await capture('$name-empty');
            await tester.enterText(search, client.names[path]!);
            await tester.pump();
            await tester.tap(
              find
                  .descendant(
                    of: find.byType(DesktopDirectoryRow),
                    matching: find.text(client.names[path]!),
                  )
                  .first,
            );
            for (int i = 0; i < 10; i++) {
              await tick();
            }
          }
          await tester.enterText(search, client.names[path]!);
          await tester.pump();
        }
        unawaited(sub.cancel());
        await tester.pumpWidget(const SizedBox.shrink());
        client.inner.close();
        for (int i = 0; i < 6; i++) {
          await tick();
        }
        await tester.pump(const Duration(seconds: 30));
        debugDisableShadows = original;
      }, skip: out.isEmpty);
    }
  }
}
