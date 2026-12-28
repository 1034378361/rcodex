import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_protocol/models/session_returned_attachment.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/widgets/dispatch/dispatch_sheet.dart';

void main() {
  Map<String, String> file(String path, [String scope = 'taskbot_output']) => {
    'scope': scope,
    'relativePath': path,
  };

  test('正文优先精确路径，唯一文件名保留行列号，同名或跨目录不猜', () {
    final files = SessionReturnedAttachment.parseList([
      file('a/b/plan.html'),
      file('index.html'),
      file('src/main.ts', 'workspace'),
    ]);
    expect(
      returnedFileHref('./plan.html#L4', files),
      'outputs/a/b/plan.html#L4',
    );
    expect(returnedFileHref('./index.html', files), 'outputs/index.html');
    expect(returnedFileHref('./main.ts:4:2', files), 'src/main.ts:4:2');
    final both = [
      ...files,
      SessionReturnedAttachment.tryFromJson(file('other/plan.html'))!,
    ];
    for (final href in [
      './plan.html',
      './c/plan.html',
      '../index.html',
      'file:///index.html',
      '/index.html',
    ]) {
      expect(returnedFileHref(href, both), href);
    }
    expect(
      returnedFileHref('./other/plan.html', both),
      'outputs/other/plan.html',
    );
  });

  test('手动转发合并聊天附件与产物，按来源去重并可逐项移除', () {
    final message = TaskBotChatMessage.fromJson({
      'id': 'm',
      'role': 'assistant',
      'content': '正文',
      'attachments': [
        {'id': '1'},
        {'id': '1'},
      ],
      'returnedAttachments': [
        file('plan.html'),
        file('outputs/plan.html'),
        file('plan.html', 'workspace'),
        file('../bad'),
      ],
    });
    final refs = manualDispatchFiles(message);
    expect(refs.map((e) => e.toJson()), [
      {'source': 'chat_attachment', 'attachmentId': '1'},
      {'source': 'home', 'path': 'outputs/plan.html'},
      {'source': 'workspace', 'path': 'plan.html'},
    ]);
    refs.removeAt(1);
    expect(refs.map((e) => e.source), ['chat_attachment', 'workspace']);
    expect(manualDispatchFiles(message), hasLength(3));
  });

  test('三个 resolve 端点仅携带所属上下文，兼容无上下文请求', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}',
      username: 'tester',
      token: 'test',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
    final queries = <Map<String, String>>[];
    server.listen((req) async {
      queries.add(req.uri.queryParameters);
      req.response.headers.contentType = ContentType.json;
      req.response.write(
        jsonEncode({
          'ok': true,
          'file': {
            'scope': 'workspace',
            'relativePath': 'a',
            'displayName': 'a',
            'size': 1,
          },
        }),
      );
      await req.response.close();
    });
    const api = GatewayApi();
    const href = './a#L2';
    await api.resolveTaskBotFileLink(
      config,
      botId: 'b',
      href: href,
      messageId: 'm&1',
      threadId: 't#2',
    );
    await api.resolveSessionFileLink(
      config,
      sessionId: 's',
      href: href,
      messageId: 'm2',
    );
    await api.resolveBotGroupFileLink(
      config,
      groupId: 'g',
      href: href,
      messageSeq: 42,
    );
    await api.resolveTaskBotFileLink(config, botId: 'b', href: href);
    expect(queries, [
      {'href': href, 'messageId': 'm&1', 'threadId': 't#2'},
      {'href': href, 'messageId': 'm2'},
      {'href': href, 'messageSeq': '42'},
      {'href': href},
    ]);
  });
}
