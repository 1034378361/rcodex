part of 'botgroup_mention_composer.dart';

extension _Popover on _DesktopBotGroupComposerState {
  Widget _buildMentionPopover(
    RcodexDesktopTokens tokens,
    List<_MentionCandidate> candidates,
    double maxWidth,
  ) {
    final headers = buildGatewayImageHeaders(widget.endpoint);
    final showModels =
        MediaQuery.sizeOf(context).width >= 640 && maxWidth >= 320;
    final nameStyle = DesktopType.body.copyWith(
      fontSize: 13,
      height: 1.25,
      fontWeight: FontWeight.w500,
    );
    final roleStyle = DesktopType.caption.copyWith(
      fontSize: 11,
      color: tokens.textMuted,
    );
    final modelStyle = DesktopType.code.copyWith(
      fontSize: 11,
      color: tokens.textMuted,
    );
    final badgeStyle = DesktopType.caption.copyWith(fontSize: 10);
    final scaler = MediaQuery.textScalerOf(context);
    final direction = Directionality.of(context);
    final baseStyle = Theme.of(context).textTheme.bodyMedium;
    final widths = <(String, TextStyle), double>{};
    double measure(String text, TextStyle style) => widths.putIfAbsent(
      (text, style),
      () => TextPainter.computeWidth(
        text: TextSpan(text: text, style: baseStyle?.merge(style) ?? style),
        textDirection: direction,
        textScaler: scaler,
        maxLines: 1,
        maxWidth: maxWidth,
      ).ceilToDouble(),
    );
    double badgeSpace(_MentionCandidate item) =>
        item.busy ? 8 + 12 + measure(item.busyLabel, badgeStyle) : 0;
    const chrome = 2 + 8 + 16 + 20 + 8 + 6;
    var width = math.min(260.0, maxWidth);
    for (final item in candidates.take(32)) {
      if (width >= maxWidth) break;
      final modelSpace = showModels && item.model.isNotEmpty
          ? 6 + 11 + 4 + measure(item.model, modelStyle)
          : 0.0;
      final natural =
          chrome +
          measure(item.insertLabel, nameStyle) +
          measure(item.roleLabel, roleStyle) +
          modelSpace +
          badgeSpace(item);
      width = math.max(width, math.min(maxWidth, natural));
    }
    return SizedBox(
      key: const ValueKey('group-mention-popup'),
      width: width,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxHeight: 208),
        child: DesktopSurface(
          elevation: DesktopElevation.l4,
          radius: DesktopRadius.xl,
          clipBehavior: Clip.antiAlias,
          child: ListView.builder(
            controller: _mentionScroll,
            itemExtent: _DesktopBotGroupComposerState._rowHeight,
            shrinkWrap: true,
            padding: const EdgeInsets.all(4),
            itemCount: candidates.length,
            itemBuilder: (context, index) {
              final item = candidates[index];
              final active =
                  index == _mentionHighlightIndex % candidates.length;
              final member = item.member;
              final model = item.model;
              final available =
                  width -
                  chrome -
                  badgeSpace(item) -
                  measure(item.roleLabel, roleStyle);
              final hasModel =
                  showModels && model.isNotEmpty && available >= 72;
              final tone = tokens.semantic(
                member?.canSteer == true
                    ? DesktopTone.info
                    : DesktopTone.neutral,
              );
              return MouseRegion(
                onHover: (event) {
                  final delta =
                      event.position - (_lastPointer ?? event.position);
                  if (_keyboardNavigation &&
                      delta.dx.abs() <= 1 &&
                      delta.dy.abs() <= 1) {
                    _lastPointer ??= event.position;
                    return;
                  }
                  _lastPointer = event.position;
                  _keyboardNavigation = false;
                  if (!active) _highlight(index);
                },
                child: InkWell(
                  onTap: () => _applyCandidate(item),
                  borderRadius: BorderRadius.circular(8),
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 6,
                    ),
                    decoration: BoxDecoration(
                      color: active ? tokens.hover : Colors.transparent,
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Row(
                      children: [
                        if (item.isAll)
                          Container(
                            width: 20,
                            height: 20,
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              color: tokens.primary.withValues(alpha: 0.1),
                              borderRadius: BorderRadius.circular(6),
                            ),
                            child: DesktopIcon(
                              DesktopGlyph.group,
                              size: 12,
                              color: tokens.primary,
                            ),
                          )
                        else
                          DesktopBotAvatar(
                            seed: item.member!.botId,
                            avatar: toDesktopAvatarConfig(
                              item.member!.avatar,
                              widget.endpoint,
                            ),
                            size: DesktopAvatarSize.xs,
                            preferStatic: true,
                            imageHeaders: headers,
                          ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Row(
                            spacing: 6,
                            children: [
                              ConstrainedBox(
                                constraints: BoxConstraints(
                                  maxWidth: math.max(
                                    0,
                                    available - (hasModel ? 48 : 0),
                                  ),
                                ),
                                child: Text(
                                  item.insertLabel,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: nameStyle,
                                ),
                              ),
                              Text(item.roleLabel, style: roleStyle),
                              if (hasModel)
                                Flexible(
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    spacing: 4,
                                    children: [
                                      DesktopModelBrandIcon(
                                        modelId: member?.model,
                                        provider: member?.provider,
                                        size: 11,
                                      ),
                                      Flexible(
                                        child: Text(
                                          model,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: modelStyle,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                            ],
                          ),
                        ),
                        if (item.busy) ...[
                          const SizedBox(width: 8),
                          Container(
                            height: 18,
                            alignment: Alignment.center,
                            padding: const EdgeInsets.symmetric(horizontal: 6),
                            decoration: BoxDecoration(
                              color: tone.soft,
                              borderRadius: BorderRadius.circular(9),
                            ),
                            child: Text(
                              item.busyLabel,
                              style: badgeStyle.copyWith(
                                color: tone.foreground,
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}

final class _MentionCandidate {
  const _MentionCandidate.member({required this.member, required this.busy})
    : isAll = false;

  const _MentionCandidate.all() : member = null, busy = false, isAll = true;

  final BotGroupMemberModel? member;
  final bool busy;
  final bool isAll;

  String get insertLabel => isAll ? '全体成员' : member!.displayName;
  String get roleLabel => isAll
      ? '广播通知'
      : formatBotGroupMemberRole(
          isLead: member!.isLead,
          canWriteFiles: member!.canWriteFiles,
        );
  String get busyLabel =>
      member?.canSteer == true ? '执行中 · 可中途追加' : '执行中 · 将排队';
  String get model => member?.model?.trim().isNotEmpty == true
      ? member!.model!.trim()
      : member?.provider?.trim() ?? '';
}
