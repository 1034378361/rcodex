import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/shell/desktop_quota_helpers.dart';
import 'package:rcodex_desktop/shell/desktop_shell_popovers.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/diagnostics_info.dart';
import 'package:rcodex_protocol/models/provider_quota_summary.dart';
import 'package:rcodex_protocol/models/provider_usage.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

const _endpoint = AuthConfig(
  baseUrl: 'http://127.0.0.1:45678',
  username: 'abner',
  token: 'test-token',
);

final class _FakeQuotaGatewayApi extends GatewayApi {
  _FakeQuotaGatewayApi(this.responses);

  final List<ProviderQuotaSummaryModel> responses;
  final List<bool> refreshCalls = [];

  @override
  Future<DiagnosticsInfoModel> fetchDiagnostics(AuthConfig config) async {
    return DiagnosticsInfoModel.fromJson({
      'gatewayName': 'rcodex-test',
      'gatewayVersion': '2.0.12',
      'sessionCount': 3,
      'runningCount': 1,
      'pendingApprovalCount': 0,
      'agentProviders': {'items': const <Map<String, dynamic>>[]},
      'serverHealth': {
        'cpu': {'usagePercent': 18},
        'memory': {'usedPercent': 42},
        'disks': const <Map<String, dynamic>>[],
      },
    });
  }

  @override
  Future<ProviderQuotaSummaryModel> fetchProviderQuotaSummary(
    AuthConfig config, {
    bool refresh = false,
    QuotaQuery? query,
  }) async {
    refreshCalls.add(refresh);
    final idx = refreshCalls.length - 1;
    return idx < responses.length ? responses[idx] : responses.last;
  }
}

