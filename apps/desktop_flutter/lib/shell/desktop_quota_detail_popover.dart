part of 'desktop_quota_status_bar.dart';

final class _SmallBarButton extends StatefulWidget {
  const _SmallBarButton({required this.onTap, required this.child});
  final VoidCallback onTap;
  final Widget child;

  @override
  State<_SmallBarButton> createState() => _SmallBarButtonState();
}

final class _SmallBarButtonState extends State<_SmallBarButton> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: widget.onTap,
        child: Container(
          height: 20,
          padding: const EdgeInsets.symmetric(horizontal: 6),
          decoration: BoxDecoration(
            color: _hovered ? tokens.hover : Colors.transparent,
            borderRadius: BorderRadius.circular(5),
          ),
          alignment: Alignment.center,
          child: widget.child,
        ),
      ),
    );
  }
}

final class _QuotaChipButton extends StatefulWidget {
  const _QuotaChipButton({
    required this.chip,
    required this.tier,
    required this.onTap,
  });

  final QuotaBarChipModel chip;
  final QuotaStatusBarTier tier;
  final VoidCallback onTap;

  @override
  State<_QuotaChipButton> createState() => _QuotaChipButtonState();
}

final class _QuotaChipButtonState extends State<_QuotaChipButton> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final chip = widget.chip;
    final primary = chip.primaryMetric;
    final showBar =
        widget.tier == QuotaStatusBarTier.detailed ||
        widget.tier == QuotaStatusBarTier.compact;
    final barWidth = widget.tier == QuotaStatusBarTier.detailed ? 36.0 : 28.0;
    final barHeight = widget.tier == QuotaStatusBarTier.detailed ? 5.0 : 4.0;
    final barColor = switch (chip.tone) {
      DesktopTone.danger => tokens.semantic(DesktopTone.danger).base,
      DesktopTone.warning => tokens.semantic(DesktopTone.warning).base,
      _ => tokens.textSecondary,
    };
    final textColor = _hovered ? tokens.textPrimary : tokens.textMuted;

    final content = MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: widget.onTap,
        child: Container(
          height: 22,
          padding: const EdgeInsets.symmetric(horizontal: 6),
          decoration: BoxDecoration(
            color: _hovered ? tokens.hover : Colors.transparent,
            borderRadius: BorderRadius.circular(5),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              DesktopModelBrandIcon(
                provider: chip.providerType,
                providerLabel: chip.providerName,
                size: 14,
              ),
              if (primary != null && showBar) ...[
                const SizedBox(width: 6),
                ClipRRect(
                  borderRadius: BorderRadius.circular(DesktopRadius.pill),
                  child: SizedBox(
                    width: barWidth,
                    height: barHeight,
                    child: Stack(
                      fit: StackFit.expand,
                      children: [
                        ColoredBox(
                          color: tokens.textMuted.withValues(alpha: 0.16),
                        ),
                        FractionallySizedBox(
                          alignment: Alignment.centerLeft,
                          widthFactor: (primary.remainingPercent / 100.0).clamp(
                            0.0,
                            1.0,
                          ),
                          child: ColoredBox(color: barColor),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
              if (primary != null) ...[
                const SizedBox(width: 6),
                Text(
                  showBar && primary.resetLabel.isNotEmpty
                      ? '${primary.remainingPercent}% ${primary.resetLabel}'
                      : '${primary.remainingPercent}%',
                  style: DesktopType.micro.copyWith(
                    fontSize: 11,
                    fontWeight: FontWeight.w400,
                    fontFeatures: DesktopType.figures,
                    color: textColor,
                  ),
                ),
              ] else ...[
                const SizedBox(width: 5),
                Text(
                  '--',
                  style: DesktopType.micro.copyWith(
                    fontSize: 11,
                    color: textColor,
                  ),
                ),
              ],
              if (chip.accountCount > 1 && showBar) ...[
                const SizedBox(width: 4),
                Text(
                  '×${chip.accountCount}',
                  style: DesktopType.micro.copyWith(
                    fontSize: 10,
                    fontFeatures: DesktopType.figures,
                    color: tokens.textMuted,
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );

    return chip.stale ? Opacity(opacity: 0.80, child: content) : content;
  }
}

final class _QuotaStatusDetailPopover extends StatelessWidget {
  const _QuotaStatusDetailPopover({
    required this.chips,
    required this.rawItems,
    required this.focusedProviderId,
    required this.loading,
    required this.error,
    required this.lastFetchedAt,
    required this.onRefresh,
    required this.onOpenUsage,
  });

  final List<QuotaBarChipModel> chips;
  final List<ProviderQuotaSummaryItem> rawItems;
  final String? focusedProviderId;
  final bool loading;
  final String? error;
  final DateTime? lastFetchedAt;
  final VoidCallback onRefresh;
  final VoidCallback onOpenUsage;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final items = buildVisibleQuotaItems(rawItems);
    return Padding(
      padding: const EdgeInsets.all(12),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Text(
                '模型额度',
                style: DesktopType.ui.copyWith(fontWeight: FontWeight.w600),
              ),
              const SizedBox(width: 6),
              if (loading)
                Text(
                  '同步中',
                  style: DesktopType.micro.copyWith(color: tokens.textMuted),
                ),
              const Spacer(),
              DesktopButton.icon(
                tooltip: '刷新缓存快照',
                size: 24,
                onPressed: onRefresh,
                child: const DesktopIcon(DesktopGlyph.refresh, size: 13),
              ),
            ],
          ),
          const SizedBox(height: 8),
          if (error != null && items.isEmpty)
            Text(
              '额度暂不可用：$error',
              style: DesktopType.caption.copyWith(color: tokens.textMuted),
            )
          else if (items.isEmpty)
            Text(
              '暂无已配置的模型额度读数。',
              style: DesktopType.caption.copyWith(color: tokens.textMuted),
            )
          else
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 280),
              child: SingleChildScrollView(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (final item in items) ...[
                      _DetailAccountRow(
                        item: item,
                        highlighted: item.providerId == focusedProviderId,
                      ),
                      const SizedBox(height: 6),
                    ],
                  ],
                ),
              ),
            ),
          const SizedBox(height: 6),
          const Divider(height: 1),
          const SizedBox(height: 6),
          DesktopButton(
            height: 28,
            onPressed: onOpenUsage,
            child: const Text('查看完整用量与账单 →'),
          ),
        ],
      ),
    );
  }
}

