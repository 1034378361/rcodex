part of 'needs_input_drawer.dart';

extension _NeedsInputCardBuilder on _DesktopNeedsInputDrawerState {
  Widget _buildCard(
    RcodexDesktopTokens tokens,
    NeedsInputItemModel item,
    DesktopNeedsInputStore store,
  ) {
    final isExpanded = _expandedId == item.id;
    final isResolving = store.isResolving(item.id);
    final isDone = _completedIds.contains(item.id);
    final isL3 = NeedsInputPolicy.isL3Risk(item);
    final isTakeover = NeedsInputPolicy.isTakeover(item);
    final canInline =
        NeedsInputPolicy.canInlineResolve(item) && store.connected;
    final warning = tokens.semantic(DesktopTone.warning);
    final danger = tokens.semantic(DesktopTone.danger);
    final badgeLabel = isL3
        ? '高危操作确认'
        : switch (item.kind) {
            'approval' => '审批',
            'input_request' => '提问',
            'botgroup_ask' => '待拍板',
            'computer_use_takeover' => '人工接管',
            _ => '待处理',
          };

    final animDuration = DesktopMotion.resolve(context, DesktopMotion.standard);
    final fadeDuration = DesktopMotion.resolve(context, DesktopMotion.fast);

    return AnimatedOpacity(
      duration: fadeDuration,
      opacity: isDone ? 0.60 : 1.0,
      child: DesktopSurface(
        elevation: DesktopElevation.l2,
        radius: DesktopRadius.xl,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InkWell(
              borderRadius: BorderRadius.circular(DesktopRadius.xl),
              onTap: () => _selectCard(item.id),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 14,
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 3,
                          ),
                          decoration: BoxDecoration(
                            color: (isL3 || isTakeover)
                                ? warning.soft
                                : tokens.surfaceWell,
                            borderRadius: BorderRadius.circular(DesktopRadius.sm),
                          ),
                          child: Text(
                            badgeLabel,
                            style: DesktopType.micro.copyWith(
                              fontSize: 11.5,
                              color: (isL3 || isTakeover)
                                  ? warning.foreground
                                  : tokens.textSecondary,
                            ),
                          ),
                        ),
                        if (item.sourceTitle.isNotEmpty) ...[
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              item.sourceTitle,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: DesktopType.micro.copyWith(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w400,
                                color: tokens.textMuted,
                              ),
                            ),
                          ),
                        ] else
                          const Spacer(),
                        Text(
                          _formatElapsed(item),
                          style: DesktopType.micro.copyWith(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w400,
                            fontFeatures: DesktopType.figures,
                            color: tokens.textMuted,
                          ),
                        ),
                        const SizedBox(width: 6),
                        AnimatedRotation(
                          duration: DesktopMotion.resolve(
                            context,
                            DesktopMotion.fast,
                          ),
                          curve: DesktopMotion.easeOut,
                          turns: isExpanded ? 0.5 : 0.0,
                          child: DesktopIcon(
                            DesktopGlyph.chevronDown,
                            size: 15,
                            color: tokens.textMuted,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Text(
                      item.title,
                      maxLines: isExpanded ? null : 1,
                      overflow: isExpanded
                          ? TextOverflow.visible
                          : TextOverflow.ellipsis,
                      style: DesktopType.ui.copyWith(
                        fontSize: 13.5,
                        fontWeight: FontWeight.w500,
                        color: tokens.textPrimary,
                      ),
                    ),
                  ],
                ),
              ),
            ),
            Builder(
              builder: (_) {
                final expandedContent = !isExpanded
                    ? const SizedBox.shrink()
                    : Padding(
                        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                        child: isDone
                            ? Row(
                                children: [
                                  DesktopIcon(
                                    DesktopGlyph.check,
                                    size: 15,
                                    color: tokens.semantic(DesktopTone.success).base,
                                  ),
                                  const SizedBox(width: 6),
                                  Text(
                                    '已处理',
                                    style: DesktopType.caption.copyWith(
                                      color: tokens.semantic(DesktopTone.success).base,
                                      fontWeight: FontWeight.w500,
                                    ),
                                  ),
                                ],
                              )
                            : Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  if (item.summary.isNotEmpty) ...[
                                    _buildSummaryWell(tokens, item.summary),
                                    const SizedBox(height: 12),
                                  ],
                                  if (!canInline || isL3 || isTakeover) ...[
                                    if (isTakeover) ...[
                                      Text(
                                        '桌面端暂不支持直接远程画面接管，请前往原会话查看进度。',
                                        style: DesktopType.caption.copyWith(
                                          color: tokens.textMuted,
                                        ),
                                      ),
                                      const SizedBox(height: 10),
                                    ],
                                    DesktopSurface(
                                      elevation: DesktopElevation.l3,
                                      radius: DesktopRadius.lg,
                                      child: DesktopButton(
                                        height: 38,
                                        onPressed: isResolving
                                            ? null
                                            : () {
                                                widget.onClose();
                                                widget.onJumpToItem(item);
                                              },
                                        child: Text(
                                          isTakeover ? '查看会话 ↗' : '前往原上下文核对 ↗',
                                        ),
                                      ),
                                    ),
                                  ] else if (item.kind == 'approval') ...[
                                    Row(
                                      children: [
                                        Expanded(
                                          child: DesktopButton(
                                            height: 36,
                                            kind: DesktopButtonKind.primary,
                                            onPressed: isResolving
                                                ? null
                                                : () => unawaited(
                                                    _submit(
                                                      item,
                                                      index: 0,
                                                      decision: 'approved',
                                                    ),
                                                  ),
                                            child: Text(
                                              isResolving ? '提交中…' : '允许一次',
                                            ),
                                          ),
                                        ),
                                        const SizedBox(width: 10),
                                        DesktopButton(
                                          height: 36,
                                          kind: DesktopButtonKind.danger,
                                          onPressed: isResolving
                                              ? null
                                              : () => unawaited(
                                                  _submit(
                                                    item,
                                                    index: 0,
                                                    decision: 'rejected',
                                                  ),
                                                ),
                                          child: Text(
                                            '拒绝',
                                            style: DesktopType.ui.copyWith(
                                              color: danger.foreground,
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                    if (item.inlinePayload.allowAlways) ...[
                                      const SizedBox(height: 8),
                                      DesktopHoldConfirmButton(
                                        label: '长按总是允许（防误触）',
                                        height: 34,
                                        enabled: !isResolving && store.connected,
                                        onConfirmed: () => unawaited(
                                          _submit(
                                            item,
                                            index: 0,
                                            decision: 'always',
                                          ),
                                        ),
                                      ),
                                    ],
                                  ] else
                                    _buildOptionsArea(tokens, item, isResolving),
                                ],
                              ),
                      );
                // 减弱动效（Duration.zero）直接跳过 AnimatedSize，避免 Flutter 3.50 布局自脏断言。
                if (animDuration == Duration.zero) return expandedContent;
                return AnimatedSize(
                  duration: animDuration,
                  curve: DesktopMotion.easeOut,
                  child: expandedContent,
                );
              },
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildSummaryWell(RcodexDesktopTokens tokens, String summary) =>
      DesktopSurface(
        elevation: DesktopElevation.well,
        radius: DesktopRadius.md,
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              summary,
              maxLines: _summaryExpanded ? null : 4,
              overflow: _summaryExpanded
                  ? TextOverflow.visible
                  : TextOverflow.ellipsis,
              style: DesktopType.caption.copyWith(
                color: tokens.textSecondary,
                height: 1.5,
              ),
            ),
            const SizedBox(height: 6),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                DesktopButton(
                  height: 22,
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                  onPressed: () =>
                      _updateView(() => _summaryExpanded = !_summaryExpanded),
                  child: Text(
                    _summaryExpanded ? '收起' : '展开全部',
                    style: DesktopType.micro.copyWith(color: tokens.textMuted),
                  ),
                ),
                const SizedBox(width: 4),
                DesktopButton(
                  height: 22,
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                  onPressed: () {
                    unawaited(Clipboard.setData(ClipboardData(text: summary)));
                    desktopToast(context, '已复制摘要');
                  },
                  child: Text(
                    '复制',
                    style: DesktopType.micro.copyWith(color: tokens.textMuted),
                  ),
                ),
              ],
            ),
          ],
        ),
      );

  Widget _buildOptionsArea(
    RcodexDesktopTokens tokens,
    NeedsInputItemModel item,
    bool isResolving,
  ) {
    final options = item.inlinePayload.options;
    final selectedIdx = _selectedOptionIndex;
    final reviewOpt = (selectedIdx != null && item.inlinePayload.review != null)
        ? item.inlinePayload.review!.optionForIndex(selectedIdx)
        : null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var i = 0; i < options.length; i++) ...[
          if (i > 0) const SizedBox(height: 6),
          InkWell(
            borderRadius: BorderRadius.circular(DesktopRadius.lg),
            onTap: isResolving
                ? null
                : () => _updateView(() => _selectedOptionIndex = i),
            child: Container(
              constraints: const BoxConstraints(minHeight: 38),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: selectedIdx == i
                    ? tokens.primary.withValues(alpha: 0.12)
                    : tokens.surfaceWell.withValues(alpha: 0.65),
                borderRadius: BorderRadius.circular(DesktopRadius.lg),
                border: selectedIdx == i
                    ? Border.all(
                        color: tokens.primary.withValues(alpha: 0.45),
                      )
                    : null,
              ),
              child: Row(
                children: [
                  DesktopIcon(
                    selectedIdx == i
                        ? DesktopGlyph.checkCircle2
                        : DesktopGlyph.circle,
                    size: 14,
                    color: selectedIdx == i ? tokens.primary : tokens.textMuted,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      options[i],
                      style: DesktopType.caption.copyWith(
                        color: tokens.textPrimary,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
        if (reviewOpt != null) ...[
          const SizedBox(height: 10),
          DesktopSurface(
            elevation: DesktopElevation.well,
            radius: DesktopRadius.md,
            padding: const EdgeInsets.all(10),
            child: Text(
              '→ ${reviewOpt.nextTargetName} · ${reviewOpt.nextTaskPreview}',
              style: DesktopType.caption.copyWith(color: tokens.textSecondary),
            ),
          ),
        ],
        const SizedBox(height: 12),
        DesktopButton(
          height: 38,
          kind: DesktopButtonKind.primary,
          onPressed: (isResolving || selectedIdx == null || !widget.store.connected)
              ? null
              : () => unawaited(_submit(item, index: selectedIdx)),
          child: Text(isResolving ? '提交中…' : '确认提交'),
        ),
      ],
    );
  }

  String _formatElapsed(NeedsInputItemModel item) {
    final now = DateTime.now();
    final expires = DateTime.tryParse(item.expiresAt ?? '');
    if (expires != null) {
      final remSec = expires.difference(now).inSeconds.clamp(0, 86400 * 7);
      final mm = (remSec ~/ 60).toString().padLeft(2, '0');
      final ss = (remSec % 60).toString().padLeft(2, '0');
      return '$mm:$ss';
    }
    final created = DateTime.tryParse(item.createdAt ?? '');
    if (created != null) {
      final diffSec = now.difference(created).inSeconds.clamp(0, 86400 * 7);
      final mm = (diffSec ~/ 60).toString().padLeft(2, '0');
      final ss = (diffSec % 60).toString().padLeft(2, '0');
      return '$mm:$ss';
    }
    return '';
  }
}

final class _FilterCapsule extends StatelessWidget {
  const _FilterCapsule({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final child = InkWell(
      borderRadius: BorderRadius.circular(DesktopRadius.pill),
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
        child: Text(
          label,
          style: DesktopType.caption.copyWith(
            fontFeatures: DesktopType.figures,
            fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
            color: selected ? tokens.textPrimary : tokens.textMuted,
          ),
        ),
      ),
    );
    return selected
        ? DesktopSurface(
            elevation: DesktopElevation.l3,
            radius: DesktopRadius.pill,
            child: child,
          )
        : DecoratedBox(
            decoration: BoxDecoration(
              color: tokens.surfaceWell,
              borderRadius: BorderRadius.circular(DesktopRadius.pill),
            ),
            child: child,
          );
  }
}
