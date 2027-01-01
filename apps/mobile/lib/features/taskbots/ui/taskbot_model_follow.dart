part of 'taskbot_model_selector.dart';

class _FollowTrigger extends StatelessWidget {
  const _FollowTrigger({
    super.key,
    required this.selector,
    required this.open,
    required this.onTap,
  });
  final TaskBotModelSelector selector;
  final bool open;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final theme = Theme.of(context);
    final follow = selector.follow!;
    final selected = follow.selected;
    final duration = Duration(
      milliseconds: MediaQuery.disableAnimationsOf(context) ? 0 : 150,
    );
    final radius = BorderRadius.circular(10);
    return AnimatedOpacity(
      duration: duration,
      curve: Curves.easeOutCubic,
      opacity: selector.enabled || selector.busy ? 1 : .45,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          key: const ValueKey('side-model-trigger'),
          borderRadius: radius,
          onTap: selector.enabled ? onTap : null,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44, minWidth: 44),
            child: Center(
              widthFactor: 1,
              heightFactor: 1,
              child: AnimatedContainer(
                duration: duration,
                curve: Curves.easeOutCubic,
                decoration: BoxDecoration(
                  borderRadius: radius,
                  color: open
                      ? t.surface.withValues(
                          alpha: theme.brightness == Brightness.dark
                              ? .65
                              : .85,
                        )
                      : Colors.transparent,
                ),
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (selected &&
                        !ProviderIcon.hasKnownBrand(selector.brandKey))
                      Icon(Icons.link_rounded, size: 15, color: t.textMuted)
                    else
                      ProviderBrandMark(
                        brandKey: selector.brandKey,
                        size: 15,
                        selected: !selected,
                      ),
                    const SizedBox(width: 6),
                    Flexible(
                      child: Text.rich(
                        TextSpan(
                          children: [
                            if (selected && follow.label.isNotEmpty)
                              TextSpan(
                                text: '${context.tr("跟随")} · ',
                                style: TextStyle(
                                  color: t.textMuted,
                                  fontWeight: FontWeight.w500,
                                ),
                              ),
                            TextSpan(
                              text: selected
                                  ? (follow.label.isEmpty
                                        ? context.tr('跟随目标')
                                        : follow.label)
                                  : selector.modelTitle,
                            ),
                          ],
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.bodySmall?.copyWith(
                          fontWeight: selected
                              ? FontWeight.w600
                              : FontWeight.w700,
                          color: selected ? t.textSecondary : t.textPrimary,
                        ),
                      ),
                    ),
                    if (!selected && selector.effortToken != null) ...[
                      const SizedBox(width: 5),
                      ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 52),
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Text(
                            selector.effortToken!,
                            style: theme.textTheme.labelSmall?.copyWith(
                              fontWeight: FontWeight.w700,
                              color: selector.effortColor,
                            ),
                          ),
                        ),
                      ),
                    ],
                    const SizedBox(width: 2),
                    if (selector.busy)
                      const SizedBox.square(
                        dimension: 14,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    else
                      Icon(
                        open
                            ? Icons.expand_less_rounded
                            : Icons.expand_more_rounded,
                        size: 16,
                        color: selected ? t.textMuted : t.textSecondary,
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
}

class _FollowRow extends StatelessWidget {
  const _FollowRow({required this.option});
  final ModelFollowOption option;
  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final text = Theme.of(context).textTheme;
    final key = ProviderIcon.resolveModelBrandKey(option.label);
    final selected = option.selected;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Semantics(
          selected: selected,
          button: true,
          child: Material(
            color: selected
                ? SessionRuntimeControlPanel.selectedFill(t)
                : Colors.transparent,
            borderRadius: BorderRadius.circular(12),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              key: const ValueKey('side-follow'),
              onTap: option.onTap,
              child: Container(
                constraints: const BoxConstraints(minHeight: 44),
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 7,
                ),
                child: Row(
                  children: [
                    if (ProviderIcon.hasKnownBrand(key))
                      ProviderBrandMark(
                        brandKey: key,
                        size: 15,
                        selected: selected,
                      )
                    else
                      Icon(
                        Icons.link_rounded,
                        size: 16,
                        color: selected ? t.primary : t.textSecondary,
                      ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            context.tr('跟随目标'),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: text.bodySmall?.copyWith(
                              fontSize: 12.5,
                              height: 1.25,
                              fontWeight: selected
                                  ? FontWeight.w700
                                  : FontWeight.w600,
                              color: t.textPrimary,
                            ),
                          ),
                          const SizedBox(height: 1.5),
                          Text(
                            context
                                .tr('当前：{model}')
                                .replaceFirst(
                                  '{model}',
                                  option.label.isEmpty
                                      ? context.tr('由目标自动决定')
                                      : option.label,
                                ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: text.labelSmall?.copyWith(
                              fontSize: 11,
                              height: 1.25,
                              fontWeight: FontWeight.w500,
                              color: t.textMuted,
                            ),
                          ),
                        ],
                      ),
                    ),
                    if (selected) ...[
                      const SizedBox(width: 8),
                      Icon(Icons.check_rounded, size: 16, color: t.primary),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
        const SizedBox(height: 6),
        Divider(
          height: .5,
          thickness: .5,
          color: t.border.withValues(alpha: .45),
        ),
        const SizedBox(height: 6),
      ],
    );
  }
}
