// ignore_for_file: depend_on_referenced_packages

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/gateway/desktop_needs_input_store.dart';
import 'package:rcodex_desktop/gateway/desktop_realtime.dart';
import 'package:rcodex_desktop/shell/desktop_quota_status_bar_model.dart';
import 'package:rcodex_desktop/shell/desktop_shell_prefs.dart';
import 'package:rcodex_desktop/views/needs_input/needs_input_drawer.dart';
import 'package:rcodex_desktop/views/needs_input/needs_input_policy.dart';
import 'package:rcodex_protocol/models/needs_input.dart';
import 'package:rcodex_protocol/models/provider_quota_summary.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

NeedsInputItemModel _approvalItem({
  String id = 'a1',
  String? riskLevel = 'L1',
  bool allowAlways = false,
  String actionMode = 'inline_action',
  String? sessionId = 's1',
  String? approvalId = 'ap1',
}) => NeedsInputItemModel(
  id: id,
  domain: 'session',
  kind: 'approval',
  actionMode: actionMode,
  riskLevel: riskLevel,
  title: '审批测试 $id',
  summary: '执行命令 echo hello',
  target: NeedsInputTargetModel(sessionId: sessionId, approvalId: approvalId),
  inlinePayload: NeedsInputInlinePayloadModel(allowAlways: allowAlways),
);

NeedsInputItemModel _botGroupAskItem({
  String id = 'g1',
  String? riskLevel = 'L2',
  List<String> options = const ['方案一', '方案二'],
  NeedsInputReviewModel? review,
}) => NeedsInputItemModel(
  id: id,
  domain: 'botgroup',
  kind: 'botgroup_ask',
  actionMode: 'inline_action',
  riskLevel: riskLevel,
  title: '群拍板 $id',
  target: const NeedsInputTargetModel(groupId: 'grp1', messageId: 'm1', seq: 7),
  inlinePayload: NeedsInputInlinePayloadModel(options: options, review: review),
);

