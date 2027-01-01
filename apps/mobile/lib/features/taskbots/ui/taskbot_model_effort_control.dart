part of 'taskbot_model_selector.dart';

class _EffortControl extends StatefulWidget {
  const _EffortControl({
    super.key,
    this.showResetToDefault = false,
    required this.model,
    required this.efforts,
    required this.effort,
    required this.onChanged,
  });
  final bool showResetToDefault;
  final RuntimeModelOptionModel model;
  final List<String> efforts;
  final String? effort;
  final ValueChanged<String?> onChanged;

  @override
  State<_EffortControl> createState() => _EffortControlState();
}

class _EffortControlState extends State<_EffortControl> {
  int? _preview;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;

    final options = [
      SessionRuntimeReasoningOption(value: null, label: context.tr('默认')),
      for (final value in widget.efforts)
        SessionRuntimeReasoningOption(
          value: value,
          label: reasoningEffortLabelForModel(widget.model, value),
        ),
    ];
    final current = widget.efforts.contains(widget.effort)
        ? widget.effort
        : null;
    final previewOpt = _preview == null
        ? options.firstWhere((o) => o.value == current)
        : options[_preview!];
    final previewVal = previewOpt.value;
    final isUltra = previewVal?.toLowerCase() == 'ultra';
    final activeAccent = isUltra
        ? SessionRuntimeControlPanel.resolveUltraAccent(tokens)
        : SessionRuntimeControlPanel.resolveStandardAccent(tokens);
    final valueLabel = (previewVal == null || previewVal.isEmpty)
        ? previewOpt.label
        : UsageText.reasoningEffortToken(previewVal);

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        const SizedBox(height: 6),
        Divider(
          height: 0.5,
          thickness: 0.5,
          color: tokens.border.withValues(alpha: 0.45),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(2, 8, 2, 0),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      context.tr('推理等级'),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: tokens.textSecondary,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  if (widget.showResetToDefault &&
                      previewVal != null &&
                      previewVal.isNotEmpty) ...[
                    const SizedBox(width: 8),
                    InkWell(
                      borderRadius: BorderRadius.circular(6),
                      onTap: () {
                        setState(() => _preview = null);
                        widget.onChanged(null);
                      },
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(
                          minHeight: 30,
                          minWidth: 44,
                          maxWidth: 104,
                        ),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 6,
                            vertical: 4,
                          ),
                          child: Center(
                            widthFactor: 1,
                            heightFactor: 1,
                            child: Text(
                              context.tr('恢复默认'),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: Theme.of(context).textTheme.labelSmall
                                  ?.copyWith(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w500,
                                    color: tokens.textMuted,
                                  ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ],
                  SizedBox(width: widget.showResetToDefault ? 8 : 6),
                  Flexible(
                    flex: 0,
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 110),
                      child: Text(
                        valueLabel,
                        key: const ValueKey('taskbot-reasoning-value'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        textAlign: TextAlign.end,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          fontWeight:
                              widget.showResetToDefault && previewVal == null
                              ? FontWeight.w600
                              : FontWeight.w800,
                          color: previewVal != null
                              ? activeAccent
                              : widget.showResetToDefault
                              ? tokens.textMuted
                              : tokens.textSecondary,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              SessionRuntimeReasoningSlider(
                options: options,
                selectedEffort: current,
                activeColor: activeAccent,
                gradientColors:
                    SessionRuntimeControlPanel.resolveReasoningGradient(
                      tokens,
                      ultra: isUltra,
                    ),
                alwaysShowParticles: true,
                compact: true,
                fastEnabled: false,
                enabled: true,
                onPreviewIndex: (index) => setState(() => _preview = index),
                onChanged: (value) {
                  setState(() => _preview = null);
                  widget.onChanged(value);
                },
              ),
            ],
          ),
        ),
      ],
    );
  }
}
