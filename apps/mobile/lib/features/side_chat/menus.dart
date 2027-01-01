part of 'sheet.dart';

extension _SideMenus on _PanelState {
  Future<void> history() async {
    await showAppModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (ctx) => _menu(
        ctx,
        '历史旁聊',
        [
          if (s.history.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 24),
              child: Center(
                child: Text(
                  ctx.tr('暂无历史旁聊'),
                  style: TextStyle(
                    color: ctx.appThemeTokens.textMuted,
                    fontSize: 13,
                  ),
                ),
              ),
            ),
          for (final old in [false, true]) ...[
            if (s.history.any((h) => (h['isCurrentProject'] == false) == old) &&
                s.scope['scopeType'] == 'taskbot')
              Padding(
                padding: const EdgeInsets.fromLTRB(14, 10, 14, 4),
                child: Text(
                  ctx.tr(old ? '其他项目' : '当前项目'),
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: ctx.appThemeTokens.textMuted,
                  ),
                ),
              ),
            for (final h in s.history.where(
              (h) => (h['isCurrentProject'] == false) == old,
            ))
              SheetRow(
                height: 56,
                selected: h['sideChatId'] == s.id,
                leading: Icon(
                  h['generating'] == true
                      ? Icons.sync
                      : old
                      ? Icons.lock_outline
                      : Icons.chat_bubble_outline,
                ),
                title: Row(
                  children: [
                    Expanded(child: Text('${h['title']}')),
                    Text(
                      _age(ctx, h['updatedAt']),
                      style: TextStyle(
                        fontSize: 11.5,
                        color: ctx.appThemeTokens.textMuted,
                        fontFeatures: figures,
                      ),
                    ),
                  ],
                ),
                subtitle: Text(
                  [
                    if (h['boundProjectName'] != null) h['boundProjectName'],
                    ctx
                        .tr('{n} 轮')
                        .replaceFirst('{n}', "${h['turnCount'] ?? 0}"),
                    if (h['model'] != null) h['model'],
                  ].join(' · '),
                ),
                onTap: () {
                  Navigator.pop(ctx);
                  if (mounted) {
                    update(() => deleting = null);
                    s.quote = {};
                    unawaited(s.load(h['sideChatId'] as String));
                  }
                },
                trailing: IconButton(
                  tooltip: ctx.tr('删除'),
                  icon: const Icon(Icons.delete_outline),
                  onPressed: () {
                    Navigator.pop(ctx);
                    if (mounted) update(() => deleting = h);
                  },
                ),
              ),
          ],
        ],
        action: AppIconAction(
          onPressed: () {
            Navigator.pop(ctx);
            if (mounted) {
              update(() => deleting = null);
              s.create();
            }
          },
          tooltip: ctx.tr('新建旁聊'),
          icon: Icons.add_rounded,
        ),
      ),
    );
  }

  Future<void> member() async {
    final bot = await showAppModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => TaskBotAvatarScope(
        config: s.net.config,
        child: Builder(
          builder: (ctx) => _menu(ctx, '选择询问成员', [
            for (final e in widget.names.entries)
              SheetRow(
                selected: e.key == widget.selected,
                leading: botFace(ctx, e.key, 32, direct: widget.avatars[e.key]),
                title: Text(e.value),
                subtitle: Text(widget.roles[e.key] ?? ''),
                onTap: () => Navigator.pop(ctx, e.key),
              ),
          ]),
        ),
      ),
    );
    if (mounted && bot != null && bot != widget.selected) {
      Navigator.pop(context, bot);
    }
  }
}

String _age(BuildContext ctx, Object? value) {
  final at = DateTime.tryParse('$value');
  if (at == null) return '';
  final d = DateTime.now().difference(at);
  return d.inDays > 0
      ? ctx.tr('{n}天前').replaceFirst('{n}', '${d.inDays}')
      : d.inHours > 0
      ? ctx.tr('{n}小时前').replaceFirst('{n}', '${d.inHours}')
      : d.inMinutes > 0
      ? ctx.tr('{n}分钟前').replaceFirst('{n}', '${d.inMinutes}')
      : ctx.tr('刚刚');
}

Widget _menu(
  BuildContext ctx,
  String title,
  List<Widget> items, {
  Widget? action,
}) => Padding(
  padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
  child: Column(
    mainAxisSize: MainAxisSize.min,
    children: [
      SizedBox(
        height: 48,
        child: Row(
          children: [
            Expanded(child: Text(ctx.tr(title), style: sheetTitle)),
            ?action,
          ],
        ),
      ),
      Flexible(
        child: softBox(
          ctx.appThemeTokens.surfaceWell,
          ListView.separated(
            shrinkWrap: true,
            itemCount: items.length,
            separatorBuilder: (_, i) {
              final current = items[i], next = items[i + 1];
              if (current is! SheetRow || next is! SheetRow) {
                return const SizedBox.shrink();
              }
              return divided(ctx, indent: next.leading == null ? 16 : 56);
            },
            itemBuilder: (_, i) => items[i],
          ),
        ),
      ),
    ],
  ),
);
