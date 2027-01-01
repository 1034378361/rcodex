part of 'desktop_sessions_view.dart';

final class _WorkspaceFolderGroup extends StatefulWidget {
  const _WorkspaceFolderGroup({
    required this.workspace,
    required this.entries,
    required this.collapsed,
    required this.selectedId,
    required this.archivedIds,
    required this.onToggle,
    required this.onQuickNew,
    required this.onSelect,
    required this.onMenu,
  });

  final String workspace;
  final List<DesktopEntry> entries;
  final bool collapsed;
  final String? selectedId;
  final Set<String> archivedIds;
  final VoidCallback onToggle;
  final VoidCallback onQuickNew;
  final ValueChanged<DesktopEntry> onSelect;
  final void Function(DesktopEntry entry, String action) onMenu;

  @override
  State<_WorkspaceFolderGroup> createState() => _WorkspaceFolderGroupState();
}

class _WorkspaceFolderGroupState extends State<_WorkspaceFolderGroup> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final title = path.basename(widget.workspace).isEmpty
        ? widget.workspace
        : path.basename(widget.workspace);
    final hasRunning = widget.entries.any((item) => item.running);
    final hasPending = widget.entries.any(
      (item) => item.tone == DesktopTone.warning,
    );

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        MouseRegion(
          onEnter: (_) => setState(() => _hovered = true),
          onExit: (_) => setState(() => _hovered = false),
          child: InkWell(
            onTap: widget.onToggle,
            borderRadius: BorderRadius.circular(DesktopRadius.sm),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 6),
              child: Row(
                children: [
                  DesktopIcon(
                    widget.collapsed
                        ? DesktopGlyph.chevronRight
                        : DesktopGlyph.chevron,
                    size: 12,
                    color: tokens.textMuted,
                  ),
                  const SizedBox(width: 4),
                  DesktopIcon(
                    DesktopGlyph.folder,
                    size: 13,
                    color: tokens.textMuted,
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      title,
                      style: DesktopType.caption.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  if (hasRunning) ...[
                    const DesktopSpinner(size: 11),
                    const SizedBox(width: 4),
                  ] else if (hasPending) ...[
                    Container(
                      width: 7,
                      height: 7,
                      decoration: BoxDecoration(
                        color: tokens.semantic(DesktopTone.warning).foreground,
                        shape: BoxShape.circle,
                      ),
                    ),
                    const SizedBox(width: 4),
                  ],
                  if (_hovered)
                    Padding(
                      padding: const EdgeInsets.only(right: 4),
                      child: InkWell(
                        onTap: widget.onQuickNew,
                        borderRadius: BorderRadius.circular(4),
                        child: const Padding(
                          padding: EdgeInsets.all(2),
                          child: DesktopIcon(DesktopGlyph.plus, size: 12),
                        ),
                      ),
                    ),
                  DesktopBadge('${widget.entries.length}'),
                ],
              ),
            ),
          ),
        ),
        if (!widget.collapsed)
          Padding(
            padding: const EdgeInsets.only(left: 12),
            child: Container(
              decoration: BoxDecoration(
                border: Border(left: BorderSide(color: tokens.drawerHairline)),
              ),
              padding: const EdgeInsets.only(left: 6),
              child: Column(
                children: [
                  for (final entry in widget.entries)
                    _SessionTreeTile(
                      entry: entry,
                      selected: entry.id == widget.selectedId,
                      pinned: false,
                      archived: widget.archivedIds.contains(entry.id),
                      onTap: () => widget.onSelect(entry),
                      onMenu: (action) => widget.onMenu(entry, action),
                    ),
                ],
              ),
            ),
          ),
      ],
    );
  }
}

final class _SessionTreeTile extends StatefulWidget {
  const _SessionTreeTile({
    required this.entry,
    required this.selected,
    required this.pinned,
    required this.archived,
    required this.onTap,
    required this.onMenu,
  });

  final DesktopEntry entry;
  final bool selected;
  final bool pinned;
  final bool archived;
  final VoidCallback onTap;
  final ValueChanged<String> onMenu;

  @override
  State<_SessionTreeTile> createState() => _SessionTreeTileState();
}