void main() {
  group('NeedsInputPolicy 全矩阵', () {
    test('L1/L2 approval 与 allowAlways 白名单正确，L3 强禁内联', () {
      expect(
        NeedsInputPolicy.canInlineResolve(
          _approvalItem(riskLevel: 'L1'),
          decision: 'approved',
        ),
        isTrue,
      );
      expect(
        NeedsInputPolicy.canInlineResolve(
          _approvalItem(riskLevel: 'L2'),
          decision: 'rejected',
        ),
        isTrue,
      );
      expect(
        NeedsInputPolicy.canInlineResolve(
          _approvalItem(riskLevel: 'L1', allowAlways: false),
          decision: 'always',
        ),
        isFalse,
      );
      expect(
        NeedsInputPolicy.canInlineResolve(
          _approvalItem(riskLevel: 'L1', allowAlways: true),
          decision: 'always',
        ),
        isTrue,
      );
      expect(
        NeedsInputPolicy.canInlineResolve(
          _approvalItem(riskLevel: 'L3', allowAlways: true),
          decision: 'approved',
        ),
        isFalse,
      );
      expect(
        NeedsInputPolicy.canInlineResolve(
          _approvalItem(actionMode: 'jump_only'),
          decision: 'approved',
        ),
        isFalse,
      );
      expect(
        NeedsInputPolicy.canInlineResolve(
          _approvalItem(sessionId: '../bad'),
          decision: 'approved',
        ),
        isFalse,
      );
    });

    test('input_request、botgroup_ask、review 缺失与 takeover 拦截', () {
      const inputOk = NeedsInputItemModel(
        id: 'i1',
        domain: 'session',
        kind: 'input_request',
        actionMode: 'inline_action',
        title: '提问',
        target: NeedsInputTargetModel(sessionId: 's1', requestId: 'r1'),
        inlinePayload: NeedsInputInlinePayloadModel(
          questionId: 'q1',
          options: ['A', 'B'],
        ),
      );
      expect(NeedsInputPolicy.canInlineResolve(inputOk, optionIndex: 0), isTrue);
      expect(
        NeedsInputPolicy.canInlineResolve(inputOk, optionIndex: 3),
        isFalse,
      );

      expect(
        NeedsInputPolicy.canInlineResolve(_botGroupAskItem(options: ['仅一项'])),
        isFalse,
      );
      expect(NeedsInputPolicy.canInlineResolve(_botGroupAskItem()), isTrue);

      final reviewIncomplete = NeedsInputReviewModel(
        revision: 1,
        directEnabled: true,
        options: const [
          NeedsInputReviewOptionModel(
            optionIndex: 0,
            optionId: 'opt0',
            nextTargetName: '',
            nextTaskPreview: '预览',
          ),
        ],
      );
      expect(
        NeedsInputPolicy.canInlineResolve(
          _botGroupAskItem(review: reviewIncomplete),
        ),
        isFalse,
      );

      final reviewDisabled = NeedsInputReviewModel(
        revision: 2,
        directEnabled: false,
        options: const [
          NeedsInputReviewOptionModel(
            optionIndex: 0,
            optionId: 'opt0',
            nextTargetName: 'QA',
            nextTaskPreview: '审查',
          ),
        ],
      );
      expect(
        NeedsInputPolicy.canInlineResolve(
          _botGroupAskItem(review: reviewDisabled),
        ),
        isFalse,
      );

      final reviewOk = NeedsInputReviewModel(
        revision: 2,
        directEnabled: true,
        optionId: 'opt0',
        options: const [
          NeedsInputReviewOptionModel(
            optionIndex: 0,
            optionId: 'opt0',
            nextTargetName: 'QA',
            nextTaskPreview: '审查提交',
          ),
        ],
      );
      final askWithReview = _botGroupAskItem(review: reviewOk);
      expect(NeedsInputPolicy.canInlineResolve(askWithReview), isTrue);
      final body = NeedsInputPolicy.buildBotGroupAskReviewBody(askWithReview, 0);
      expect(body?['optionId'], 'opt0');
      expect(body?['reviewRevision'], 2);
      expect(RegExp(r'^[0-9a-f]{32}$').hasMatch(body!['clientRequestId']), isTrue);

      const takeover = NeedsInputItemModel(
        id: 't1',
        domain: 'session',
        kind: 'computer_use_takeover',
        actionMode: 'inline_action',
        title: '人工接管',
      );
      expect(NeedsInputPolicy.canInlineResolve(takeover), isFalse);
      expect(NeedsInputPolicy.isTakeover(takeover), isTrue);
    });
  });

  group('DesktopNeedsInputStore 防重入、单调 revision 与回滚', () {
    test('并发重复提交被 resolvingIds 拦截；失败回滚；过期 revision 丢弃', () async {
      final item = _approvalItem(id: 'ap-1');
      final completer = Completer<bool>();
      var resolveCalls = 0;
      final counts = <int>[];

      final store = DesktopNeedsInputStore(
        fetchSummary: () async => NeedsInputSummaryModel(
          revision: 5,
          totalPendingCount: 1,
          runningSummary: 2,
          byDomain: const NeedsInputCountsModel(session: 1),
          items: [item],
        ),
        resolveNeed: (_, {required index, decision = '', reviewBody}) {
          resolveCalls += 1;
          return completer.future;
        },
        onCountChanged: counts.add,
      );
      addTearDown(store.dispose);

      await store.refresh(force: true);
      expect(store.totalPendingCount, 1);

      // 忽略旧 revision WS 帧
      store.applyRealtimeUpdate(
        const NeedsInputUpdatedEvent(
          timestamp: '',
          revision: 3,
          totalPendingCount: 9,
          runningSummary: 0,
          byDomain: NeedsInputCountsModel(session: 9),
        ),
      );
      expect(store.totalPendingCount, 1);

      // 并发提交仅放行一次
      final first = store.resolve(item, index: 0, decision: 'approved');
      final second = await store.resolve(item, index: 0, decision: 'approved');
      expect(second.ok, isFalse);
      expect(resolveCalls, 1);
      expect(store.hasResolving, isTrue);

      // 模拟服务端失败回滚
      completer.completeError(Exception('boom'));
      final res = await first;
      expect(res.ok, isFalse);
      expect(store.items.length, 1);
      expect(store.totalPendingCount, 1);
      expect(store.hasResolving, isFalse);
    });

    test('HTTP 慢返回旧 revision 不覆盖新 WS 状态', () async {
      final slowHttp = Completer<NeedsInputSummaryModel>();
      final store = DesktopNeedsInputStore(
        fetchSummary: () => slowHttp.future,
      );
      addTearDown(store.dispose);

      final pendingFetch = store.refresh(force: true);
      // HTTP 在途期间 WS 先推来 rev=6, total=4
      store.applyRealtimeUpdate(
        const NeedsInputUpdatedEvent(
          timestamp: '',
          revision: 6,
          totalPendingCount: 4,
          runningSummary: 3,
          byDomain: NeedsInputCountsModel(session: 2, taskbot: 1, botgroup: 1),
        ),
      );
      expect(store.revision, 6);
      expect(store.totalPendingCount, 4);

      // 慢返回的旧 HTTP rev=5, total=3 必须丢弃，严禁倒退计数
      slowHttp.complete(
        NeedsInputSummaryModel(
          revision: 5,
          totalPendingCount: 3,
          runningSummary: 1,
          byDomain: const NeedsInputCountsModel(session: 3),
          items: [_approvalItem(id: 'stale-item')],
        ),
      );
      await pendingFetch;
      expect(store.revision, 6);
      expect(store.totalPendingCount, 4);
      expect(store.runningSummary, 3);
      expect(store.byDomain.session, 2);
      expect(store.byDomain.taskbot, 1);
      expect(store.byDomain.botgroup, 1);
      expect(store.items, isEmpty);
      expect(store.loading, isFalse);
    });

    test('deferRemove 先保留卡片供 350ms 绿勾反馈渲染，completeDeferredRemoval 后再扣减计数', () async {
      final item = _approvalItem(id: 'ap-defer');
      final store = DesktopNeedsInputStore(
        fetchSummary: () async => NeedsInputSummaryModel(
          revision: 1,
          totalPendingCount: 1,
          byDomain: const NeedsInputCountsModel(session: 1),
          items: [item],
        ),
        resolveNeed: (_, {required index, decision = '', reviewBody}) async =>
            true,
      );
      addTearDown(store.dispose);

      await store.refresh(force: true);
      final res = await store.resolve(
        item,
        index: 0,
        decision: 'approved',
        deferRemove: true,
      );
      expect(res.ok, isTrue);
      expect(res.alreadyResolved, isFalse);
      // 尚未调用 completeDeferredRemoval 时条目仍留在列表中渲染绿勾
      expect(store.items.length, 1);
      expect(store.totalPendingCount, 1);

      store.completeDeferredRemoval(item);
      expect(store.items, isEmpty);
      expect(store.totalPendingCount, 0);
    });

    test('alreadyResolved 设置失效提示并扣减计数', () async {
      final item = _approvalItem(id: 'ap-2');
      final store = DesktopNeedsInputStore(
        fetchSummary: () async => NeedsInputSummaryModel(
          revision: 1,
          totalPendingCount: 1,
          byDomain: const NeedsInputCountsModel(session: 1),
          items: [item],
        ),
        resolveNeed: (_, {required index, decision = '', reviewBody}) async =>
            false,
      );
      addTearDown(store.dispose);

      await store.refresh(force: true);
      final res = await store.resolve(item, index: 0, decision: 'approved');
      expect(res.ok, isTrue);
      expect(res.alreadyResolved, isTrue);
      expect(store.staleNotice, isNotNull);
      expect(store.totalPendingCount, 0);
      expect(store.items, isEmpty);
    });
  });

  group('QuotaStatusBarModel Gemini 投影与 5 档裁剪', () {
    test('仅保留 Gemini 分组、优先周额度、不借用备用账号读数', () {
      const agyActiveEmpty = ProviderQuotaSummaryItem(
        providerId: 'agy',
        providerName: 'Antigravity',
        providerType: 'antigravity',
        kind: 'antigravity',
        accountId: 'acc-active',
        isActive: true,
        loggedIn: true,
        antigravity: ProviderQuotaAntigravitySnapshot(
          installed: true,
          loggedIn: true,
          isActive: true,
          groups: [],
        ),
      );
      const agyBackupWithData = ProviderQuotaSummaryItem(
        providerId: 'agy',
        providerName: 'Antigravity',
        providerType: 'antigravity',
        kind: 'antigravity',
        accountId: 'acc-backup',
        isActive: false,
        loggedIn: true,
        antigravity: ProviderQuotaAntigravitySnapshot(
          installed: true,
          loggedIn: true,
          isActive: false,
          groups: [
            ProviderQuotaAntigravityGroup(
              name: 'Claude',
              buckets: [
                ProviderQuotaAntigravityBucket(
                  id: 'c1',
                  name: 'weekly',
                  window: 'weekly',
                  remainingPercent: 5,
                  usedPercent: 95,
                ),
              ],
            ),
            ProviderQuotaAntigravityGroup(
              name: 'Gemini Pro',
              buckets: [
                ProviderQuotaAntigravityBucket(
                  id: 'g5h',
                  name: '5h',
                  window: '5h',
                  remainingPercent: 90,
                  usedPercent: 10,
                ),
                ProviderQuotaAntigravityBucket(
                  id: 'gw',
                  name: 'weekly',
                  window: 'weekly',
                  remainingPercent: 20,
                  usedPercent: 80,
                ),
              ],
            ),
          ],
        ),
      );

      // active 账号无读数时严禁借用 backup 账号的 20% 预警态
      final chipsActiveEmpty = buildQuotaBarChips([
        agyActiveEmpty,
        agyBackupWithData,
      ]);
      expect(chipsActiveEmpty.length, 1);
      expect(chipsActiveEmpty.single.metrics, isEmpty);
      expect(chipsActiveEmpty.single.tone, DesktopTone.neutral);

      // 单账号 Gemini 投影过滤掉 Claude 组，并优先展示 weekly（20%）
      final projected = buildQuotaBarChips([agyBackupWithData]);
      expect(projected.single.metrics.first.remainingPercent, 20);
      expect(projected.single.metrics.first.label, 'weekly');
      expect(projected.single.primaryItem.effectiveHasSnapshot, isFalse);
    });

    test('5 档宽度响应式裁剪按 danger > warning > active > normal 保活', () {
      final chips = buildQuotaBarChips([
        for (final (id, used, active) in const [
          ('normal', 10.0, false),
          ('active', 20.0, true),
          ('warn', 80.0, false),
          ('danger', 95.0, false),
        ])
          ProviderQuotaSummaryItem(
            providerId: id,
            providerName: id,
            providerType: id,
            kind: 'rate-limits',
            isActive: active,
            hasSnapshot: true,
            windows: [
              ProviderQuotaRateLimitWindow(
                id: 'w1',
                period: 'primary',
                usedPercent: used,
              ),
            ],
          ),
      ]);
      expect(chips.map((c) => c.providerId).toList(), [
        'danger',
        'warn',
        'active',
        'normal',
      ]);

      final wide = computeQuotaStatusBarLayout(chips, availableWidth: 800);
      expect(wide.tier, QuotaStatusBarTier.detailed);
      expect(wide.visibleChips.length, 4);

      final mid = computeQuotaStatusBarLayout(chips, availableWidth: 380);
      expect(mid.tier, QuotaStatusBarTier.compact);
      expect(mid.overflowCount, greaterThan(0));

      final narrow = computeQuotaStatusBarLayout(chips, availableWidth: 160);
      expect(narrow.tier.maxVisible, lessThanOrEqualTo(2));

      final tiny = computeQuotaStatusBarLayout(chips, availableWidth: 30);
      expect(tiny.tier, QuotaStatusBarTier.minimal0);
      expect(tiny.visibleChips, isEmpty);
      expect(tiny.overflowCount, 4);
    });
  });

  group('DesktopShellPrefs 序列化兼容与折叠聚合', () {
    test('宽容反序列化默认值与折叠角标优先级', () {
      final broken = DesktopShellPrefs.fromJson({
        'sidebarCollapsedGroups': ['capabilities', 123, ''],
        'quotaStatusBarVisible': 'bad',
        'directoryCollapsedByView': {'sessions': true, 'bots': 'bad'},
      });
      expect(broken.isGroupCollapsed('capabilities'), isTrue);
      expect(broken.quotaStatusBarVisible, isTrue);
      expect(broken.isDirectoryCollapsed('sessions'), isTrue);
      expect(broken.isDirectoryCollapsed('bots'), isFalse);

      final roundTrip = DesktopShellPrefs.fromJson(broken.toJson());
      expect(roundTrip.sidebarCollapsedGroups, {'capabilities'});

      final summary = summarizeCollapsedNavGroup(
        items: const [
          (badgeCount: 0, warningDot: true, tone: DesktopGroupBadgeTone.danger),
          (badgeCount: 3, warningDot: false, tone: DesktopGroupBadgeTone.none),
        ],
      );
      expect(summary.count, 3);
      expect(summary.showDot, isTrue);
      expect(summary.dotTone, DesktopGroupBadgeTone.warning);
    });
  });

  group('Widget 减动效与高危视觉守卫', () {
    testWidgets('NeedsInputDrawer L3 无内联批准钮，allowAlways 显示长按确认，disableAnimations 零挂起', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(1280, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final l3 = _approvalItem(id: 'l3-1', riskLevel: 'L3', allowAlways: true);
      final l1 = _approvalItem(id: 'l1-1', riskLevel: 'L1', allowAlways: true);
      final store = DesktopNeedsInputStore(
        fetchSummary: () async => NeedsInputSummaryModel(
          revision: 1,
          totalPendingCount: 2,
          runningSummary: 1,
          byDomain: const NeedsInputCountsModel(session: 2),
          items: [l3, l1],
        ),
      );
      addTearDown(store.dispose);
      await store.refresh(force: true);

      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.dark),
          home: Builder(
            builder: (context) => MediaQuery(
              data: MediaQuery.of(context).copyWith(disableAnimations: true),
              child: Scaffold(
                body: DesktopNeedsInputDrawer(
                  store: store,
                  onClose: () {},
                  onJumpToItem: (_) {},
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('高危操作确认'), findsOneWidget);
      expect(find.text('前往原上下文核对 ↗'), findsOneWidget);
      expect(find.text('允许一次'), findsNothing);

      // 展开 L1 后出现 allowAlways 长按确认钮
      await tester.tap(find.text('审批测试 l1-1'));
      await tester.pumpAndSettle();
      expect(find.text('允许一次'), findsOneWidget);
      expect(find.byType(DesktopHoldConfirmButton), findsOneWidget);
    });

    testWidgets('DesktopSheetOverlay dismissible=false 阻断 Esc 关闭', (tester) async {
      var closed = 0;
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.light),
          home: Builder(
            builder: (context) => MediaQuery(
              data: MediaQuery.of(context).copyWith(disableAnimations: true),
              child: Scaffold(
                body: DesktopSheetOverlay(
                  dismissible: false,
                  onClose: () => closed += 1,
                  child: const SizedBox(width: 200, child: Text('锁定中')),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await tester.pumpAndSettle();
      expect(closed, 0);
    });

    testWidgets('DesktopTrailDirectory 与 DesktopNavMotionPill 在减弱动效下正常收敛', (
      tester,
    ) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.light),
          home: Builder(
            builder: (context) => MediaQuery(
              data: MediaQuery.of(context).copyWith(disableAnimations: true),
              child: Scaffold(
                body: Row(
                children: [
                  const DesktopTrailDirectory(
                    collapsed: false,
                    header: Text('目录'),
                    child: DesktopNavMotionPill(
                      activeKey: 'a',
                      child: Column(
                        children: [
                          DesktopNavMotionSlot(itemKey: 'a', child: Text('项A')),
                          DesktopNavMotionSlot(itemKey: 'b', child: Text('项B')),
                        ],
                      ),
                    ),
                  ),
                  DesktopTrailDirectoryToggle(
                    collapsed: false,
                    onToggle: () {},
                  ),
                ],
              ),
            ),
          ),
        ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('目录'), findsOneWidget);
      expect(find.text('项A'), findsOneWidget);
    });
  });
}
