part of 'task_board_view.dart';

// 仅展示层拆分待认领，写回时仍使用原任务的 effectiveStatus。
enum _ColumnKind {
  unclaimed('待认领', BoardStatus.attention),
  running('进行中', BoardStatus.running),
  attention('待拍板与异常', BoardStatus.attention),
  done('已完成', BoardStatus.done);

  const _ColumnKind(this.label, this.status);
  final String label;
  final BoardStatus status;
  static _ColumnKind of(BoardTask task) => switch (task.status) {
    BoardStatus.running => running,
    BoardStatus.done => done,
    BoardStatus.attention when task.reason == 'unclaimed' => unclaimed,
    BoardStatus.attention => attention,
    BoardStatus.ignored => throw StateError('已忽略任务无展示列'),
  };
}

const _columns = _ColumnKind.values;
DesktopTone _tone(BoardStatus status) => switch (status) {
  BoardStatus.running => DesktopTone.info,
  BoardStatus.attention => DesktopTone.warning,
  BoardStatus.done => DesktopTone.success,
  _ => DesktopTone.neutral,
};

extension _BoardCards on _BoardState {
  Widget avatar(BoardPerson person) => DesktopBotAvatar(
    seed: person.botId,
    avatar: toDesktopAvatarConfig(person.avatar, widget.data.endpoint),
    imageHeaders: buildGatewayImageHeaders(widget.data.endpoint),
    size: DesktopAvatarSize.xs,
    preferStatic: true,
  );
  Widget cards(double width) {
    if (filtered.isEmpty && (focus != null || query.isNotEmpty)) {
      return const Center(child: Text('没有匹配的任务'));
    }
    if (filtered.isEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const DesktopIcon(DesktopGlyph.listChecks, size: 28),
            Text(range == TaskBoardRange.today ? '今日暂无协作任务' : '暂无协作任务'),
            if (range == TaskBoardRange.today)
              button('查看近 7 天', () => filter(group, TaskBoardRange.week)),
          ],
        ),
      );
    }
    final buckets = {for (final kind in _columns) kind: <BoardTask>[]};
    for (final task in filtered) {
      buckets[_ColumnKind.of(task)]!.add(task);
    }
    if (width < 640) {
      final current =
          mobile ??
          [
            _ColumnKind.attention,
            _ColumnKind.running,
            _ColumnKind.unclaimed,
            _ColumnKind.done,
          ].firstWhere((k) => buckets[k]!.isNotEmpty);
      return Column(
        children: [
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.all(8),
            child: DesktopSegmentedControl<_ColumnKind>(
              height: 30,
              value: current,
              onChanged: (kind) => update(() => mobile = kind),
              options: [
                for (final k in _columns)
                  (
                    value: k,
                    label: '${k.label} ${buckets[k]!.length}',
                    icon: null,
                  ),
              ],
            ),
          ),
          Expanded(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(12),
              child: column(current, buckets[current]!),
            ),
          ),
        ],
      );
    }
    final count = width >= 860 ? 4 : 2;
    return SingleChildScrollView(
      padding: const EdgeInsets.all(12),
      child: Column(
        spacing: 12,
        children: [
          for (var i = 0; i < _columns.length; i += count)
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              spacing: 12,
              children: [
                for (final kind in _columns.skip(i).take(count))
                  Expanded(child: column(kind, buckets[kind]!)),
              ],
            ),
        ],
      ),
    );
  }

  Color statusColor(_ColumnKind kind) => switch (kind) {
    _ColumnKind.unclaimed => tokens.textMuted,
    _ColumnKind.running => tokens.brandDot,
    _ => tokens.semantic(_tone(kind.status)).foreground,
  };

  Widget column(_ColumnKind kind, List<BoardTask> items) {
    return ConstrainedBox(
      key: ValueKey('well-${kind.name}'),
      constraints: const BoxConstraints(minHeight: 320),
      child: DesktopSurface(
        elevation: DesktopElevation.well,
        radius: DesktopRadius.xl,
        padding: const EdgeInsets.all(9),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 4, 4, 12),
              child: Row(
                spacing: 8,
                children: [
                  DecoratedBox(
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: statusColor(kind),
                    ),
                    child: const SizedBox.square(dimension: 8),
                  ),
                  Expanded(
                    child: Text(
                      kind.label,
                      style: DesktopType.ui.copyWith(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  Text(
                    items.length.toString(),
                    style: DesktopType.caption.copyWith(
                      fontFeatures: DesktopType.figures,
                      color: tokens.textSecondary,
                    ),
                  ),
                ],
              ),
            ),
            if (items.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 24),
                child: Center(
                  child: Text(
                    '暂无记录',
                    style: DesktopType.caption.copyWith(
                      color: tokens.textSecondary,
                    ),
                  ),
                ),
              ),
            for (final item in items) card(item),
          ],
        ),
      ),
    );
  }

  Widget card(BoardTask task) {
    final attention = task.status == BoardStatus.attention;
    final owner = formatShortBotLabel(task.owner.name);
    final date = getTaskLastExecutedAt(task);
    final status = _ColumnKind.of(task);
    final glow = switch (status) {
      _ColumnKind.running => tokens.brandDot.withValues(alpha: .11),
      _ColumnKind.attention =>
        tokens
            .semantic(
              task.reason == 'error_interrupted'
                  ? DesktopTone.danger
                  : DesktopTone.warning,
            )
            .foreground
            .withValues(alpha: .08),
      _ => null,
    };
    final done = task.steps.where((step) => step.state == 'done').length;
    final participants = <String, BoardPerson>{
      if (task.owner.botId.isNotEmpty) task.owner.botId: task.owner,
      for (final step in task.steps)
        if (step.botId.isNotEmpty) step.botId: step,
    };
    return Padding(
      key: ValueKey((task.groupId, task.id)),
      padding: const EdgeInsets.only(bottom: 8),
      child: _BoardSurface(
        selected: selected == task,
        glow: glow,
        animate: animate,
        onOpen: (position) => select(task, position),
        actions: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (task.status != BoardStatus.done)
              icon(
                DesktopGlyph.check,
                '标为完成',
                () => mutate(task, TaskAction.markDone),
              ),
            icon(DesktopGlyph.open, '跳至原消息', () => jump(task)),
          ],
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 10),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            spacing: 8,
            children: [
              Row(
                spacing: 5,
                children: [
                  Expanded(
                    child: Text(
                      '#${task.rootSeq}',
                      style: DesktopType.code.copyWith(
                        fontSize: 11,
                        color: tokens.textMuted,
                        fontFeatures: DesktopType.figures,
                      ),
                    ),
                  ),
                  Tooltip(
                    message: date?.toLocal().toString() ?? '',
                    child: Text(
                      relativeTime(date),
                      style: DesktopType.caption.copyWith(
                        color: tokens.textMuted,
                        fontFeatures: DesktopType.figures,
                      ),
                    ),
                  ),
                ],
              ),
              Text(
                task.title,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.ui,
              ),
              if (group == null || attention || task.mergeId.isNotEmpty)
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  children: [
                    if (group == null)
                      ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 140),
                        child: Text(
                          task.groupName,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: DesktopType.caption.copyWith(
                            color: tokens.textMuted,
                          ),
                        ),
                      ),
                    if (attention)
                      DesktopBadge(
                        attentionLabel(task.reason),
                        tone: task.reason == 'error_interrupted'
                            ? DesktopTone.danger
                            : DesktopTone.warning,
                      ),
                    if (task.mergeId.isNotEmpty)
                      const DesktopBadge(
                        '已合并',
                        leading: DesktopIcon(DesktopGlyph.gitBranch, size: 12),
                      ),
                  ],
                ),

              if (task.summary.isNotEmpty)
                Text(
                  task.summary,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.caption.copyWith(color: tokens.textMuted),
                ),
              if (task.steps.isNotEmpty) ...[
                Row(
                  spacing: 4,
                  children: [
                    for (final step in task.steps.take(12))
                      Expanded(
                        child: Container(
                          height: 4,
                          decoration: BoxDecoration(
                            color: step.state == 'running'
                                ? tokens.brandDot
                                : step.state == 'done'
                                ? tokens.semantic(DesktopTone.success).base
                                : tokens.muted,
                            borderRadius: BorderRadius.circular(2),
                          ),
                        ),
                      ),
                  ],
                ),
                Text(
                  '$done / ${task.steps.length} 步',
                  style: DesktopType.caption.copyWith(
                    color: tokens.textMuted,
                    fontFeatures: DesktopType.figures,
                  ),
                ),
              ],
              Row(
                spacing: 3,
                children: [
                  for (final person in participants.values.take(3))
                    Tooltip(message: person.name, child: avatar(person)),
                  Expanded(
                    child: Text(
                      owner.isNotEmpty ? owner : status.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: DesktopType.caption,
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

// 悬停只重建当前卡面，列表和泳道数据保持不变。
class _BoardSurface extends StatefulWidget {
  const _BoardSurface({
    required this.child,
    this.actions,
    this.selected = false,
    this.glow,
    this.onOpen,
    required this.animate,
  });
  final Widget child;
  final Widget? actions;
  final Color? glow;
  final bool selected, animate;
  final ValueChanged<Offset>? onOpen;
  @override
  State<_BoardSurface> createState() => _BoardSurfaceState();
}

class _BoardSurfaceState extends State<_BoardSurface> {
  bool hover = false, focused = false;
  Offset? tapPosition;
  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final active = hover || focused;
    final face = widget.selected
        ? DesktopElevation.l3
        : active
        ? DesktopElevation.l2Hover
        : DesktopElevation.l2;
    final tint = tokens.brandDot.withValues(
      alpha: widget.selected
          ? .06
          : active
          ? .05
          : 0,
    );
    return Focus(
      canRequestFocus: false,
      onFocusChange: (value) => setState(() => focused = value),
      child: MouseRegion(
        onEnter: (_) => setState(() => hover = true),
        onExit: (_) => setState(() => hover = false),
        child: DesktopSurface(
          elevation: face,
          borderColor: widget.selected
              ? tokens.brandDot.withValues(alpha: .45)
              : null,
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: tint,
              borderRadius: BorderRadius.circular(14),
              gradient: widget.glow == null
                  ? null
                  : RadialGradient(
                      center: Alignment.topLeft,
                      radius: .85,
                      colors: [widget.glow!, widget.glow!.withValues(alpha: 0)],
                    ),
            ),
            child: Material(
              type: MaterialType.transparency,
              child: Stack(
                children: [
                  InkWell(
                    borderRadius: BorderRadius.circular(14),
                    onTapDown: widget.onOpen == null
                        ? null
                        : (event) => tapPosition = event.globalPosition,
                    onTapCancel: widget.onOpen == null
                        ? null
                        : () => tapPosition = null,
                    onTap: widget.onOpen == null
                        ? null
                        : () {
                            // 键盘激活没有鼠标坐标，详情以当前卡片中心为锚点。
                            final box =
                                context.findRenderObject()! as RenderBox;
                            widget.onOpen!(
                              tapPosition ??
                                  box.localToGlobal(
                                    box.size.center(Offset.zero),
                                  ),
                            );
                            tapPosition = null;
                          },
                    child: widget.child,
                  ),
                  if (widget.actions != null)
                    Positioned(
                      top: 4,
                      right: 4,
                      child: IgnorePointer(
                        ignoring: !active,
                        child: AnimatedOpacity(
                          duration: widget.animate
                              ? DesktopMotion.resolve(
                                  context,
                                  DesktopMotion.fast,
                                )
                              : Duration.zero,
                          opacity: active ? 1 : 0,
                          child: DesktopSurface(
                            radius: DesktopRadius.md,
                            child: widget.actions!,
                          ),
                        ),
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
