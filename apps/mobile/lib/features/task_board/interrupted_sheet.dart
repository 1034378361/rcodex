part of 'board_view.dart';

class InterruptedSheet extends StatefulWidget {
  const InterruptedSheet(this.tasks, {super.key, required this.single});
  final InterruptedTasks tasks;
  final bool single;
  @override
  State<InterruptedSheet> createState() => _InterruptedSheetState();
}

class _InterruptedSheetState extends State<InterruptedSheet> {
  List<InterruptedItem> get items => widget.tasks.items;
  static const limit = InterruptedTasks.limit;
  late final selected = items.take(limit).map((e) => e.key).toSet();
  bool submitting = false, expanded = false, failed = false;
  int conflicts = 0;
  Duration motion(int ms) => MediaQuery.disableAnimationsOf(context)
      ? Duration.zero
      : Duration(milliseconds: ms);

  Future<void> submit() async {
    if (submitting || selected.isEmpty) return;
    setState(() {
      submitting = true;
      failed = false;
      conflicts = 0;
    });
    try {
      final result = await widget.tasks.settle({...selected});
      if (!mounted) return;
      if (!result.failed && result.conflicts == 0) {
        Navigator.pop(context, result.settled);
        return;
      }
      setState(() {
        // 仅保留相同群、任务及版本的原勾选；刷新不会默认授权新任务。
        selected.retainAll(items.map((e) => e.key));
        failed = result.failed;
        conflicts = result.conflicts;
        submitting = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        failed = true;
        submitting = false;
      });
    }
  }

  Widget mark(bool checked, {bool all = false, bool partial = false}) {
    final t = context.appThemeTokens;
    return Container(
      width: 20,
      height: 20,
      decoration: BoxDecoration(
        color: checked ? t.primary : null,
        borderRadius: BorderRadius.circular(all ? 6 : 10),
        border: checked
            ? null
            : Border.fromBorderSide(
                BorderSide(
                  width: 1.5,
                  color: t.textMuted.withValues(alpha: .45),
                ),
              ),
      ),
      child: checked
          ? Icon(
              partial ? Icons.remove_rounded : Icons.check_rounded,
              size: 13,
              color: t.onDarkAction,
            )
          : null,
    );
  }

