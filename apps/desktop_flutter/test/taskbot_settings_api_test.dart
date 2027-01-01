import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/views/taskbot_settings_api.dart';
import 'package:rcodex_protocol/models/auth_config.dart';

const endpoint = AuthConfig(
  baseUrl: 'http://127.0.0.1',
  username: 'test',
  token: '',
);
const bot = {
  'id': 'bot1',
  'name': '开发',
  'workspacePath': '/project',
  'permissionMode': 'ask',
  'hasWebhookSecret': true,
};

void main() {
  test('Webhook 校验与密钥保留、清空、替换互斥', () {
    BotJson patch({
      String url = ' https://example.org/hook ',
      String secret = '',
      bool clear = false,
    }) => webhookPatch(
      enabled: true,
      url: url,
      events: {'task.completed', 'other'},
      secret: secret,
      clear: clear,
    );
    expect(patch(), {
      'webhook': {
        'enabled': true,
        'url': 'https://example.org/hook',
        'events': ['task.completed'],
      },
    });
    expect(patch(clear: true)['webhookSecret'], '');
    expect(patch(clear: true, secret: ' next ')['webhookSecret'], 'next');
    for (final url in ['', 'file:///path', 'http://']) {
      expect(() => patch(url: url), throwsFormatException);
    }
    expect(BotSettings({}).events, hasLength(5));
    expect(BotSettings({'permissionMode': 'unknown'}).permission, 'auto');
  });
  test('非 JSON 错误保留 HTTP 状态码，任务 items 为空或缺失时返回空列表', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final pages = ['{"items":null}', '{}'].iterator;
    server.listen((request) async {
      if (request.uri.path.endsWith('/tasks') && pages.moveNext()) {
        request.response.write(pages.current);
      } else {
        request.response.statusCode = HttpStatus.badGateway;
        request.response.write('<html>Bad Gateway</html>');
      }
      await request.response.close();
    });
    final api = BotSettingsApi(
      endpoint.copyWith(baseUrl: 'http://127.0.0.1:${server.port}'),
      'bot1',
    );
    await expectLater(
      api.fetch(),
      throwsA(
        isA<HttpException>().having(
          (error) => error.message,
          'message',
          contains('502'),
        ),
      ),
    );
    expect(await api.tasks(), isEmpty);
    expect(await api.tasks(), isEmpty);
  });
  test('本地 HTTP 契约：读取、更新、轮换、失败回执、分页、详情、重放及删除', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final calls = <String>[];
    final bodies = <String>[];
    server.listen((request) async {
      calls.add('${request.method} ${request.uri}');
      bodies.add(await utf8.decoder.bind(request).join());
      request.response.write(
        jsonEncode({
          'ok': !request.uri.path.endsWith('test'),
          'bot': bot,
          'hookToken': 'once',
          'items': List.generate(10, (index) => {'id': '$index'}),
          'task': {'id': 'abc'},
          'delivery': {'ok': false},
        }),
      );
      await request.response.close();
    });
    final api = BotSettingsApi(
      endpoint.copyWith(baseUrl: 'http://127.0.0.1:${server.port}'),
      'bot1',
    );
    expect(api.hook.path, '/hooks/taskbots/bot1');
    expect((await api.fetch()).permission, 'ask');
    await api.update({'workspacePath': null});
    expect((await api.rotate()).$2, 'once');
    expect((await api.test(''))['ok'], false);
    expect(await api.tasks(), hasLength(8));
    expect((await api.detail('abc'))['id'], 'abc');
    await api.replay('abc');
    await api.delete();
    expect(calls, [
      'GET /taskbots/bot1',
      'PUT /taskbots/bot1',
      'POST /taskbots/bot1/hook-token/rotate',
      'POST /taskbots/bot1/webhook/test',
      'GET /taskbots/bot1/tasks?limit=8',
      'GET /taskbots/bot1/tasks/abc',
      'POST /taskbots/bot1/tasks/abc/webhook/replay',
      'DELETE /taskbots/bot1',
    ]);
    expect(jsonDecode(bodies[1]), {'workspacePath': null});
    expect(bodies[3], '{}');
  });
}
