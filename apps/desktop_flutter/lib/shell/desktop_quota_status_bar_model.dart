/// 全局底部额度状态栏纯函数投影模型（1:1 对齐 Console `quota-status-bar-model.ts`）。
///
/// 关键约束：
/// 1. Gemini / Antigravity 仅投影 `group.name` 匹配 `\bgemini\b` 的模型组，并清空 `snapshot` 避免混入非 Gemini 数据；
/// 2. 进度条优先展示 `^(?:周额度|weekly)$` 窗口，缺失时回退首个窗口；
/// 3. 多账号并存时，若存在 `isActive == true` 账号且暂时无读数，严禁借用备用账号的剩余额度或告警态；
/// 4. 宽度自适应 5 档阶梯：detailed(4) → compact(3) → minimal(2) → minimal(1) → minimal(0)。
library;

import 'package:rcodex_protocol/models/provider_quota_summary.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'desktop_quota_helpers.dart';

enum QuotaStatusBarTier {
  detailed(4),
  compact(3),
  minimal2(2),
  minimal1(1),
  minimal0(0);

  const QuotaStatusBarTier(this.maxVisible);
  final int maxVisible;
}

final class QuotaBarMetric {
  const QuotaBarMetric({
    required this.label,
    required this.remainingPercent,
    required this.resetLabel,
    required this.tone,
  });

  final String label;
  final int remainingPercent;
  final String resetLabel;
  final DesktopTone tone;
}

final class QuotaBarChipModel {
  const QuotaBarChipModel({
    required this.providerId,
    required this.providerName,
    required this.providerType,
    required this.primaryItem,
    required this.accountCount,
    required this.isActive,
    required this.stale,
    required this.tone,
    required this.metrics,
    this.error,
  });

  final String providerId;
  final String providerName;
  final String providerType;
  final ProviderQuotaSummaryItem primaryItem;
  final int accountCount;
  final bool isActive;
  final bool stale;
  final DesktopTone tone;
  final List<QuotaBarMetric> metrics;
  final String? error;

  QuotaBarMetric? get primaryMetric => metrics.isNotEmpty ? metrics.first : null;

  int get priorityRank {
    if (tone == DesktopTone.danger) return 4;
    if (tone == DesktopTone.warning) return 3;
    if (isActive) return 2;
    return 1;
  }
}

final class QuotaStatusBarLayout {
  const QuotaStatusBarLayout({
    required this.tier,
    required this.visibleChips,
    required this.overflowCount,
  });

  final QuotaStatusBarTier tier;
  final List<QuotaBarChipModel> visibleChips;
  final int overflowCount;
}

final RegExp _geminiGroupPattern = RegExp(r'\bgemini\b', caseSensitive: false);
final RegExp _weeklyWindowPattern = RegExp(
  r'^(?:周额度|weekly)$',
  caseSensitive: false,
);

/// 判断是否应为 Gemini / Antigravity 严格投影：过滤非 Gemini 分组并清空 `snapshot`。
ProviderQuotaSummaryItem projectQuotaItemForStatusBar(
  ProviderQuotaSummaryItem item,
) {
  if (item.kind != 'antigravity' || item.antigravity == null) {
    return item;
  }
  final agy = item.antigravity!;
  final geminiGroups = agy.groups
      .where((g) => _geminiGroupPattern.hasMatch(g.name))
      .toList(growable: false);
  return ProviderQuotaSummaryItem(
    retryAfterMs: item.retryAfterMs,
    providerId: item.providerId,
    providerName: item.providerName,
    providerType: item.providerType,
    kind: item.kind,
    accountId: item.accountId,
    accountLabel: item.accountLabel,
    isActive: item.isActive,
    loggedIn: item.loggedIn,
    checkedAt: item.checkedAt,
    stale: item.stale,
    refreshing: item.refreshing,
    hasSnapshot: false,
    resetCreditsAvailable: item.resetCreditsAvailable,
    windows: const [],
    balance: null,
    antigravity: ProviderQuotaAntigravitySnapshot(
      installed: agy.installed,
      version: agy.version,
      tierName: agy.tierName,
      accountId: agy.accountId,
      accountLabel: agy.accountLabel,
      isActive: agy.isActive,
      loggedIn: agy.loggedIn,
      checkedAt: agy.checkedAt,
      stale: agy.stale,
      refreshing: agy.refreshing,
      groups: geminiGroups,
      note: agy.note,
    ),
    cooldown: item.cooldown,
    cooldowns: item.cooldowns,
    error: item.error,
  );
}

