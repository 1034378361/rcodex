import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'desktop_avatar_resolver.dart';

/// 智能体 9 态动态伴随卡优先级（IF-04）：
/// `waiting > patrolling > working > warming > thinking > error > celebrating > resting > idle`
enum DesktopTaskBotMood {
  waiting('等待确认', DesktopTone.warning),
  patrolling('定时巡检中', DesktopTone.info),
  working('专注执行中', DesktopTone.info),
  warming('预热上下文', DesktopTone.info),
  thinking('深度思考中', DesktopTone.info),
  error('需要关注', DesktopTone.danger),
  celebrating('刚完成任务', DesktopTone.success),
  resting('休息待命', DesktopTone.neutral),
  idle('空闲在线', DesktopTone.neutral);

  const DesktopTaskBotMood(this.label, this.tone);

  final String label;
  final DesktopTone tone;

  String get stateKey => name;
}

DesktopTaskBotMood resolveTaskBotMood(TaskBotPrimaryChatView? view) {
  if (view == null) return DesktopTaskBotMood.idle;
  if (view.thread.status == 'waiting_approval' ||
      view.thread.pendingApproval != null ||
      view.activeTasks.any((t) => t.status == 'waiting_approval')) {
    return DesktopTaskBotMood.waiting;
  }
  if ((view.heartbeatState?.running ?? false) ||
      (view.scheduleSummary?.runningCount ?? 0) > 0) {
    return DesktopTaskBotMood.patrolling;
  }
  final activity = view.liveActivity;
  if (activity != null) {
    final s = activity.status.toLowerCase();
    if (s == 'error' || s == 'failed') return DesktopTaskBotMood.error;
    if (activity.reasoning?.trim().isNotEmpty == true) {
      return DesktopTaskBotMood.thinking;
    }
    if (activity.steps.isEmpty) return DesktopTaskBotMood.warming;
    return DesktopTaskBotMood.working;
  }
  if (view.thread.status == 'running' ||
      view.activeTasks.any((t) => t.isRunning)) {
    return DesktopTaskBotMood.working;
  }
  if (view.thread.errorMessage?.trim().isNotEmpty == true) {
    return DesktopTaskBotMood.error;
  }
  return DesktopTaskBotMood.idle;
}

/// 宽屏右上角 144px 伴随态头像卡片（IF-04）：含 9 态防抖切换与一键收起为状态胶囊。
final class DesktopTaskBotCompanionCard extends StatefulWidget {
  const DesktopTaskBotCompanionCard({
    super.key,
    required this.botId,
    required this.botName,
    required this.mood,
    this.avatar,
    this.endpoint,
    this.imageHeaders,
    this.baseUrl,
  });

  final String botId;
  final String botName;
  final DesktopTaskBotMood mood;
  final TaskBotAvatarConfig? avatar;
  final AuthConfig? endpoint;
  final Map<String, String>? imageHeaders;
  final String? baseUrl;

  @override
  State<DesktopTaskBotCompanionCard> createState() =>
      _DesktopTaskBotCompanionCardState();
}

