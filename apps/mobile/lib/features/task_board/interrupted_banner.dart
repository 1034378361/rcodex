part of 'board_view.dart';

Widget _interruptedBanner(BuildContext context, Board board, bool single) {
  final t = context.appThemeTokens;
  final state = board.interrupted;
  Future<void> open() async {
    if (board.loading || board.saving) return;
    final count = await showAppModalBottomSheet<int>(
      context: context,
      isScrollControlled: true,
      maxHeightRatio: .85,
      // 禁用路由下滑强退，提交期间由 PopScope 同时锁定返回键和遮罩。
      enableDrag: false,
      showDragHandle: true,
      builder: (_) =>
          AppBottomSheetChrome(child: InterruptedSheet(state, single: single)),
    );
    if (context.mounted && count != null) {
      AppHaptics.confirm();
      AppToast.show(
        context,
        context.tr('已清理 {n} 条历史中断任务').replaceFirst('{n}', '$count'),
      );
    }
  }

  return SliverPadding(
    padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
    sliver: SliverToBoxAdapter(
      child: softBox(
        t.warningSoft,
        Row(
          children: [
            Icon(Icons.history_rounded, size: 18, color: t.warningText),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                context
                    .tr('{n} 条历史重启中断任务可清理')
                    .replaceFirst('{n}', '${state.items.length}'),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: t.warningText,
                  fontFeatures: figures,
                ),
              ),
            ),
            const SizedBox(width: 8),
            SoftPill(
              color: t.surface,
              onPressed: board.loading || board.saving ? null : open,
              child: Text(
                context.tr('一键清理'),
                style: TextStyle(
                  color: t.warningText,
                  fontSize: 12.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
        radius: 14,
        padding: const EdgeInsets.fromLTRB(12, 5, 8, 5),
      ),
    ),
  );
}
