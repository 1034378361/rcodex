part of 'session_runtime_unified_panel_view.dart';

extension _PanelOptions on _SessionRuntimeUnifiedPanelState {
  String? _normalizedEffort(String? effort) {
    final normalized = effort?.trim();
    return normalized == null || normalized.isEmpty ? null : normalized;
  }

  bool _sameReasoningOptions(
    List<SessionRuntimeReasoningOption> previous,
    List<SessionRuntimeReasoningOption> next,
  ) {
    if (identical(previous, next)) return true;
    if (previous.length != next.length) return false;
    for (var i = 0; i < previous.length; i += 1) {
      if (previous[i].value != next[i].value ||
          previous[i].label != next[i].label) {
        return false;
      }
    }
    return true;
  }

  SessionRuntimeReasoningOption? get _selectedOption {
    final previewIndex = _previewReasoningIndex;
    if (previewIndex != null && previewIndex < widget.reasoningOptions.length) {
      return widget.reasoningOptions[previewIndex];
    }
    for (final option in widget.reasoningOptions) {
      if (option.value == _reasoningEffort) return option;
    }
    return null;
  }

  List<Widget> _footer(
    BuildContext context,
    bool showModels,
    bool hasReasoning,
  ) {
    final tokens = context.appThemeTokens;
    final selectedOption = _selectedOption;
    final activeEffortValue = selectedOption?.value ?? _reasoningEffort;
    final isUltra = activeEffortValue?.toLowerCase() == 'ultra';
    final activeAccent = isUltra
        ? SessionRuntimeControlPanel.resolveUltraAccent(tokens)
        : tokens.primary;

    return [
      if (showModels) ...[
        const SizedBox(height: 6),
        Divider(
          height: 0.5,
          thickness: 0.5,
          color: tokens.border.withValues(alpha: 0.45),
        ),
      ],
      Padding(
        padding: const EdgeInsets.fromLTRB(2, 10, 2, 0),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    context.tr(hasReasoning ? '推理等级' : '速度'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: tokens.textSecondary,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                if (widget.supportsFast) ...[
                  _FastChipButton(
                    selected: _fastEnabled,
                    enabled: widget.enabled,
                    onTap: _toggleFast,
                  ),
                  const SizedBox(width: 6),
                ],
                Flexible(
                  flex: 0,
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 110),
                    child: Text(
                      hasReasoning
                          ? (selectedOption != null
                                ? (selectedOption.value == null ||
                                          selectedOption.value!.isEmpty
                                      ? selectedOption.label
                                      : UsageText.reasoningEffortToken(
                                          selectedOption.value,
                                        ))
                                : context.trCompact('默认'))
                          : (_fastEnabled
                                ? context.tr('快速')
                                : context.tr('标准')),
                      key: const ValueKey('session-runtime-reasoning-value'),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      textAlign: TextAlign.end,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: hasReasoning
                            ? (selectedOption != null
                                  ? activeAccent
                                  : tokens.textSecondary)
                            : (_fastEnabled
                                  ? SessionRuntimeControlPanel.resolveStandardAccent(
                                      tokens,
                                    )
                                  : tokens.textSecondary),
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ),
              ],
            ),
            if (hasReasoning) ...[
              const SizedBox(height: 4),
              SessionRuntimeReasoningSlider(
                options: widget.reasoningOptions,
                selectedEffort: _reasoningEffort,
                activeColor: activeAccent,
                gradientColors:
                    SessionRuntimeControlPanel.resolveReasoningGradient(
                      tokens,
                      ultra: isUltra,
                    ),
                alwaysShowParticles: true,
                compact: true,
                fastEnabled: _fastEnabled,
                enabled: widget.enabled,
                onPreviewIndex: _previewReasoning,
                onChanged: _selectReasoning,
              ),
            ],
          ],
        ),
      ),
    ];
  }
}

class _UnifiedModelRow extends StatelessWidget {
  const _UnifiedModelRow({
    required this.label,
    required this.brandKey,
    required this.effortBadge,
    required this.isUltra,
    required this.supportsFast,
    required this.fastActive,
    required this.selected,
    required this.enabled,
    required this.onTap,
  });

  final String label;
  final String brandKey;
  final String? effortBadge;
  final bool isUltra;
  final bool supportsFast;
  final bool fastActive;
  final bool selected;
  final bool enabled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final bgColor = selected
        ? SessionRuntimeControlPanel.selectedFill(tokens)
        : Colors.transparent;
    final effortColor = isUltra
        ? SessionRuntimeControlPanel.resolveUltraAccent(tokens)
        : tokens.primary;

    return Semantics(
      button: true,
      selected: selected,
      enabled: enabled,
      child: Material(
        color: bgColor,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: enabled ? onTap : null,
          borderRadius: BorderRadius.circular(12),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10),
            child: Row(
              children: [
                ProviderBrandMark(
                  brandKey: brandKey,
                  size: 15,
                  selected: selected,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Flexible(
                        child: Text(
                          label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.bodySmall
                              ?.copyWith(
                                color: tokens.textPrimary,
                                fontWeight: selected
                                    ? FontWeight.w700
                                    : FontWeight.w500,
                              ),
                        ),
                      ),
                      if (effortBadge != null) ...[
                        const SizedBox(width: 6),
                        Text(
                          effortBadge!,
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                color: effortColor,
                                fontWeight: FontWeight.w700,
                              ),
                        ),
                      ],
                    ],
                  ),
                ),
                if (supportsFast || fastActive) ...[
                  const SizedBox(width: 6),
                  Container(
                    padding: fastActive
                        ? const EdgeInsets.symmetric(horizontal: 6, vertical: 2)
                        : EdgeInsets.zero,
                    decoration: fastActive
                        ? BoxDecoration(
                            color: tokens.primarySoft,
                            borderRadius: BorderRadius.circular(999),
                          )
                        : null,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.bolt_rounded,
                          size: 14,
                          color: fastActive ? tokens.primary : tokens.textMuted,
                        ),
                        if (fastActive) ...[
                          const SizedBox(width: 1),
                          Text(
                            context.tr('Fast'),
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(
                                  color: tokens.primary,
                                  fontWeight: FontWeight.w700,
                                ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _FastChipButton extends StatelessWidget {
  const _FastChipButton({
    required this.selected,
    required this.enabled,
    required this.onTap,
  });

  final bool selected;
  final bool enabled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final fg = selected ? tokens.primary : tokens.textSecondary;
    final bg = selected ? tokens.primarySoft : tokens.surfaceSoft;
    return Tooltip(
      message: '${context.tr('快速')} · ${context.tr('响应更快，用量更高')}',
      child: Semantics(
        button: true,
        enabled: enabled,
        toggled: selected,
        label: context.tr('快速'),
        child: Material(
          color: bg,
          borderRadius: BorderRadius.circular(999),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            key: const ValueKey('session-runtime-fast-toggle'),
            onTap: enabled ? onTap : null,
            borderRadius: BorderRadius.circular(999),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(Icons.bolt_rounded, size: 14, color: fg),
                  const SizedBox(width: 2),
                  Text(
                    context.tr('Fast'),
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: fg,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