List<QuotaBarMetric> _extractMetrics(
  ProviderQuotaSummaryItem item, {
  DateTime? now,
}) {
  if (item.kind == 'antigravity' && item.antigravity != null) {
    final buckets = <ProviderQuotaAntigravityBucket>[];
    for (final group in item.antigravity!.groups) {
      buckets.addAll(group.buckets);
    }
    if (buckets.isEmpty) return const [];
    final weekly = buckets.where((b) => _weeklyWindowPattern.hasMatch(b.window.trim()) || _weeklyWindowPattern.hasMatch(b.name.trim()));
    final ordered = weekly.isNotEmpty
        ? [
            weekly.first,
            ...buckets.where((b) => !identical(b, weekly.first)),
          ]
        : buckets;
    return [
      for (final b in ordered.take(2))
        QuotaBarMetric(
          label: b.window.isNotEmpty ? b.window : b.name,
          remainingPercent: clampQuotaPercent(b.remainingPercent),
          resetLabel: formatQuotaResetTime(b.resetTime, now: now),
          tone: getRemainingQuotaTone(clampQuotaPercent(b.remainingPercent)),
        ),
    ];
  }
  if (item.kind == 'rate-limits' && item.windows.isNotEmpty) {
    return [
      for (final w in item.windows.take(2))
        QuotaBarMetric(
          label: w.name?.isNotEmpty == true ? w.name! : w.period,
          remainingPercent: 100 - clampQuotaPercent(w.usedPercent),
          resetLabel: formatQuotaResetTime(w.resetsAt, now: now),
          tone: getRemainingQuotaTone(100 - clampQuotaPercent(w.usedPercent)),
        ),
    ];
  }
  if (item.kind == 'balance' && item.balance != null) {
    final bal = item.balance!;
    if (bal.limit != null && bal.limit! > 0 && bal.remaining != null) {
      final remPct = clampQuotaPercent(bal.remaining! / bal.limit! * 100);
      return [
        QuotaBarMetric(
          label: formatQuotaMoney(bal.remaining, unit: bal.unit, symbol: bal.unitSymbol),
          remainingPercent: remPct,
          resetLabel: '',
          tone: getRemainingQuotaTone(remPct),
        ),
      ];
    }
  }
  return const [];
}

bool _hasReadableMetrics(ProviderQuotaSummaryItem item) =>
    _extractMetrics(item).isNotEmpty;

DesktopTone _worstTone(List<QuotaBarMetric> metrics, {String? error}) {
  if (error != null && error.trim().isNotEmpty && metrics.isEmpty) {
    return DesktopTone.warning;
  }
  var tone = DesktopTone.neutral;
  for (final m in metrics) {
    if (m.tone == DesktopTone.danger) return DesktopTone.danger;
    if (m.tone == DesktopTone.warning) tone = DesktopTone.warning;
  }
  return tone == DesktopTone.neutral && metrics.isNotEmpty
      ? DesktopTone.success
      : tone;
}

