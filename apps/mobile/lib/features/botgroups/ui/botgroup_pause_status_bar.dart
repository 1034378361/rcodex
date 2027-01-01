import '../../../theme/app_system_ui.dart';
import 'dart:async';
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../models/botgroup.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../utils/app_haptics.dart';
import '../../../widgets/app_toast.dart';
import '../../../widgets/mobile_sheet_controls.dart';
import '../../side_chat/transport.dart';
import '../state/botgroup_conversation.dart';

class BotGroupPauseStatusBar extends StatelessWidget {
  const BotGroupPauseStatusBar({
    super.key,
    required this.chat,
    required this.pause,
    required this.net,
    required this.update,
    required this.sync,
    required this.mention,
  });
  final BotGroupConversation chat;
  final BotGroupPauseState pause;
  final MobileTransport net;
  final ValueChanged<VoidCallback> update;
  final Future<void> Function() sync;
  final VoidCallback mention;

  Future<void> resume(BuildContext context) async {
    final id = pause.id;
    if (!chat.isCurrent() ||
        chat.resumingId == id ||
        chat.visiblePause(live: false, pending: false)?.id != id) {
      return;
    }
    AppHaptics.action();
    if (!pause.canContinue) {
      mention();
      return;
    }
    update(() {
      chat.resumingId = id;
      chat.failedId = null;
      chat.pauseConflict = false;
    });
    try {
      final result = await net.json(
        '/botgroups/${enc(chat.group.id)}/resume',
        method: 'POST',
        body: {'pauseId': id, 'taskRootSeq': ?pause.taskRootSeq},
      );
      if (result['ok'] != true) throw const FormatException();
      if (!chat.isCurrent() || chat.resumingId != id) return;
      update(() {
        chat.resumingId = null;
        chat.dismissedPauseId = id;
        if (chat.group.stats.pauseState?.id == id) {
          chat.applyPause(result['pauseState']);
        }
      });
      if (context.mounted && chat.group.stats.pauseState == null) {
        AppToast.show(
          context,
          context.tr(result['alreadyResumed'] == true ? '协作已在推进中' : '已恢复推进'),
        );
      }
      unawaited(sync());
    } catch (e) {
      if (!chat.isCurrent() || chat.resumingId != id) return;
      update(() {
        chat.resumingId = null;
        chat.failedId = id;
        chat.pauseConflict = e is MobileHttpError && e.status == 409;
      });
      if (e is MobileHttpError && e.status == 409) unawaited(sync());
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final errorSurface = Color.alphaBlend(t.dangerSoft, t.surface);
    final compact = AppKeyboardVisibilityScope.isVisibleOf(context);
    final busy = chat.resumingId == pause.id;
    final failed = chat.failedId == pause.id;
    final active = pause.canContinue;
    final confirm = pause.reason == 'awaiting_confirmation';
    final (title, detail, icon) = switch (pause.reason) {
      'interrupted_recovery' => (
        '服务重连后任务已暂停，待你恢复',
        '核对上方进度后，点击继续将自动安全接续',
        Icons.restart_alt_rounded,
      ),
      'awaiting_confirmation' => (
        '方案已就绪，等待你确认后继续',
        '如需调整请直接回复，或一键确认放行推进',
        Icons.task_alt_rounded,
      ),
      'all_passed' => (
        '当前暂无成员直接接手，等待你的指示',
        '可在下方 @对应成员 或补充需求后发送',
        Icons.alternate_email_rounded,
      ),
      _ => (
        pause.reason == 'hop_limit' ? '本轮自动协作已达步数上限，暂已停驻' : '成员来回讨论已达本轮上限，暂已停驻',
        '点击继续可顺延本轮配额，按当前上下文接着推进',
        Icons.pause_circle_outline_rounded,
      ),
    };
    final ink = active ? t.onDarkAction : t.primary;
    final action = busy
        ? '正在恢复…'
        : failed && compact
        ? '重试'
        : !active
        ? '@指定成员'
        : confirm
        ? '确认并继续'
        : '继续推进';
    final button = Semantics(
      button: true,
      enabled: !busy,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: busy ? null : () => resume(context),
        child: SizedBox(
          height: 44,
          child: Center(
            widthFactor: compact ? 1 : null,
            child: Container(
              width: compact ? null : double.infinity,
              height: compact ? 32 : 44,
              padding: const EdgeInsets.symmetric(horizontal: 12),
              decoration: BoxDecoration(
                color: active
                    ? t.primary.withValues(alpha: busy ? .78 : 1)
                    : t.primarySoft,
                borderRadius: BorderRadius.circular(999),
              ),
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (busy)
                      SizedBox.square(
                        dimension: 14,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: ink,
                        ),
                      )
                    else
                      Icon(
                        !active
                            ? Icons.alternate_email_rounded
                            : confirm
                            ? Icons.check_rounded
                            : Icons.play_arrow_rounded,
                        size: 17,
                        color: ink,
                      ),
                    const SizedBox(width: 6),
                    Text(
                      context.tr(action),
                      style: TextStyle(
                        color: ink,
                        fontSize: compact ? 12.5 : 13.5,
                        fontWeight: FontWeight.w600,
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
    final error = context.tr(
      chat.pauseConflict ? '群状态已变化，请核对最新进度后重试' : '暂时无法恢复，请检查连接后重试',
    );
    final header = Row(
      crossAxisAlignment: compact
          ? CrossAxisAlignment.center
          : CrossAxisAlignment.start,
      children: [
        Padding(
          padding: EdgeInsets.only(top: compact ? 0 : 2),
          child: Icon(
            active ? icon : Icons.alternate_email_rounded,
            size: compact ? 16 : 18,
            color: active ? t.warningText : t.textSecondary,
          ),
        ),
        SizedBox(width: compact ? 6 : 8),
        Expanded(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                compact && failed ? error : context.tr(title),
                maxLines: compact ? 1 : 2,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: compact ? 12.5 : 13.5,
                  fontWeight: FontWeight.w600,
                  height: 1.35,
                  color: compact && failed
                      ? t.dangerText
                      : active
                      ? t.warningText
                      : t.textPrimary,
                ),
              ),
              if (!compact) ...[
                const SizedBox(height: 3),
                Text(
                  context.tr(
                    !active && pause.reason != 'all_passed'
                        ? '请补充需求或 @对应成员 指定下一步'
                        : detail,
                  ),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12, color: t.textSecondary),
                ),
              ],
            ],
          ),
        ),
        SizedBox(width: compact ? 6 : 4),
        if (compact)
          ConstrainedBox(
            constraints: BoxConstraints(
              maxWidth: MediaQuery.sizeOf(context).width * .42,
              minWidth: 44,
            ),
            child: button,
          ),
        Opacity(
          opacity: busy ? .35 : 1,
          child: roundKey(
            context.tr('暂不处理'),
            Icons.close_rounded,
            Colors.transparent,
            t.textMuted,
            busy ? null : () => update(() => chat.dismissedPauseId = pause.id),
          ),
        ),
      ],
    );
    return SizedBox(
      width: double.infinity,
      child: Container(
        padding: compact
            ? const EdgeInsets.fromLTRB(12, 2, 4, 2)
            : const EdgeInsets.fromLTRB(14, 10, 6, 12),
        decoration: BoxDecoration(
          color: compact && failed
              ? errorSurface
              : active
              ? Color.alphaBlend(t.warningSoft, t.surface)
              : t.surface,
          borderRadius: BorderRadius.circular(compact ? 14 : 16),
          boxShadow: [
            BoxShadow(
              color: t.shadow.withValues(
                alpha: Theme.of(context).brightness == Brightness.dark
                    ? .28
                    : .06,
              ),
              blurRadius: 10,
              offset: const Offset(0, 4),
            ),
          ],
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            header,
            if (!compact)
              Padding(
                padding: const EdgeInsets.only(top: 10, right: 8),
                child: SizedBox(width: double.infinity, child: button),
              ),
            if (!compact && failed)
              Padding(
                padding: const EdgeInsets.only(top: 8, right: 8),
                child: softBox(
                  errorSurface,
                  Row(
                    children: [
                      Icon(
                        Icons.error_outline_rounded,
                        size: 14,
                        color: t.dangerText,
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          error,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: 12, color: t.dangerText),
                        ),
                      ),
                      SoftPill(
                        color: t.surface,
                        onPressed: () => resume(context),
                        child: Text(
                          context.tr('重试'),
                          style: TextStyle(color: t.dangerText),
                        ),
                      ),
                    ],
                  ),
                  radius: 10,
                  padding: const EdgeInsets.fromLTRB(10, 2, 4, 2),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
