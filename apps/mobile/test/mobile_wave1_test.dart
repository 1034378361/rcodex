import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_transfer_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_pending_asks_inbox_sheet.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/sessions/ui/session_drawer_list_widgets.dart';
import 'package:remote_vibecoding_mobile/features/style_packs/palette.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/models/workspace_session_group.dart';
import 'package:remote_vibecoding_mobile/services/session_drawer_branch_controller.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/app_segment_track.dart';
import 'package:remote_vibecoding_mobile/widgets/app_floating_surface.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_drawer_tile.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_drawer_tile.dart';
import 'package:remote_vibecoding_mobile/widgets/session_creation_pane.dart';
import 'package:remote_vibecoding_mobile/widgets/session_drawer_session_tile.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_branch_dialog.dart';

class _Branch extends SessionDrawerBranchController {
  final calls = <(String?, String?)>[];
  @override
  Future<RemoteSessionModel?> branch({
    required String namespaceId,
    required AuthConfig config,
    required String sessionId,
    String? lastTurnId,
    String? targetProviderConfigId,
    String? model,
    bool useExcerpt = false,
  }) async {
    calls.add((targetProviderConfigId, model));
    return null;
  }
}

RemoteSessionModel session(String name) => RemoteSessionModel.fromJson({
  'id': name,
  'provider': 'codex',
  'status': 'completed',
  'displayName': name,
  'pinnedAt': '2026-01-01',
  'forkedFromTurnId': 't',
});

class _Environment extends GatewayApiEnvironment {
  @override
  final http.Client httpClient = MockClient((request) async {
    final data = {
      'ok': true,
      if (request.url.path.endsWith('/pending-asks'))
        'items': [
          {
            'groupId': 'g',
            'groupName': '群甲',
            'askId': 'ask',
            'seq': 1,
            'question': '是否继续',
            'options': ['继续', '等一下'],
          },
        ]
      else
        'groups': [
          {'id': 'target', 'name': '其他群'},
        ],
    };
    return http.Response.bytes(
      utf8.encode(jsonEncode(data)),
      200,
      headers: {'content-type': 'application/json'},
    );
  });
}