/// 将原始额度条目按 `providerId` 聚合投影，并按 `danger > warning > active > normal` 排序。
List<QuotaBarChipModel> buildQuotaBarChips(
  List<ProviderQuotaSummaryItem>? rawItems, {
  DateTime? now,
}) {
  final visible = buildVisibleQuotaItems(rawItems);
  if (visible.isEmpty) return const [];

  final grouped = <String, List<ProviderQuotaSummaryItem>>{};
  for (final raw in visible) {
    final projected = projectQuotaItemForStatusBar(raw);
    grouped.putIfAbsent(projected.providerId, () => []).add(projected);
  }

  final chips = <QuotaBarChipModel>[];
  for (final entry in grouped.entries) {
    final accounts = entry.value;
    final activeAccounts = accounts
        .where((a) => (a.isActive ?? a.antigravity?.isActive) == true)
        .toList(growable: false);

    // 核心防串号红线：存在 isActive 账号时绝不向备用账号借读数或告警态。
    final chosen = activeAccounts.isNotEmpty
        ? activeAccounts.first
        : accounts.firstWhere(
            _hasReadableMetrics,
            orElse: () => accounts.first,
          );
    final metrics = _extractMetrics(chosen, now: now);
    final cache = getQuotaCacheState(chosen);
    final tone = metrics.isEmpty
        ? DesktopTone.neutral
        : _worstTone(metrics, error: chosen.error);

    chips.add(
      QuotaBarChipModel(
        providerId: chosen.providerId,
        providerName: chosen.providerName,
        providerType: chosen.providerType,
        primaryItem: chosen,
        accountCount: accounts.length,
        isActive: (chosen.isActive ?? chosen.antigravity?.isActive) == true,
        stale: cache.stale,
        tone: tone,
        metrics: metrics,
        error: chosen.error,
      ),
    );
  }

  chips.sort((a, b) {
    final rankDiff = b.priorityRank.compareTo(a.priorityRank);
    if (rankDiff != 0) return rankDiff;
    return a.providerName.compareTo(b.providerName);
  });
  return List.unmodifiable(chips);
}

/// 根据可用宽度与估计芯片宽度自动计算 5 档响应式布局，避免水平溢出或裁切。
QuotaStatusBarLayout computeQuotaStatusBarLayout(
  List<QuotaBarChipModel> chips, {
  required double availableWidth,
}) {
  if (chips.isEmpty) {
    return const QuotaStatusBarLayout(
      tier: QuotaStatusBarTier.minimal0,
      visibleChips: [],
      overflowCount: 0,
    );
  }

  const refreshBtnWidth = 28.0;
  const overflowPillWidth = 34.0;
  const gap = 6.0;
  final budget = (availableWidth - refreshBtnWidth).clamp(0.0, double.infinity);

  double estimateChipWidth(QuotaBarChipModel chip, QuotaStatusBarTier tier) {
    final multiBadge = chip.accountCount > 1 ? 18.0 : 0.0;
    return switch (tier) {
      QuotaStatusBarTier.detailed =>
        chip.metrics.length >= 2 ? 156.0 + multiBadge : 112.0 + multiBadge,
      QuotaStatusBarTier.compact => 96.0 + multiBadge,
      QuotaStatusBarTier.minimal2 || QuotaStatusBarTier.minimal1 => 56.0,
      QuotaStatusBarTier.minimal0 => 0.0,
    };
  }

  for (final tier in const [
    QuotaStatusBarTier.detailed,
    QuotaStatusBarTier.compact,
    QuotaStatusBarTier.minimal2,
    QuotaStatusBarTier.minimal1,
  ]) {
    if (tier == QuotaStatusBarTier.detailed && availableWidth < 520) continue;
    if (tier == QuotaStatusBarTier.compact && availableWidth < 260) continue;

    final maxCount = tier.maxVisible;
    final candidateCount =
        chips.length < maxCount ? chips.length : maxCount;
    final overflow = chips.length - candidateCount;
    var needed = overflow > 0 ? overflowPillWidth + gap : 0.0;
    for (var i = 0; i < candidateCount; i++) {
      if (i > 0) needed += gap;
      needed += estimateChipWidth(chips[i], tier);
    }
    if (needed <= budget) {
      return QuotaStatusBarLayout(
        tier: tier,
        visibleChips: chips.take(candidateCount).toList(growable: false),
        overflowCount: overflow,
      );
    }
  }

  return QuotaStatusBarLayout(
    tier: QuotaStatusBarTier.minimal0,
    visibleChips: const [],
    overflowCount: chips.length,
  );
}
