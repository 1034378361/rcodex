part of 'desktop_taskbots_view.dart';

final class _TaskBotHeader extends StatefulWidget {
  const _TaskBotHeader({
    required this.data,
    required this.bot,
    required this.tab,
    required this.headers,
    required this.onTabChanged,
    required this.onEditTags,
    required this.onInspect,
    required this.foreground,
  });
  final DesktopData data;
  final TaskBotModel bot;
  final _TaskBotTab tab;
  final Map<String, String>? headers;
  final ValueChanged<_TaskBotTab> onTabChanged;
  final ValueChanged<BuildContext> onEditTags;
  final VoidCallback onInspect;
  final bool foreground;
  @override
  State<_TaskBotHeader> createState() => _TaskBotHeaderState();
}

class _TaskBotHeaderState extends State<_TaskBotHeader> {
  TaskBotActivitySummaryModel? summary;
  int revision = 0;
  @override
  void initState() {
    super.initState();
    _refresh();
  }

  @override
  void didUpdateWidget(_TaskBotHeader old) {
    super.didUpdateWidget(old);
    if (old.bot.id != widget.bot.id || old.data != widget.data) {
      summary = null;
      revision++;
    }
    if (old.foreground != widget.foreground ||
        old.bot.id != widget.bot.id ||
        old.data != widget.data ||
        old.bot.lastActiveAt != widget.bot.lastActiveAt ||
        old.bot.isRunning != widget.bot.isRunning) {
      _refresh();
    }
  }

  Future<void> _refresh() async {
    if (!widget.foreground) return;
    final current = ++revision;
    try {
      final res = await widget.data.api.fetchTaskBotWorklogs(
        widget.data.endpoint,
        widget.bot.id,
        limit: 1,
      );
      if (mounted && current == revision) setState(() => summary = res.summary);
    } catch (_) {
      if (mounted && current == revision) setState(() => summary = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final bot = widget.bot;
    final tokens = RcodexDesktopTokens.of(context);
    final total = summary?.todayTotal;
    final duration = Duration(milliseconds: summary?.todayDurationMs ?? 0);
    final workload = total == null
        ? '今日流水'
        : total == 0
        ? '今日空闲'
        : '${bot.isRunning ? "忙碌" : "今日"} · $total 次 · ${duration.inMinutes}m';
    final path = bot.workspacePath;
    final running =
        (bot.scheduleSummary?.runningCount ?? 0) +
        (bot.heartbeatState?.running == true ? 1 : 0);
    void select(_TaskBotTab tab) => widget.onTabChanged(tab);
    return DesktopPageHeader(
      leading: Padding(
        padding: const EdgeInsets.only(right: 8),
        child: DesktopBotAvatar(
          seed: bot.id,
          avatar: toDesktopAvatarConfig(bot.avatar, widget.data.endpoint),
          size: DesktopAvatarSize.md,
          imageHeaders: widget.headers,
        ),
      ),
      title: LayoutBuilder(
        builder: (context, c) => Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Flexible(
                  child: Tooltip(
                    message: bot.name,
                    child: Text(
                      bot.name,
                      style: DesktopType.title.copyWith(
                        fontSize: 15,
                        fontWeight: FontWeight.w600,
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ),
                if (c.maxWidth >= 182) ...[
                  const SizedBox(width: 6),
                  TaskBotTagPill(
                    label: c.maxWidth < 280 && total != null
                        ? "今日 $total"
                        : workload,
                    maxWidth: c.maxWidth >= 400
                        ? 166
                        : c.maxWidth >= 280
                        ? 110
                        : 58,
                    selected: false,
                    onTap: () => select(_TaskBotTab.reports),
                  ),
                ],
                if (c.maxWidth >= 110) ...[
                  const SizedBox(width: 4),
                  Builder(
                    builder: (anchor) => TaskBotTagPill(
                      label: c.maxWidth < 280
                          ? '标签'
                          : bot.tags.isEmpty
                          ? '+ 标签'
                          : bot.tags.first,
                      selected: false,
                      maxWidth: c.maxWidth >= 400 ? 105 : 66,
                      onTap: () => widget.onEditTags(anchor),
                    ),
                  ),
                ],
              ],
            ),
            Text(
              path == null || path.isEmpty ? bot.id : path,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: DesktopType.micro.copyWith(color: tokens.textMuted),
            ),
          ],
        ),
      ),
      actions: [
        DesktopSegmentedControl<_TaskBotTab>(
          value: widget.tab,
          height: 32,
          options: const [
            (value: _TaskBotTab.chat, label: '对话', icon: null),
            (value: _TaskBotTab.reports, label: '流水', icon: null),
          ],
          dots: {
            if (desktopBotPending(bot) > 0) _TaskBotTab.chat: tokens.brandDot,
            if ((summary?.todayFailed ?? 0) > 0)
              _TaskBotTab.reports: tokens
                  .semantic(DesktopTone.danger)
                  .foreground,
          },
          onChanged: select,
        ),
        SizedBox.square(
          dimension: 32,
          child: DesktopIconAction(
            DesktopGlyph.folderOpen,
            '文件',
            () => showWorkspaceBrowser(context, widget.data, path),
          ),
        ),
        SizedBox.square(
          dimension: 32,
          child: DesktopIconAction(
            DesktopGlyph.brain,
            '记忆与人格',
            () => select(_TaskBotTab.persona),
            selected: widget.tab == _TaskBotTab.persona,
          ),
        ),
      ],
      visibleActionLimit: 0,
      menuCounts: {if (running > 0) DesktopGlyph.calendarClock: running},
      secondary: [
        (
          icon: DesktopGlyph.calendarClock,
          label: '巡检与定时',
          notice: running > 0,
          onPressed: () => select(_TaskBotTab.heartbeat),
        ),
        (
          icon: DesktopGlyph.settings,
          label: '配置',
          notice: false,
          onPressed: () => select(_TaskBotTab.config),
        ),
        (
          icon: DesktopGlyph.layers,
          label: '存为角色模板',
          notice: false,
          onPressed: () {
            unawaited(
              showSaveTemplateDialog(
                context,
                data: widget.data,
                kind: SaveTemplateTargetKind.roleFromBot,
                targetId: bot.id,
                targetLabel: bot.name,
              ),
            );
          },
        ),
        (
          icon: DesktopGlyph.panel,
          label: '工作区详情',
          notice: false,
          onPressed: widget.onInspect,
        ),
      ],
    );
  }
}
