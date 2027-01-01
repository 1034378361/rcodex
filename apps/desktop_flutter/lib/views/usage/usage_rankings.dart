part of 'usage_tables.dart';

/// 5 维消耗排行与上下文压力表（模型 / 工作区 / 模型源 / 高耗会话 / 上下文压力）。
final class UsageRankingsCard extends StatefulWidget {
  const UsageRankingsCard({super.key, required this.analytics});

  final UsageAnalyticsModel analytics;

  @override
  State<UsageRankingsCard> createState() => _UsageRankingsCardState();
}

final class _UsageRankingsCardState extends State<UsageRankingsCard> {
  String _tab = 'models';

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return DesktopCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: double.infinity,
            child: Wrap(
              spacing: 12,
              runSpacing: 10,
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('消耗排行与上下文压力', style: DesktopType.title.copyWith(fontSize: 14)),
                    const SizedBox(height: 2),
                    Text(
                      '按模型、工作区、模型源与单会话维度查看主要消耗来源',
                      style: DesktopType.caption.copyWith(
                        color: tokens.textMuted,
                      ),
                    ),
                  ],
                ),
                DesktopSegmentedControl<String>(
                  value: _tab,
                  onChanged: (next) => setState(() => _tab = next),
                  options: const [
                    (value: 'models', label: '模型', icon: null),
                    (value: 'workspaces', label: '工作区', icon: null),
                    (value: 'providers', label: '模型源', icon: null),
                    (value: 'sessions', label: '高耗会话', icon: null),
                    (value: 'pressure', label: '上下文压力', icon: null),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
          switch (_tab) {
            'models' => _RankingList(
              rows: widget.analytics.modelRankings,
              nameHeader: '模型',
              emptyTitle: '暂无模型消耗记录',
            ),
            'workspaces' => _RankingList(
              rows: widget.analytics.workspaceRankings,
              nameHeader: '工作区',
              emptyTitle: '暂无工作区消耗记录',
            ),
            'providers' => _RankingList(
              rows: widget.analytics.providerRankings,
              nameHeader: '模型源',
              emptyTitle: '暂无模型源消耗记录',
            ),
            'sessions' => _RankingList(
              rows: widget.analytics.sessionRankings,
              nameHeader: '会话',
              emptyTitle: '暂无会话消耗记录',
            ),
            _ => _ContextPressureList(rows: widget.analytics.contextPressure),
          },
        ],
      ),
    );
  }
}

final class _RankingList extends StatelessWidget {
  const _RankingList({
    required this.rows,
    required this.nameHeader,
    required this.emptyTitle,
  });

  final List<UsageRankingRow> rows;
  final String nameHeader;
  final String emptyTitle;

