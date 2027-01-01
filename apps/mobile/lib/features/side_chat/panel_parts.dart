part of 'sheet.dart';

extension _PanelParts on _PanelState {
  Widget status(BuildContext c, AppThemeTokens t) {
    final h = deleting;
    if (h != null) {
      final hot = h['generating'] == true;
      return softBox(
        t.warningSoft,
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              c.tr(hot ? '停止生成并删除？已发布的托管草稿文件将保留' : '删除旁聊？已发布的托管草稿文件将保留'),
              style: TextStyle(color: t.warningText, fontSize: 12),
            ),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              spacing: 8,
              children: [
                SoftPill(
                  color: t.surface,
                  onPressed: () => update(() => deleting = null),
                  child: Text(c.tr('取消')),
                ),
                SoftPill(
                  color: t.danger,
                  onPressed: s.busy
                      ? null
                      : () {
                          update(() => deleting = null);
                          unawaited(s.remove(h['sideChatId'] as String));
                        },
                  child: Text(
                    c.tr(hot ? '中止并删除' : '确认删除'),
                    style: TextStyle(color: Theme.of(c).colorScheme.onError),
                  ),
                ),
              ],
            ),
          ],
        ),
        radius: 14,
        padding: const EdgeInsets.all(10),
      );
    }
    final trim = s.thread['contextWindowTrimmed'] == true && !s.trimHidden;
    final msg = s.error != null
        ? c.tr(s.error!)
        : s.old
        ? "${c.tr('正在回看')}「${s.thread['boundProjectName'] ?? c.tr('旧项目')}」 · ${c.tr('不混入当前项目')}"
        : trim
        ? c.tr('仅使用近期上下文')
        : s.unavailable ??
              c.tr(
                s.thread['hasLiveSummary'] == true
                    ? '只读旁聊 · 已同步主线近况与在途进度'
                    : s.thread['contextSynced'] == true
                    ? '只读旁聊 · 已同步主线近况'
                    : '只读旁聊 · 不影响主线任务',
              );
    final warn = s.old || s.error != null || trim;
    return softBox(
      warn ? t.warningSoft : t.surfaceSoft,
      Row(
        spacing: 6,
        children: [
          Icon(
            warn ? Icons.info_outline : Icons.lock_outline,
            size: 14,
            color: warn ? t.warningText : t.textMuted,
          ),
          Expanded(
            child: Text(
              msg,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 12,
                color: warn ? t.warningText : t.textSecondary,
              ),
            ),
          ),
          if (s.error != null)
            roundKey(
              c.tr('重试'),
              Icons.refresh,
              t.surface,
              t.primary,
              () => s.load(s.id),
            )
          else if (trim && !s.old)
            roundKey(
              c.tr('关闭'),
              Icons.close,
              t.surface,
              t.textMuted,
              () => update(() => s.trimHidden = true),
            ),
        ],
      ),
      radius: 12,
      padding: EdgeInsets.symmetric(
        horizontal: 10,
        vertical: s.error != null || trim ? 0 : 7,
      ),
    );
  }

  Widget emptyChat(BuildContext c, AppThemeTokens t) => Center(
    child: SingleChildScrollView(
      padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          softBox(
            t.primarySoft,
            SizedBox.square(
              dimension: 44,
              child: SideChatIcon(size: 22, color: t.primary),
            ),
            radius: 22,
          ),
          const SizedBox(height: 10),
          Text(
            c.tr('不打断主线，随时旁路追问'),
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 4),
          Text(
            c.tr('仅读取当前上下文，不会改写主会话'),
            textAlign: TextAlign.center,
            style: TextStyle(color: t.textMuted, fontSize: 12.5),
          ),
          const SizedBox(height: 8),
          if (!s.busy && !s.old)
            for (final q in ['目前进展如何？', '有哪些风险？', '接下来建议做什么？'])
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: softBox(
                  t.surfaceSoft,
                  ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 44),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            c.tr(q),
                            style: TextStyle(
                              color: t.textPrimary,
                              fontSize: 13.5,
                            ),
                          ),
                        ),
                        Icon(
                          Icons.north_east_rounded,
                          size: 15,
                          color: t.textMuted,
                        ),
                      ],
                    ),
                  ),
                  radius: 14,
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  tap: () => s.draft.text = c.tr(q),
                ),
              ),
        ],
      ),
    ),
  );
  Widget composer(
    AppThemeTokens t,
    String name,
    bool compact,
    bool waiting,
    double kb,
  ) => Focus(
    child: Builder(
      builder: (ctx) => AnimatedContainer(
        duration: MediaQuery.disableAnimationsOf(ctx)
            ? Duration.zero
            : const Duration(milliseconds: 160),
        margin: const EdgeInsets.only(top: 6, bottom: 8),
        padding: const EdgeInsets.fromLTRB(14, 8, 10, 6),
        decoration: BoxDecoration(
          color: t.surfaceSoft,
          borderRadius: BorderRadius.circular(20),
          border: Focus.of(ctx).hasFocus
              ? Border.all(width: 1.5, color: t.primary.withValues(alpha: .5))
              : null,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: s.draft,
              enabled: !s.busy,
              minLines: 1,
              maxLines: compact
                  ? 1
                  : kb > 0
                  ? 2
                  : 5,
              style: TextStyle(
                fontSize: 14.5,
                height: 1.45,
                color: t.textPrimary,
              ),
              decoration: bareInputDecoration(
                ctx.tr('问点关于当前对话的问题…'),
                TextStyle(color: t.textMuted),
              ),
            ),
            Row(
              spacing: 6,
              children: [
                Expanded(
                  child: Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: SideModelPicker(
                      key: ObjectKey(s),
                      session: s,
                      waiting: waiting,
                    ),
                  ),
                ),
                if (compact && s.quote.isNotEmpty)
                  roundKey(
                    s.excerpt,
                    Icons.format_quote,
                    t.surface,
                    t.textMuted,
                    () => update(() => s.quote = {}),
                  ),
                if (widget.names.length > 1 && (!compact || s.quote.isEmpty))
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 108),
                    child: SoftPill(
                      color: t.surface,
                      onPressed: s.busy ? null : member,
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        spacing: 5,
                        children: [
                          botFace(
                            ctx,
                            widget.selected,
                            16,
                            direct: widget.avatars[widget.selected],
                          ),
                          Flexible(
                            child: Text(
                              name,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ValueListenableBuilder(
                  valueListenable: s.draft,
                  builder: (ctx, value, _) {
                    final stop = s.active != null,
                        enabled =
                            !s.busy &&
                            (stop ||
                                s.unavailable == null &&
                                    value.text.trim().isNotEmpty);
                    return roundKey(
                      ctx.tr(stop ? '停止' : '发送'),
                      stop ? Icons.stop_rounded : Icons.arrow_upward_rounded,
                      stop
                          ? t.danger
                          : enabled
                          ? t.primary
                          : t.border.withValues(alpha: .45),
                      stop
                          ? Theme.of(ctx).colorScheme.onError
                          : enabled
                          ? t.onDarkAction
                          : t.textMuted,
                      enabled ? (stop ? s.abort : s.send) : null,
                      size: 34,
                    );
                  },
                ),
              ],
            ),
          ],
        ),
      ),
    ),
  );
}
