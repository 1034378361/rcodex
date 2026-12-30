part of 'botgroup_todo_sheet.dart';

extension _TodoSheetListSections on _TodoSheetState {
  bool _isHighlightedRow(GroupTodo item) =>
      item.status == 'in_progress' || item.status == 'interrupted';

  Widget _buildFilterBar(BuildContext context, List<GroupTodo> all) {
    final tokens = context.appThemeTokens;
    final counts = <String, int>{
      '': all.length,
      'ready': 0,
      'note': 0,
      'in_progress': 0,
      'interrupted': 0,
      'done': 0,
    };
    for (final item in all) {
      counts[item.status] = (counts[item.status] ?? 0) + 1;
    }
    final statusOrder = <String>[
      '',
      'ready',
      'note',
      'in_progress',
      if ((counts['interrupted'] ?? 0) > 0 || filter == 'interrupted')
        'interrupted',
      'done',
    ];
    final hasDone = (counts['done'] ?? 0) > 0;
    final categoryLabel = switch (category) {
      'idea' => t('仅看灵感'),
      'bug' => t('仅看 Bug'),
      _ => t('全部类型'),
    };
    final categoryBg = switch (category) {
      'bug' => tokens.dangerSoft,
      'idea' => tokens.surfaceSoft,
      _ => Colors.transparent,
    };
    final categoryFg = switch (category) {
      'bug' => tokens.dangerText,
      'idea' => tokens.textPrimary,
      _ => tokens.textSecondary,
    };

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(14, 0, 14, 6),
          child: SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                for (final status in statusOrder) ...[
                  _buildFilterChip(
                    context,
                    chipKey: ValueKey(
                      'todo-filter-${status.isEmpty ? 'all' : status}',
                    ),
                    label: t(status),
                    count: counts[status] ?? 0,
                    selected: filter == status,
                    onTap: () {
                      AppHaptics.tick();
                      _updateState(() => filter = status);
                    },
                  ),
                  const SizedBox(width: 4),
                ],
                Container(
                  width: 1,
                  height: 14,
                  margin: const EdgeInsets.symmetric(horizontal: 4),
                  color: AppModalStyle.innerDividerColor(tokens),
                ),
                Semantics(
                  button: true,
                  selected: category.isNotEmpty,
                  label: categoryLabel,
                  child: Material(
                    color: Colors.transparent,
                    child: InkWell(
                      key: const ValueKey('todo-filter-category'),
                      borderRadius: BorderRadius.circular(999),
                      onTap: _cycleCategory,
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(
                          minWidth: 44,
                          minHeight: 44,
                        ),
                        child: Align(
                          alignment: Alignment.center,
                          widthFactor: 1,
                          child: Container(
                            constraints: const BoxConstraints(minHeight: 28),
                            padding: const EdgeInsets.symmetric(
                              horizontal: 10,
                              vertical: 5,
                            ),
                            decoration: BoxDecoration(
                              color: categoryBg,
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(
                              categoryLabel,
                              style: Theme.of(context).textTheme.labelSmall
                                  ?.copyWith(
                                    fontSize: 12.5,
                                    fontWeight: category.isEmpty
                                        ? FontWeight.w500
                                        : FontWeight.w600,
                                    color: categoryFg,
                                  ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
                if (hasDone && (filter.isEmpty || filter == 'done')) ...[
                  const SizedBox(width: 4),
                  TextButton(
                    style: TextButton.styleFrom(
                      minimumSize: const Size(44, 44),
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                      foregroundColor: tokens.textMuted,
                    ),
                    onPressed: () async {
                      if (await confirm('清理全部已完成？')) {
                        AppHaptics.warning();
                        await s.run(
                          () => s.api.clearDone(s.config, s.group),
                          clear: true,
                        );
                      }
                    },
                    child: Text(
                      t('清理已完成'),
                      style: const TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
        Container(
          height: 0.5,
          color: AppModalStyle.innerDividerColor(tokens),
        ),
      ],
    );
  }

  Widget _buildFilterChip(
    BuildContext context, {
    required Key chipKey,
    required String label,
    required int count,
    required bool selected,
    required VoidCallback onTap,
  }) {
    final tokens = context.appThemeTokens;
    final onPrimary = Theme.of(context).colorScheme.onPrimary;
    return Semantics(
      button: true,
      selected: selected,
      label: '$label $count',
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          key: chipKey,
          borderRadius: BorderRadius.circular(999),
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            child: Align(
              alignment: Alignment.center,
              widthFactor: 1,
              child: AnimatedContainer(
                duration: AppMotion.resolve(context, AppMotion.fast),
                curve: AppMotion.stateCurve,
                constraints: const BoxConstraints(minHeight: 28),
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 5,
                ),
                decoration: BoxDecoration(
                  color: selected ? tokens.primary : Colors.transparent,
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      label,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        fontSize: 12.5,
                        fontWeight: selected
                            ? FontWeight.w600
                            : FontWeight.w500,
                        color: selected ? onPrimary : tokens.textSecondary,
                      ),
                    ),
                    const SizedBox(width: 4),
                    Text(
                      '$count',
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        fontSize: 11.5,
                        fontWeight: selected
                            ? FontWeight.w600
                            : FontWeight.w500,
                        color: selected
                            ? onPrimary.withValues(alpha: 0.78)
                            : tokens.textMuted,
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

  Widget _buildSkeletonList(BuildContext context) {
    final tokens = context.appThemeTokens;
    return ListView.separated(
      shrinkWrap: true,
      padding: const EdgeInsets.fromLTRB(18, 12, 18, 16),
      itemCount: 4,
      separatorBuilder: (_, _) => Container(
        height: 0.5,
        margin: const EdgeInsets.only(left: 30, top: 10, bottom: 10),
        color: AppModalStyle.innerDividerColor(tokens),
      ),
      itemBuilder: (_, _) => Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          Container(
            width: 20,
            height: 20,
            decoration: BoxDecoration(
              color: tokens.motion.skeletonBase,
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  height: 14,
                  width: double.infinity,
                  decoration: BoxDecoration(
                    color: tokens.motion.skeletonBase,
                    borderRadius: BorderRadius.circular(6),
                  ),
                ),
                const SizedBox(height: 6),
                Container(
                  height: 10,
                  width: 120,
                  decoration: BoxDecoration(
                    color: tokens.motion.skeletonBase,
                    borderRadius: BorderRadius.circular(5),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildEmptyState(BuildContext context, {required bool hasAny}) {
    final tokens = context.appThemeTokens;
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              t(hasAny ? '暂无匹配 · 查看全部' : '暂无待办'),
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                fontSize: 13,
                color: tokens.textMuted,
              ),
            ),
            const SizedBox(height: 8),
            TextButton(
              style: TextButton.styleFrom(minimumSize: const Size(88, 44)),
              onPressed: () {
                if (hasAny) {
                  AppHaptics.tick();
                  _updateState(() {
                    filter = '';
                    category = '';
                  });
                } else {
                  focus.requestFocus();
                }
              },
              child: Text(t(hasAny ? '清空筛选' : '记下第一条灵感')),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildTodoRow(BuildContext context, GroupTodo x, bool next) {
    final tokens = context.appThemeTokens;
    final brightness = Theme.of(context).brightness;
    final isDark = brightness == Brightness.dark;
    final brandDot = AppBrandMark.resolveDotColor(tokens, brightness);
    final done = x.status == 'done';
    final running = x.status == 'in_progress';
    final paused = x.status == 'interrupted';
    final ready = x.status == 'ready';
    final rowBusy = s.busyItemId == x.id;
    final hasLead = s.data?.lead == true;
    final highlighted = running || paused;

    void move(String status) {
      if (status == 'done') {
        AppHaptics.confirm();
      } else {
        AppHaptics.tick();
      }
      unawaited(
        s.run(
          () => s.api.editTodo(s.config, s.group, x.id, {'status': status}),
          itemId: x.id,
        ),
      );
    }

    void send() {
      AppHaptics.confirm();
      unawaited(s.dispatch(x.id, () => confirm('群忙，确认排队交办给 Lead？')));
    }

    void jump() => Navigator.pop(context, x.seq);

    final actions = <String, VoidCallback>{
      if (!done && !running && hasLead) '交给 Lead': send,
      if (ready) '仅记录': () => move('note'),
      if (!done && !running) '编辑': () => unawaited(_startEditing(x)),
      if (x.seq != null) '查看群聊': jump,
      if (!running && d.editing != x.id)
        '删除': () async {
          if (await confirm('删除此待办？')) {
            AppHaptics.warning();
            await s.run(
              () => s.api.deleteTodo(s.config, s.group, x.id),
              itemId: x.id,
            );
          }
        },
    };

    final Color rowBg = running
        ? (isDark
              ? Color.lerp(tokens.surface, tokens.surfaceSoft, 0.65)!
              : tokens.surfaceSoft.withValues(alpha: 0.72))
        : paused
        ? Color.alphaBlend(tokens.warningSoft, tokens.surface)
        : Colors.transparent;

    final priorityColor = switch (x.priority) {
      'P0' => tokens.dangerText,
      'P1' => tokens.warningText,
      _ => tokens.textMuted,
    };
    final checkFg = isDark ? tokens.onDarkAction : Colors.white;
    final ringColor = ready
        ? tokens.textSecondary
        : tokens.textMuted;

    Widget? trailingAction;
    if (rowBusy) {
      trailingAction = Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10),
        child: SizedBox.square(
          dimension: 16,
          child: CircularProgressIndicator(
            strokeWidth: 1.8,
            color: tokens.primary,
          ),
        ),
      );
    } else if (done || running) {
      if (x.seq != null) {
        trailingAction = Semantics(
          button: true,
          label: t('查看群聊'),
          child: InkWell(
            key: ValueKey('todo-jump-${x.id}'),
            borderRadius: BorderRadius.circular(10),
            onTap: jump,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      t('群聊'),
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        fontSize: 12,
                        fontWeight: FontWeight.w500,
                        color: tokens.textSecondary,
                      ),
                    ),
                    Icon(
                      Icons.chevron_right_rounded,
                      size: 14,
                      color: tokens.textMuted,
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      }
    } else if (paused) {
      trailingAction = _buildRowActionPill(
        context,
        buttonKey: ValueKey('todo-action-${x.id}'),
        label: t('重试'),
        bg: tokens.warningSoft,
        fg: tokens.warningText,
        fontWeight: FontWeight.w600,
        onTap: () => move('ready'),
      );
    } else if (ready) {
      if (hasLead) {
        trailingAction = _buildRowActionPill(
          context,
          buttonKey: ValueKey('todo-action-${x.id}'),
          label: t('交办'),
          bg: tokens.primarySoft,
          fg: tokens.textPrimary,
          fontWeight: FontWeight.w600,
          onTap: send,
        );
      }
    } else {
      trailingAction = _buildRowActionPill(
        context,
        buttonKey: ValueKey('todo-action-${x.id}'),
        label: t('待推进'),
        bg: tokens.surfaceSoft,
        fg: tokens.textSecondary,
        fontWeight: FontWeight.w500,
        onTap: () => move('ready'),
      );
    }

    Widget buildMetaStatus() {
      if (next) {
        return Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(
                color: brandDot,
                shape: BoxShape.circle,
              ),
            ),
            const SizedBox(width: 5),
            Text(
              t('下个推进'),
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: tokens.textPrimary,
              ),
            ),
          ],
        );
      }
      if (running) {
        return Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(
                color: brandDot,
                shape: BoxShape.circle,
              ),
            ),
            const SizedBox(width: 5),
            Text(
              t(x.queued ? '排队中' : 'in_progress'),
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: tokens.textPrimary,
              ),
            ),
          ],
        );
      }
      if (paused) {
        return Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(
                color: tokens.warningText,
                shape: BoxShape.circle,
              ),
            ),
            const SizedBox(width: 5),
            Text(
              t('interrupted'),
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: tokens.warningText,
              ),
            ),
          ],
        );
      }
      return Text(
        t(x.queued ? '排队中' : x.status),
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          fontSize: 11.5,
          color: tokens.textSecondary,
        ),
      );
    }

    final metaSepStyle = Theme.of(context).textTheme.labelSmall?.copyWith(
      fontSize: 11.5,
      color: tokens.textMuted,
    );

    return Container(
      key: ValueKey('todo-item-${x.id}'),
      margin: highlighted
          ? const EdgeInsets.symmetric(horizontal: 10, vertical: 2)
          : EdgeInsets.zero,
      decoration: BoxDecoration(
        color: rowBg,
        borderRadius: highlighted ? BorderRadius.circular(14) : null,
      ),
      padding: EdgeInsets.fromLTRB(
        highlighted ? 2 : 6,
        0,
        highlighted ? 4 : 8,
        0,
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // 左列圆形勾选器（44×44dp 热区，20×20dp 圆形控件）
          Semantics(
            button: true,
            checked: done,
            label: t(done ? '取消完成' : '标记完成'),
            child: InkWell(
              key: ValueKey('todo-check-${x.id}'),
              borderRadius: BorderRadius.circular(999),
              onTap: rowBusy || running
                  ? null
                  : () => move(done ? 'note' : 'done'),
              child: SizedBox(
                width: 44,
                height: 44,
                child: Center(
                  child: running
                      ? SizedBox.square(
                          dimension: 18,
                          child: CircularProgressIndicator(
                            strokeWidth: 1.8,
                            color: brandDot,
                            value: AppMotion.shouldRunAmbientLoop(context)
                                ? null
                                : 0.72,
                          ),
                        )
                      : Container(
                          width: 20,
                          height: 20,
                          decoration: BoxDecoration(
                            color: done ? tokens.success : Colors.transparent,
                            shape: BoxShape.circle,
                            border: done
                                ? null
                                : Border.all(color: ringColor, width: 1.5),
                          ),
                          child: done
                              ? Icon(
                                  Icons.check_rounded,
                                  size: 12,
                                  color: checkFg,
                                )
                              : null,
                        ),
                ),
              ),
            ),
          ),

          // 中列主标题 + 纯文本元信息副行 + 可选备注与非终态摘要
          Expanded(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 11),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    x.title,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      fontSize: 14.5,
                      height: 1.36,
                      letterSpacing: -0.1,
                      fontWeight: done ? FontWeight.w400 : FontWeight.w600,
                      color: done ? tokens.textMuted : tokens.textPrimary,
                      decoration: done ? TextDecoration.lineThrough : null,
                      decorationColor: done ? tokens.textMuted : null,
                    ),
                  ),
                  const SizedBox(height: 3),
                  Wrap(
                    spacing: 5,
                    runSpacing: 2,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        x.priority,
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: priorityColor,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text('·', style: metaSepStyle),
                          const SizedBox(width: 5),
                          Text(
                            t(x.category),
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(
                                  fontSize: 11.5,
                                  fontWeight: x.category == 'bug'
                                      ? FontWeight.w600
                                      : FontWeight.w500,
                                  color: x.category == 'bug'
                                      ? tokens.dangerText
                                      : tokens.textMuted,
                                ),
                          ),
                        ],
                      ),
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text('·', style: metaSepStyle),
                          const SizedBox(width: 5),
                          Flexible(child: buildMetaStatus()),
                        ],
                      ),
                    ],
                  ),
                  if (x.description.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: InkWell(
                        borderRadius: BorderRadius.circular(6),
                        onTap: () => _updateState(
                          () => full = full == x.id ? '' : x.id,
                        ),
                        child: Text(
                          x.description,
                          maxLines: full == x.id ? null : 2,
                          overflow: full == x.id ? null : TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.bodySmall
                              ?.copyWith(
                                fontSize: 12.5,
                                height: 1.42,
                                color: tokens.textSecondary,
                              ),
                        ),
                      ),
                    ),
                  // 终态 done 严禁再展示残留的过程/中断/待拍板 summary 副文案。
                  if (!done && x.summary.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 3),
                      child: Text(
                        x.summary,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          fontSize: 11.5,
                          height: 1.32,
                          color: paused ? tokens.warningText : tokens.textMuted,
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),

          // 右列克制单钮 + ⋮ 轻菜单
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                ?trailingAction,
                if (actions.isNotEmpty)
                  Semantics(
                    button: true,
                    label: t('更多操作'),
                    child: InkWell(
                      key: ValueKey('todo-more-${x.id}'),
                      borderRadius: BorderRadius.circular(999),
                      onTap: rowBusy
                          ? null
                          : () async {
                              AppHaptics.tick();
                              final normalKeys = [
                                for (final k in actions.keys)
                                  if (k != '删除') k,
                              ];
                              final hasDelete = actions.containsKey('删除');
                              IconData iconFor(String key) => switch (key) {
                                '交给 Lead' => Icons.send_outlined,
                                '仅记录' => Icons.bookmark_border_rounded,
                                '编辑' => Icons.edit_outlined,
                                '查看群聊' => Icons.forum_outlined,
                                _ => Icons.delete_outline_rounded,
                              };
                              final action =
                                  await showAppModalBottomSheet<String>(
                                    context: context,
                                    maxHeightRatio: AppModalStyle
                                        .lightMenuSheetMaxHeightRatio,
                                    builder: (ctx) => SingleChildScrollView(
                                      child: Column(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          for (final key in normalKeys)
                                            ListTile(
                                              minTileHeight: 48,
                                              leading: Icon(
                                                iconFor(key),
                                                size: 19,
                                                color: tokens.textSecondary,
                                              ),
                                              title: Text(t(key)),
                                              onTap: () =>
                                                  Navigator.pop(ctx, key),
                                            ),
                                          if (hasDelete &&
                                              normalKeys.isNotEmpty)
                                            Container(
                                              height: 0.5,
                                              margin:
                                                  const EdgeInsets.symmetric(
                                                    horizontal: 16,
                                                    vertical: 4,
                                                  ),
                                              color:
                                                  AppModalStyle.innerDividerColor(
                                                    tokens,
                                                  ),
                                            ),
                                          if (hasDelete)
                                            ListTile(
                                              minTileHeight: 48,
                                              leading: Icon(
                                                Icons.delete_outline_rounded,
                                                size: 19,
                                                color: tokens.dangerText,
                                              ),
                                              title: Text(
                                                t('删除'),
                                                style: TextStyle(
                                                  color: tokens.dangerText,
                                                  fontWeight: FontWeight.w600,
                                                ),
                                              ),
                                              onTap: () =>
                                                  Navigator.pop(ctx, '删除'),
                                            ),
                                          const SizedBox(height: 12),
                                        ],
                                      ),
                                    ),
                                  );
                              if (mounted && action != null) {
                                actions[action]?.call();
                              }
                            },
                      child: SizedBox(
                        width: 44,
                        height: 44,
                        child: Center(
                          child: Icon(
                            Icons.more_vert_rounded,
                            size: 16,
                            color: tokens.textMuted,
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildRowActionPill(
    BuildContext context, {
    required Key buttonKey,
    required String label,
    required Color bg,
    required Color fg,
    required FontWeight fontWeight,
    required VoidCallback onTap,
  }) {
    return Semantics(
      button: true,
      label: label,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          key: buttonKey,
          borderRadius: BorderRadius.circular(999),
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            child: Align(
              alignment: Alignment.center,
              widthFactor: 1,
              child: Container(
                constraints: const BoxConstraints(minHeight: 28),
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 5,
                ),
                decoration: BoxDecoration(
                  color: bg,
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  label,
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    fontSize: 11.5,
                    fontWeight: fontWeight,
                    color: fg,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
