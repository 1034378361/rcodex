part of 'botgroup_todo_sheet.dart';

extension _TodoEditor on _TodoSheetState {
  Widget _buildEditor(BuildContext context) {
    final tokens = context.appThemeTokens;
    final brightness = Theme.of(context).brightness;
    final isDark = brightness == Brightness.dark;
    final wellBg = _wellColor(tokens, isDark);
    final chipBg = _chipSurfaceColor(tokens, isDark);
    final brandDot = AppBrandMark.resolveDotColor(tokens, brightness);
    final hasTitle = d.title.trim().isNotEmpty;
    final canSubmit = hasTitle && s.data != null && !s.savingDraft;

    final priorityBg = d.priority == 'P0' ? tokens.dangerSoft : chipBg;
    final priorityFg = switch (d.priority) {
      'P0' => tokens.danger,
      'P1' => tokens.warning,
      _ => tokens.textMuted,
    };
    final readyTint = brandDot.withValues(alpha: isDark ? 0.14 : 0.10);

    return Padding(
      padding: const EdgeInsets.fromLTRB(14, 0, 14, 10),
      child: AnimatedContainer(
        key: ValueKey('todo-editor-$version'),
        duration: AppMotion.fast,
        curve: AppMotion.stateCurve,
        padding: const EdgeInsets.fromLTRB(14, 10, 10, 8),
        decoration: BoxDecoration(
          color: wellBg,
          borderRadius: BorderRadius.circular(AppModalStyle.sheetSectionRadius),
          border: Border.all(
            width: 1,
            color: editorFocused
                ? (isDark
                      ? Colors.white.withValues(alpha: 0.14)
                      : tokens.primary.withValues(alpha: 0.22))
                : Colors.transparent,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            if (d.editing != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Row(
                  children: [
                    Icon(Icons.edit_outlined, size: 13, color: tokens.primary),
                    const SizedBox(width: 5),
                    Expanded(
                      child: Text(
                        t('正在编辑待办'),
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w600,
                          color: tokens.primary,
                        ),
                      ),
                    ),
                    InkWell(
                      borderRadius: BorderRadius.circular(8),
                      onTap: s.savingDraft ? null : reset,
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 4,
                        ),
                        child: Text(
                          t('取消'),
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w600,
                                color: tokens.textMuted,
                              ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            Row(
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                Expanded(
                  child: TextFormField(
                    key: const ValueKey('todo-title-input'),
                    focusNode: focus,
                    readOnly: s.savingDraft,
                    initialValue: d.title,
                    maxLength: 120,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      fontSize: 14.5,
                      color: tokens.textPrimary,
                    ),
                    decoration: InputDecoration(
                      border: InputBorder.none,
                      enabledBorder: InputBorder.none,
                      disabledBorder: InputBorder.none,
                      focusedBorder: InputBorder.none,
                      filled: false,
                      fillColor: Colors.transparent,
                      isDense: true,
                      contentPadding: const EdgeInsets.symmetric(vertical: 6),
                      hintText: t('记录灵感或 Bug…'),
                      hintStyle: Theme.of(context).textTheme.bodyMedium
                          ?.copyWith(fontSize: 14.5, color: tokens.textMuted),
                      counterText: '',
                    ),
                    onChanged: (v) => _updateState(() => d.title = v),
                    onFieldSubmitted: (_) => unawaited(save()),
                  ),
                ),
                Semantics(
                  button: true,
                  label: t('保存'),
                  child: Material(
                    color: Colors.transparent,
                    child: InkWell(
                      key: const ValueKey('todo-submit-btn'),
                      borderRadius: BorderRadius.circular(999),
                      onTap: canSubmit ? () => unawaited(save()) : null,
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(
                          minWidth: 44,
                          minHeight: 44,
                        ),
                        child: Center(
                          widthFactor: 1,
                          heightFactor: 1,
                          child: Container(
                            width: 30,
                            height: 30,
                            decoration: BoxDecoration(
                              color: hasTitle
                                  ? tokens.primary
                                  : tokens.border.withValues(alpha: 0.55),
                              shape: BoxShape.circle,
                            ),
                            child: Center(
                              child: s.savingDraft
                                  ? SizedBox.square(
                                      dimension: 14,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 1.8,
                                        color: Theme.of(
                                          context,
                                        ).colorScheme.onPrimary,
                                      ),
                                    )
                                  : Icon(
                                      d.editing == null
                                          ? Icons.arrow_upward_rounded
                                          : Icons.check_rounded,
                                      size: 16,
                                      color: hasTitle
                                          ? Theme.of(
                                              context,
                                            ).colorScheme.onPrimary
                                          : tokens.textMuted,
                                    ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
            Container(
              height: 0.5,
              margin: const EdgeInsets.only(top: 4),
              color: AppModalStyle.innerDividerColor(tokens),
            ),
            Row(
              children: [
                Expanded(
                  child: SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      spacing: 6,
                      children: [
                        _buildComposerChip(
                          context,
                          buttonKey: const ValueKey('todo-draft-category'),
                          leading: Icon(
                            d.category == 'bug'
                                ? Icons.bug_report_outlined
                                : Icons.lightbulb_outline,
                            size: 13,
                            color: d.category == 'bug'
                                ? tokens.danger
                                : tokens.textSecondary,
                          ),
                          label: t(d.category),
                          bg: d.category == 'bug' ? tokens.dangerSoft : chipBg,
                          fg: d.category == 'bug'
                              ? tokens.danger
                              : tokens.textSecondary,
                          fontWeight: d.category == 'bug'
                              ? FontWeight.w600
                              : FontWeight.w500,
                          elevated: d.category != 'bug',
                          isDark: isDark,
                          onTap: s.savingDraft
                              ? null
                              : () {
                                  AppHaptics.tick();
                                  _updateState(
                                    () => d.category = d.category == 'idea'
                                        ? 'bug'
                                        : 'idea',
                                  );
                                },
                        ),
                        _buildComposerChip(
                          context,
                          buttonKey: const ValueKey('todo-draft-priority'),
                          label: d.priority,
                          bg: priorityBg,
                          fg: priorityFg,
                          fontWeight: d.priority == 'P2'
                              ? FontWeight.w500
                              : FontWeight.w600,
                          elevated: d.priority != 'P0',
                          isDark: isDark,
                          onTap: s.savingDraft ? null : _cycleDraftPriority,
                        ),
                        if (d.editing == null)
                          _buildComposerChip(
                            context,
                            buttonKey: const ValueKey('todo-draft-ready'),
                            leading: Container(
                              width: 6,
                              height: 6,
                              decoration: BoxDecoration(
                                color: d.ready ? brandDot : Colors.transparent,
                                shape: BoxShape.circle,
                                border: d.ready
                                    ? null
                                    : Border.all(
                                        color: tokens.textMuted,
                                        width: 1.3,
                                      ),
                              ),
                            ),
                            label: t(d.ready ? 'ready' : 'note'),
                            bg: d.ready ? readyTint : chipBg,
                            fg: d.ready
                                ? tokens.textPrimary
                                : tokens.textSecondary,
                            fontWeight: d.ready
                                ? FontWeight.w600
                                : FontWeight.w500,
                            elevated: !d.ready,
                            isDark: isDark,
                            onTap: s.savingDraft
                                ? null
                                : () {
                                    AppHaptics.tick();
                                    _updateState(() => d.ready = !d.ready);
                                  },
                          ),
                      ],
                    ),
                  ),
                ),
                IconButton(
                  key: const ValueKey('todo-draft-details-toggle'),
                  tooltip: t('说明'),
                  constraints: const BoxConstraints(
                    minWidth: 44,
                    minHeight: 44,
                  ),
                  onPressed: () {
                    AppHaptics.tick();
                    _updateState(() => d.details = !d.details);
                  },
                  icon: Icon(
                    d.details ? Icons.expand_less_rounded : Icons.notes_rounded,
                    size: 17,
                    color: d.details || d.description.trim().isNotEmpty
                        ? tokens.primary
                        : tokens.textMuted,
                  ),
                ),
              ],
            ),
            if (d.details) ...[
              Container(
                height: 0.5,
                color: AppModalStyle.innerDividerColor(tokens),
              ),
              TextFormField(
                key: const ValueKey('todo-details-input'),
                initialValue: d.description,
                readOnly: s.savingDraft,
                maxLines: 4,
                minLines: 2,
                maxLength: 1000,
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  fontSize: 13,
                  color: tokens.textPrimary,
                ),
                decoration: InputDecoration(
                  border: InputBorder.none,
                  enabledBorder: InputBorder.none,
                  disabledBorder: InputBorder.none,
                  focusedBorder: InputBorder.none,
                  filled: false,
                  fillColor: Colors.transparent,
                  isDense: true,
                  contentPadding: const EdgeInsets.only(top: 8, bottom: 4),
                  hintText: t('补充说明（选填）'),
                  hintStyle: Theme.of(context).textTheme.bodySmall?.copyWith(
                    fontSize: 13,
                    color: tokens.textMuted,
                  ),
                  counterText: '',
                ),
                onChanged: (v) => d.description = v,
              ),
            ],
          ],
        ),
      ),
    );
  }

  /// 录入舱底部柔方轻浮片（r8 圆角，与下方全圆筛选条形成几何区分）。
  Widget _buildComposerChip(
    BuildContext context, {
    Key? buttonKey,
    Widget? leading,
    required String label,
    required Color bg,
    required Color fg,
    required FontWeight fontWeight,
    required bool elevated,
    required bool isDark,
    VoidCallback? onTap,
  }) {
    final tokens = context.appThemeTokens;
    return Semantics(
      button: true,
      label: label,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          key: buttonKey,
          borderRadius: BorderRadius.circular(8),
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44, minWidth: 44),
            child: Align(
              alignment: Alignment.topCenter,
              heightFactor: 1,
              widthFactor: 1,
              child: Container(
                constraints: const BoxConstraints(minHeight: 26),
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                decoration: BoxDecoration(
                  color: bg,
                  borderRadius: BorderRadius.circular(8),
                  boxShadow: elevated ? _chipShadow(tokens, isDark) : null,
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (leading != null) ...[leading, const SizedBox(width: 5)],
                    Text(
                      label,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        fontSize: 11.5,
                        fontWeight: fontWeight,
                        color: fg,
                        fontFeatures: const [FontFeature.tabularFigures()],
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
}