void main() {
  for (final transfer in [true, false]) {
    testWidgets('${transfer ? "转交" : "待拍板"}退出确认保留原草稿，重复返回不重复触发', (t) async {
      await t.binding.setSurfaceSize(const Size(360, 780));
      addTearDown(() => t.binding.setSurfaceSize(null));
      const config = AuthConfig(
        baseUrl: 'https://example.test',
        username: 'u',
        token: 't',
      );
      final api = GatewayApi(environment: _Environment());
      await t.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (c) => TextButton(
                onPressed: () {
                  if (transfer) {
                    showBotGroupTransferSheet(
                      c,
                      config: config,
                      gatewayApi: api,
                      sourceGroup: const BotGroupModel(id: 'g', name: '群甲'),
                      message: BotGroupMessageModel.fromJson({
                        'content': '转交内容',
                        'id': 'm',
                        'seq': 1,
                        'groupId': 'g',
                        'kind': 'chat',
                        'senderType': 'user',
                      }),
                    );
                  } else {
                    showBotGroupPendingAsksInboxSheet(
                      c,
                      config: config,
                      gatewayApi: api,
                      onJumpToAsk: (_, _) {},
                    );
                  }
                },
                child: const Text('打开'),
              ),
            ),
          ),
        ),
      );
      Future<void> tap(String label) async {
        await t.tap(find.text(label));
        await t.pumpAndSettle();
      }

      await tap('打开');
      if (!transfer) await tap('自定义回复');
      final input = find.byType(TextField).last;
      await t.ensureVisible(input);
      await t.enterText(input, '我的草稿');
      await t.pumpAndSettle();
      await t.binding.handlePopRoute();
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      expect(
        find.text(transfer ? '放弃当前转交内容？' : '放弃未发送的自定义回复？'),
        findsOneWidget,
      );
      await tap('继续编辑');
      expect(find.text('我的草稿'), findsOneWidget);
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      await tap('放弃');
      expect(find.text('我的草稿'), findsNothing);
    });
  }

  testWidgets('两类分组、隐藏及置顶分支、智能体与协作群共用固定垂线', (t) async {
    await t.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: SizedBox(
            width: 320,
            child: Builder(
              builder: (c) => Column(
                children: [
                  for (final assistant in [true, false])
                    workspaceGroupHeader(
                      c,
                      group: WorkspaceSessionGroup(
                        groupKey: 'g',
                        workspacePath: '',
                        title: assistant ? '助理' : '工作区',
                        sessions: const [],
                        latestActivityAt: DateTime(2026),
                        priority: 0,
                        isAssistantGroup: assistant,
                      ),
                      collapsed: false,
                      toggle: () {},
                      create: () {},
                    ),
                  SessionDrawerSessionTile(
                    session: session('置顶分支'),
                    selected: false,
                    onOpen: () {},
                  ),
                  hiddenDrawerSessionTile(
                    c,
                    session: session('隐藏项'),
                    canSelect: true,
                    selected: false,
                    managing: false,
                    deleting: false,
                    mutating: false,
                    branching: false,
                    toggle: (_) {},
                    enter: (_) {},
                    menu: (_, _) async {},
                  ),
                  TaskBotDrawerTile(
                    bot: const TaskBotModel(
                      id: 'b',
                      name: '智能体甲',
                      pinned: true,
                    ),
                    onOpen: () {},
                  ),
                  BotGroupDrawerTile(
                    group: const BotGroupModel(id: 'g', name: '工作群甲'),
                    onOpen: () {},
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    for (final e in {
      '助理': 58,
      '工作区': 58,
      '置顶分支': 38,
      '隐藏项': 38,
      '智能体甲': 60,
      '工作群甲': 60,
    }.entries) {
      expect(t.getTopLeft(find.text(e.key)).dx, e.value, reason: e.key);
    }
    expect(
      t.getTopLeft(find.byIcon(Icons.push_pin_rounded).last).dx -
          t.getTopRight(find.text('智能体甲')).dx,
      4,
    );
  });
  test('四套主题和官方风格包的警告文字与实际混合底色达标', () {
    for (final base in [
      AppThemeFactory.warmPaper(),
      AppThemeFactory.professionalLight(),
      AppThemeFactory.warmCharcoal(),
      AppThemeFactory.developerDark(),
    ]) {
      for (final pack in officialPacks) {
        final t = applyPack(base, pack).extension<AppThemeTokens>()!;
        final bg = Color.alphaBlend(t.warningSoft, t.surface);
        expect(bg.a, 1);
        expect(
          contrast(t.warningText, bg),
          greaterThanOrEqualTo(4.5),
          reason: '${pack["id"]} ${base.brightness}',
        );
      }
    }
  });
  testWidgets('新建会话浮囊与44dp分段热区，禁用不切换', (t) async {
    final revision = ValueNotifier(0);
    addTearDown(revision.dispose);
    bool changed = false;
    await t.pumpWidget(
      MaterialApp(
        home: SessionCreationPane(
          revision: revision,
          onOpenSessionList: () {},
          builder: (_) => AppSegmentTrack(
            labels: const ('甲', '乙'),
            second: false,
            secondEnabled: false,
            onChanged: (_) => changed = true,
          ),
        ),
      ),
    );
    expect(find.byType(AppFloatingSurface), findsNWidgets(2));
    expect(find.byType(AppFloatingEdgeFade), findsOneWidget);
    expect(t.getSize(find.byType(AppSegmentTrack)).height, 44);
    await t.tap(find.text('乙'));
    expect(changed, isFalse);
    await t.tap(find.text('甲'));
    expect(changed, isTrue);
  });
  testWidgets('分支确认后才传递目标服务商和模型', (t) async {
    final controller = _Branch();
    await t.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (c) => TextButton(
              onPressed: () => branchWithProviderChoice(
                context: c,
                source: session('来源'),
                namespaceId: 'n',
                config: const AuthConfig(
                  baseUrl: 'https://example.test',
                  username: 'u',
                  token: 't',
                ),
                controller: controller,
                allowNative: true,
                allowHandoff: true,
                isCurrent: () => true,
                loadCatalog: () async => RuntimeModelCatalogModel(
                  providers: [
                    RuntimeModelProviderModel.fromJson({
                      'provider': 'codex',
                      'providerConfigId': 'target',
                      'label': '服务商甲',
                      'capabilities': {
                        'sessionTypes': ['development'],
                        'actions': {'handoff': true},
                      },
                      'models': [
                        {'id': 'm', 'label': '模型甲'},
                      ],
                    }),
                  ],
                ),
              ),
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    );
    Future<void> tap(String label) async {
      await t.tap(find.text(label));
      await t.pumpAndSettle();
    }

    await tap('打开');
    expect(find.byType(AlertDialog), findsNothing);
    expect(find.text('沿用当前 Provider'), findsOneWidget);
    await tap('模型甲');
    await tap('取消');
    expect(controller.calls, isEmpty);
    await tap('打开');
    await tap('模型甲');
    await tap('创建分支');
    expect(controller.calls, [('target', 'm')]);
  });
}
