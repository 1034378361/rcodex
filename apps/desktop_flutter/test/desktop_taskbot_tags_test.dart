import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/views/desktop_taskbot_settings.dart';
import 'package:rcodex_desktop/views/taskbot_settings_api.dart';
import 'package:rcodex_desktop/views/desktop_taskbot_tags.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/services/direct_gateway_http_client.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

const _auth = AuthConfig(
  baseUrl: 'http://127.0.0.1',
  username: 'test',
  token: '',
);

class _Environment extends GatewayApiEnvironment {
  @override
  final httpClient = createDirectGatewayClient();
}

class _Settings extends BotSettingsApi {
  _Settings() : super(_auth, 'bot1');
  final bot = <String, dynamic>{
    'id': 'bot1',
    'name': '开发',
    'tags': ['研发'],
  };
  BotJson? patch;
  @override
  Future<BotSettings> fetch() async => BotSettings(bot);
  @override
  Future<BotSettings> update(BotJson value) async {
    patch = value;
    return BotSettings({...bot, ...value});
  }
}

void main() {
  test('分组偏好与折叠组按顺序落盘，损坏内容回退默认值', () async {
    final directory = await Directory.systemTemp.createTemp('sidebar-tags');
    addTearDown(() => directory.delete(recursive: true));
    final file = File('${directory.path}/prefs');
    await file.writeAsString('bad');
    final prefs = TaskBotTagPreferences(storage: file);
    await prefs.restore();
    expect(prefs.grouped, isTrue);
    prefs.grouped = false;
    prefs.save();
    prefs.collapsed.addAll(['', 'dev']);
    prefs.save();
    final next = TaskBotTagPreferences(storage: file);
    await next.restore();
    expect(next.grouped, isFalse);
    expect(next.collapsed, {'', 'dev'});
  });

  testWidgets('配置标签只修改草稿，重置恢复原值，保存后回填', (tester) async {
    final api = _Settings();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: DesktopTaskBotSettings(
            data: DesktopData(_auth),
            bot: BotSettings(api.bot).bot,
            api: api,
            onUpdated: () {},
            onDeleted: () {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    Future<void> tap(String text) async {
      final target = find.text(text).last;
      await tester.ensureVisible(target);
      await tester.pumpAndSettle();
      await tester.tap(target);
      await tester.pumpAndSettle();
    }

    await tap('运维');
    expect(api.patch, isNull);
    expect(find.text('1 项未保存'), findsOneWidget);
    await tap('重置');
    expect(find.text('标签 · 1/5'), findsOneWidget);
    await tap('运维');
    await tap('保存配置');
    expect(api.patch?['tags'], ['研发', '运维']);
    expect(find.text('所有配置已同步'), findsOneWidget);
    await tester.pump(const Duration(seconds: 4));
  });
  test('协议读取按码点截断、去重保序、保留统计和复制标签', () {
    final bot = TaskBotModel.fromJson({
      'id': 'a',
      'name': 'A',
      'tags': [null, ' \nA  B\x7f ', 'a b', '🐋' * 17, 4, 'C', 'D', 'E', 'F'],
      'stats': {'pendingApprovalCount': 2, 'runningChatCount': 1},
    });
    expect(bot.tags, ['A B', '🐋' * 16, 'C', 'D', 'E']);
    final copy = TaskBotModel.fromJson(bot.copyWith().toJson());
    expect(copy.tags, bot.tags);
    expect(copy.pendingApprovalCount, 2);
    expect(copy.runningChatCount, 1);
    expect(normalizeTaskBotTags('a'), isEmpty);
  });

  test('仅主标签分组，按使用次数排序，副标签可筛选和搜索', () {
    const bots = [
      TaskBotModel(id: '0', name: '无'),
      TaskBotModel(id: '1', name: 'A', description: '开发', tags: ['Web', 'Dev']),
      TaskBotModel(id: '2', name: 'B', tags: ['DEV']),
    ];
    final pool = taskBotTagPool(bots);
    expect(pool, ['Dev', 'Web']);
    final groups = taskBotGroups(bots, pool);
    expect(groups.keys, ['dev', 'web', '']);
    expect(groups.values.expand((items) => items).map((bot) => bot.id), [
      '2',
      '1',
      '0',
    ]);
    expect(matchesTaskBot(bots[1], '开发', 'dev'), isTrue);
    expect(matchesTaskBot(bots[1], 'DEV', null), isTrue);
    expect(matchesTaskBot(bots[0], '', ''), isTrue);
    expect(matchesTaskBot(bots[2], '', ''), isFalse);
  });

  test('快捷 PUT 只提交标签，清空写 null', () async {
    final previous = HttpOverrides.current;
    HttpOverrides.global = null;
    addTearDown(() => HttpOverrides.global = previous);
    final env = _Environment();
    addTearDown(env.httpClient.close);
    final api = GatewayApi(environment: env);
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final bodies = <Object?>[];
    server.listen((request) async {
      expect(request.method, 'PATCH');
      expect(request.uri.pathSegments, ['taskbots', 'bot1']);
      final body = jsonDecode(await utf8.decoder.bind(request).join());
      bodies.add(body);
      request.response.headers.contentType = ContentType.json;
      request.response.write(
        jsonEncode({
          'bot': {'id': 'bot1', 'name': 'A', 'tags': body['tags']},
        }),
      );
      await request.response.close();
    });
    final auth = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}',
      username: 'test',
      token: '',
    );
    for (final tags in <List<String>>[
      ['研发'],
      [],
    ]) {
      final bot = await api.updateTaskBotTags(auth, 'bot1', tags);
      expect(bot.tags, tags);
    }
    expect(bodies, [
      {
        'tags': ['研发'],
      },
      {'tags': null},
    ]);
  });

  test('快速修改合并排队，过时响应不覆盖，失败回滚到最近确认版本', () async {
    final saves = <Completer<List<String>>>[];
    final sent = <List<String>>[];
    var errors = 0;
    final writer = TaskBotTagWriter([], (tags) {
      sent.add(tags);
      saves.add(Completer());
      return saves.last.future;
    }, () => errors++);
    final saving = writer.edit(['A']);
    await writer.edit(['B']);
    await writer.edit(['C']);
    saves.first.complete(['a']);
    await Future<void>.delayed(Duration.zero);
    expect(sent, [
      ['A'],
      ['C'],
    ]);
    expect(writer.value, ['C']);
    saves.last.completeError(StateError('failed'));
    await saving;
    expect(writer.value, ['a']);
    expect(errors, 1);
  });

  testWidgets('快捷编辑支持预置、置顶、重复和长度及数量限制', (tester) async {
    var tags = <String>[];
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.dark),
        home: Scaffold(
          body: SizedBox(
            width: 310,
            child: StatefulBuilder(
              builder: (context, update) => TaskBotTagEditor(
                tags: tags,
                pool: const [],
                onChanged: (next) => update(() => tags = next),
              ),
            ),
          ),
        ),
      ),
    );
    Future<void> submit(String value) async {
      await tester.enterText(find.byType(TextField), value);
      await tester.tap(find.byTooltip('添加标签'));
      await tester.pumpAndSettle();
    }

    await tester.tap(find.text('研发'));
    await tester.pumpAndSettle();
    await submit('Dev');
    await tester.tap(find.text('Dev'));
    await tester.pumpAndSettle();
    expect(tags, ['Dev', '研发']);
    await submit('dev');
    expect(find.text('已存在相同标签'), findsOneWidget);
    await submit('🐋' * 17);
    expect(find.textContaining('最多 16'), findsOneWidget);
    for (final tag in ['A', 'B', 'C', 'D']) {
      await submit(tag);
    }
    expect(tags.length, 5);
    expect(find.textContaining('最多配置 5'), findsOneWidget);
  });

  testWidgets('标签筛选使用单行胶囊，一键切换全部与具体标签', (tester) async {
    String? selected;
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.dark),
        home: Scaffold(
          body: TaskBotTagFilter(
            pool: const ['研发', '运维'],
            value: selected,
            onChanged: (next) => selected = next,
          ),
        ),
      ),
    );
    expect(find.byType(DropdownButton), findsNothing);
    expect(find.text('全部'), findsOneWidget);
    expect(find.text('研发'), findsOneWidget);
    expect(find.text('未分类'), findsOneWidget);
    await tester.tap(find.text('研发'));
    expect(selected, '研发');
    await tester.tap(find.text('全部'));
    expect(selected, isNull);
    await tester.tap(find.text('未分类'));
    expect(selected, '');
  });
}