void main() {
  group('desktop_quota_helpers 1:1 契约工具', () {
    test(
      'buildVisibleQuotaItems 过滤 unsupported/未登录/无限额度并按 providerId:accountId 去重',
      () {
        final items = [
          const ProviderQuotaSummaryItem(
            providerId: 'p-unsupported',
            providerName: 'Unsupported',
            providerType: 'custom',
            kind: 'unsupported',
          ),
          const ProviderQuotaSummaryItem(
            providerId: 'p-logged-out',
            providerName: 'LoggedOut',
            providerType: 'codex',
            kind: 'rate-limits',
            loggedIn: false,
            hasSnapshot: true,
          ),
          const ProviderQuotaSummaryItem(
            providerId: 'p-unlimited',
            providerName: 'Unlimited',
            providerType: 'openai-compatible',
            kind: 'balance',
            balance: ProviderQuotaBalanceSnapshot(unlimited: true),
          ),
          const ProviderQuotaSummaryItem(
            providerId: 'p-agy-uninstalled',
            providerName: 'Agy',
            providerType: 'antigravity',
            kind: 'antigravity',
            antigravity: ProviderQuotaAntigravitySnapshot(installed: false),
          ),
          const ProviderQuotaSummaryItem(
            providerId: 'p-agy-empty',
            providerName: 'Agy',
            providerType: 'antigravity',
            kind: 'antigravity',
            antigravity: ProviderQuotaAntigravitySnapshot(installed: true),
          ),
          const ProviderQuotaSummaryItem(
            providerId: 'codex',
            providerName: 'Codex',
            providerType: 'codex',
            kind: 'rate-limits',
            accountId: 'slot-a',
            hasSnapshot: true,
          ),
          const ProviderQuotaSummaryItem(
            providerId: 'codex',
            providerName: 'Codex Duplicate',
            providerType: 'codex',
            kind: 'rate-limits',
            accountId: 'slot-a',
            hasSnapshot: true,
          ),
          const ProviderQuotaSummaryItem(
            providerId: 'codex',
            providerName: 'Codex Slot B',
            providerType: 'codex',
            kind: 'rate-limits',
            accountId: 'slot-b',
            hasSnapshot: true,
          ),
        ];

        final visible = buildVisibleQuotaItems(items);
        expect(visible.map(getQuotaItemKey).toList(), [
          'codex:slot-a',
          'codex:slot-b',
        ]);
        expect(visible.first.providerName, 'Codex');
      },
    );

    test('金额、倒计时、缓存新鲜度、电量语义色与多账号标签格式化正确', () {
      expect(formatQuotaMoney(12.345), r'$12.35');
      expect(formatQuotaMoney(50, unit: ProviderUsageUnit.cny), '¥50.00');
      expect(
        formatQuotaMoney(12345.4, unit: ProviderUsageUnit.tokens),
        '12,345 tokens',
      );
      expect(
        formatQuotaMoney(8.5, unit: ProviderUsageUnit.custom, symbol: '€'),
        '€8.50',
      );
      expect(formatQuotaMoney(null), '--');

      final now = DateTime.utc(2026, 12, 14, 10, 0, 0);
      expect(
        formatQuotaResetTime(now.add(const Duration(minutes: 25)), now: now),
        '25m',
      );
      expect(
        formatQuotaResetTime(
          now.add(const Duration(hours: 2, minutes: 15)),
          now: now,
        ),
        '2h 15m',
      );
      expect(
        formatQuotaResetTime(
          now.add(const Duration(days: 1, hours: 3)),
          now: now,
        ),
        '1d 3h',
      );
      expect(
        formatQuotaResetTime(
          DateTime.fromMillisecondsSinceEpoch(1000),
          now: now,
        ),
        '',
      );

      expect(formatQuotaCheckedAgo('2026-12-14T09:59:45Z', now: now), '刚刚');
      expect(formatQuotaCheckedAgo('2026-12-14T09:45:00Z', now: now), '15分钟前');
      expect(formatQuotaCheckedAgo('2026-12-14T07:00:00Z', now: now), '3小时前');
      expect(formatQuotaCheckedAgo('2026-12-12T10:00:00Z', now: now), '2天前');

      expect(getRemainingQuotaTone(80), DesktopTone.success);
      expect(getRemainingQuotaTone(25), DesktopTone.warning);
      expect(getRemainingQuotaTone(10), DesktopTone.danger);

      const codexItem = ProviderQuotaSummaryItem(
        providerId: 'codex',
        providerName: 'Codex',
        providerType: 'codex',
        kind: 'rate-limits',
        accountId: 'a1',
        accountLabel: '工作号',
        email: 'work@example.com',
        isActive: true,
        hasSnapshot: true,
      );
      final account = resolveQuotaAccountDisplay(codexItem, codexCount: 2);
      expect(account.itemKey, 'codex:a1');
      expect(account.accountLabel, '工作号 · work@example.com');
      expect(account.isActive, isTrue);
    });
  });

  group('HealthQuotaPopover 模型额度 Tab', () {
    ProviderQuotaSummaryModel summary(bool refreshing) =>
        ProviderQuotaSummaryModel(
          fetchedAt: '2026-12-15T11:00:00Z',
          items: [
            ProviderQuotaSummaryItem(
              providerId: 'agy',
              providerName: 'Antigravity CLI',
              providerType: 'antigravity',
              kind: 'antigravity',
              antigravity: ProviderQuotaAntigravitySnapshot(
                installed: true,
                loggedIn: true,
                refreshing: refreshing,
                tierName: 'Google AI Ultra',
              ),
            ),
          ],
        );

    Future<void> openQuota(
      WidgetTester tester,
      _FakeQuotaGatewayApi api,
    ) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.dark),
          home: Scaffold(
            body: SizedBox(
              width: 336,
              child: HealthQuotaPopover(
                data: DesktopData(_endpoint, api: api),
                connected: true,
                onClose: () {},
                onOpenUsage: () {},
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      await tester.tap(find.text('模型额度'));
      await tester.pump();
      await tester.pump();
    }

    testWidgets('Antigravity 首次补拉仍在刷新，随后自动恢复并停止请求', (tester) async {
      final api = _FakeQuotaGatewayApi([
        summary(true),
        summary(true),
        summary(false),
      ]);
      await openQuota(tester, api);
      await tester.pump(const Duration(milliseconds: 1800));
      expect(find.text('刷新中'), findsOneWidget);
      await tester.pump(const Duration(milliseconds: 3600));
      expect(find.text('刷新中'), findsNothing);
      expect(find.text('待刷新'), findsNothing);
      await tester.pump(const Duration(minutes: 1));
      expect(api.refreshCalls, [false, false, false]);
    });

    testWidgets('持续刷新达到上限后保留快照，手动刷新仍可恢复', (tester) async {
      final api = _FakeQuotaGatewayApi([
        ...List.filled(4, summary(true)),
        summary(false),
      ]);
      await openQuota(tester, api);
      for (final delay in [1800, 3600, 7200]) {
        await tester.pump(Duration(milliseconds: delay));
      }
      await tester.pump(const Duration(minutes: 1));
      expect(api.refreshCalls, [false, false, false, false]);
      expect(find.text('Google AI Ultra'), findsOneWidget);
      expect(find.text('刷新中'), findsNothing);
      expect(find.text('待刷新'), findsOneWidget);
      await tester.tap(find.byTooltip('刷新额度'));
      await tester.pumpAndSettle();
      expect(api.refreshCalls.last, isTrue);
      expect(find.text('待刷新'), findsNothing);
    });

    testWidgets('手动刷新取消已排队的额度补拉', (tester) async {
      final api = _FakeQuotaGatewayApi([summary(true), summary(false)]);
      await openQuota(tester, api);
      await tester.tap(find.byTooltip('刷新额度'));
      await tester.pumpAndSettle();
      await tester.pump(const Duration(minutes: 1));
      expect(api.refreshCalls, [false, true]);
      expect(find.text('刷新中'), findsNothing);
    });

    testWidgets('切换至模型额度拉取真实摘要、过滤无效项并支持强刷与单次 1.8s 补拉', (tester) async {
      final api = _FakeQuotaGatewayApi([
        ProviderQuotaSummaryModel(
          fetchedAt: '2026-12-14T01:00:00Z',
          items: [
            const ProviderQuotaSummaryItem(
              providerId: 'ignored-unsupported',
              providerName: 'Unsupported',
              providerType: 'custom',
              kind: 'unsupported',
            ),
            const ProviderQuotaSummaryItem(
              providerId: 'ds-1',
              providerName: 'DeepSeek',
              providerType: 'deepseek',
              kind: 'balance',
              refreshing: true,
              balance: ProviderQuotaBalanceSnapshot(
                unit: ProviderUsageUnit.cny,
                limit: 100,
                remaining: 42.5,
              ),
            ),
            ProviderQuotaSummaryItem(
              providerId: 'codex-1',
              providerName: 'Codex 官方',
              providerType: 'codex',
              kind: 'rate-limits',
              accountId: 'acct-main',
              accountLabel: '主账号',
              email: 'abner@example.com',
              planType: 'Pro',
              isActive: true,
              hasSnapshot: true,
              windows: [
                ProviderQuotaRateLimitWindow(
                  id: 'w1',
                  period: 'primary',
                  usedPercent: 35,
                  windowDurationMins: 300,
                  resetsAt: DateTime.now().add(const Duration(hours: 2)),
                ),
              ],
            ),
            const ProviderQuotaSummaryItem(
              providerId: 'agy-1',
              providerName: 'Antigravity',
              providerType: 'antigravity',
              kind: 'antigravity',
              antigravity: ProviderQuotaAntigravitySnapshot(
                installed: true,
                loggedIn: true,
                tierName: 'Ultra',
                groups: [
                  ProviderQuotaAntigravityGroup(
                    name: 'Gemini',
                    buckets: [
                      ProviderQuotaAntigravityBucket(
                        id: 'b1',
                        name: 'Pro',
                        window: 'weekly',
                        remainingPercent: 80,
                        usedPercent: 20,
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
        const ProviderQuotaSummaryModel(
          fetchedAt: '2026-12-14T01:00:02Z',
          items: [
            ProviderQuotaSummaryItem(
              providerId: 'ds-1',
              providerName: 'DeepSeek',
              providerType: 'deepseek',
              kind: 'balance',
              stale: false,
              refreshing: false,
              balance: ProviderQuotaBalanceSnapshot(
                unit: ProviderUsageUnit.cny,
                limit: 100,
                remaining: 42.5,
              ),
            ),
          ],
        ),
      ]);

      final data = DesktopData(_endpoint, api: api);
      var closed = false;
      var openedUsage = false;

      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.light),
          home: Scaffold(
            body: SizedBox(
              width: 336,
              child: HealthQuotaPopover(
                data: data,
                connected: true,
                onClose: () => closed = true,
                onOpenUsage: () => openedUsage = true,
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      await tester.pump();
      expect(find.text('CPU 负载'), findsOneWidget);
      expect(find.text('v2.0.12'), findsOneWidget);
      expect(api.refreshCalls, isEmpty);

      // 切换到「模型额度」触发首次 fetch(refresh: false)
      await tester.tap(find.text('模型额度'));
      await tester.pump();
      await tester.pump();

      expect(api.refreshCalls, [false]);
      expect(find.text('Unsupported'), findsNothing);
      expect(find.text('DeepSeek'), findsOneWidget);
      expect(find.text('剩余 ¥42.50 / ¥100.00'), findsOneWidget);
      expect(find.text('刷新中'), findsOneWidget);

      expect(find.text('Codex 官方'), findsOneWidget);
      expect(find.text('Pro'), findsOneWidget);
      expect(find.text('主账号 · abner@example.com'), findsOneWidget);
      expect(find.text('当前生效'), findsOneWidget);
      expect(find.text('5h · 剩余 65%'), findsOneWidget);

      expect(find.text('Antigravity'), findsOneWidget);
      expect(find.text('Ultra'), findsOneWidget);
      expect(find.text('周额度 · 剩余 80%'), findsOneWidget);

      // 等待 1800ms 触发一次收口补拉，并确认不会常驻轮询
      await tester.pump(const Duration(milliseconds: 1850));
      expect(api.refreshCalls, [false, false]);
      expect(find.text('刷新中'), findsNothing);
      await tester.pump(const Duration(seconds: 5));
      expect(api.refreshCalls, [false, false]);

      // 点击顶部刷新按钮强制刷新 refresh=true
      await tester.tap(find.byTooltip('刷新额度'));
      await tester.pump();
      await tester.pump();
      expect(api.refreshCalls, [false, false, true]);

      // 点击「查看完整用量看板」触发收口回调
      await tester.tap(find.text('查看完整用量看板'));
      await tester.pump();
      expect(closed, isTrue);
      expect(openedUsage, isTrue);
    });

    testWidgets('仅存在被过滤项时展示精确隐藏说明，空列表展示无可用模型源说明', (tester) async {
      final api = _FakeQuotaGatewayApi([
        const ProviderQuotaSummaryModel(
          fetchedAt: '2026-12-14T01:00:00Z',
          items: [
            ProviderQuotaSummaryItem(
              providerId: 'u1',
              providerName: 'Unlimited',
              providerType: 'openai',
              kind: 'balance',
              balance: ProviderQuotaBalanceSnapshot(unlimited: true),
            ),
          ],
        ),
        const ProviderQuotaSummaryModel(
          fetchedAt: '2026-12-14T01:00:01Z',
          items: [],
        ),
      ]);
      final data = DesktopData(_endpoint, api: api);

      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.dark),
          home: Scaffold(
            body: SizedBox(
              width: 336,
              child: HealthQuotaPopover(
                data: data,
                connected: true,
                onClose: () {},
                onOpenUsage: () {},
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      await tester.tap(find.text('模型额度'));
      await tester.pump();
      await tester.pump();
      expect(find.text('当前没有可展示的有效额度账户（未登录或无限额度账户已自动隐藏）'), findsOneWidget);

      await tester.tap(find.byTooltip('刷新额度'));
      await tester.pump();
      await tester.pump();
      expect(find.text('当前没有可查询额度的已启用模型源'), findsOneWidget);
    });
  });
}
