import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/message_delivery_badges.dart';
import '../state/input_receipts.dart';

class InputReceiptStrip extends StatelessWidget {
  const InputReceiptStrip(this.receipts, this.names, {super.key});
  final InputReceipts receipts;
  final Map<String, String> names;
  List<DeliveryChipItem> chips(BuildContext context) {
    final t = context.appThemeTokens;
    return receipts.book.sorted.map((item) {
      final status = InputStatus.parse(item['status'])!;
      final (icon, bg, fg) = switch (status) {
        InputStatus.rejected => (
          Icons.error_outline_rounded,
          t.dangerSoft,
          t.dangerText,
        ),
        InputStatus.uncertain => (
          Icons.help_outline_rounded,
          t.warningSoft,
          t.warningText,
        ),
        InputStatus.sending => (Icons.sync_rounded, t.primarySoft, t.primary),
        InputStatus.recorded => (
          Icons.schedule_rounded,
          t.surfaceSoft,
          t.textSecondary,
        ),
        InputStatus.accepted => (
          Icons.check_circle_outline_rounded,
          t.successSoft,
          t.success,
        ),
        InputStatus.revoked => (
          Icons.block_rounded,
          t.surfaceSoft,
          t.textMuted,
        ),
      };
      final name = names[receipts.bot(item)];
      final title =
          context.tr(status.label) + (name == null ? '' : ' · @$name');
      final reason = switch (item['reasonCode']) {
        'stopped_by_user' => '任务已停止。',
        'binding_drifted' => '会话已切换。',
        'task_not_found' || 'intent_not_found' => '目标任务已结束。',
        'append_dispatch_error' => '投递通道中断。',
        _ => '',
      };
      final time = DateTime.tryParse('${item['updatedAt']}')?.toLocal();
      return DeliveryChipItem(
        kind: DeliveryChipKind.steered,
        icon: icon,
        background: bg,
        foreground: fg,
        shortText: title,
        fullText: title,
        explanation:
            '${context.tr(reason)}${context.tr(status.detail)}${time == null ? '' : '\n${time.toString().split('.').first}'}',
      );
    }).toList();
  }

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    scrollDirection: Axis.horizontal,
    child: MessageDeliveryBadges(
      compact: true,
      keyPrefix: 'active-input',
      chips: chips(context),
      details: () => showAppModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        maxHeightRatio: .78,
        showDragHandle: true,
        builder: (ctx) => ListenableBuilder(
          listenable: receipts,
          builder: (ctx, _) {
            final items = chips(ctx);
            return ListView.builder(
              shrinkWrap: true,
              itemCount: items.length + 1,
              itemBuilder: (ctx, i) {
                if (i == 0) {
                  return ListTile(
                    title: Text(ctx.tr('插话状态')),
                    trailing:
                        !receipts.book.entries.any(
                          (i) => InputStatus.parse(i['status'])!.pending,
                        )
                        ? null
                        : TextButton(
                            onPressed: receipts.refresh,
                            child: Text(ctx.tr('刷新状态')),
                          ),
                  );
                }
                final chip = items[i - 1];
                return ListTile(
                  leading: Icon(chip.icon, color: chip.foreground),
                  title: Text(chip.fullText),
                  subtitle: Text(
                    chip.explanation,
                    style: const TextStyle(
                      fontFeatures: [FontFeature.tabularFigures()],
                    ),
                  ),
                );
              },
            );
          },
        ),
      ),
    ),
  );
}