final class _DesktopTaskBotCompanionCardState
    extends State<DesktopTaskBotCompanionCard> {
  late DesktopTaskBotMood _displayMood = widget.mood;
  Timer? _debounce;
  bool _collapsed = true;
  bool _hovered = false;

  bool _isUrgent(DesktopTaskBotMood mood) =>
      mood == DesktopTaskBotMood.waiting ||
      mood == DesktopTaskBotMood.error ||
      mood == DesktopTaskBotMood.working ||
      mood == DesktopTaskBotMood.patrolling;

  @override
  void didUpdateWidget(covariant DesktopTaskBotCompanionCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.mood == widget.mood) return;
    _debounce?.cancel();
    if (_isUrgent(widget.mood)) {
      setState(() => _displayMood = widget.mood);
    } else {
      // 非紧急态 1.5s 防抖，防止流式结束瞬间频繁跳变闪烁。
      _debounce = Timer(const Duration(milliseconds: 1500), () {
        if (mounted) setState(() => _displayMood = widget.mood);
      });
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  DesktopAvatarConfig? _resolvedAvatarConfig() {
    final avatar = widget.avatar;
    if (avatar == null) return null;
    final endpoint = widget.endpoint;
    if (endpoint != null && endpoint.baseUrl.trim().isNotEmpty) {
      return toDesktopAvatarConfig(
        avatar,
        endpoint,
        stateKey: _displayMood.stateKey,
      );
    }
    final rawBase = widget.baseUrl?.trim() ?? '';
    if (rawBase.isNotEmpty) {
      return toDesktopAvatarConfig(
        avatar,
        AuthConfig(baseUrl: rawBase, username: '', token: ''),
        stateKey: _displayMood.stateKey,
      );
    }
    final statePath = avatar.displayImagePathForState(_displayMood.stateKey);
    final absUrl =
        (statePath != null &&
            (statePath.startsWith('http://') ||
                statePath.startsWith('https://')))
        ? statePath
        : null;
    return DesktopAvatarConfig(
      mascot: avatar.mascot,
      accessory: avatar.accessory,
      palette: avatar.palette,
      mediaUrl: absUrl,
      mediaKind: absUrl != null ? 'image' : avatar.mediaKind,
    );
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final sem = tokens.semantic(_displayMood.tone);
    final avatarConfig = _resolvedAvatarConfig();
    final effectiveHeaders =
        widget.imageHeaders ??
        (widget.endpoint != null
            ? buildDesktopAvatarHeaders(widget.endpoint!)
            : null);

    if (_collapsed) {
      return DesktopButton(
        height: 28,
        kind: DesktopButtonKind.secondary,
        onPressed: () => setState(() => _collapsed = false),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 7,
              height: 7,
              decoration: BoxDecoration(color: sem.base, shape: BoxShape.circle),
            ),
            const SizedBox(width: 6),
            Text(_displayMood.label, style: DesktopType.micro),
          ],
        ),
      );
    }

    final reduceMotion = MediaQuery.disableAnimationsOf(context);
    return MouseRegion(
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: SizedBox(
        width: 124,
        child: DesktopSurface(
          elevation: DesktopElevation.l2,
          radius: DesktopRadius.xl,
          padding: const EdgeInsets.all(10),
          child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Stack(
              children: [
                DesktopBotAvatar(
                  seed: widget.botId,
                  avatar: avatarConfig,
                  customDimension: 122,
                  customRadius: 14,
                  preferStatic: true,
                  imageHeaders: effectiveHeaders,
                ),
                Positioned(
                  top: 4,
                  right: 4,
                  child: AnimatedOpacity(
                    duration: reduceMotion
                        ? Duration.zero
                        : const Duration(milliseconds: 140),
                    opacity: _hovered ? 1 : 0,
                    child: IgnorePointer(
                      ignoring: !_hovered,
                      child: DesktopButton(
                        tooltip: '收起伴随卡片',
                        height: 22,
                        padding: const EdgeInsets.symmetric(horizontal: 5),
                        onPressed: () => setState(() => _collapsed = true),
                        child: const DesktopIcon(DesktopGlyph.close, size: 11),
                      ),
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            DesktopBadge(_displayMood.label, tone: _displayMood.tone),
          ],
          ),
        ),
      ),
    );
  }
}

/// 智能体待确认方案任务条（IF-04）：确认执行 / 退回修改 / 取消。
final class DesktopTaskBotPendingTasksBar extends StatelessWidget {
  const DesktopTaskBotPendingTasksBar({
    super.key,
    required this.tasks,
    this.busyTaskId,
    required this.onConfirm,
    required this.onRevise,
    required this.onCancel,
  });

  final List<TaskBotActiveTask> tasks;
  final String? busyTaskId;
  final ValueChanged<TaskBotActiveTask> onConfirm;
  final ValueChanged<TaskBotActiveTask> onRevise;
  final ValueChanged<TaskBotActiveTask> onCancel;

  @override
  Widget build(BuildContext context) {
    final pending = tasks
        .where(
          (t) =>
              t.stage == 'confirm' ||
              t.status == 'awaiting_confirmation' ||
              t.status == 'waiting_confirmation',
        )
        .toList(growable: false);
    if (pending.isEmpty) return const SizedBox.shrink();
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);

    return Container(
      margin: const EdgeInsets.fromLTRB(20, 8, 20, 0),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: warning.soft,
        borderRadius: BorderRadius.circular(DesktopRadius.xl),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var i = 0; i < pending.length; i++) ...[
            if (i > 0) Divider(height: 16, color: tokens.drawerHairline),
            Row(
              children: [
                const DesktopBadge('待确认方案', tone: DesktopTone.warning),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    pending[i].title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: DesktopType.ui.copyWith(fontWeight: FontWeight.w600),
                  ),
                ),
                const SizedBox(width: 8),
                DesktopButton(
                  height: 26,
                  kind: DesktopButtonKind.primary,
                  onPressed: busyTaskId == pending[i].id
                      ? null
                      : () => onConfirm(pending[i]),
                  child: const Text('确认执行', style: DesktopType.micro),
                ),
                const SizedBox(width: 4),
                DesktopButton(
                  height: 26,
                  kind: DesktopButtonKind.secondary,
                  onPressed: busyTaskId == pending[i].id
                      ? null
                      : () => onRevise(pending[i]),
                  child: const Text('退回修改', style: DesktopType.micro),
                ),
                const SizedBox(width: 4),
                DesktopButton(
                  height: 26,
                  kind: DesktopButtonKind.danger,
                  onPressed: busyTaskId == pending[i].id
                      ? null
                      : () => onCancel(pending[i]),
                  child: const Text('取消', style: DesktopType.micro),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

/// 智能体实时执行活动卡（IF-04）：最近 5 步 Trace + 思考流。
final class DesktopTaskBotLiveActivityCard extends StatelessWidget {
  const DesktopTaskBotLiveActivityCard({super.key, required this.activity});

  final TaskBotLiveActivity activity;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 6, 20, 4),
      child: DesktopSurface(
        elevation: DesktopElevation.l2,
        radius: DesktopRadius.xl,
        padding: const EdgeInsets.all(12),
        child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            children: [
              const DesktopSpinner(size: 13),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  activity.label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.caption.copyWith(
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              if (activity.taskTitle?.isNotEmpty == true)
                DesktopBadge(activity.taskTitle!, tone: DesktopTone.info),
            ],
          ),
          if (activity.steps.isNotEmpty) ...[
            const SizedBox(height: 6),
            for (final step in activity.steps.reversed.take(5).toList().reversed)
              DesktopTraceLiveStepRow(
                title: step.title,
                status: switch (step.status) {
                  'error' || 'failed' => DesktopTraceStepStatus.error,
                  'done' || 'completed' => DesktopTraceStepStatus.done,
                  _ => DesktopTraceStepStatus.running,
                },
              ),
          ],
          if (activity.reasoning?.trim().isNotEmpty == true) ...[
            const SizedBox(height: 6),
            Text(
              activity.reasoning!.trim(),
              maxLines: 3,
              overflow: TextOverflow.ellipsis,
              style: DesktopType.micro.copyWith(
                color: tokens.textMuted,
                height: 1.5,
              ),
            ),
          ],
        ],
        ),
      ),
    );
  }
}

