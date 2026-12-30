import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/taskbot_worklog.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';

void main() {
  test('附件命中、空间隔离、文本与下载共享 304、文件更新', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}',
      username: 'test',
      token: 'abc',
    );
    const api = GatewayApi();
    final ns = 'test-${server.port}';
    addTearDown(() async {
      await server.close(force: true);
      for (final id in [ns, '$ns-2']) {
        await ServiceRegistry.attachmentFileCache.clearNamespace(id);
      }
    });
    var version = 'one';
    final seen = <String?>[];
    server.listen((req) async {
      final validator = req.headers.value('if-none-match');
      seen.add(validator);
      req.response.headers.set('etag', '"$version"');
      if (validator == '"$version"') {
        req.response.statusCode = 304;
      } else {
        req.response.write(version);
      }
      await req.response.close();
    });
    Future<String> attachment(String id) async =>
        (await api.fetchTaskBotAttachmentText(
          config,
          botId: 'b',
          namespaceId: id,
          attachmentId: 'att_1',
          fileName: 'a.md',
          maxBytes: 100,
        )).markdown;
    expect(await Future.wait([attachment(ns), attachment(ns)]), ['one', 'one']);
    expect(await attachment(ns), 'one');
    expect(await attachment('$ns-2'), 'one');
    expect(seen, [null, null]);
    Future<String> open() async => (await api.fetchTaskBotTextFile(
      config,
      botId: 'b',
      namespaceId: ns,
      scope: TaskBotFileScope.workspace,
      path: 'x.md',
    )).markdown;
    expect(await open(), 'one');
    expect(await open(), 'one');
    final download = await api.downloadTaskBotWorkspaceFile(
      config,
      botId: 'b',
      namespaceId: ns,
      scope: TaskBotFileScope.workspace,
      path: 'x.md',
    );
    expect(await download.file.readAsString(), 'one');
    await download.dispose();
    version = 'two';
    expect(await open(), 'two');
    expect(await open(), 'two');
    expect(seen, [null, null, null, '"one"', '"one"', '"one"', '"two"']);
  });
}
