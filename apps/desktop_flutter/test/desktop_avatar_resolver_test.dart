// ignore_for_file: depend_on_referenced_packages

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_desktop/views/desktop_avatar_resolver.dart';
import 'package:rcodex_desktop/views/system/account_profile_panel.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/account_profile.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/models/taskbot_worklog.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

const _endpoint = AuthConfig(
  baseUrl: 'http://127.0.0.1:8788',
  username: 'abner',
  token: 'secret-token',
);

void main() {
  tearDown(DesktopAccountProfileCache.clear);

  test('AV-01/AV-02/AV-04 toDesktopAvatarConfig 级联解析状态图并拼接绝对 URL', () {
    final avatar = TaskBotAvatarConfig.fromJson({
      'mediaUrl': '/taskbots/avatars/main.mp4',
      'mediaKind': 'video',
      'posterUrl': '/taskbots/avatars/main-poster.webp',
      'states': {
        'idle': {'mediaUrl': '/taskbots/avatars/idle.webp'},
        'working': {'mediaUrl': '/taskbots/avatars/working.png'},
      },
    });

    final working = toDesktopAvatarConfig(
      avatar,
      _endpoint,
      stateKey: 'working',
    );
    expect(working?.mascot, isNull);
    expect(working?.accessory, isNull);
    expect(working?.palette, isNull);
    expect(
      working?.mediaUrl,
      'http://127.0.0.1:8788/taskbots/avatars/working.png',
    );

    final fallbackIdle = toDesktopAvatarConfig(
      avatar,
      _endpoint,
      stateKey: 'thinking',
    );
    expect(
      fallbackIdle?.mediaUrl,
      'http://127.0.0.1:8788/taskbots/avatars/idle.webp',
    );
    expect(fallbackIdle?.mediaKind, 'image');

    final idA = resolveDesktopAvatarIdentity(seed: 'bot-alpha', avatar: working);
    final idB = resolveDesktopAvatarIdentity(seed: 'bot-beta', avatar: working);
    expect(
      '${idA.mascot}-${idA.accessory}-${idA.palette}',
      isNot('${idB.mascot}-${idB.accessory}-${idB.palette}'),
    );
  });

  test('AV-06 resolveDesktopAccountAvatar 支持 custom、preset 与 default 三态', () {
    final custom = resolveDesktopAccountAvatar(
      endpoint: _endpoint,
      profile: const AccountProfileModel(
        username: 'abner',
        displayName: 'Abner',
        avatarMode: AccountAvatarMode.custom,
        avatarUrl: '/account/avatar/abner',
        avatarVersion: 3,
      ),
    );
    expect(
      custom.imageUrl,
      'http://127.0.0.1:8788/account/avatar/abner?v=3',
    );
    expect(custom.imageHeaders, {'Authorization': 'Bearer secret-token'});
    expect(custom.presetAvatar, isNull);

    final preset = resolveDesktopAccountAvatar(
      endpoint: _endpoint,
      profile: const AccountProfileModel(
        username: 'abner',
        displayName: 'Abner',
        avatarMode: AccountAvatarMode.preset,
        avatarPresetId: 'designer',
      ),
      presets: const [
        TaskBotPresetAvatarModel(
          id: 'designer',
          name: '设计师',
          role: 'specialist',
          mediaUrl: '/taskbots/avatars/preset-ux.webp',
        ),
      ],
    );
    expect(
      preset.presetAvatar?.mediaUrl,
      'http://127.0.0.1:8788/taskbots/avatars/preset-ux.webp',
    );
    expect(preset.presetSeed, 'account-designer');

    final defaultAvatar = resolveDesktopAccountAvatar(
      endpoint: _endpoint,
      profile: const AccountProfileModel(
        username: 'abner',
        displayName: 'Abner',
      ),
    );
    expect(defaultAvatar.imageUrl, isNull);
    expect(defaultAvatar.presetAvatar, isNull);
  });

  test('DesktopAccountProfileCache 去重请求并缓存账号头像解析结果', () async {
    var profileRequests = 0;
    final client = MockClient((request) async {
      if (request.url.path == '/account/profile') {
        profileRequests += 1;
        return http.Response(
          jsonEncode({
            'profile': {
              'username': 'abner',
              'displayName': '主人',
              'avatarMode': 'custom',
              'avatarUrl': '/account/avatar/abner',
              'avatarVersion': 5,
            },
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      return http.Response('{}', 200);
    });
    addTearDown(client.close);

    final api = GatewayApi(environment: _TestEnv(client));
    final first = await DesktopAccountProfileCache.fetch(api, _endpoint);
    final second = await DesktopAccountProfileCache.fetch(api, _endpoint);
    expect(profileRequests, 1);
    expect(
      first.imageUrl,
      'http://127.0.0.1:8788/account/avatar/abner?v=5',
    );
    expect(second.imageUrl, first.imageUrl);
    expect(DesktopAccountProfileCache.peek(_endpoint)?.displayName, '主人');
  });

  testWidgets('AccountProfilePanel 预设头像弹窗透传鉴权请求头', (tester) async {
    tester.view.physicalSize = const Size(1280, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    final client = MockClient((request) async {
      if (request.url.path == '/account/profile') {
        return http.Response(
          jsonEncode({
            'profile': {
              'username': 'abner',
              'displayName': '主人',
              'avatarMode': 'default',
            },
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (request.url.path == '/taskbots/preset-avatars') {
        return http.Response(
          jsonEncode({
            'avatars': [
              {
                'id': 'architect',
                'name': '架构师',
                'role': 'specialist',
                'mediaUrl': '/taskbots/avatars/preset-architect.webp',
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      return http.Response('{}', 200);
    });
    addTearDown(client.close);

    final api = GatewayApi(environment: _TestEnv(client));
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.dark, accent: DesktopAccent.graphite),
        home: Scaffold(
          body: AccountProfilePanel(api: api, endpoint: _endpoint),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    await tester.tap(find.text('更换头像'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    final avatars = tester
        .widgetList<DesktopBotAvatar>(find.byType(DesktopBotAvatar))
        .toList();
    expect(avatars, isNotEmpty);
    for (final avatarWidget in avatars) {
      expect(avatarWidget.imageHeaders, {
        'Authorization': 'Bearer secret-token',
      });
      expect(
        avatarWidget.avatar?.mediaUrl,
        'http://127.0.0.1:8788/taskbots/avatars/preset-architect.webp',
      );
    }
  });
}

final class _TestEnv extends GatewayApiEnvironment {
  _TestEnv(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}