class _SessionTreeTileState extends State<_SessionTreeTile> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    final rowContent = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    if (widget.entry.tone == DesktopTone.warning) ...[
                      Container(
                        width: 7,
                        height: 7,
                        decoration: BoxDecoration(
                          color: warning.foreground,
                          shape: BoxShape.circle,
                        ),
                      ),
                      const SizedBox(width: 5),
                    ] else if (widget.entry.running) ...[
                      const DesktopSpinner(size: 11),
                      const SizedBox(width: 5),
                    ] else if (widget.pinned) ...[
                      DesktopIcon(
                        DesktopGlyph.pin,
                        size: 11,
                        color: tokens.textMuted,
                      ),
                      const SizedBox(width: 5),
                    ],
                    Expanded(
                      child: Text(
                        widget.entry.title,
                        style: DesktopType.ui.copyWith(
                          fontSize: 13,
                          fontWeight: widget.selected
                              ? FontWeight.w600
                              : FontWeight.w500,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 3),
                Row(
                  children: [
                    DesktopModelBrandIcon(
                      modelId: widget.entry.model,
                      provider: widget.entry.provider,
                      size: 13,
                    ),
                    const SizedBox(width: 4),
                    Expanded(
                      child: Text(
                        widget.entry.model ?? (widget.archived ? '已归档' : '会话'),
                        style: DesktopType.micro.copyWith(
                          color: tokens.textMuted,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    if (widget.entry.activityAt case final time?)
                      Text(
                        !DateUtils.isSameDay(time, DateTime.now())
                            ? '${time.month.toString().padLeft(2, '0')}/${time.day.toString().padLeft(2, '0')}'
                            : MaterialLocalizations.of(context).formatTimeOfDay(
                                TimeOfDay.fromDateTime(time),
                                alwaysUse24HourFormat: true,
                              ),
                        style: DesktopType.micro.copyWith(
                          color: tokens.textMuted,
                          fontFeatures: DesktopType.figures,
                        ),
                      ),
                  ],
                ),
              ],
            ),
          ),
          if (_hovered || widget.selected)
            PopupMenuButton<String>(
              tooltip: '会话操作',
              padding: EdgeInsets.zero,
              iconSize: 14,
              icon: DesktopIcon(
                DesktopGlyph.moreHorizontal,
                size: 14,
                color: tokens.textMuted,
              ),
              onSelected: widget.onMenu,
              itemBuilder: (_) => [
                PopupMenuItem(
                  value: 'pin',
                  child: Text(widget.pinned ? '取消置顶' : '置顶会话'),
                ),
                const PopupMenuItem(value: 'rename', child: Text('重命名')),
                PopupMenuItem(
                  value: 'archive',
                  child: Text(widget.archived ? '恢复显示' : '归档隐藏'),
                ),
                const PopupMenuItem(value: 'delete', child: Text('永久删除')),
              ],
            ),
        ],
      ),
    );
    return MouseRegion(
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: DesktopDirectoryRow(
        selected: widget.selected,
        onTap: widget.onTap,
        child: rowContent,
      ),
    );
  }
}

final class _MiniRailIcon extends StatelessWidget {
  const _MiniRailIcon(
    this.glyph,
    this.tooltip,
    this.onTap, {
    this.active = false,
  });

  final DesktopGlyph glyph;
  final String tooltip;
  final VoidCallback onTap;
  final bool active;

  @override
  Widget build(BuildContext context) => SizedBox(
    width: 28,
    height: 28,
    child: DesktopButton(
      tooltip: tooltip,
      selected: active,
      height: 28,
      padding: EdgeInsets.zero,
      onPressed: onTap,
      child: DesktopIcon(glyph, size: 14),
    ),
  );
}

final class _PendingApprovalJumpBar extends StatelessWidget {
  const _PendingApprovalJumpBar({
    required this.approvals,
    required this.sessions,
    required this.onJump,
  });

  final int approvals;
  final int sessions;
  final VoidCallback onJump;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    return Container(
      margin: const EdgeInsets.fromLTRB(10, 0, 10, 8),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
      decoration: BoxDecoration(
        color: warning.soft,
        borderRadius: BorderRadius.circular(DesktopRadius.md),
      ),
      child: Row(
        children: [
          DesktopIcon(
            DesktopGlyph.shieldAlert,
            size: 14,
            color: warning.foreground,
          ),
          const SizedBox(width: 6),
          Expanded(
            child: Text(
              '$approvals 项待审批（$sessions 个会话）',
              style: DesktopType.caption.copyWith(
                color: warning.foreground,
                fontWeight: FontWeight.w500,
              ),
              overflow: TextOverflow.ellipsis,
            ),
          ),
          InkWell(
            onTap: onJump,
            child: Text(
              '跳转',
              style: DesktopType.caption.copyWith(
                color: warning.foreground,
                fontWeight: FontWeight.w600,
                decoration: TextDecoration.underline,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

final class _GroupLabel extends StatelessWidget {
  const _GroupLabel(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(6, 4, 6, 4),
    child: Text(
      text,
      style: DesktopType.micro.copyWith(
        color: RcodexDesktopTokens.of(context).textMuted,
        fontWeight: FontWeight.w500,
      ),
    ),
  );
}
