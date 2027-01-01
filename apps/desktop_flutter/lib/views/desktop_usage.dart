/// 个人统计、排行榜和成就共用的用量看板。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../gateway/desktop_data.dart';
import 'desktop_view_parts.dart';
import 'usage/leaderboard_panel.dart';
import 'usage/usage_badges.dart';
import 'usage/usage_analytics_models.dart';
import 'usage/usage_charts.dart';
import 'usage/usage_dimensions_tabs.dart';
import 'usage/usage_tables.dart';

enum _UsageTab { personal, ranking, badges }

final class DesktopUsage extends StatefulWidget {
  const DesktopUsage({super.key, required this.data});

  final DesktopData? data;

  @override
  State<DesktopUsage> createState() => _DesktopUsageState();
}

final class _DesktopUsageState extends State<DesktopUsage>
    with WidgetsBindingObserver {
  UsageAnalyticsController? _controller;
  _UsageTab _tab = _UsageTab.personal;
  UsagePeriod _period = UsagePeriod.sevenDays;
  UsageAnalyticsModel? _analytics;
  int _request = 0;
  bool _loading = false;
  bool _refreshingPricing = false;
  String _error = '';
  bool _showRawSeries = true;
  bool _showEffectiveSeries = true;
  // 鼠标移动只刷新读数，避免重建全年热力图和排行表。
  final _hoveredTrend = ValueNotifier<UsageTrendPoint?>(null);
  final _hoveredDay = ValueNotifier<UsageDailyActivityPoint?>(null);
  bool _active = true;

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final active = state == AppLifecycleState.resumed;
    if (active != _active) setState(() => _active = active);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _hoveredTrend.dispose();
    _hoveredDay.dispose();
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _active =
        WidgetsBinding.instance.lifecycleState == null ||
        WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed;
    _initController();
  }

  @override
  void didUpdateWidget(covariant DesktopUsage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      _initController();
    }
  }

  void _initController() {
    _refreshingPricing = false;
    _hoveredTrend.value = null;
    _hoveredDay.value = null;
    final data = widget.data;
    if (data == null) {
      _controller = null;
      _analytics = null;
      _error = '';
      _loading = false;
      return;
    }
    _analytics = null;
    _controller = UsageAnalyticsController(data);
    unawaited(_loadAnalytics(_period, force: false));
  }

  Future<void> _loadAnalytics(
    UsagePeriod targetPeriod, {
    required bool force,
  }) async {
    final controller = _controller;
    if (controller == null) return;
    _hoveredDay.value = null;
    _hoveredTrend.value = null;
    final request = ++_request;
    final cached = controller.peekCached(targetPeriod);
    setState(() {
      _analytics = cached;
      _loading = cached == null || force;
      _error = '';
    });
    final res = await controller.load(targetPeriod, force: force);
    if (!mounted ||
        controller != _controller ||
        request != _request ||
        !res.fromCurrentEpoch) {
      return;
    }
    setState(() {
      if (res.data != null) _analytics = res.data;
      _error = res.error ?? '';
      _loading = false;
    });
  }

  void _selectPeriod(UsagePeriod next) {
    if (_period == next) return;
    setState(() {
      _period = next;
    });
    unawaited(_loadAnalytics(next, force: false));
  }

  Future<void> _refreshPricing() async {
    final controller = _controller;
    if (controller == null || _refreshingPricing) return;
    setState(() => _refreshingPricing = true);
    try {
      final modelCount = await controller.refreshPricing();
      if (!mounted || controller != _controller) return;
      desktopToast(context, '已同步 models.dev 最新价格表（$modelCount 个模型）');
      await _loadAnalytics(_period, force: true);
    } catch (err) {
      if (mounted && controller == _controller) {
        desktopToast(context, '同步价格失败：$err');
      }
    } finally {
      if (mounted && controller == _controller) {
        setState(() => _refreshingPricing = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final data = widget.data;
    if (data == null) {
      return const DesktopEmpty(
        '尚未连接到工作区',
        detail: '连接就绪后即可查看 Token 用量趋势、缓存命中率与估算费用。',
      );
    }

    final analytics = _analytics;

    return TickerMode(
      enabled: _active && !MediaQuery.disableAnimationsOf(context),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          DecoratedBox(
            decoration: BoxDecoration(
              color: tokens.dark ? tokens.surfaceL1 : tokens.surfaceL1Rail,
              border: Border(bottom: BorderSide(color: tokens.drawerHairline)),
            ),
            child: Center(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 4),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 1184),
                  child: _buildStickyHeader(analytics),
                ),
              ),
            ),
          ),
          Expanded(
            child: DesktopScrollEdgeFade(
              key: ValueKey(_tab),
              child: SingleChildScrollView(
                padding: const EdgeInsets.all(20),
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 1152),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (_tab == _UsageTab.ranking)
                          LeaderboardPanel(data: data)
                        else if (_tab == _UsageTab.badges)
                          UsageBadges(key: ObjectKey(data), data: data)
                        else ...[
                          if (_error.isNotEmpty) ...[
                            Container(
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: tokens.semantic(DesktopTone.danger).soft,
                                borderRadius: BorderRadius.circular(
                                  DesktopRadius.md,
                                ),
                              ),
                              child: Row(
                                children: [
                                  DesktopIcon(
                                    DesktopGlyph.alertTriangle,
                                    size: 16,
                                    color: tokens
                                        .semantic(DesktopTone.danger)
                                        .foreground,
                                  ),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: Text(
                                      '读取用量统计失败：$_error',
                                      style: DesktopType.caption.copyWith(
                                        color: tokens
                                            .semantic(DesktopTone.danger)
                                            .foreground,
                                      ),
                                    ),
                                  ),
                                  DesktopButton(
                                    kind: DesktopButtonKind.ghost,
                                    height: 26,
                                    onPressed: () =>
                                        _loadAnalytics(_period, force: true),
                                    child: const Text('重试'),
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(height: 16),
                          ],
                          if (analytics == null && _loading)
                            _buildSkeleton()
                          else if (analytics != null) ...[
                            UsageKpiGrid(analytics: analytics),
                            const SizedBox(height: 16),
                            _buildLayer2Grid(tokens, analytics),
                            const SizedBox(height: 16),
                            _buildHeatmapCard(tokens, analytics),
                            const SizedBox(height: 16),
                            // 排行组件内部按 700px 展示占比。扣除两侧各 16px
                            // 卡片内边距后，窄表须保持在该阈值以内。
                            LayoutBuilder(
                              builder: (context, box) => Center(
                                child: ConstrainedBox(
                                  constraints: BoxConstraints(
                                    maxWidth: box.maxWidth - 32 < 768
                                        ? 728
                                        : box.maxWidth,
                                  ),
                                  child: UsageRankingsCard(
                                    analytics: analytics,
                                  ),
                                ),
                              ),
                            ),
                            const SizedBox(height: 16),
                            UsageDimensionsTabs(analytics: analytics),
                          ],
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildStickyHeader(UsageAnalyticsModel? analytics) {
    final generatedClock = formatUsageClock(analytics?.generatedAt);
    return LayoutBuilder(
      builder: (context, c) {
        final compact = c.maxWidth < 960;
        final periods = DesktopSegmentedControl<UsagePeriod>(
          height: 30,
          value: _period,
          onChanged: _selectPeriod,
          options: [
            for (final p in UsagePeriod.values)
              (value: p, label: p.label, icon: null),
          ],
        );
        return Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            DesktopPageHeader(
              title: Row(
                children: [
                  if (c.maxWidth >= 520) ...[
                    Text(
                      '用量看板',
                      style: DesktopType.title.copyWith(
                        fontSize: 16,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(width: 12),
                  ],
                  DesktopSegmentedControl<_UsageTab>(
                    height: 30,
                    value: _tab,
                    onChanged: (v) => setState(() => _tab = v),
                    options: const [
                      (value: _UsageTab.personal, label: '个人统计', icon: null),
                      (value: _UsageTab.ranking, label: '排行榜', icon: null),
                      (value: _UsageTab.badges, label: '成就', icon: null),
                    ],
                  ),
                ],
              ),
              actions: [
                if (_tab == _UsageTab.personal) ...[
                  if (!compact) periods,
                  DesktopButton(
                    kind: DesktopButtonKind.secondary,
                    height: 28,
                    tooltip: '同步价格',
                    onPressed: _loading || _refreshingPricing
                        ? null
                        : _refreshPricing,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (_refreshingPricing)
                          const DesktopSpinner(size: 13)
                        else
                          const DesktopIcon(DesktopGlyph.coins, size: 13),
                        if (!compact) const SizedBox(width: 6),
                        if (!compact)
                          Text(_refreshingPricing ? '同步中…' : '同步价格'),
                      ],
                    ),
                  ),
                  DesktopButton.icon(
                    tooltip: generatedClock.isEmpty
                        ? '刷新'
                        : '刷新（更新于 $generatedClock）',
                    onPressed: _loading
                        ? null
                        : () => _loadAnalytics(_period, force: true),
                    child: _loading
                        ? const DesktopSpinner(size: 13)
                        : const DesktopIcon(DesktopGlyph.refresh, size: 14),
                  ),
                ],
              ],
            ),
            if (compact && _tab == _UsageTab.personal)
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 8,
                ),
                child: periods,
              ),
          ],
        );
      },
    );
  }

  /// 第 2 层 2/3 + 1/3 大屏栅格：左（趋势图 + 并排环形/周分布），右（构成与分布）。
  Widget _buildLayer2Grid(
    RcodexDesktopTokens tokens,
    UsageAnalyticsModel analytics,
  ) {
    final trendCard = DesktopCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: 10,
            runSpacing: 8,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('用量趋势', style: DesktopType.title.copyWith(fontSize: 14)),
                  const SizedBox(height: 2),
                  ValueListenableBuilder(
                    valueListenable: _hoveredTrend,
                    builder: (context, hovered, _) => Text(
                      hovered != null
                          ? '${hovered.label} · 原始 ${formatExactTokens(hovered.rawTokens)} · 有效 ${formatExactTokens(hovered.effectiveTokens)}'
                          : '悬停图表节点可查看单时段原始与有效 Token 明细',
                      style: DesktopType.caption.copyWith(
                        color: hovered != null
                            ? tokens.textPrimary
                            : tokens.textMuted,
                      ),
                    ),
                  ),
                ],
              ),
              Wrap(
                spacing: 6,
                children: [
                  _SeriesTogglePill(
                    label: '原始 Token',
                    color: tokens.chart1,
                    active: _showRawSeries,
                    onTap: () => setState(() {
                      if (_showRawSeries && !_showEffectiveSeries) return;
                      _showRawSeries = !_showRawSeries;
                    }),
                  ),
                  _SeriesTogglePill(
                    label: '有效 Token',
                    color: tokens.chart2,
                    active: _showEffectiveSeries,
                    onTap: () => setState(() {
                      if (_showEffectiveSeries && !_showRawSeries) return;
                      _showEffectiveSeries = !_showEffectiveSeries;
                    }),
                  ),
                ],
              ),
            ],
          ),
          const SizedBox(height: 12),
          UsageTrendChart(
            key: ObjectKey(analytics),
            points: analytics.trend,
            showRaw: _showRawSeries,
            showEffective: _showEffectiveSeries,
            onHoverPoint: (pt) => _hoveredTrend.value = pt,
          ),
        ],
      ),
    );

    final donutCard = DesktopCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('模型消耗占比', style: DesktopType.title.copyWith(fontSize: 14)),
          const SizedBox(height: 2),
          Text(
            '按本周期原始 Token 占比',
            style: DesktopType.caption.copyWith(color: tokens.textMuted),
          ),
          const SizedBox(height: 12),
          UsageModelDonutChart(models: analytics.modelRankings),
        ],
      ),
    );

    final weekdayCard = DesktopCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('周内活跃节奏', style: DesktopType.title.copyWith(fontSize: 14)),
          const SizedBox(height: 2),
          Text(
            '近一年周一至周日累计分布',
            style: DesktopType.caption.copyWith(color: tokens.textMuted),
          ),
          const SizedBox(height: 12),
          UsageWeekdayChart(days: analytics.dailyActivity),
        ],
      ),
    );

    final compositionCard = UsageCompositionCard(analytics: analytics);

    return LayoutBuilder(
      builder: (context, constraints) {
        final wide = constraints.maxWidth >= 960;
        if (!wide) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              trendCard,
              const SizedBox(height: 14),
              donutCard,
              const SizedBox(height: 14),
              weekdayCard,
              const SizedBox(height: 14),
              compositionCard,
            ],
          );
        }
        return Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              flex: 2,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  trendCard,
                  const SizedBox(height: 14),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(child: donutCard),
                      const SizedBox(width: 14),
                      Expanded(child: weekdayCard),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(width: 16),
            Expanded(flex: 1, child: compositionCard),
          ],
        );
      },
    );
  }

  Widget _buildHeatmapCard(
    RcodexDesktopTokens tokens,
    UsageAnalyticsModel analytics,
  ) {
    return DesktopCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '年度活跃分布',
                      style: DesktopType.title.copyWith(fontSize: 14),
                    ),
                    const SizedBox(height: 2),
                    ValueListenableBuilder(
                      valueListenable: _hoveredDay,
                      builder: (context, day, _) => Text(
                        day != null
                            ? '${day.date} · ${day.sessionCount} 次会话 · ${formatExactTokens(day.rawTokens)} Token'
                            : '近 53 周每日交互强度（悬停方格查看当日用量）',
                        style: DesktopType.caption.copyWith(
                          color: day != null
                              ? tokens.textPrimary
                              : tokens.textMuted,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              Text(
                '${analytics.activeDaysCount} 活跃天',
                style: DesktopType.caption.copyWith(color: tokens.textMuted),
              ),
            ],
          ),
          const SizedBox(height: 12),
          UsageActivityHeatmap(
            days: analytics.dailyActivity,
            onHoverDay: (pt) => _hoveredDay.value = pt,
          ),
        ],
      ),
    );
  }

  Widget _buildSkeleton() => Column(
    children: [
      Row(
        children: [
          for (var i = 0; i < 4; i++) ...[
            if (i > 0) const SizedBox(width: 12),
            const Expanded(child: DesktopSkeleton(height: 132)),
          ],
        ],
      ),
      const SizedBox(height: 16),
      const DesktopSkeleton(height: 260),
    ],
  );
}

final class _SeriesTogglePill extends StatelessWidget {
  const _SeriesTogglePill({
    required this.label,
    required this.color,
    required this.active,
    required this.onTap,
  });

  final String label;
  final Color color;
  final bool active;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(DesktopRadius.pill),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
        decoration: BoxDecoration(
          color: active ? tokens.secondary : Colors.transparent,
          borderRadius: BorderRadius.circular(DesktopRadius.pill),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 8,
              height: 8,
              decoration: BoxDecoration(
                color: active ? color : tokens.textMuted,
                shape: BoxShape.circle,
              ),
            ),
            const SizedBox(width: 6),
            Text(
              label,
              style: DesktopType.caption.copyWith(
                fontSize: 11.5,
                color: active ? tokens.textPrimary : tokens.textMuted,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
