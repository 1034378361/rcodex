import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/views/desktop_taskbot_settings.dart';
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

class _FakeApi extends BotSettingsApi {
  _FakeApi() : super(endpoint, 'bot1');
  BotJson? last;
  int deletes = 0;
  int lists = 0;
  @override
  Future<BotSettings> fetch() async => BotSettings(bot);
  @override
  Future<BotSettings> update(BotJson patch) async {
    last = patch;
    return BotSettings({...bot, ...patch});
  }

  @override
  Future<void> delete() async {
    deletes++;
  }

  @override
  Future<List<BotJson>> tasks() async {
    lists++;
    return [];
  }
}

void main() {
  testWidgets('草稿重置、清空目录、懒加载与删除确认', (tester) async {
    final api = _FakeApi();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: DesktopTaskBotSettings(
            data: DesktopData(endpoint),
            bot: BotSettings(bot).bot,
            api: api,
            onUpdated: () {},
            onDeleted: () {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('所有配置已同步'), findsOneWidget);
    expect(api.lists, 0);
    await tester.enterText(find.byType(TextField).first, '改名');
    await tester.pump();
    expect(api.last, isNull);
    await tester.tap(find.text('重置'));
    await tester.pumpAndSettle();
    expect(find.text('所有配置已同步'), findsOneWidget);
    await tester.enterText(find.byType(TextField).at(1), '');
    await tester.pump();
    await tester.tap(find.text('保存配置'));
    await tester.pumpAndSettle();
    expect(api.last!['workspacePath'], isNull);
    expect(api.last!['permissionMode'], 'ask');
    expect(api.last!.containsKey('webhookSecret'), false);
    await tester.pump(const Duration(seconds: 4));
    Future<void> tap(String text) async {
      final target = find.text(text).last;
      await tester.ensureVisible(target);
      await tester.pumpAndSettle();
      await tester.tap(target);
      await tester.pumpAndSettle();
    }

    await tap('开放 Hook 与 Webhook');
    expect(api.lists, 1);
    await tap('删除智能体');
    await tap('取消');
    expect(api.deletes, 0);
    await tap('删除智能体');
    final holdGesture = await tester.startGesture(
      tester.getCenter(find.text('长按删除')),
    );
    await tester.pump(const Duration(milliseconds: 200));
    await tester.pump(const Duration(milliseconds: 1300));
    await tester.pump();
    await holdGesture.up();
    await tester.pump();
    expect(api.deletes, 1);
  });
}