  static const int _maxRows = 15;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final visible = rows.take(_maxRows).toList(growable: false);
    if (visible.isEmpty) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 32),
        child: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                emptyTitle,
                style: DesktopType.body.copyWith(
                  fontSize: 13,
                  fontWeight: FontWeight.w500,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                '当前周期暂无对应排行记录。',
                style: DesktopType.caption.copyWith(color: tokens.textMuted),
              ),
            ],
          ),
        ),
      );
    }

    final maxRaw = visible.fold<int>(
      1,
      (best, r) => math.max(best, math.max(0, r.rawTokens)),
    );
    final showCacheCol = visible.any(
      (r) => r.cacheHitRate != null && r.cacheHitRate!.isFinite,
    );
    final showCostCol = visible.any(
      (r) => r.estimatedCostUsd != null && r.estimatedCostUsd!.isFinite,
    );

    return LayoutBuilder(
      builder: (context, constraints) {
        final showShareBar = constraints.maxWidth >= 700;
        final headerStyle = DesktopType.caption.copyWith(
          color: tokens.textMuted,
          fontWeight: FontWeight.w500,
        );
        final numStyle = DesktopType.code.copyWith(
          fontFeatures: DesktopType.figures,
          fontSize: 12,
        );
        final minTableWidth =
            430.0 + (showCacheCol ? 82.0 : 0.0) + (showCostCol ? 84.0 : 0.0);

        Widget buildTable(double? forcedWidth) {
          final table = Column(
            children: [
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Row(
                  children: [
                    SizedBox(
                      width: 34,
                      child: Text(
                        '#',
                        textAlign: TextAlign.center,
                        style: headerStyle,
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(child: Text(nameHeader, style: headerStyle)),
                    const SizedBox(width: 8),
                    SizedBox(
                      width: 52,
                      child: Text(
                        '会话',
                        textAlign: TextAlign.right,
                        style: headerStyle,
                      ),
                    ),
                    const SizedBox(width: 8),
                    SizedBox(
                      width: 86,
                      child: Text(
                        '原始 Token',
                        textAlign: TextAlign.right,
                        style: headerStyle,
                      ),
                    ),
                    const SizedBox(width: 8),
                    SizedBox(
                      width: 86,
                      child: Text(
                        '有效 Token',
                        textAlign: TextAlign.right,
                        style: headerStyle,
                      ),
                    ),
                    if (showCacheCol) ...[
                      const SizedBox(width: 8),
                      SizedBox(
                        width: 74,
                        child: Text(
                          '缓存命中',
                          textAlign: TextAlign.right,
                          style: headerStyle,
                        ),
                      ),
                    ],
                    if (showCostCol) ...[
                      const SizedBox(width: 8),
                      SizedBox(
                        width: 76,
                        child: Text(
                          '估算费用',
                          textAlign: TextAlign.right,
                          style: headerStyle,
                        ),
                      ),
                    ],
                    if (showShareBar) ...[
                      const SizedBox(width: 12),
                      SizedBox(width: 104, child: Text('占比', style: headerStyle)),
                    ],
                  ],
                ),
              ),
              Divider(height: 1, color: tokens.drawerHairline),
              for (var i = 0; i < visible.length; i++)
                _buildRankingRow(
                  context: context,
                  tokens: tokens,
                  index: i,
                  row: visible[i],
                  maxRaw: maxRaw,
                  showCacheCol: showCacheCol,
                  showCostCol: showCostCol,
                  showShareBar: showShareBar,
                  numStyle: numStyle,
                ),
            ],
          );
          if (forcedWidth == null) return table;
          return SizedBox(width: forcedWidth, child: table);
        }

        if (constraints.maxWidth < minTableWidth) {
          return SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: buildTable(minTableWidth),
          );
        }
        return buildTable(null);
      },
    );
  }

  Widget _buildRankingRow({
    required BuildContext context,
    required RcodexDesktopTokens tokens,
    required int index,
    required UsageRankingRow row,
    required int maxRaw,
    required bool showCacheCol,
    required bool showCostCol,
    required bool showShareBar,
    required TextStyle numStyle,
  }) {
    final ratio = (math.max(0, row.rawTokens) / maxRaw).clamp(0.0, 1.0);
    final displayTitle = row.label.trim().isNotEmpty ? row.label : row.id;
    final subParts = <String>[
      if (row.sublabel != null &&
          row.sublabel!.trim().isNotEmpty &&
          row.sublabel!.trim() != displayTitle.trim())
        row.sublabel!.trim(),
      if (row.unitPricing != null)
        '入 ${formatUnitRate(row.unitPricing!.input)}'
            '${row.unitPricing!.cacheRead != null ? ' / 缓 ${formatUnitRate(row.unitPricing!.cacheRead)}' : ''}'
            ' / 出 ${formatUnitRate(row.unitPricing!.output)} /1M',
    ];
    final metaLine = subParts.join(' · ');

    final cacheRate = row.cacheHitRate;
    final hasCacheRate = cacheRate != null && cacheRate.isFinite;
    final cacheColor = !hasCacheRate
        ? tokens.textMuted
        : cacheRate >= 70
        ? tokens.semantic(DesktopTone.success).foreground
        : cacheRate < 40
        ? tokens.semantic(DesktopTone.warning).foreground
        : tokens.textPrimary;

    final cacheText = Text(
      hasCacheRate ? '${cacheRate.toStringAsFixed(1)}%' : '—',
      textAlign: TextAlign.right,
      style: numStyle.copyWith(color: cacheColor),
    );
    final hasCacheRatio =
        row.cachedInputTokens != null &&
        row.inputTokens != null &&
        row.inputTokens! > 0;

    return Container(
      padding: const EdgeInsets.symmetric(vertical: 10),
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: tokens.drawerHairline)),
      ),
      child: Row(
        children: [
          SizedBox(
            width: 34,
            child: Text(
              '${index + 1}',
              textAlign: TextAlign.center,
              style: numStyle.copyWith(color: tokens.textMuted),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  displayTitle,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.body.copyWith(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w500,
                  ),
                ),
                if (metaLine.isNotEmpty) ...[
                  const SizedBox(height: 2),
                  Text(
                    metaLine,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: DesktopType.code.copyWith(
                      fontSize: 11,
                      color: tokens.textMuted,
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(width: 8),
          SizedBox(
            width: 52,
            child: Text(
              '${row.count}',
              textAlign: TextAlign.right,
              style: numStyle.copyWith(color: tokens.textMuted),
            ),
          ),
          const SizedBox(width: 8),
          SizedBox(
            width: 86,
            child: Text(
              formatCompactTokens(row.rawTokens),
              textAlign: TextAlign.right,
              style: numStyle.copyWith(
                color: tokens.textPrimary,
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
          const SizedBox(width: 8),
          SizedBox(
            width: 86,
            child: Text(
              formatCompactTokens(row.effectiveTokens),
              textAlign: TextAlign.right,
              style: numStyle.copyWith(color: tokens.textMuted),
            ),
          ),
          if (showCacheCol) ...[
            const SizedBox(width: 8),
            SizedBox(
              width: 74,
              child: hasCacheRatio
                  ? Tooltip(
                      message:
                          '${formatCompactTokens(row.cachedInputTokens)} / ${formatCompactTokens(row.inputTokens)}',
                      child: cacheText,
                    )
                  : cacheText,
            ),
          ],
          if (showCostCol) ...[
            const SizedBox(width: 8),
            SizedBox(
              width: 76,
              child: Text(
                row.estimatedCostUsd != null && row.estimatedCostUsd!.isFinite
                    ? formatUsd(row.estimatedCostUsd)
                    : '—',
                textAlign: TextAlign.right,
                style: numStyle.copyWith(
                  color: tokens.textPrimary,
                  fontWeight: FontWeight.w500,
                ),
              ),
            ),
          ],
          if (showShareBar) ...[
            const SizedBox(width: 12),
            SizedBox(
              width: 104,
              child: ClipRRect(
                borderRadius: BorderRadius.circular(3),
                child: LinearProgressIndicator(
                  value: ratio,
                  minHeight: 6,
                  backgroundColor: tokens.muted,
                  valueColor: AlwaysStoppedAnimation<Color>(tokens.chart1),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

final class _ContextPressureList extends StatelessWidget {
  const _ContextPressureList({required this.rows});

  final List<UsageContextPressureRow> rows;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (rows.isEmpty) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 32),
        child: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                '暂无上下文压力记录',
                style: DesktopType.body.copyWith(
                  fontSize: 13,
                  fontWeight: FontWeight.w500,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                '活跃会话触发上下文占用统计后会在此呈现。',
                style: DesktopType.caption.copyWith(color: tokens.textMuted),
              ),
            ],
          ),
        ),
      );
    }

    return LayoutBuilder(
      builder: (context, constraints) {
        final showMeter = constraints.maxWidth >= 680;
        final headerStyle = DesktopType.caption.copyWith(
          color: tokens.textMuted,
          fontWeight: FontWeight.w500,
        );
        final numStyle = DesktopType.code.copyWith(
          fontFeatures: DesktopType.figures,
          fontSize: 12,
        );
        const minTableWidth = 520.0;

        Widget buildTable(double? forcedWidth) {
          final table = Column(
            children: [
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Row(
                  children: [
                    Expanded(child: Text('会话', style: headerStyle)),
                    const SizedBox(width: 12),
                    SizedBox(width: 140, child: Text('模型', style: headerStyle)),
                    const SizedBox(width: 12),
                    SizedBox(
                      width: 126,
                      child: Text(
                        '已用 / 窗口',
                        textAlign: TextAlign.right,
                        style: headerStyle,
                      ),
                    ),
                    const SizedBox(width: 12),
                    SizedBox(
                      width: 68,
                      child: Text(
                        '占用率',
                        textAlign: TextAlign.right,
                        style: headerStyle,
                      ),
                    ),
                    if (showMeter) ...[
                      const SizedBox(width: 12),
                      SizedBox(width: 108, child: Text('水位', style: headerStyle)),
                    ],
                  ],
                ),
              ),
              Divider(height: 1, color: tokens.drawerHairline),
              for (final row in rows)
                _buildPressureRow(
                  tokens: tokens,
                  row: row,
                  showMeter: showMeter,
                  numStyle: numStyle,
                ),
            ],
          );
          if (forcedWidth == null) return table;
          return SizedBox(width: forcedWidth, child: table);
        }

        if (constraints.maxWidth < minTableWidth) {
          return SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: buildTable(minTableWidth),
          );
        }
        return buildTable(null);
      },
    );
  }

  Widget _buildPressureRow({
    required RcodexDesktopTokens tokens,
    required UsageContextPressureRow row,
    required bool showMeter,
    required TextStyle numStyle,
  }) {
    final badgeTone = switch (row.tone) {
      'risk' => DesktopTone.danger,
      'attention' => DesktopTone.warning,
      _ => DesktopTone.neutral,
    };
    final barColor = switch (row.tone) {
      'risk' => tokens.semantic(DesktopTone.danger).base,
      'attention' => tokens.semantic(DesktopTone.warning).base,
      _ => tokens.chart2,
    };
    final workspace = (row.workspacePath ?? '').trim();

    return Container(
      padding: const EdgeInsets.symmetric(vertical: 10),
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: tokens.drawerHairline)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  row.title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.body.copyWith(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w500,
                  ),
                ),
                if (workspace.isNotEmpty) ...[
                  const SizedBox(height: 2),
                  Text(
                    workspace,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: DesktopType.code.copyWith(
                      fontSize: 11,
                      color: tokens.textMuted,
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(width: 12),
          SizedBox(
            width: 140,
            child: Text(
              row.modelLabel.trim().isNotEmpty ? row.modelLabel : '--',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: DesktopType.code.copyWith(
                fontSize: 11.5,
                color: tokens.textMuted,
              ),
            ),
          ),
          const SizedBox(width: 12),
          SizedBox(
            width: 126,
            child: Text(
              '${formatCompactTokens(row.totalTokens)} / ${formatCompactTokens(row.modelContextWindow)}',
              textAlign: TextAlign.right,
              style: numStyle.copyWith(color: tokens.textSecondary),
            ),
          ),
          const SizedBox(width: 12),
          SizedBox(
            width: 68,
            child: Align(
              alignment: Alignment.centerRight,
              child: DesktopBadge(
                '${row.usedPercent.toStringAsFixed(0)}%',
                tone: badgeTone,
                outlined: row.tone == 'attention',
              ),
            ),
          ),
          if (showMeter) ...[
            const SizedBox(width: 12),
            SizedBox(
              width: 108,
              child: ClipRRect(
                borderRadius: BorderRadius.circular(3),
                child: LinearProgressIndicator(
                  value: (row.usedPercent / 100).clamp(0.0, 1.0),
                  minHeight: 6,
                  backgroundColor: tokens.muted,
                  valueColor: AlwaysStoppedAnimation<Color>(barColor),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
