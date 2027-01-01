part of 'botgroup_todo_sheet.dart';

const labels = {
  'note': '仅记录',
  'ready': '待推进',
  'in_progress': '推进中',
  'interrupted': '已中断',
  'done': '已完成',
  'idea': '灵感',
  'bug': 'Bug',
  '': '全部',
  'disabled': '已关闭',
  'no_lead': '未指定 Lead',
  'empty_ready': '暂无待推进',
  'quota_reached': '今日已达上限',
  'paused_pending_ask': '等待拍板',
  'waiting_busy': '等待群空闲',
  'counting_down': '还需空闲',
  'running': '推进中',
  'plan_only': '先出方案待拍板',
  'standard_flow': '按群标准流推进',
};

extension _TodoSheetSections on _TodoSheetState {
  /// 录入舱与自动配置区凹槽色（暗色向画布下沉，防与暖炭浮片撞色）。
  Color _wellColor(AppThemeTokens tokens, bool isDark) => isDark
      ? Color.lerp(tokens.surface, tokens.pageBackground, 0.6)!
      : tokens.surfaceSoft;

  /// 凹槽内浮片与分段滑块色。
  Color _chipSurfaceColor(AppThemeTokens tokens, bool isDark) =>
      isDark ? tokens.surfaceSoft : tokens.surface;

  List<BoxShadow> _chipShadow(AppThemeTokens tokens, bool isDark) => [
    BoxShadow(
      color: (isDark ? Colors.black : tokens.shadow).withValues(
        alpha: isDark ? 0.28 : 0.04,
      ),
      blurRadius: 3,
      offset: const Offset(0, 1),
    ),
  ];

