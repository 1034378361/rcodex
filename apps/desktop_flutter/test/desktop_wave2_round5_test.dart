// ignore_for_file: depend_on_referenced_packages

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_demand_rail.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_git_changes_capsule.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_pending_ask_bar.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_transfer_dialog.dart';
import 'package:rcodex_desktop/views/needs_input/needs_input_policy.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/models/botgroup_demand_anchor.dart';
import 'package:rcodex_protocol/models/botgroup_git_changes.dart';
import 'package:rcodex_protocol/models/botgroup_session_item.dart';
import 'package:rcodex_protocol/models/needs_input.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

Widget _wrap(Widget child, {bool disableAnimations = false}) {
  const tokens = RcodexDesktopTokens(brightness: Brightness.dark);
  return MediaQuery(
    data: MediaQueryData(disableAnimations: disableAnimations),
    child: MaterialApp(
      theme: ThemeData(brightness: Brightness.dark, extensions: const [tokens]),
      home: Scaffold(body: Center(child: child)),
    ),
  );
}

void main() {
  group('BotGroupDemandAnchor models & rail math', () {
    test('分页解析、去重升序归并与当前阅读锚点定位', () {
      final page = BotGroupDemandAnchorsPageModel.fromJson({
        'groupId': 'g1',
        'latestSeq': 20,
        'hasMore': true,
        'nextBeforeSeq': 5,
        'items': [
          {
            'seq': 12,
            'createdAt': '2026-12-30T10:00:00Z',
            'senderName': 'Admin',
            'preview': '第二个需求',
            'attachmentCount': 1,
          },
          {
            'seq': 5,
            'createdAt': '2026-12-30T09:00:00Z',
            'senderName': 'Admin',
            'preview': '第一个需求',
          },
        ],
      });
      expect(page.hasMore, isTrue);
      expect(page.nextBeforeSeq, 5);

      final merged = mergeDemandAnchors(page.items, [
        const BotGroupDemandAnchorItemModel(
          seq: 12,
          createdAt: '2026-12-30T10:00:00Z',
          senderName: 'Admin',
          preview: '第二个需求（更新）',
        ),
        const BotGroupDemandAnchorItemModel(
          seq: 20,
          createdAt: '2026-12-30T11:00:00Z',
          senderName: 'Admin',
          preview: '第三个需求',
        ),
      ]);
      expect(merged.map((e) => e.seq), [5, 12, 20]);
      expect(merged[1].preview, '第二个需求（更新）');

      expect(resolveActiveDemandAnchorSeq(merged, 4), 5);
      expect(resolveActiveDemandAnchorSeq(merged, 15), 12);
      expect(resolveActiveDemandAnchorSeq(merged, 99), 20);
      expect(resolveActiveDemandAnchorSeq(const [], 10), isNull);
    });
  });

  group('BotGroupGitChangesMeta & BotGroupSessionItemModel', () {
    test('解析未验证归属警示、提交态与文件明细且不含 Diff 正文', () {
      final meta = BotGroupGitChangesMeta.tryFromJson({
        'totalFiles': 2,
        'additions': 12,
        'deletions': 3,
        'commitState': 'uncommitted',
        'uncommittedCount': 2,
        'attribution': 'unverified',
        'commits': [
          {'shortHash': 'abc1234', 'subject': 'wip'},
        ],
        'files': [
          {'path': 'lib/a.dart', 'status': 'A', 'additions': 10, 'deletions': 0},
          {'path': 'lib/b.dart', 'status': 'M', 'additions': 2, 'deletions': 3},
        ],
      });
      expect(meta, isNotNull);
      expect(meta!.isUnverified, isTrue);
      expect(meta.hasUncommitted, isTrue);
      expect(meta.shortHash, 'abc1234');
      expect(meta.files.length, 2);

      final sess = BotGroupSessionItemModel.fromJson({
        'sessionId': 's1',
        'botId': 'b1',
        'botName': '前端',
        'status': 'idle',
        'rebuildReason': '超40轮轮换',
        'capsuleChars': 420,
        'cacheHitRate': 82.5,
        'turnCount': 12,
      });
      expect(sess.cacheHitRate, closeTo(0.825, 0.0001));
      expect(sess.rebuildReason, '超40轮轮换');
      expect(sess.capsuleChars, 420);
    });
  });

  group('BotGroupTransfer helpers & SSOT/L3 safety', () {
    test('转单幂等键唯一且过滤目标群排除当前群', () {
      final id1 = generateBotGroupTransferId();
      final id2 = generateBotGroupTransferId();
      expect(id1, startsWith('xfer-'));
      expect(id1, isNot(equals(id2)));

      final g1 = BotGroupModel.fromJson({'id': 'g1', 'name': '源群', 'members': []});
      final g2 = BotGroupModel.fromJson({'id': 'g2', 'name': '设计群', 'members': []});
      final g3 = BotGroupModel.fromJson({'id': 'g3', 'name': '研发群', 'members': []});

      final targets = filterTransferTargetGroups([g1, g2, g3], 'g1');
      expect(targets.map((g) => g.id), ['g2', 'g3']);
      expect(
        filterTransferTargetGroups([g1, g2, g3], 'g1', query: '设计')
            .map((g) => g.id),
        ['g2'],
      );
    });

    test('待确认过滤严格按 groupId 且 L3 高危项禁止内联', () {
      const l3Item = NeedsInputItemModel(
        id: 'ni-l3',
        domain: 'botgroup',
        kind: 'botgroup_ask',
        actionMode: 'inline_action',
        title: '高危确认',
        riskLevel: 'L3',
        target: NeedsInputTargetModel(groupId: 'g1', seq: 10),
        inlinePayload: NeedsInputInlinePayloadModel(options: ['同意', '拒绝']),
      );
      const otherGroupItem = NeedsInputItemModel(
        id: 'ni-g2',
        domain: 'botgroup',
        kind: 'botgroup_ask',
        actionMode: 'inline_action',
        title: '他群提问',
        target: NeedsInputTargetModel(groupId: 'g2', seq: 3),
      );

      final filtered = selectGroupPendingAskItems([l3Item, otherGroupItem], 'g1');
      expect(filtered.map((i) => i.id), ['ni-l3']);
      expect(NeedsInputPolicy.isL3Risk(l3Item), isTrue);
      expect(NeedsInputPolicy.canInlineResolve(l3Item, optionIndex: 0), isFalse);
    });
  });

  group('Wave 2 Round 5 Widgets', () {
    testWidgets('BotGroupDemandRail / PendingAskBar / TurnGitChangesCapsule 正常渲染', (tester) async {
      const tokens = RcodexDesktopTokens(brightness: Brightness.dark);
      var jumped = 0;
      var openedDrawer = false;
      const meta = BotGroupGitChangesMeta(
        totalFiles: 1,
        additions: 5,
        deletions: 2,
        commitState: 'uncommitted',
        uncommittedCount: 1,
        attribution: 'unverified',
        shortHash: 'def5678',
        files: [
          BotGroupGitChangeFileModel(
            path: 'lib/main.dart',
            status: 'M',
            additions: 5,
            deletions: 2,
          ),
        ],
      );

      await tester.pumpWidget(
        _wrap(
          Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              BotGroupDemandRail(
                anchors: const [
                  BotGroupDemandAnchorItemModel(
                    seq: 1,
                    createdAt: '2026-12-30T10:00:00Z',
                    senderName: 'Admin',
                    preview: '需求一',
                  ),
                  BotGroupDemandAnchorItemModel(
                    seq: 2,
                    createdAt: '2026-12-30T10:05:00Z',
                    senderName: 'Admin',
                    preview: '需求二',
                  ),
                ],
                activeSeq: 2,
                onJumpToSeq: (seq) => jumped = seq,
              ),
              BotGroupPendingAskBar(
                items: const [
                  NeedsInputItemModel(
                    id: 'a1',
                    domain: 'botgroup',
                    kind: 'botgroup_ask',
                    actionMode: 'inline_action',
                    title: '选择方案',
                    sourceTitle: '产品经理',
                    summary: '确认发布范围',
                    target: NeedsInputTargetModel(groupId: 'g1', seq: 8),
                  ),
                  NeedsInputItemModel(
                    id: 'a2',
                    domain: 'botgroup',
                    kind: 'botgroup_ask',
                    actionMode: 'inline_action',
                    title: '确认回滚',
                    sourceTitle: '运维',
                    summary: '是否执行回滚',
                    target: NeedsInputTargetModel(groupId: 'g1', seq: 11),
                  ),
                ],
                onJumpToSeq: (seq) => jumped = seq,
                onOpenDrawer: () => openedDrawer = true,
              ),
              const BotGroupTurnGitChangesCapsule(changes: meta),
            ],
          ),
          disableAnimations: true,
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('待拍板 (2)'), findsOneWidget);
      expect(find.text('1/2'), findsOneWidget);
      final titleWidget = tester.widget<Text>(find.text('本轮修改'));
      expect(titleWidget.style?.color, tokens.semantic(DesktopTone.warning).foreground);
      expect(find.text('归属待核对'), findsOneWidget);

      await tester.tap(find.text('本轮修改'));
      await tester.pumpAndSettle();
      expect(find.text('lib/main.dart'), findsOneWidget);
      expect(
        find.text('该变更与并行任务同期产生，仅作参考，请核对归属后再确认交付。'),
        findsOneWidget,
      );

      await tester.tap(find.text('处理'));
      expect(openedDrawer, isTrue);

      await tester.tap(find.text('产品经理 · 确认发布范围'));
      expect(jumped, 8);
    });
  });
}
