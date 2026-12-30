import '../../../widgets/message_meta_formatters.dart';
import 'dart:async';
import 'package:flutter/material.dart';
import '../../../models/botgroup.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_modal_style.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/botgroups/botgroup_detail_sheets.dart';

Future<bool> confirmDeleteGroup(
  BuildContext context,
  String name,
  Future<void> Function() confirm,
) => showDeleteBotGroupConfirmDialog(
  context,
  groupName: name,
  onConfirm: confirm,
);
Future<void> showMessageLongPressMenu(
  BuildContext context,
  BotGroupMessageModel msg, {
  required VoidCallback tick,
  required BotGroupCallbackTaskSummary? task,
  required Future<void> Function(
    BotGroupCallbackTaskSummary,
    BotGroupMessageModel,
  )
  returnReply,
  required bool Function() current,
  VoidCallback? onTransfer,
}) async {
  if (!hasMessageMenu(msg, task, canTransfer: onTransfer != null)) return;
  tick();
  final metadata = _metadata(context, msg);
  final hasText = msg.content.trim().isNotEmpty;
  final canReturn = _canReturn(msg, task);

  await showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: AppModalStyle.lightMenuSheetMaxHeightRatio,
    builder: (sheetCtx) => SingleChildScrollView(
      child: Column(
        key: ValueKey('botgroup-msg-menu-${msg.seq}'),
        mainAxisSize: MainAxisSize.min,
        children: [
          if (metadata.isNotEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              child: Text(
                metadata,
                style: Theme.of(sheetCtx).textTheme.labelSmall,
              ),
            ),
          if (canReturn && task != null)
            ListTile(
              leading: const Icon(Icons.reply),
              title: Text(
                '${context.tr('回传给')} ${task.dispatchedFrom!.sourceBotName}',
              ),
              onTap: () {
                Navigator.pop(sheetCtx);
                if (current()) unawaited(returnReply(task, msg));
              },
            ),
          if (onTransfer != null && hasText)
            ListTile(
              minTileHeight: 48,
              leading: const Icon(Icons.forward_to_inbox_rounded),
              title: Text(context.tr('转交他群')),
              onTap: () {
                Navigator.of(sheetCtx).pop();
                if (current()) onTransfer();
              },
            ),
          const SizedBox(height: 16),
        ],
      ),
    ),
  );
}

bool _canReturn(BotGroupMessageModel msg, BotGroupCallbackTaskSummary? task) =>
    msg.senderType == 'bot' && task?.dispatchedFrom != null;

bool hasMessageMenu(
  BotGroupMessageModel msg,
  BotGroupCallbackTaskSummary? task, {
  required bool canTransfer,
}) =>
    msg.kind != 'stage_event' &&
    ((canTransfer && msg.content.trim().isNotEmpty) ||
        _canReturn(msg, task) ||
        DateTime.tryParse(msg.createdAt ?? '') != null ||
        formatBotGroupModelAndEffort(
              model: msg.senderModel,
              reasoningEffort: msg.senderReasoningEffort,
            ) !=
            null ||
        msg.usage != null);

String _metadata(BuildContext context, BotGroupMessageModel msg) {
  final time = DateTime.tryParse(msg.createdAt ?? '')?.toLocal();
  final model = formatBotGroupModelAndEffort(
    model: msg.senderModel,
    reasoningEffort: msg.senderReasoningEffort,
  );
  return [
    if (time != null) time.toString().split('.').first,
    ?model,
    if (msg.usage != null) formatBotGroupUsageTooltip(context, msg.usage!),
  ].join(' · ');
}
