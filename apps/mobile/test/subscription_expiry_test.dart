import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_protocol/models/provider_quota_summary.dart';
import 'package:remote_vibecoding_mobile/features/providers/ui/provider_quota_card.dart';
import 'package:remote_vibecoding_mobile/features/providers/ui/subscription_expiry_badge.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';

AuthConfig _cfg() => AuthConfig(
  baseUrl: 'https://example.test',
  username: 'admin',
  token: 'test-token',
);

ProviderQuotaSummaryItem _codexItem(String? until) =>
    ProviderQuotaSummaryItem.fromJson({
      'providerId': 'codex',
      'providerName': 'Codex',
      'providerType': 'codex',
      'kind': 'rate-limits',
      'isActive': true,
      'loggedIn': true,
      'snapshot': {
        'planType': 'pro',
        'email': 'u@example.test',
        'subscriptionActiveUntil': ?until,
        'windows': [],
      },
    });

void main() {
  final now = DateTime(2026, 12, 27, 12, 0);

  test('resolveSubscriptionExpiry 三态与缺失过滤', () {
    expect(resolveSubscriptionExpiry(null, now: now), isNull);
    expect(resolveSubscriptionExpiry('', now: now), isNull);
    expect(resolveSubscriptionExpiry('invalid', now: now), isNull);

    final normal = resolveSubscriptionExpiry(
      DateTime(2027, 1, 20, 12, 0).toIso8601String(),
      now: now,
    );
    expect(normal?.tone, SubscriptionExpiryTone.normal);
    expect(normal?.label, '会员到期 2027-01-20');

    final normalEn = resolveSubscriptionExpiry(
      DateTime(2027, 1, 20, 12, 0).toIso8601String(),
      isEnglish: true,
      now: now,
    );
    expect(normalEn?.label, 'Expires 2027-01-20');

    final soon = resolveSubscriptionExpiry(
      DateTime(2027, 1, 1, 10, 0).toIso8601String(),
      now: now,
    );
    expect(soon?.tone, SubscriptionExpiryTone.expiring);
    expect(soon?.label, '到期 2027-01-01 · 剩 5 天');

    final today = resolveSubscriptionExpiry(
      DateTime(2026, 12, 27, 23, 0).toIso8601String(),
      now: now,
    );
    expect(today?.tone, SubscriptionExpiryTone.expiring);
    expect(today?.label, '今日到期');

    final expired = resolveSubscriptionExpiry(
      DateTime(2026, 12, 20, 9, 0).toIso8601String(),
      now: now,
    );
    expect(expired?.tone, SubscriptionExpiryTone.expired);
    expect(expired?.label, '会员已过期 2026-12-20');
  });

  testWidgets('ProviderQuotaCard 在 320px 暗色下正确渲染临期胶囊且缺失/AGY 不占位', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 700);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final soonIso = DateTime.now()
        .add(const Duration(days: 3))
        .toUtc()
        .toIso8601String();
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: Scaffold(
          body: ListView(
            children: [
              ProviderQuotaCard(
                item: _codexItem(soonIso),
                config: _cfg(),
              ),
              ProviderQuotaCard(
                item: _codexItem(null),
                config: _cfg(),
              ),
              ProviderQuotaCard(
                item: ProviderQuotaSummaryItem.fromJson({
                  'providerId': 'antigravity',
                  'providerName': 'Antigravity',
                  'providerType': 'antigravity',
                  'kind': 'antigravity',
                  'antigravity': {'loggedIn': true, 'tierName': 'Pro'},
                }),
                config: _cfg(),
              ),
            ],
          ),
        ),
      ),
    );
    await tester.pump();
    expect(
      find.byKey(const ValueKey('subscription-expiry-expiring')),
      findsOneWidget,
    );
    expect(tester.takeException(), isNull);
  });
}
