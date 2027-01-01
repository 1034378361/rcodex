// ignore_for_file: depend_on_referenced_packages

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/views/desktop_taskbot_companion.dart';
import 'package:rcodex_desktop/views/desktop_taskbot_settings.dart';
import 'package:rcodex_desktop/views/taskbot_settings_api.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

const endpoint = AuthConfig(
  baseUrl: 'http://127.0.0.1:1',
  username: 'qa',
  token: '',
);

class _AvatarEnvironment extends GatewayApiEnvironment {
  int requests = 0;
  bool failFirst = false;

  @override
  late final http.Client httpClient = MockClient((request) async {
    if (request.url.path != '/taskbots/preset-avatars') {
      return http.Response('{}', 200);
    }
    requests++;
    if (failFirst && requests == 1) return http.Response('{}', 403);
    return http.Response.bytes(
      utf8.encode(
        jsonEncode({
          'avatars': [
            {'id': 'preset', 'name': '预设甲', 'mediaUrl': 'qa.png'},
          ],
        }),
      ),
      200,
      headers: {'content-type': 'application/json; charset=utf-8'},
    );
  });
}

class _AvatarApi extends BotSettingsApi {
  _AvatarApi() : super(endpoint, 'qa');
  final writes = <BotJson>[];
  final states = <String, dynamic>{
    for (final mood in DesktopTaskBotMood.values)
      mood.stateKey: {'mediaUrl': '${mood.name}.png', 'mediaKind': 'image'},
  };
  final avatar = <String, dynamic>{};
  BotSettings get settings => BotSettings({
    'id': 'qa',
    'name': '开发',
    'avatar': {...avatar, 'states': states},
  });

  @override
  Future<BotSettings> fetch() async => settings;

  @override
  Future<BotSettings> update(BotJson patch) async {
    writes.add(patch);
    final change = patch['avatar'] as BotJson;
    avatar.addAll(change);
    states.addAll(change['states'] as BotJson? ?? const {});
    return settings;
  }
}

void main() {
  late _AvatarEnvironment environment;
  late _AvatarApi api;
  Future<void> mount(WidgetTester tester, {bool failFirst = false}) async {
    environment = _AvatarEnvironment()..failFirst = failFirst;
    api = _AvatarApi();
    await tester.binding.setSurfaceSize(const Size(1180, 820));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: Scaffold(
          body: DesktopTaskBotSettings(
            data: DesktopData(
              endpoint,
              api: GatewayApi(environment: environment),
            ),
            bot: api.settings.bot,
            api: api,
            onUpdated: () {},
            onDeleted: () {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(environment.requests, 0);
  }

  Future<void> tap(WidgetTester tester, String label) async {
    final target = find.text(label);
    await tester.ensureVisible(target);
    await tester.pumpAndSettle();
    await tester.tap(target);
    await tester.pumpAndSettle(
      const Duration(milliseconds: 100),
      EnginePhase.sendSemanticsUpdate,
      const Duration(seconds: 3),
    );
    expect(tester.takeException(), isNull);
  }

  for (final entry in ['更换头像', '外观与动态头像']) {
    testWidgets('$entry 首次展开直接显示预设，收折再开复用请求', (tester) async {
      await mount(tester);
      await tap(tester, entry);
      expect(find.text('预设甲'), findsOneWidget);
      await tap(tester, '外观与动态头像');
      expect(find.text('预设甲'), findsNothing);
      await tap(tester, '外观与动态头像');
      expect(find.text('预设甲'), findsOneWidget);
      expect(environment.requests, 1);
    });
  }

  testWidgets('预设加载失败可重试', (tester) async {
    await mount(tester, failFirst: true);
    await tap(tester, '外观与动态头像');
    await tap(tester, '内置头像加载失败，重试');
    expect(find.text('预设甲'), findsOneWidget);
    expect(environment.requests, 2);
  });

  testWidgets('切换主头像、恢复默认和逐一清除九态不覆盖核心草稿', (tester) async {
    await mount(tester);
    await tester.enterText(find.byType(TextField).first, '未保存的名称');
    await tester.pumpAndSettle();
    await tap(tester, '更换头像');
    expect(find.text('已配置 9 / 9 个状态'), findsOneWidget);
    await tap(tester, '预设甲');
    expect(api.writes.single['avatar']['mediaUrl'], 'qa.png');
    expect(find.text('✓ 预设甲'), findsOneWidget);
    await tap(tester, '恢复默认');
    expect(api.writes.last['avatar']['mediaUrl'], isNull);
    for (final mood in DesktopTaskBotMood.values) {
      await tap(tester, '● ${mood.label}');
      await tap(tester, '清除');
      expect(api.writes.last['avatar']['states'], {mood.stateKey: null});
      expect(find.text('已配置 ${8 - mood.index} / 9 个状态'), findsOneWidget);
    }
    expect(api.writes, hasLength(11));
    expect(api.writes.every((patch) => patch.keys.single == 'avatar'), isTrue);
    expect(find.text('1 项未保存'), findsOneWidget);
    expect(
      tester.widget<TextField>(find.byType(TextField).first).controller!.text,
      '未保存的名称',
    );
    await tester.pump(const Duration(seconds: 5));
  });
}