/// 智能体消息投递回执条（IF-04）：`已实时引导` / `已排队…` + 排队计数。
final class DesktopTaskBotDeliveryReceiptBar extends StatelessWidget {
  const DesktopTaskBotDeliveryReceiptBar({
    super.key,
    required this.receipt,
    this.onDismiss,
  });

  final TaskBotDeliveryReceipt receipt;
  final VoidCallback? onDismiss;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final tone = receipt.isSteered ? DesktopTone.info : DesktopTone.warning;
    final sem = tokens.semantic(tone);
    return Container(
      margin: const EdgeInsets.only(bottom: 6),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: sem.soft,
        borderRadius: BorderRadius.circular(DesktopRadius.lg),
      ),
      child: Row(
        children: [
          Container(
            width: 6,
            height: 6,
            decoration: BoxDecoration(color: sem.base, shape: BoxShape.circle),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              receipt.queuedCount > 0
                  ? '${receipt.text}（当前队列 ${receipt.queuedCount} 条）'
                  : receipt.text,
              style: DesktopType.caption.copyWith(
                color: sem.foreground,
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
          if (onDismiss != null)
            InkWell(
              onTap: onDismiss,
              child: DesktopIcon(
                DesktopGlyph.close,
                size: 12,
                color: sem.foreground,
              ),
            ),
        ],
      ),
    );
  }
}
