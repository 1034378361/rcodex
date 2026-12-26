part of 'taskbot_process_timeline.dart';

/// 与聊天共用一个滚动面。远离视口的段落以实测等高占位，避免嵌套滚动和估算高度跳动。
class _ProcessBlock extends StatefulWidget {
  const _ProcessBlock({
    super.key,
    required this.items,
    this.activeTextOffset,
    required this.expandedRowIds,
    required this.onToggleRow,
  });

  final List<TaskBotProcessItem> items;
  final int? activeTextOffset;
  final Set<String> expandedRowIds;
  final ValueChanged<String> onToggleRow;

  @override
  State<_ProcessBlock> createState() => _ProcessBlockState();
}

class _ProcessBlockState extends State<_ProcessBlock> {
  ScrollPosition? _position;
  double? _placeholder;
  double? _width;
  bool _scheduled = false;
  late WidgetsBinding _binding;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _binding = AppScope.of(context).binding;
    _position?.removeListener(_schedule);
    _position = Scrollable.maybeOf(context)?.position;
    _position?.addListener(_schedule);
    _placeholder = null;
    MediaQuery.textScalerOf(context);
  }

  @override
  void didUpdateWidget(_ProcessBlock oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!listEquals(oldWidget.items, widget.items)) _placeholder = null;
  }

  @override
  void dispose() {
    _position?.removeListener(_schedule);
    super.dispose();
  }

  void _schedule() {
    if (_scheduled) return;
    _scheduled = true;
    _binding.addPostFrameCallback((_) {
      _scheduled = false;
      if (!mounted) return;
      final box = context.findRenderObject();
      final viewport = Scrollable.maybeOf(context)?.context.findRenderObject();
      if (box is! RenderBox ||
          !box.hasSize ||
          viewport is! RenderBox ||
          !viewport.hasSize) {
        return;
      }
      final top = box.localToGlobal(Offset.zero, ancestor: viewport).dy;
      final h = viewport.size.height;
      final far = top + box.size.height < -h || top > 2 * h;
      if (far != (_placeholder != null)) {
        setState(() => _placeholder = far ? box.size.height : null);
      }
    });
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      _schedule();
      if (_width != constraints.maxWidth) {
        _placeholder = null;
        _width = constraints.maxWidth;
      }
      if (_placeholder != null) return SizedBox(height: _placeholder);
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var i = 0; i < widget.items.length; i += 1)
            TaskBotProcessRow(
              item: widget.items[i],
              highlightActiveText: widget.activeTextOffset == i,
              expanded: widget.expandedRowIds.contains(widget.items[i].id),
              onToggleExpand: () => widget.onToggleRow(widget.items[i].id),
            ),
        ],
      );
    },
  );
}

/// 智能体双层叙事单行组件：阶段播报自然语言行 + 对齐 SystemEventCard 的紧凑单行步骤与原地展开详情。
class TaskBotProcessRow extends StatelessWidget {
  const TaskBotProcessRow({
    super.key,
    required this.item,
    this.highlightActiveText = false,
    this.expanded = false,
    this.onToggleExpand,
  });

  final TaskBotProcessItem item;
  final bool highlightActiveText;
  final bool expanded;
  final VoidCallback? onToggleExpand;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final typography = Theme.of(context).textTheme;

