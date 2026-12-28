import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_list_panel.dart';

AuthConfig _cfg() => AuthConfig(
  baseUrl: 'https://example.test',
  username: 'admin',
  token: 'test-token',
);

BotGroupModel _group(String id, String name, {int pendingAskCount = 0}) =>
    BotGroupModel.fromJson({
      'id': id,
      'name': name,
      'members': [
        {'botId': 'b1', 'handle': 'pm', 'name': 'PM', 'isLead': true},
      ],
      'stats': {
        'pendingAsk': pendingAskCount > 0,
        'pendingAskCount': pendingAskCount,
      },
    });

void main() {
  test('BotGroupTransferResult & CrossGroupPendingAsks 解析契约字段', () {
    final xfer = BotGroupTransferResult.fromJson({
      'ok': true,
      'dispatchId': 'disp-1',
      'targetGroupId': 'g2',
      'targetGroupName': '研发群',
      'targetMessageSeq': 42,
      'routedBotIds': ['b1', 'b2'],
      'autoCallback': true,
      'idempotent': false,
    });
    expect(xfer.targetGroupId, 'g2');
    expect(xfer.targetGroupName, '研发群');
    expect(xfer.targetMessageSeq, 42);
    expect(xfer.autoCallback, isTrue);

    final asks = BotGroupCrossGroupPendingAsksResponse.fromJson({
      'ok': true,
      'totalCount': 2,
      'groupCount': 2,
      'fetchedAt': '2026-12-27T05:00:00Z',
      'items': [
        {
          'groupId': 'g1',
          'groupName': '产品群',
          'askId': 'ask-1',
          'seq': 10,
          'botId': 'b1',
          'senderName': 'PM',
          'question': '方案怎么选？',
          'options': ['方案 A（推荐）', '方案 B'],
          'createdAt': '2026-12-27T04:50:00Z',
          'waitingMs': 600000,
        },
        {
          'groupId': 'g2',
          'groupName': '研发群',
          'askId': 'ask-2',
          'seq': 20,
          'botId': 'b2',
          'senderName': 'Lead',
          'question': '是否上线？',
          'options': ['是', '否'],
          'createdAt': '2026-12-27T04:55:00Z',
          'waitingMs': 300000,
        },
      ],
    });
    expect(asks.totalCount, 2);
    expect(asks.groupCount, 2);
    expect(asks.items.length, 2);
    expect(asks.items.first.options.length, 2);
  });

  testWidgets('BotGroupListPanel 无待拍板时隐藏入口卡，有待拍板时在首项呈现且 320px 零溢出', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 700);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: Scaffold(
          body: BotGroupListPanel(
            key: const ValueKey('panel-empty-asks'),
            config: _cfg(),
            availableBots: const [],
            initialGroups: [_group('g1', '设计群', pendingAskCount: 0)],
            fetchGroups: () async => [_group('g1', '设计群', pendingAskCount: 0)],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('botgroup-pending-asks-entry-card')),
      findsNothing,
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: Scaffold(
          body: BotGroupListPanel(
            key: const ValueKey('panel-with-asks'),
            config: _cfg(),
            availableBots: const [],
            initialGroups: [
              _group('g1', '设计群', pendingAskCount: 2),
              _group('g2', '研发群', pendingAskCount: 1),
            ],
            fetchGroups: () async => [
              _group('g1', '设计群', pendingAskCount: 2),
              _group('g2', '研发群', pendingAskCount: 1),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('botgroup-pending-asks-entry-card')),
      findsOneWidget,
    );
    expect(find.textContaining('3 项待拍板'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
