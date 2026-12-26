part of 'dispatch_sheet.dart';

extension _DispatchQuickForwardSheetSections on _DispatchQuickForwardSheetState {
  Widget _buildSearchField(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
      child: TextField(
        key: const ValueKey('dispatch-search'),
        controller: _searchController,
        enabled: !_sending,
        onChanged: (val) => _updateState(() => _query = val),
        style: Theme.of(context).textTheme.bodySmall?.copyWith(
          fontSize: 13,
          color: tokens.textPrimary,
        ),
        decoration: InputDecoration(
          isDense: true,
          constraints: const BoxConstraints(minHeight: 36),
          contentPadding: const EdgeInsets.symmetric(
            horizontal: 12,
            vertical: 7,
          ),
          hintText: context.tr('筛选协作群'),
          hintStyle: Theme.of(context).textTheme.bodySmall?.copyWith(
            fontSize: 13,
            color: tokens.textMuted,
          ),
          prefixIconConstraints: const BoxConstraints(
            minWidth: 36,
            minHeight: 36,
          ),
          prefixIcon: Icon(
            Icons.search_rounded,
            size: 18,
            color: tokens.textMuted,
          ),
          suffixIcon: _query.isNotEmpty
              ? IconButton(
                  tooltip: context.tr('清空筛选'),
                  constraints: const BoxConstraints(
                    minWidth: 44,
                    minHeight: 44,
                  ),
                  icon: Icon(
                    Icons.close_rounded,
                    size: 16,
                    color: tokens.textMuted,
                  ),
                  onPressed: () {
                    _searchController.clear();
                    _updateState(() => _query = '');
                  },
                )
              : null,
          filled: true,
          fillColor: tokens.surfaceSoft,
          border: OutlineInputBorder(
            borderRadius: BorderRadius.circular(999),
            borderSide: BorderSide.none,
          ),
          enabledBorder: OutlineInputBorder(
            borderRadius: BorderRadius.circular(999),
            borderSide: BorderSide.none,
          ),
          focusedBorder: OutlineInputBorder(
            borderRadius: BorderRadius.circular(999),
            borderSide: BorderSide(
              color: tokens.primary.withValues(alpha: 0.45),
              width: 1.5,
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildToggleRow(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 2),
      child: Wrap(
        spacing: 12,
        runSpacing: 0,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          _DispatchLightCheckbox(
            label: context.tr('完成后自动回传'),
            value: _autoCallback,
            enabled: !_sending,
            onChanged: (v) => _updateState(() {
              _autoCallback = v;
              if (!v) _wakeSourceBot = false;
            }),
          ),
          _DispatchLightCheckbox(
            label: context.tr('回传后自动唤醒继续'),
            value: _autoCallback && _wakeSourceBot,
            enabled: !_sending && _autoCallback,
            onChanged: (v) => _updateState(() => _wakeSourceBot = v),
          ),
        ],
      ),
    );
  }

  Widget _buildGroupListArea(
    BuildContext context, {
    required bool isEmptyAll,
    required List<BotGroupDispatchTargetSummary> filtered,
    required List<BotGroupDispatchTargetSummary> recommendedList,
    required List<BotGroupDispatchTargetSummary> otherList,
  }) {
    final tokens = context.appThemeTokens;
    if (_loadingGroups) {
      return Padding(
        padding: const EdgeInsets.fromLTRB(12, 4, 12, 8),
        child: Column(
          spacing: 4,
          children: [
            for (var i = 0; i < 4; i += 1)
              Container(
                height: 48,
                decoration: BoxDecoration(
                  color: tokens.motion.skeletonBase,
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
          ],
        ),
      );
    }
    if (isEmptyAll) {
      return Padding(
        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 28),
        child: Text(
          context.tr('暂无可转发的协作群'),
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
            fontSize: 13,
            color: tokens.textMuted,
          ),
        ),
      );
    }
    if (filtered.isEmpty) {
      return Padding(
        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              context.tr('没有匹配的协作群'),
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                fontSize: 13,
                color: tokens.textMuted,
              ),
            ),
            const SizedBox(height: 6),
            TextButton(
              style: TextButton.styleFrom(minimumSize: const Size(88, 44)),
              onPressed: () {
                _searchController.clear();
                _updateState(() => _query = '');
              },
              child: Text(context.tr('清空筛选')),
            ),
          ],
        ),
      );
    }

    final showGroupDivider = recommendedList.isNotEmpty && otherList.isNotEmpty;
    return ConstrainedBox(
      constraints: BoxConstraints(maxHeight: _adjustExpanded ? 164 : 316),
      child: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.only(bottom: 4),
        children: [
          if (showGroupDivider)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 2, 16, 3),
              child: Text(
                context.tr('匹配'),
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  fontSize: 11,
                  fontWeight: FontWeight.w600,
                  color: tokens.textMuted,
                ),
              ),
            ),
          for (final g in recommendedList)
            _buildGroupTile(context, g, recommended: true),
          if (showGroupDivider)
            Divider(
              height: 8,
              thickness: 0.5,
              indent: 16,
              endIndent: 16,
              color: tokens.border.withValues(alpha: 0.5),
            ),
          for (final g in otherList)
            _buildGroupTile(context, g, recommended: false),
        ],
      ),
    );
  }

  Widget _buildAdjustSection(
    BuildContext context, {
    required Color hairlineColor,
    required List<BotGroupDispatchTargetSummary> filtered,
    required BotGroupDispatchTargetSummary? currentTarget,
  }) {
    final tokens = context.appThemeTokens;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Divider(height: 1, thickness: 0.5, color: hairlineColor),
        InkWell(
          key: const ValueKey('dispatch-adjust-toggle'),
          onTap: _sending
              ? null
              : () => _updateState(() {
                  _adjustExpanded = !_adjustExpanded;
                  if (_adjustExpanded &&
                      _selectedGroupId.isEmpty &&
                      filtered.isNotEmpty) {
                    _selectedGroupId = filtered.first.groupId;
                  }
                }),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 46),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
              child: Row(
                children: [
                  Text(
                    context.tr('微调内容 / @成员'),
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      fontSize: 13,
                      fontWeight: FontWeight.w500,
                      color: tokens.textSecondary,
                    ),
                  ),
                  if (!_adjustExpanded && _dirty) ...[
                    const SizedBox(width: 8),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 7,
                        vertical: 2,
                      ),
                      decoration: BoxDecoration(
                        color: tokens.primarySoft,
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: Text(
                        context.tr('已微调'),
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                          color: tokens.primary,
                        ),
                      ),
                    ),
                  ],
                  const Spacer(),
                  AnimatedRotation(
                    turns: _adjustExpanded ? 0.5 : 0,
                    duration: AppMotion.resolveCrossFade(
                      context,
                      normal: AppMotion.fast,
                    ),
                    child: Icon(
                      Icons.keyboard_arrow_down_rounded,
                      size: 19,
                      color: tokens.textMuted,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
        SpringAccordion(
          expanded: _adjustExpanded,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: 10,
              children: [
                TextField(
                  key: const ValueKey('dispatch-content'),
                  controller: _contentController,
                  enabled: !_sending,
                  minLines: 2,
                  maxLines: 5,
                  onChanged: (_) => _updateState(() => _dirty = true),
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    fontSize: 13.5,
                    height: 1.45,
                    color: tokens.textPrimary,
                  ),
                  decoration: InputDecoration(
                    hintText: context.tr('摘要'),
                    hintStyle: Theme.of(
                      context,
                    ).textTheme.bodySmall?.copyWith(color: tokens.textMuted),
                    filled: true,
                    fillColor: tokens.surfaceSoft,
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(14),
                      borderSide: BorderSide.none,
                    ),
                    enabledBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(14),
                      borderSide: BorderSide.none,
                    ),
                    focusedBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(14),
                      borderSide: BorderSide(color: tokens.primary, width: 1.5),
                    ),
                  ),
                ),
                if (currentTarget != null &&
                    currentTarget.members.isNotEmpty) ...[
                  Text(
                    context.tr('@成员'),
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w600,
                      color: tokens.textMuted,
                    ),
                  ),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      for (final entry in currentTarget.members.entries)
                        FilterChip(
                          visualDensity: VisualDensity.standard,
                          side: BorderSide.none,
                          materialTapTargetSize: MaterialTapTargetSize.padded,
                          backgroundColor: tokens.surfaceSoft,
                          selectedColor: tokens.primary,
                          checkmarkColor: Theme.of(
                            context,
                          ).colorScheme.onPrimary,
                          labelStyle: TextStyle(
                            color: _mentions.contains(entry.key)
                                ? Theme.of(context).colorScheme.onPrimary
                                : tokens.textSecondary,
                          ),
                          label: Text(
                            entry.value,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          selected: _mentions.contains(entry.key),
                          onSelected: _sending
                              ? null
                              : (selected) => _updateState(() {
                                  _dirty = true;
                                  if (selected) {
                                    _mentions.add(entry.key);
                                  } else {
                                    _mentions.remove(entry.key);
                                  }
                                }),
                        ),
                    ],
                  ),
                ],
                for (final f in _files)
                  Container(
                    padding: const EdgeInsets.only(left: 12, right: 2),
                    decoration: BoxDecoration(
                      color: tokens.surfaceSoft,
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Row(
                      children: [
                        Icon(
                          Icons.attach_file_rounded,
                          size: 15,
                          color: tokens.textMuted,
                        ),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            f.path?.split('/').last ?? context.tr('附件'),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.bodySmall
                                ?.copyWith(color: tokens.textPrimary),
                          ),
                        ),
                        IconButton(
                          tooltip: context.tr('移除'),
                          constraints: const BoxConstraints(
                            minWidth: 44,
                            minHeight: 44,
                          ),
                          icon: Icon(
                            Icons.close_rounded,
                            size: 16,
                            color: tokens.textMuted,
                          ),
                          onPressed: _sending
                              ? null
                              : () => _updateState(() {
                                  _dirty = true;
                                  _files.remove(f);
                                }),
                        ),
                      ],
                    ),
                  ),
                SizedBox(
                  width: double.infinity,
                  height: 46,
                  child: FilledButton(
                    key: const ValueKey('dispatch-submit-btn'),
                    style: FilledButton.styleFrom(
                      shape: const StadiumBorder(),
                      backgroundColor: tokens.primary,
                      foregroundColor: Theme.of(context).colorScheme.onPrimary,
                    ),
                    onPressed:
                        _sending || currentTarget == null || !_hasPayload
                        ? null
                        : () => unawaited(_dispatchToGroup(currentTarget)),
                    child: _sending
                        ? Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              SizedBox.square(
                                dimension: 16,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: Theme.of(
                                    context,
                                  ).colorScheme.onPrimary,
                                ),
                              ),
                              const SizedBox(width: 8),
                              Text(context.tr('正在转发…')),
                            ],
                          )
                        : Text(
                            currentTarget != null
                                ? '${context.tr('转发至')} ${currentTarget.name}'
                                : context.tr('选择协作群'),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildGroupTile(
    BuildContext context,
    BotGroupDispatchTargetSummary g, {
    required bool recommended,
  }) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final isSendingThis = _sending && _sendingGroupId == g.groupId;
    final isSelected = _adjustExpanded && _selectedGroupId == g.groupId;
    final highlighted = isSendingThis || isSelected;
    final dimmed = _sending && !isSendingThis;
    final hasDesc = g.description.isNotEmpty;

    final tileBg = highlighted
        ? (isDark ? tokens.surfaceRaised : tokens.primarySoft)
        : tokens.surfaceSoft.withValues(alpha: isDark ? 0.72 : 0.78);

    Widget content = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
      child: Semantics(
        button: true,
        selected: isSelected,
        label: recommended ? '${g.name} · ${context.tr('推荐')}' : g.name,
        child: Material(
          color: tileBg,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
            side: highlighted
                ? BorderSide(
                    color: tokens.primary.withValues(alpha: 0.25),
                    width: 1,
                  )
                : BorderSide.none,
          ),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            key: ValueKey('dispatch-group-${g.groupId}'),
            borderRadius: BorderRadius.circular(12),
            onTap: _sending ? null : () => _handleTapGroup(g),
            child: ConstrainedBox(
              constraints: BoxConstraints(minHeight: hasDesc ? 48 : 44),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 6.5, 10, 6.5),
                child: Row(
                  crossAxisAlignment: hasDesc
                      ? CrossAxisAlignment.start
                      : CrossAxisAlignment.center,
                  children: [
                    Container(
                      width: 6.5,
                      height: 6.5,
                      margin: EdgeInsets.only(top: hasDesc ? 5 : 0, right: 8),
                      decoration: BoxDecoration(
                        color: recommended
                            ? tokens.success
                            : tokens.textMuted.withValues(alpha: 0.45),
                        shape: BoxShape.circle,
                      ),
                    ),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Row(
                            children: [
                              Flexible(
                                child: Text(
                                  g.name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(context).textTheme.bodyMedium
                                      ?.copyWith(
                                        fontSize: 13,
                                        height: 1.2,
                                        fontWeight: FontWeight.w600,
                                        color: tokens.textPrimary,
                                      ),
                                ),
                              ),
                              if (recommended)
                                Container(
                                  margin: const EdgeInsets.only(left: 7),
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 5,
                                    vertical: 1,
                                  ),
                                  decoration: BoxDecoration(
                                    color: tokens.successSoft,
                                    borderRadius: BorderRadius.circular(6),
                                  ),
                                  child: Text(
                                    context.tr('推荐'),
                                    style: Theme.of(context)
                                        .textTheme
                                        .labelSmall
                                        ?.copyWith(
                                          fontSize: 10,
                                          fontWeight: FontWeight.w700,
                                          color: tokens.success,
                                        ),
                                  ),
                                ),
                            ],
                          ),
                          if (hasDesc)
                            Padding(
                              padding: const EdgeInsets.only(top: 1.5),
                              child: Text(
                                g.description,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: Theme.of(context).textTheme.bodySmall
                                    ?.copyWith(
                                      fontSize: 11.5,
                                      height: 1.2,
                                      color: tokens.textMuted,
                                    ),
                              ),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    SizedBox(
                      width: 24,
                      child: Align(
                        alignment: Alignment.centerRight,
                        child: isSendingThis
                            ? SizedBox.square(
                                dimension: 14.5,
                                child: CircularProgressIndicator(
                                  strokeWidth: 1.8,
                                  color: tokens.success,
                                  value: AppMotion.shouldRunAmbientLoop(context)
                                      ? null
                                      : 0.72,
                                ),
                              )
                            : !_adjustExpanded
                            ? Icon(
                                Icons.arrow_forward_rounded,
                                size: 16.5,
                                color: tokens.textSecondary,
                              )
                            : isSelected
                            ? Icon(
                                Icons.check_rounded,
                                size: 17,
                                color: tokens.success,
                              )
                            : null,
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

    if (dimmed) {
      content = Opacity(opacity: 0.45, child: content);
    }
    return content;
  }
}

class _DispatchLightCheckbox extends StatelessWidget {
  const _DispatchLightCheckbox({
    required this.label,
    required this.value,
    required this.enabled,
    required this.onChanged,
  });

  final String label;
  final bool value;
  final bool enabled;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    // 暗色模式亮绿底强制使用 onDarkAction 深色勾，严禁白勾压亮绿。
    final checkColor = isDark ? tokens.onDarkAction : Colors.white;

    Widget row = Semantics(
      checked: value,
      enabled: enabled,
      label: label,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          borderRadius: BorderRadius.circular(8),
          onTap: enabled ? () => onChanged(!value) : null,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 10),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 17,
                    height: 17,
                    decoration: BoxDecoration(
                      color: value ? tokens.success : Colors.transparent,
                      borderRadius: BorderRadius.circular(5),
                      border: value
                          ? null
                          : Border.all(
                              color: tokens.textMuted.withValues(alpha: 0.55),
                              width: 1.5,
                            ),
                    ),
                    child: value
                        ? Icon(
                            Icons.check_rounded,
                            size: 12.5,
                            color: checkColor,
                          )
                        : null,
                  ),
                  const SizedBox(width: 7),
                  Text(
                    label,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w500,
                      color: value ? tokens.textPrimary : tokens.textSecondary,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );

    if (!enabled) {
      row = Opacity(opacity: 0.42, child: row);
    }
    return row;
  }
}