    if (item.kind == 'text') {
      final isFinal = item.status == 'final_answer';
      final isActive = highlightActiveText || isFinal;
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 5, horizontal: 2),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 4,
              height: 4,
              margin: const EdgeInsets.only(top: 8, right: 8),
              decoration: BoxDecoration(
                color: highlightActiveText
                    ? tokens.motion.opticalAccent
                    : tokens.textMuted.withValues(alpha: 0.6),
                shape: BoxShape.circle,
              ),
            ),
            Expanded(
              child: Text(
                item.text,
                style: typography.bodyMedium?.copyWith(
                  fontSize: 13,
                  height: 1.48,
                  color: isActive ? tokens.textPrimary : tokens.textSecondary,
                  fontWeight: isFinal
                      ? FontWeight.w600
                      : (highlightActiveText
                            ? FontWeight.w500
                            : FontWeight.w400),
                ),
              ),
            ),
          ],
        ),
      );
    }

    final running = item.status == 'running';
    final failed = item.status == 'failed' || item.status == 'error';
    final isDark = Theme.of(context).brightness == Brightness.dark;

    // 全走 AppThemeTokens，彻底清零硬编码 Color(...)
    final Color accentColor;
    final IconData kindIcon;
    if (failed) {
      accentColor = tokens.danger;
      kindIcon = Icons.error_outline_rounded;
    } else if (item.kind == 'command') {
      accentColor = tokens.commandShell;
      kindIcon = Icons.terminal_rounded;
    } else if (item.kind == 'file') {
      accentColor = tokens.commandDiff;
      kindIcon = Icons.description_outlined;
    } else {
      accentColor = tokens.info;
      kindIcon = Icons.build_outlined;
    }

    final badgeBg = accentColor.withValues(
      alpha: failed ? (isDark ? 0.14 : 0.10) : (isDark ? 0.13 : 0.08),
    );
    // 失败行保留原始动作类型微标（命令/文件/工具），不替换为「失败」
    final badgeLabel = BotMemoryText.taskBotProcessStepBadge(item.kind);
    final displayTitle = TaskBotProcessItem.compactDisplayTitle(
      item.kind,
      item.text,
    );
    final timeLabel = (!running && item.at != null)
        ? formatInteractionTime(item.at!)
        : '';
    final hasDetail = item.detail != null && item.detail!.trim().isNotEmpty;

    final textScaler = MediaQuery.textScalerOf(context);
    final largeTextScale = textScaler.scale(1.0) >= 1.35;
    final summaryMaxLines = largeTextScale ? 2 : 1;
    final summaryStyle = typography.bodySmall?.copyWith(
      fontSize: 12.5,
      height: 1.22,
      fontWeight: FontWeight.w600,
      color: tokens.textPrimary,
    );

    return LayoutBuilder(
      builder: (context, rowConstraints) {
        var isTitleTruncated = item.text.contains('\n');
        if (!isTitleTruncated && displayTitle.isNotEmpty) {
          final reserved = 88.0 + (running ? 20.0 : (timeLabel.isNotEmpty ? 48.0 : 0.0));
          final availableWidth = (rowConstraints.maxWidth - reserved).clamp(
            48.0,
            double.infinity,
          );
          final painter = TextPainter(
            text: TextSpan(text: displayTitle, style: summaryStyle),
            maxLines: summaryMaxLines,
            textDirection: Directionality.of(context),
            textScaler: textScaler,
          )..layout(maxWidth: availableWidth);
          isTitleTruncated = painter.didExceedMaxLines;
          painter.dispose();
        }
        final canExpand =
            onToggleExpand != null && (hasDetail || isTitleTruncated);

        final leadingGroup = Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 3,
              height: 16,
              decoration: BoxDecoration(
                color: accentColor.withValues(alpha: failed ? 0.85 : 0.72),
                borderRadius: BorderRadius.circular(999),
              ),
            ),
            const SizedBox(width: 6),
            Icon(kindIcon, size: 14, color: accentColor),
            const SizedBox(width: 4),
            Container(
              constraints: BoxConstraints(
                minWidth: 34,
                maxWidth: (rowConstraints.maxWidth * 0.3).clamp(
                  34.0,
                  double.infinity,
                ),
              ),
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
              decoration: BoxDecoration(
                color: badgeBg,
                borderRadius: BorderRadius.circular(999),
              ),
              child: Text(
                badgeLabel,
                textAlign: TextAlign.center,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                softWrap: false,
                style: typography.labelSmall?.copyWith(
                  fontSize: 10.5,
                  height: 1.15,
                  fontWeight: FontWeight.w800,
                  color: tokens.textSecondary,
                ),
              ),
            ),
            const SizedBox(width: 8),
          ],
        );

        final semanticsParts = <String>[
          badgeLabel,
          displayTitle,
          if (failed) context.tr('执行失败'),
          if (running) context.tr('执行中'),
          if (timeLabel.isNotEmpty) timeLabel,
        ];

        return Padding(
          padding: const EdgeInsets.symmetric(vertical: 1),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Semantics(
                button: canExpand,
                expanded: canExpand ? expanded : null,
                label: semanticsParts.join(' · '),
                child: Material(
                  color: Colors.transparent,
                  borderRadius: BorderRadius.circular(8),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(8),
                    onTap: canExpand ? onToggleExpand : null,
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(2, 2.5, 0, 2.5),
                      child: Row(
                        crossAxisAlignment: largeTextScale
                            ? CrossAxisAlignment.start
                            : CrossAxisAlignment.center,
                        children: [
                          if (largeTextScale)
                            SizedBox(height: 18, child: leadingGroup)
                          else
                            leadingGroup,
                          Expanded(
                            child: Text(
                              displayTitle,
                              maxLines: summaryMaxLines,
                              overflow: TextOverflow.ellipsis,
                              style: summaryStyle,
                            ),
                          ),
                          if (running)
                            Padding(
                              padding: const EdgeInsets.only(left: 8),
                              child: SizedBox.square(
                                dimension: 11,
                                child: CircularProgressIndicator(
                                  value: AppMotion.shouldRunAmbientLoop(context)
                                      ? null
                                      : 0.72,
                                  strokeWidth: 1.6,
                                  color: tokens.motion.opticalAccent,
                                ),
                              ),
                            )
                          else if (timeLabel.isNotEmpty)
                            Padding(
                              padding: const EdgeInsets.only(left: 8),
                              child: ConstrainedBox(
                                constraints: BoxConstraints(
                                  maxWidth: rowConstraints.maxWidth * 0.35,
                                ),
                                child: Text(
                                  timeLabel,
                                  textAlign: TextAlign.right,
                                  maxLines: 1,
                                  overflow: TextOverflow.fade,
                                  softWrap: false,
                                  style: typography.labelSmall?.copyWith(
                                    fontSize: 10.5,
                                    height: 1.15,
                                    fontWeight: FontWeight.w700,
                                    color: tokens.textMuted,
                                    fontFeatures: const [
                                      FontFeature.tabularFigures(),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
              if (failed)
                Padding(
                  padding: const EdgeInsets.fromLTRB(13, 1.5, 0, 2.5),
                  child: Text(
                    context.tr('执行失败'),
                    style: typography.labelSmall?.copyWith(
                      fontSize: 11,
                      height: 1.2,
                      fontWeight: FontWeight.w600,
                      color: tokens.danger,
                    ),
                  ),
                ),
              if (canExpand)
                SpringAccordion(
                  expanded: expanded,
                  child: _TaskBotProcessDetailPanel(
                    rawTitle: item.text,
                    detail: hasDetail ? item.detail : null,
                    titleTruncated: isTitleTruncated,
                    accentColor: accentColor,
                  ),
                ),
            ],
          ),
        );
      },
    );
  }
}

/// 原地展开等宽可复制详情块（超 20 行限高 280dp + 底部 22dp 渐隐遮罩）。
class _TaskBotProcessDetailPanel extends StatelessWidget {
  const _TaskBotProcessDetailPanel({
    required this.rawTitle,
    required this.detail,
    required this.titleTruncated,
    required this.accentColor,
  });

  final String rawTitle;
  final String? detail;
  final bool titleTruncated;
  final Color accentColor;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final typography = Theme.of(context).textTheme;
    final trimmedTitle = rawTitle.trim();
    final trimmedDetail = detail?.trim();
    final showDualSections =
        trimmedDetail != null &&
        trimmedDetail.isNotEmpty &&
        titleTruncated &&
        trimmedTitle.isNotEmpty &&
        !trimmedDetail.contains(trimmedTitle);

    final sectionLabelStyle = typography.labelSmall?.copyWith(
      fontSize: 11,
      height: 1.15,
      fontWeight: FontWeight.w700,
      color: tokens.textSecondary,
    );

    return Padding(
      padding: const EdgeInsets.fromLTRB(13, 2, 0, 5),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (showDualSections) ...[
            Text(context.tr('调用'), style: sectionLabelStyle),
            const SizedBox(height: 3),
            _buildCodeBox(context, tokens, isDark, trimmedTitle),
            const SizedBox(height: 6),
            Text(context.tr('详情'), style: sectionLabelStyle),
            const SizedBox(height: 3),
            _buildCodeBox(context, tokens, isDark, trimmedDetail),
          ] else
            _buildCodeBox(
              context,
              tokens,
              isDark,
              (trimmedDetail != null && trimmedDetail.isNotEmpty)
                  ? trimmedDetail
                  : trimmedTitle,
            ),
        ],
      ),
    );
  }

  Widget _buildCodeBox(
    BuildContext context,
    AppThemeTokens tokens,
    bool isDark,
    String body,
  ) {
    final codeStyle = Theme.of(context).textTheme.bodySmall?.copyWith(
      fontFamily: 'JetBrainsMono',
      fontFamilyFallback: const ['monospace'],
      fontSize: 10.5,
      height: 1.35,
      color: tokens.textPrimary,
    );
    final isLong = body.split('\n').length > 20;
    final fadeColor = tokens.pageBackground.withValues(alpha: 0.88);

    final Widget content = isLong
        ? ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 280),
            child: Stack(
              children: [
                SingleChildScrollView(
                  padding: const EdgeInsets.only(bottom: 22),
                  child: SelectableText(body, style: codeStyle),
                ),
                Positioned(
                  left: 0,
                  right: 0,
                  bottom: 0,
                  height: 22,
                  child: IgnorePointer(
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        gradient: LinearGradient(
                          begin: Alignment.topCenter,
                          end: Alignment.bottomCenter,
                          colors: [
                            fadeColor.withValues(alpha: 0.0),
                            fadeColor,
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          )
        : SelectableText(body, style: codeStyle);

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(8, 6, 8, 6),
      decoration: BoxDecoration(
        color: accentColor.withValues(alpha: isDark ? 0.06 : 0.035),
        border: Border(
          left: BorderSide(
            color: accentColor.withValues(alpha: isDark ? 0.34 : 0.24),
            width: 2,
          ),
        ),
      ),
      child: content,
    );
  }
}
