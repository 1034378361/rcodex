// ignore_for_file: depend_on_referenced_packages
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_code_diff_viewer.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_file_upload.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_files_sheet.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_git.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_git_sheet.dart';
import 'package:rcodex_desktop/views/desktop_media_preview.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

const endpoint = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'test',
);

class _Environment extends GatewayApiEnvironment {
  _Environment(this.httpClient);
  @override
  final http.Client httpClient;
  @override
  final etagCache = GatewayHttpEtagCache();
}

GatewayApi mock(FutureOr<Object> Function(http.Request) handler) {
  final client = MockClient((request) async {
    final data = await handler(request);
    return data is http.Response
        ? data
        : http.Response(
            jsonEncode(data),
            200,
            headers: {'content-type': 'application/json; charset=utf-8'},
          );
  });
  addTearDown(client.close);
  return GatewayApi(environment: _Environment(client));
}

Future<void> show(
  WidgetTester tester,
  GatewayApi api, {
  bool git = true,
  double width = 1280,
  double height = 780,
  Brightness brightness = Brightness.light,
  String worktreeMode = 'isolated',
  bool bound = true,
}) async {
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = Size(width, height);
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(
    MaterialApp(
      theme: rcodexDesktopTheme(brightness, accent: DesktopAccent.graphite),
      home: Scaffold(
        body: Align(
          alignment: Alignment.centerRight,
          child: git
              ? DesktopWorkspaceGitSheet(
                  api: api,
                  endpoint: endpoint,
                  workspacePath: '/repo',
                  groupId: 'g1',
                  onClose: () {},
                )
              : DesktopBotGroupFilesSheet(
                  api: api,
                  endpoint: endpoint,
                  group: BotGroupModel.fromJson({
                    'id': 'g1',
                    'name': '群',
                    'worktreeMode': worktreeMode,
                    if (bound) 'workspacePath': '/repo',
                  }),
                  onClose: () {},
                ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> tap(WidgetTester tester, String label) async {
  await tester.tap(find.text(label).first);
  await tester.pumpAndSettle();
}

void main() {
  for (final scenario in ['暂存文件', '历史重命名', '仅路径']) {
    final committed = scenario == '历史重命名';
    final pathOnly = scenario == '仅路径';
    testWidgets('本轮修改进入同一只读工作台：$scenario', (tester) async {
      final calls = <http.Request>[];
      final hash = 'f' * 40;
      final api = mock((request) {
        calls.add(request);
        return switch (request.url.pathSegments.last) {
          'status' => {
            'state': 'repository',
            'repositoryRoot': '/workspace',
            'entries': [
              {
                'path': 'app.dart',
                'indexStatus': 'M',
                if (pathOnly) 'worktreeStatus': 'M',
              },
            ],
          },
          'history' => {
            'state': 'repository',
            'entries': [
              {'hash': hash, 'subject': '改名'},
            ],
          },
          'commit-files' => {
            'entries': [
              {'path': 'app.dart', 'originalPath': 'old.dart', 'status': 'R'},
            ],
          },
          'branches' => {
            'entries': [
              {'name': 'origin/dev'},
            ],
          },
          'commit-diff' || 'diff' => {'diff': '@@ -1 +1 @@\n-old\n+new'},
          _ => throw StateError(request.url.path),
        };
      });
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.light),
          home: Scaffold(
            body: BotGroupGitChangesCapsule(
              api: api,
              endpoint: endpoint,
              groupId: 'g1',
              changes: {
                'hasUncommitted': !committed,
                if (committed) 'commitHash': hash,
                'files': pathOnly
                    ? ['app.dart']
                    : [
                        {
                          'path': 'app.dart',
                          if (committed)
                            'originalPath': 'old.dart'
                          else
                            'group': 'staged',
                        },
                      ],
              },
            ),
          ),
        ),
      );
      await tester.tap(find.textContaining('本轮修改'));
      await tester.pumpAndSettle();
      expect(calls, isEmpty);
      await tap(tester, '查看差异');
      expect(find.byType(Dialog), findsNothing);
      expect(find.byType(DesktopSheetShell), findsOneWidget);
      expect(find.byType(BotGroupCodeDiffViewer), findsOneWidget);
      expect(find.text('只读'), findsOneWidget);
      expect(find.text('/workspace'), findsOneWidget);
      expect(find.text('+new'), findsOneWidget);
      if (committed) expect(find.text('改名'), findsOneWidget);
      final query = calls
          .singleWhere((call) => call.url.path.endsWith('diff'))
          .url;
      expect(
        query.path,
        committed ? '/botgroups/g1/git/commit-diff' : '/botgroups/g1/git/diff',
      );
      expect(query.queryParameters, {
        'path': 'app.dart',
        'limit': '300',
        'cursor': '0',
        if (committed) ...{
          'commit': hash,
          'originalPath': 'old.dart',
        } else
          'group': pathOnly ? 'unstaged' : 'staged',
      });
      await tap(tester, '分支');
      await tap(tester, 'origin/dev');
      expect(calls.every((call) => call.method == 'GET'), isTrue);
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await tester.pumpAndSettle();
      expect(find.byType(DesktopSheetShell), findsNothing);
      expect(find.text('查看差异'), findsOneWidget);
    });
  }
  for (final brightness in Brightness.values) {
    for (final wide in [true, false]) {
      testWidgets('G01 $brightness ${wide ? '1440×900' : '700×700'} 只读差异布局', (
        tester,
      ) async {
        final requests = <http.Request>[];
        final api = mock((request) {
          requests.add(request);
          if (request.url.path.endsWith('/status')) {
            return {
              'state': 'repository',
              'branch': 'feature/test',
              'entries': [
                {'path': 'main.dart', 'indexStatus': 'M'},
              ],
            };
          }
          return {'diff': '@@ -1 +1 @@\n-before\n+after'};
        });
        await show(
          tester,
          api,
          width: wide ? 1440 : 700,
          height: wide ? 900 : 700,
          brightness: brightness,
        );
        final surface = find
            .descendant(
              of: find.byType(DesktopSheetShell),
              matching: find.byType(DesktopSurface),
            )
            .first;
        expect(
          tester.getSize(surface).width,
          closeTo(wide ? 1382.4 : 672, .01),
        );
        await tap(tester, 'main.dart');
        final shell = tester.getRect(surface);
        expect(
          tester.getRect(find.byTooltip('刷新')).right,
          closeTo(shell.right - (wide ? 56 : 56), .01),
        );
        expect(find.text('只读'), findsOneWidget);
        expect(find.text('双排'), wide ? findsOneWidget : findsNothing);
        expect(find.text('main.dart'), wide ? findsOneWidget : findsNothing);
        await tester.tap(find.byTooltip(wide ? '收起左侧列表（专注看代码）' : '返回文件列表'));
        await tester.pumpAndSettle();
        expect(find.text('main.dart'), wide ? findsNothing : findsOneWidget);
        expect(
          requests.map((request) => '${request.method} ${request.url.path}'),
          ['GET /botgroups/g1/git/status', 'GET /botgroups/g1/git/diff'],
        );
      });
      testWidgets(
        'F01 $brightness ${wide ? '1440×900' : '600×700'} 文件预览和只读附件',
        (tester) async {
          final api = mock(
            (request) => {
              'listing': {
                'entries': [
                  {
                    'path': 'report.pdf',
                    'name': 'report.pdf',
                    'previewKind': 'binary',
                    'size': 42,
                  },
                ],
              },
            },
          );
          await show(
            tester,
            api,
            git: false,
            width: wide ? 1440 : 600,
            height: wide ? 900 : 700,
            brightness: brightness,
          );
          expect(
            tester
                .getSize(
                  find
                      .descendant(
                        of: find.byType(DesktopSheetShell),
                        matching: find.byType(DesktopSurface),
                      )
                      .first,
                )
                .width,
            wide ? 1152 : 600,
          );
          await tap(tester, 'report.pdf');
          expect(find.text('下载文件（42 B）'), findsOneWidget);
          expect(find.byTooltip(wide ? '收起文件列表' : '展开文件列表'), findsOneWidget);
          await tap(tester, '群附件');
          expect(find.text('当前目录只读'), findsOneWidget);
          expect(find.text('上传文件'), findsNothing);
          expect(find.text('下载文件（42 B）'), findsNothing);
        },
      );
    }
  }

  testWidgets('同群同路径切换工作树模式时丢弃旧目录和预览', (tester) async {
    var requests = 0;
    final api = mock((request) {
      final name = ++requests == 1 ? 'direct.pdf' : 'isolated.pdf';
      return {
        'listing': {
          'entries': [
            {'name': name, 'path': name, 'previewKind': 'binary', 'size': 42},
          ],
        },
      };
    });
    await show(tester, api, git: false, worktreeMode: 'direct');
    await tap(tester, 'direct.pdf');
    await show(tester, api, git: false);
    expect(find.text('direct.pdf'), findsNothing);
    expect(find.text('isolated.pdf'), findsOneWidget);
    expect(find.text('下载文件（42 B）'), findsNothing);
  });

  testWidgets('切换差异后丢弃旧响应，二进制与空文件独立显示', (tester) async {
    final lateDiff = Completer<Object>();
    final api = mock((request) async {
      if (request.url.path.endsWith('status')) {
        return {
          'state': 'repository',
          'entries': [
            for (final name in ['old.txt', 'new.bin', 'empty.txt'])
              {'path': name, 'indexStatus': 'M'},
          ],
        };
      }
      return switch (request.url.queryParameters['path']) {
        'old.txt' => lateDiff.future,
        'new.bin' => {'binary': true},
        _ => {'diff': ''},
      };
    });
    await show(tester, api);
    await tester.tap(find.text('old.txt'));
    await tester.pump();
    await tap(tester, 'new.bin');
    lateDiff.complete({'diff': '+stale'});
    await tester.pumpAndSettle();
    expect(find.text('+stale'), findsNothing);
    expect(find.text('二进制文件，不以文本方式渲染差异'), findsOneWidget);
    await tap(tester, 'empty.txt');
    expect(find.text('暂无可显示的文本差异'), findsOneWidget);
  });

  testWidgets('Git 分支只读，搜索防抖，历史文件缓存，提交差异只走 GET', (tester) async {
    final calls = <http.Request>[];
    final hash = 'a' * 40;
    final api = mock((request) {
      calls.add(request);
      return switch (request.url.pathSegments.last) {
        'status' => {
          'state': 'repository',
          'branch': 'dev',
          'commit': {'shortHash': 'abc'},
        },
        'branches' => {
          'entries': [
            {'name': 'origin/dev', 'remote': true, 'occupied': true},
          ],
        },
        'history' => {
          'state': 'repository',
          'entries': [
            {'hash': hash, 'subject': '修复'},
          ],
        },
        'commit-files' => {
          'entries': [
            {'path': 'new.dart', 'originalPath': 'old.dart', 'status': 'R'},
          ],
        },
        'commit-diff' => {'diff': '@@ -3 +4 @@\n-old\n+new'},
        _ => throw StateError('unexpected'),
      };
    });
    await show(tester, api);
    expect(find.text('只读'), findsOneWidget);
    await tap(tester, '分支');
    await tap(tester, 'origin/dev');
    expect(calls.length, 2);
    await tester.enterText(find.byType(TextField), 'a');
    await tester.pump(const Duration(milliseconds: 100));
    await tester.enterText(find.byType(TextField), 'dev');
    await tester.pump(const Duration(milliseconds: 219));
    expect(calls.length, 2);
    await tester.pump(const Duration(milliseconds: 1));
    await tester.pumpAndSettle();
    expect(calls.last.url.queryParameters['query'], 'dev');
    await tap(tester, '历史');
    expect(calls.last.url.pathSegments.last, 'history');
    for (var index = 0; index < 3; index++) {
      await tap(tester, '修复');
    }
    expect(
      calls.where((call) => call.url.path.endsWith('commit-files')),
      hasLength(1),
    );
    await tap(tester, 'new.dart');
    expect(calls.last.url.pathSegments.last, 'commit-diff');
    expect(calls.last.url.queryParameters, {
      'commit': hash,
      'path': 'new.dart',
      'originalPath': 'old.dart',
      'cursor': '0',
      'limit': '300',
    });
    expect(find.text('-old'), findsOneWidget);
    expect(find.text('+new'), findsOneWidget);
    await tap(tester, '单排');
    expect(find.text('+new'), findsOneWidget);
    expect(calls.every((call) => call.method == 'GET'), isTrue);
  });
  testWidgets('窄屏快照过期后从首页重新加载，返回列表', (tester) async {
    final queries = <Map<String, String>>[];
    final api = mock((request) {
      if (request.url.path.endsWith('status')) {
        return {
          'state': 'repository',
          'entries': [
            {'path': 'a.dart', 'indexStatus': 'M', 'worktreeStatus': 'M'},
            {'path': 'u', 'indexStatus': '?', 'worktreeStatus': '?'},
          ],
        };
      }
      queries.add(request.url.queryParameters);
      if (queries.length == 2) {
        return http.Response('{"error":"workspace_git_changed"}', 409);
      }
      return {
        'diff': '+line',
        'nextCursor': 300,
        'snapshotId': 's',
        'totalLines': 320,
      };
    });
    await show(tester, api, width: 480);
    expect(tester.getSize(find.byType(DesktopSheetShell)).width, 480);
    expect(find.text('未跟踪 (1)'), findsOneWidget);
    await tap(tester, 'a.dart');
    expect(find.text('双排'), findsNothing);
    await tester.tap(find.byTooltip('下一页'));
    await tester.pumpAndSettle();
    expect(queries.last['snapshotId'], 's');
    expect(find.textContaining('文件差异已发生变化'), findsOneWidget);
    await tap(tester, '重新加载');
    expect(queries.last, {
      'path': 'a.dart',
      'group': 'staged',
      'cursor': '0',
      'limit': '300',
    });
    await tester.tap(find.byTooltip('返回文件列表'));
    await tester.pumpAndSettle();
    expect(find.text('a.dart'), findsNWidgets(2));
  });
  testWidgets('群文件三域、按需展开和内联 Markdown，附件禁写', (tester) async {
    final calls = <Uri>[];
    final api = mock((request) {
      calls.add(request.url);
      final params = request.url.queryParameters;
      if (request.url.path.endsWith('content')) {
        return http.Response.bytes(utf8.encode('# 标题'), 200);
      }
      return {
        'listing': {
          'scope': params['scope'],
          'entries': [
            if (params['path'] == null)
              {'name': 'docs', 'path': 'docs', 'type': 'directory'}
            else
              {
                'name': 'readme.md',
                'path': 'docs/readme.md',
                'type': 'file',
                'previewKind': 'text',
              },
          ],
        },
      };
    });
    await show(tester, api, git: false);
    expect(calls.single.queryParameters['scope'], 'workspace');
    expect(find.text('交付物'), findsOneWidget);
    await tap(tester, 'docs');
    expect(calls.last.queryParameters['path'], 'docs');
    expect(find.text('上传至 ./docs'), findsOneWidget);
    await tap(tester, 'readme.md');
    expect(find.byType(DesktopRichMarkdown), findsOneWidget);
    expect(tester.getSize(find.byType(DesktopRichMarkdown)).width, 720);
    final tokens = RcodexDesktopTokens.of(
      tester.element(find.byType(DesktopRichMarkdown)),
    );
    expect(
      find.ancestor(
        of: find.byType(DesktopRichMarkdown),
        matching: find.byWidgetPredicate(
          (widget) => widget is ColoredBox && widget.color == tokens.canvas,
        ),
      ),
      findsWidgets,
    );
    await tap(tester, '源码');
    expect(find.text('换行'), findsOneWidget);
    await tap(tester, '群附件');
    expect(find.text('上传文件'), findsNothing);
    expect(find.text('当前目录只读'), findsOneWidget);
    expect(calls.last.queryParameters['scope'], 'attachments');
    await tap(tester, '交付物');
    expect(calls.last.queryParameters['scope'], 'deliverables');
    expect(find.text('上传至 ./'), findsOneWidget);
  });
  testWidgets('未绑仓库使用 workspace，切域后忽略迟到的旧目录', (tester) async {
    final old = Completer<Object>();
    final api = mock((request) async {
      if (request.url.queryParameters['path'] == 'docs') return old.future;
      return {
        'listing': {
          'entries': [
            if (request.url.queryParameters['scope'] == 'workspace')
              {'name': 'docs', 'path': 'docs', 'type': 'directory'},
          ],
        },
      };
    });
    await show(tester, api, git: false, width: 460, bound: false);
    expect(find.text('交付目录'), findsOneWidget);
    expect(find.text('交付物'), findsNothing);
    await tester.tap(find.text('docs'));
    await tester.pump();
    await tap(tester, '群附件');
    old.complete({
      'listing': {
        'entries': [
          {'name': 'old', 'path': 'docs/old'},
        ],
      },
    });
    await tester.pumpAndSettle();
    expect(find.text('old'), findsNothing);
    expect(find.text('当前目录为空'), findsOneWidget);
  });
  test('上传拒绝只读域、越界路径和错误回执', () async {
    var count = 0;
    final api = mock((request) {
      count++;
      expect(request.method, 'POST');
      expect(request.url.path, '/botgroups/g1/files/upload');
      expect(request.url.queryParameters, {
        'scope': 'workspace',
        'path': 'docs',
      });
      expect(
        request.headers['content-type'],
        startsWith('multipart/form-data'),
      );
      return {
        'ok': true,
        'name': 'a.txt',
        'size': 3,
        'relativePath': count == 1 ? 'other/a.txt' : 'docs/a.txt',
      };
    });
    final folder = await Directory.systemTemp.createTemp();
    addTearDown(() => folder.delete(recursive: true));
    final file = await File('${folder.path}/a.txt').writeAsString('abc');
    Future<String> send(BotGroupFileScope scope, String directory) =>
        uploadGroupFile(api, endpoint, 'g1', scope, directory, file);
    await expectLater(
      send(BotGroupFileScope.attachments, ''),
      throwsFormatException,
    );
    await expectLater(
      send(BotGroupFileScope.workspace, '../repo'),
      throwsFormatException,
    );
    expect(count, 0);
    await expectLater(
      send(BotGroupFileScope.workspace, 'docs'),
      throwsFormatException,
    );
    expect(await send(BotGroupFileScope.workspace, 'docs'), 'docs/a.txt');
  });

  testWidgets('initialSelectedPath 自动展开父目录并打开预览且右键菜单统一文案', (tester) async {
    final api = mock((request) {
      final params = request.url.queryParameters;
      if (request.url.path.endsWith('content')) {
        return http.Response.bytes(utf8.encode('# 自动打开'), 200);
      }
      return {
        'listing': {
          'scope': params['scope'],
          'entries': [
            if (params['path'] == null)
              {'name': 'docs', 'path': 'docs', 'type': 'directory'}
            else
              {
                'name': 'guide.md',
                'path': 'docs/guide.md',
                'type': 'file',
                'previewKind': 'text',
              },
          ],
        },
      };
    });
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(1280, 780);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light, accent: DesktopAccent.graphite),
        home: Scaffold(
          body: Align(
            alignment: Alignment.centerRight,
            child: DesktopBotGroupFilesSheet(
              api: api,
              endpoint: endpoint,
              group: BotGroupModel.fromJson({
                'id': 'g1',
                'name': '群',
                'worktreeMode': 'isolated',
                'workspacePath': '/repo',
              }),
              initialScope: BotGroupFileScope.workspace,
              initialPath: 'docs',
              initialSelectedPath: 'docs/guide.md',
              onClose: () {},
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byType(DesktopRichMarkdown), findsOneWidget);
    expect(find.text('自动打开'), findsOneWidget);

    await tester.tap(find.byTooltip('打开方式').first);
    await tester.pumpAndSettle();
    expect(find.text('用默认应用打开'), findsOneWidget);
    expect(find.text('在访达中显示'), findsNothing);
    expect(find.text('系统打开'), findsNothing);
  });
}