  Widget _buildHeader(BuildContext context, TodoSnapshot? data, int total) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 2, 12, 10),
      child: Row(
        children: [
          Expanded(
            child: Row(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.baseline,
              textBaseline: TextBaseline.alphabetic,
              children: [
                Flexible(
                  child: Text(
                    t('待办池'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      fontSize: 17,
                      fontWeight: FontWeight.w700,
                      letterSpacing: -0.25,
                      color: tokens.textPrimary,
                    ),
                  ),
                ),
                if (total > 0) ...[
                  const SizedBox(width: 6),
                  Text(
                    '$total',
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      fontSize: 13,
                      fontWeight: FontWeight.w500,
                      color: tokens.textMuted,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ],
              ],
            ),
          ),
          if (data != null) _buildAutoTriggerChip(context, data),
          const SizedBox(width: 4),
          Semantics(
            button: true,
            label: t('关闭'),
            child: Material(
              color: Colors.transparent,
              child: InkWell(
                borderRadius: BorderRadius.circular(999),
                onTap: () => unawaited(_requestClose()),
                child: SizedBox(
                  width: 44,
                  height: 44,
                  child: Center(
                    child: Container(
                      width: 34,
                      height: 34,
                      decoration: BoxDecoration(
                        color: tokens.surfaceSoft,
                        shape: BoxShape.circle,
                      ),
                      child: Icon(
                        Icons.close_rounded,
                        size: 17,
                        color: tokens.textSecondary,
                      ),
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

  Widget _buildAutoTriggerChip(BuildContext context, TodoSnapshot data) {
    final tokens = context.appThemeTokens;
    final brightness = Theme.of(context).brightness;
    final brandDot = AppBrandMark.resolveDotColor(tokens, brightness);
    final c = data.config;
    final enabled = c['enabled'] == true;
    final schedule = s.change?.schedule ?? const <String, dynamic>{};
    final mins = schedule['state'] == 'counting_down'
        ? schedule['remainingMinutes']
        : null;

    final Color dotColor;
    final Color fg;
    final String text;
    if (enabled && data.lead) {
      dotColor = brandDot;
      fg = tokens.textPrimary;
      text =
          "${t('自动')} ${data.used}/${c['dailyLimit']}${mins != null ? ' · ${mins}m' : ''}";
    } else if (enabled && !data.lead) {
      dotColor = tokens.warning;
      fg = tokens.textPrimary;
      text = "${t('自动')} ${data.used}/${c['dailyLimit']}";
    } else {
      dotColor = tokens.textMuted.withValues(alpha: 0.45);
      fg = tokens.textSecondary;
      text = t('自动 · 关');
    }

    return Semantics(
      button: true,
      selected: config,
      label: '${t('自动推进')} $text',
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          key: const ValueKey('todo-auto-toggle'),
          borderRadius: BorderRadius.circular(999),
          onTap: () {
            AppHaptics.tick();
            _updateState(() => config = !config);
          },
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44, minWidth: 44),
            child: Align(
              alignment: Alignment.center,
              widthFactor: 1,
              child: AnimatedContainer(
                duration: AppMotion.fast,
                curve: AppMotion.stateCurve,
                height: 30,
                padding: const EdgeInsets.symmetric(horizontal: 10),
                decoration: BoxDecoration(
                  color: config ? tokens.primarySoft : tokens.surfaceSoft,
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: 6,
                      height: 6,
                      decoration: BoxDecoration(
                        color: dotColor,
                        shape: BoxShape.circle,
                      ),
                    ),
                    const SizedBox(width: 6),
                    Text(
                      text,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: fg,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                    const SizedBox(width: 2),
                    AnimatedRotation(
                      turns: config ? 0.5 : 0,
                      duration: AppMotion.fast,
                      curve: AppMotion.stateCurve,
                      child: Icon(
                        Icons.keyboard_arrow_down_rounded,
                        size: 14,
                        color: tokens.textMuted,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildSchedulePanel(BuildContext context, TodoSnapshot data) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final wellBg = _wellColor(tokens, isDark);
    final trackBg = isDark
        ? tokens.pageBackground.withValues(alpha: 0.72)
        : tokens.border.withValues(alpha: 0.42);
    final thumbBg = _chipSurfaceColor(tokens, isDark);
    final c = data.config;
    final enabled = c['enabled'] == true;

    void patch(String field, Object value) {
      AppHaptics.tick();
      unawaited(
        s.run(
          () => s.api.configureTodos(s.config, s.group, {field: value}),
          config: true,
        ),
      );
    }

    Widget buildSegmentedRow({
      required String label,
      required String current,
      required List<String> choices,
      required ValueChanged<String> onSelect,
      String Function(String)? format,
    }) {
      return Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          Text(
            label,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              fontSize: 12,
              fontWeight: FontWeight.w500,
              color: tokens.textSecondary,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Align(
              alignment: Alignment.centerRight,
              child: SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Container(
                  padding: const EdgeInsets.all(2),
                  decoration: BoxDecoration(
                    color: trackBg,
                    borderRadius: BorderRadius.circular(9),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      for (final item in choices)
                        _buildSegmentItem(
                          context,
                          label: format != null ? format(item) : t(item),
                          selected: current == item,
                          thumbBg: thumbBg,
                          isDark: isDark,
                          onTap: s.savingConfig ? null : () => onSelect(item),
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ],
      );
    }

    return Container(
      margin: const EdgeInsets.fromLTRB(14, 0, 14, 10),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: wellBg,
        borderRadius: BorderRadius.circular(AppModalStyle.sheetSectionRadius),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: 8,
        children: [
          if (!data.lead)
            Material(
              color: tokens.warningSoft,
              borderRadius: BorderRadius.circular(10),
              clipBehavior: Clip.antiAlias,
              child: InkWell(
                onTap: () => Navigator.pop(context, 0),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 44),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 8,
                    ),
                    child: Row(
                      children: [
                        Icon(
                          Icons.info_outline_rounded,
                          size: 15,
                          color: tokens.warning,
                        ),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            t('去群设置指定 Lead'),
                            style: Theme.of(context).textTheme.bodySmall
                                ?.copyWith(
                                  fontSize: 12.5,
                                  fontWeight: FontWeight.w600,
                                  color: tokens.warning,
                                ),
                          ),
                        ),
                        Icon(
                          Icons.chevron_right_rounded,
                          size: 16,
                          color: tokens.warning,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          Row(
            children: [
              Expanded(
                child: Text(
                  t('Lead 空闲自动推进'),
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                    color: tokens.textPrimary,
                  ),
                ),
              ),
              if (s.savingConfig)
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: SizedBox.square(
                    dimension: 14,
                    child: CircularProgressIndicator(
                      strokeWidth: 1.8,
                      color: tokens.primary,
                    ),
                  ),
                ),
              Switch(
                value: enabled,
                onChanged: (data.lead || enabled) && !s.savingConfig
                    ? (v) => patch('enabled', v)
                    : null,
              ),
            ],
          ),
          buildSegmentedRow(
            label: t('空闲分钟'),
            current: '${c['idleThresholdMinutes']}',
            choices: const ['5', '10', '30'],
            format: (v) => '${v}m',
            onSelect: (v) => patch('idleThresholdMinutes', int.parse(v)),
          ),
          buildSegmentedRow(
            label: t('每日上限'),
            current: '${c['dailyLimit']}',
            choices: const ['1', '2', '3', '5', '10'],
            onSelect: (v) => patch('dailyLimit', int.parse(v)),
          ),
          buildSegmentedRow(
            label: t('推进方式'),
            current: '${c['mode']}',
            choices: const ['plan_only', 'standard_flow'],
            onSelect: (v) => patch('mode', v),
          ),
        ],
      ),
    );
  }

  Widget _buildSegmentItem(
    BuildContext context, {
    required String label,
    required bool selected,
    required Color thumbBg,
    required bool isDark,
    VoidCallback? onTap,
  }) {
    final tokens = context.appThemeTokens;
    return Semantics(
      button: true,
      selected: selected,
      label: label,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          borderRadius: BorderRadius.circular(7),
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44, minWidth: 44),
            child: Align(
              alignment: Alignment.topCenter,
              heightFactor: 1,
              widthFactor: 1,
              child: Container(
                constraints: const BoxConstraints(minHeight: 26),
                padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                decoration: selected
                    ? BoxDecoration(
                        color: thumbBg,
                        borderRadius: BorderRadius.circular(7),
                        boxShadow: _chipShadow(tokens, isDark),
                      )
                    : null,
                child: Text(
                  label,
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    fontSize: 11.5,
                    fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                    color: selected ? tokens.textPrimary : tokens.textSecondary,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