  Widget row(InterruptedItem item) {
    final t = context.appThemeTokens, k = item.key;
    final checked = selected.contains(k),
        full = !checked && selected.length >= limit;
    final meta = [
      '#${item.root}',
      if (!widget.single) item.name,
      elapsed(item.date),
    ].where((s) => s.isNotEmpty).join(' · ');
    return AnimatedOpacity(
      duration: motion(150),
      opacity: full ? .45 : 1,
      child: Semantics(
        checked: checked,
        child: InkWell(
          onTap: submitting
              ? null
              : () {
                  if (full) {
                    AppToast.show(context, context.tr('单批最多清理 50 条'));
                    return;
                  }
                  setState(() {
                    if (checked) {
                      selected.remove(k);
                    } else {
                      selected.add(k);
                    }
                  });
                },
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 56),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              child: Row(
                children: [
                  mark(checked),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          item.title.isEmpty
                              ? '${context.tr("任务")} #${item.root}'
                              : item.title,
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w500,
                            height: 1.35,
                            color: t.textPrimary,
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                        const SizedBox(height: 3),
                        Text(
                          meta,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 12,
                            color: t.textMuted,
                            fontFeatures: figures,
                          ),
                        ),
                      ],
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

  Widget controls() {
    final t = context.appThemeTokens, n = widget.tasks.protected;
    final full = selected.length == limit || selected.length == items.length;
    return Row(
      children: [
        Expanded(
          child: Semantics(
            checked: full && items.isNotEmpty,
            child: InkWell(
              onTap: submitting
                  ? null
                  : () => setState(() {
                      selected.clear();
                      if (!full) {
                        selected.addAll(items.take(limit).map((e) => e.key));
                      }
                    }),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 44),
                child: Row(
                  children: [
                    mark(selected.isNotEmpty, all: true, partial: !full),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            context
                                .tr('已选 {s} / {n} 条')
                                .replaceFirst('{s}', '${selected.length}')
                                .replaceFirst('{n}', '${items.length}'),
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w600,
                              color: t.textPrimary,
                              fontFeatures: figures,
                            ),
                          ),
                          if (items.length > limit)
                            Text(
                              context.tr('单批上限 50'),
                              style: TextStyle(
                                fontSize: 11.5,
                                color: t.textMuted,
                              ),
                            ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
        if (n > 0)
          Flexible(
            child: SoftPill(
              onPressed: () => setState(() => expanded = !expanded),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Flexible(
                    child: Text(
                      context.tr('{n} 条受保护').replaceFirst('{n}', '$n'),
                      style: TextStyle(
                        fontSize: 11.5,
                        color: t.textSecondary,
                        fontFeatures: figures,
                      ),
                    ),
                  ),
                  AnimatedRotation(
                    turns: expanded ? .5 : 0,
                    duration: motion(200),
                    curve: Curves.easeOutCubic,
                    child: Icon(
                      Icons.expand_more_rounded,
                      size: 15,
                      color: t.textSecondary,
                    ),
                  ),
                ],
              ),
            ),
          ),
      ],
    );
  }

  Widget notice(Color bg, Color fg, IconData icon, String text) => Padding(
    padding: const EdgeInsets.only(top: 4, bottom: 8),
    child: softBox(
      bg,
      Row(
        children: [
          Icon(icon, size: 15, color: fg),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              text,
              style: TextStyle(
                color: fg,
                fontSize: 12.5,
                fontFeatures: figures,
              ),
            ),
          ),
        ],
      ),
      radius: 12,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
    ),
  );

  Widget footer() {
    final t = context.appThemeTokens;
    Widget action(bool confirm) {
      final active = confirm && selected.isNotEmpty;
      final ink = active
          ? t.onDarkAction
          : confirm
          ? t.textMuted
          : t.textPrimary;
      return Expanded(
        flex: confirm ? 3 : 2,
        child: Opacity(
          opacity: submitting ? (confirm ? .8 : .45) : 1,
          child: softBox(
            active ? t.primary : t.surfaceSoft,
            SizedBox(
              height: 44,
              child: Center(
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (confirm && submitting) ...[
                        SizedBox.square(
                          dimension: 15,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: ink,
                          ),
                        ),
                        const SizedBox(width: 8),
                      ],
                      Text(
                        context
                            .tr(
                              !confirm
                                  ? '取消'
                                  : submitting
                                  ? '正在清理…'
                                  : '确认清理（{n}）',
                            )
                            .replaceFirst('{n}', '${selected.length}'),
                        style: TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w600,
                          color: ink,
                          fontFeatures: figures,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
            radius: 999,
            tap: submitting
                ? null
                : !confirm
                ? () => Navigator.pop(context)
                : active
                ? submit
                : null,
          ),
        ),
      );
    }

    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Row(spacing: 10, children: [action(false), action(true)]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final explanation = expanded && widget.tasks.protected > 0
        ? notice(
            t.surfaceSoft,
            t.textSecondary,
            Icons.shield_outlined,
            context.tr('有未决拍板或在途回复的任务会受到保护，不会被清理。'),
          )
        : const SizedBox.shrink();
    return PopScope(
      canPop: !submitting,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            SizedBox(
              height: 48,
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      context.tr('清理历史重启中断任务'),
                      style: sheetTitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  Opacity(
                    opacity: submitting ? .45 : 1,
                    child: roundKey(
                      context.tr('关闭'),
                      Icons.close_rounded,
                      Colors.transparent,
                      t.textSecondary,
                      submitting ? null : () => Navigator.pop(context),
                    ),
                  ),
                ],
              ),
            ),
            Flexible(
              child: CustomScrollView(
                shrinkWrap: true,
                slivers: [
                  SliverToBoxAdapter(
                    child: Column(
                      children: [
                        if (failed)
                          notice(
                            t.dangerSoft,
                            t.dangerText,
                            Icons.error_outline_rounded,
                            context.tr('部分任务未能同步，请刷新看板后重试'),
                          ),
                        if (conflicts > 0 && !failed)
                          notice(
                            t.primarySoft,
                            t.textPrimary,
                            Icons.sync_rounded,
                            context
                                .tr('{n} 条任务状态已变化，已自动刷新最新列表')
                                .replaceFirst('{n}', '$conflicts'),
                          ),
                        controls(),
                        if (motion(200) == Duration.zero)
                          explanation
                        else
                          AnimatedSize(
                            duration: motion(200),
                            curve: Curves.easeOutCubic,
                            child: explanation,
                          ),
                      ],
                    ),
                  ),
                  DecoratedSliver(
                    decoration: AppElevationTokens.decoration(
                      t,
                      AppElevationLevel.well,
                      radius: BorderRadius.circular(16),
                    ),
                    sliver: SliverList.separated(
                      itemCount: items.length,
                      itemBuilder: (_, i) => row(items[i]),
                      separatorBuilder: (_, _) => Divider(
                        height: .5,
                        thickness: .5,
                        indent: 44,
                        endIndent: 12,
                        color: t.border.withValues(alpha: .45),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            footer(),
          ],
        ),
      ),
    );
  }
}
