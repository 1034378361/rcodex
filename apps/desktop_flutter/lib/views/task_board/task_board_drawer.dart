part of 'task_board_view.dart';

extension _BoardDrawer on _BoardState {
  Widget drawerBody() => ListView(
    padding: const EdgeInsets.all(12),
    children: [
      for (final status in _columns) ...[
        DesktopButton(
          height: 36,
          onPressed: () => update(() {
            if (!collapsed.add(status)) collapsed.remove(status);
          }),
          child: Row(
            spacing: 6,
            children: [
              DesktopIcon(
                collapsed.contains(status)
                    ? DesktopGlyph.chevronRight
                    : DesktopGlyph.chevronDown,
                size: 14,
              ),
              DecoratedBox(
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: statusColor(status),
                ),
                child: const SizedBox.square(dimension: 6),
              ),
              Expanded(child: Text(status.label)),
              Builder(
                builder: (_) {
                  final count = filtered
                      .where((task) => _ColumnKind.of(task) == status)
                      .length;
                  return status == _ColumnKind.attention && count > 0
                      ? DesktopBadge('$count', tone: DesktopTone.warning)
                      : DesktopMetaText('$count');
                },
              ),
            ],
          ),
        ),
        if (!collapsed.contains(status)) ...[
          for (final task in filtered)
            if (_ColumnKind.of(task) == status) card(task),
          if (!filtered.any((task) => _ColumnKind.of(task) == status))
            Padding(
              padding: const EdgeInsets.all(12),
              child: Text(
                '暂无任务',
                style: DesktopType.caption.copyWith(color: tokens.textMuted),
              ),
            ),
        ],
      ],
      if (snapshot!.more.isNotEmpty && widget.onGlobal != null)
        button('在全局看板查看更多', () => widget.onGlobal!(group!)),
    ],
  );
}