final class _DetailAccountRow extends StatelessWidget {
  const _DetailAccountRow({
    required this.item,
    required this.highlighted,
  });

  final ProviderQuotaSummaryItem item;
  final bool highlighted;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final display = resolveQuotaAccountDisplay(item);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: highlighted
            ? tokens.primary.withValues(alpha: 0.10)
            : tokens.surfaceWell.withValues(alpha: 0.65),
        borderRadius: BorderRadius.circular(DesktopRadius.md),
      ),
      child: Row(
        children: [
          DesktopModelBrandIcon(
            provider: item.providerType,
            providerLabel: item.providerName,
            size: 14,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  display.accountLabel.isNotEmpty
                      ? '${item.providerName} · ${display.accountLabel}'
                      : item.providerName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.caption.copyWith(
                    fontWeight: FontWeight.w500,
                    color: tokens.textPrimary,
                  ),
                ),
                if (item.error?.isNotEmpty == true)
                  Text(
                    item.error!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: DesktopType.micro.copyWith(
                      color: tokens.semantic(DesktopTone.warning).foreground,
                    ),
                  ),
              ],
            ),
          ),
          if (display.isActive)
            Text(
              '当前',
              style: DesktopType.micro.copyWith(color: tokens.primary),
            ),
        ],
      ),
    );
  }
}
