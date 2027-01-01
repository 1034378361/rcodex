/// 用量看板 5 维切分视图（模型 / 压力 / 供应商 / 会话 / 工作区）。
/// - 纯投影自既有 `UsageAnalyticsModel`，零假数据，全部数值强制等宽数字。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_view_parts.dart';
import 'usage_analytics_models.dart';

enum UsageDimensionTab {
  models('模型'),
  pressure('压力'),
  providers('供应商'),
  sessions('会话'),
  workspaces('工作区');

  const UsageDimensionTab(this.label);
  final String label;
}

final class UsageDimensionRowView {
  const UsageDimensionRowView({
    required this.id,
    required this.label,
    required this.primaryMetric,
    required this.sharePercent,
    this.secondaryLabel = '',
  });

  final String id;
  final String label;
  final String primaryMetric;
  final double sharePercent;
  final String secondaryLabel;
}

/// 纯投影函数：将既有 `UsageAnalyticsModel` 映射为 5 维展示行（零造假）。
List<UsageDimensionRowView> buildUsageDimensionRows(
  UsageAnalyticsModel analytics,
  UsageDimensionTab tab,
) {
  List<UsageDimensionRowView> fromRankings(
    List<UsageRankingRow> list, {
    bool useSubtitle = false,
  }) {
    final total = list.fold<int>(0, (s, r) => s + (r.rawTokens > 0 ? r.rawTokens : 0));
    return [
      for (final r in list)
        UsageDimensionRowView(
          id: r.id,
          label: r.label,
          primaryMetric: formatCompactTokens(r.rawTokens),
          sharePercent: total > 0 ? ((r.rawTokens / total) * 100).clamp(0, 100) : 0.0,
          secondaryLabel: useSubtitle ? (r.subtitle ?? '') : '${r.sessionCount} 会话',
        ),
    ];
  }

  return switch (tab) {
    UsageDimensionTab.models => fromRankings(analytics.modelRankings),
    UsageDimensionTab.pressure => [
      for (final r in analytics.contextPressure)
        UsageDimensionRowView(
          id: r.sessionId,
          label: r.title.isNotEmpty ? r.title : r.sessionId,
          primaryMetric: '${r.pressurePercent.toStringAsFixed(1)}%',
          sharePercent: r.pressurePercent.clamp(0, 100),
          secondaryLabel: r.model,
        ),
    ],
    UsageDimensionTab.providers => fromRankings(analytics.providerRankings),
    UsageDimensionTab.sessions => fromRankings(analytics.sessionRankings, useSubtitle: true),
    UsageDimensionTab.workspaces => fromRankings(analytics.workspaceRankings),
  };
}

final class UsageDimensionsTabs extends StatefulWidget {
  const UsageDimensionsTabs({super.key, required this.analytics});

  final UsageAnalyticsModel analytics;

  @override
  State<UsageDimensionsTabs> createState() => _UsageDimensionsTabsState();
}

final class _UsageDimensionsTabsState extends State<UsageDimensionsTabs> {
  UsageDimensionTab _tab = UsageDimensionTab.models;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final rows = buildUsageDimensionRows(widget.analytics, _tab);
    return DesktopSurface(
      elevation: DesktopElevation.l2,
      radius: DesktopRadius.xxl,
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 10,
            runSpacing: 8,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              const Text('五维明细切分', style: DesktopType.title),
              DesktopSegmentedControl<UsageDimensionTab>(
                value: _tab,
                onChanged: (next) => setState(() => _tab = next),
                options: [
                  for (final t in UsageDimensionTab.values)
                    (value: t, label: t.label, icon: null),
                ],
              ),
            ],
          ),
          const SizedBox(height: 12),
          if (rows.isEmpty)
            const DesktopEmpty('当前时间窗暂无该维度数据')
          else
            for (final row in rows)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            row.label,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: DesktopType.ui,
                          ),
                        ),
                        if (row.secondaryLabel.isNotEmpty) ...[
                          const SizedBox(width: 8),
                          Text(
                            row.secondaryLabel,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: DesktopType.micro.copyWith(
                              color: tokens.textMuted,
                            ),
                          ),
                        ],
                        const SizedBox(width: 12),
                        Text(
                          row.primaryMetric,
                          style: DesktopType.caption.copyWith(
                            fontFeatures: DesktopType.figures,
                            fontWeight: FontWeight.w600,
                            color: tokens.textPrimary,
                          ),
                        ),
                        const SizedBox(width: 10),
                        SizedBox(
                          width: 48,
                          child: Text(
                            '${row.sharePercent.toStringAsFixed(1)}%',
                            textAlign: TextAlign.right,
                            style: DesktopType.micro.copyWith(
                              fontFeatures: DesktopType.figures,
                              color: tokens.textSecondary,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(999),
                      child: SizedBox(
                        height: 4,
                        child: ColoredBox(
                          color: tokens.surfaceWell,
                          child: FractionallySizedBox(
                            alignment: Alignment.centerLeft,
                            widthFactor: (row.sharePercent / 100.0).clamp(0, 1),
                            child: ColoredBox(color: tokens.chart1),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
        ],
      ),
    );
  }
}
