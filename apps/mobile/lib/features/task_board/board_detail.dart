part of 'board_view.dart';

extension _Details on _BoardViewState {
  Widget _details(BuildContext ctx, BoardTask task) {
    final t = ctx.appThemeTokens,
        steps = task.steps,
        full = label(task.data['fullTitle']);
    final locked = board.saving;
    final controls = <Widget>[
      if (task.latest > task.root && task.root > 0)
        SoftPill(
          onPressed: locked
              ? null
              : () => Navigator.pop(ctx, task.jump(task.root)),
          child: Text('${ctx.tr('原需求')} #${task.root}'),
        ),
      for (final action in task.operations)
        SoftPill(
          color: action == 'ignore' ? t.dangerSoft : null,
          onPressed: locked
              ? null
              : () async {
                  final ok = await board.patch(task, action);
                  if (!ctx.mounted || ModalRoute.of(ctx)?.isCurrent != true) {
                    return;
                  }
                  if (ok) {
                    Navigator.pop(ctx);
                  } else {
                    AppToast.show(ctx, ctx.tr('操作失败，已保留原状态'));
                  }
                },
          child: Text(
            ctx.tr(actions[action]!),
            style: action == 'ignore' ? TextStyle(color: t.dangerText) : null,
          ),
        ),
    ];
    return PopScope(
      canPop: !locked,
      child: ListView.builder(
        shrinkWrap: true,
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 20),
        itemCount: steps.length + 1,
        itemBuilder: (ctx, i) {
          if (i > 0) {
            final step = steps[i - 1];
            return _Step(
              step,
              i == 1,
              i == steps.length,
              locked ? null : () => Navigator.pop(ctx, task.jump(step['seq'])),
            );
          }
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  _status(ctx, task),
                  const Spacer(),
                  Text(
                    elapsed(label(task.data['updatedAt'])),
                    style: TextStyle(color: t.textMuted, fontFeatures: figures),
                  ),
                  IconButton(
                    tooltip: ctx.tr('关闭'),
                    onPressed: locked ? null : () => Navigator.pop(ctx),
                    icon: const Icon(Icons.close),
                  ),
                ],
              ),
              Text(full.isEmpty ? task.title : full, style: sheetTitle),
              const SizedBox(height: 10),
              _owner(ctx, task, group: true),
              if (task.merged)
                Text(
                  ctx.tr('已合并任务组 · 状态操作将同步组内任务'),
                  style: TextStyle(color: t.warningText),
                ),
              const SizedBox(height: 14),
              SoftPill(
                primary: true,
                onPressed: locked
                    ? null
                    : () => Navigator.pop(ctx, task.jump()),
                child: Text(
                  '${ctx.tr(task.latest > task.root ? '跳至最新进度' : '跳至原需求')} ↗',
                ),
              ),
              const SizedBox(height: 8),
              Wrap(spacing: 8, children: controls),
              if (locked)
                LinearProgressIndicator(
                  value: MediaQuery.disableAnimationsOf(ctx) ? 1 : null,
                ),
              if (steps.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 16, bottom: 8),
                  child: Text(
                    ctx.tr('推进记录'),
                    style: TextStyle(
                      fontSize: 12,
                      color: t.textMuted,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}
