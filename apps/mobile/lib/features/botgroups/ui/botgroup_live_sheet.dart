import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import '../../../utils/app_haptics.dart';
import '../../../theme/app_modal_style.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/plan/plan_sheet_section.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import 'botgroup_live_models.dart';
import 'botgroup_live_sheet_controls.dart';
import 'botgroup_live_worker_cards.dart';
import 'botgroup_live_trace_cards.dart';

/// 弹出底部实时协作流与审批面板（内容自适应 + 0.78 屏高封顶内滚，下滑即关）：
/// - 仅在 Sheet 打开期间按需拉取/刷新事件；
/// - 支持多成员 Tab 切换、单成员/整群 3 秒二次确认防误触打断、待审批「允许本次 / 本会话始终允许 / 拒绝」。
Future<void> showBotGroupLiveSheet(
  BuildContext context, {
  required ValueListenable<BotGroupLiveSheetSnapshot> snapshotListenable,
  ValueChanged<String>? onSide,
  String? initialBotId,
  String? initialApprovalId,
  required ValueChanged<String?> onFocusSessionChanged,
  required BotGroupInterruptCallback onInterrupt,
  required BotGroupResolveApprovalCallback onResolveApproval,
}) {
  final inheritedConfig = TaskBotAvatarScope.of(context);
  return showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    maxWidth: AppModalStyle.processSheetMaxWidth,
    maxHeightRatio: AppModalStyle.liveDetailSheetMaxHeightRatio,
    sheetAnimationStyle: AppModalStyle.sheetAnimationStyle(
      context,
      enterDuration: const Duration(milliseconds: 260),
    ),
    builder: (sheetCtx) => TaskBotAvatarScope(
      config: inheritedConfig,
      child: _BotGroupLiveSheetBody(
        onSide: onSide,
        snapshotListenable: snapshotListenable,
        initialBotId: initialBotId,
        initialApprovalId: initialApprovalId,
        onFocusSessionChanged: onFocusSessionChanged,
        onInterrupt: onInterrupt,
        onResolveApproval: onResolveApproval,
      ),
    ),
  );
}

class _BotGroupLiveSheetBody extends StatefulWidget {
  const _BotGroupLiveSheetBody({
    required this.snapshotListenable,
    this.onSide,
    this.initialBotId,
    this.initialApprovalId,
    required this.onFocusSessionChanged,
    required this.onInterrupt,
    required this.onResolveApproval,
  });

  final ValueListenable<BotGroupLiveSheetSnapshot> snapshotListenable;
  final ValueChanged<String>? onSide;
  final String? initialBotId;
  final String? initialApprovalId;
  final ValueChanged<String?> onFocusSessionChanged;
  final BotGroupInterruptCallback onInterrupt;
  final BotGroupResolveApprovalCallback onResolveApproval;

  @override
  State<_BotGroupLiveSheetBody> createState() => _BotGroupLiveSheetBodyState();
}

class _BotGroupLiveSheetBodyState extends State<_BotGroupLiveSheetBody> {
  String? _selectedBotId;
  String? _selectedApprovalId;
  bool _confirmInterruptAll = false;
  bool _choosingAll = false;
  Set<(String, String)> _confirmed = {};
  Set<(String, String)> get _running => {
    for (final a in widget.snapshotListenable.value.activities)
      (a.botId, a.liveKey),
  };
  bool get _sameTargets => setEquals(_confirmed, _running);

  String? _confirmInterruptBotId;
  bool _interruptingAll = false;
  String? _interruptingBotId;
  String? _resolvingApprovalId;
  String? _resolvingDecision;
  String? _approvalError;
  Timer? _confirmAllTimer;
  Timer? _confirmBotTimer;
  Timer? _elapsedTimer;
  String? _lastNotifiedSessionId;
  bool _closeScheduled = false;

  @override
  void initState() {
    super.initState();
    _selectedBotId = widget.initialBotId;
    _selectedApprovalId = widget.initialApprovalId;
    widget.snapshotListenable.addListener(_onSnapshotChanged);
    _elapsedTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });

    // 等当前构建栈退出再通知外层，避免构建期间触发父级刷新。
    scheduleMicrotask(() {
      if (mounted) _notifyFocusSession();
    });
  }

  @override
  void dispose() {
    widget.snapshotListenable.removeListener(_onSnapshotChanged);
    widget.onFocusSessionChanged(null);
    _confirmAllTimer?.cancel();
    _confirmBotTimer?.cancel();
    _elapsedTimer?.cancel();
    super.dispose();
  }

  void _onSnapshotChanged() {
    if (!mounted) return;
    final activities = widget.snapshotListenable.value.activities;
    if ((_confirmInterruptAll || _confirmInterruptBotId != null) &&
        !_sameTargets) {
      setState(_resetInterruptConfirmations);
    }
    // 成员退出时释放旧选择，避免其重新加入后抢走当前焦点。
    if (_selectedBotId != null &&
        !activities.any((a) => a.botId == _selectedBotId)) {
      _selectedBotId = null;
      _selectedApprovalId = null;
      _resetInterruptConfirmations();
    }
    if (activities.isEmpty) {
      // 同一轮合并空快照，真正关闭前复查，避免误退刚恢复的活动或其他路由。
      if (_closeScheduled) return;
      _closeScheduled = true;
      scheduleMicrotask(() {
        _closeScheduled = false;
        if (!mounted || widget.snapshotListenable.value.activities.isNotEmpty) {
          return;
        }
        final route = ModalRoute.of(context);
        if (route?.isCurrent == true && Navigator.of(context).canPop()) {
          Navigator.of(context).pop();
        }
      });
      return;
    }
    _notifyFocusSession();
  }

  BotGroupLiveActivityModel? _resolveFocus(
    List<BotGroupLiveActivityModel> activities,
  ) {
    if (activities.isEmpty) return null;
    if (_selectedApprovalId != null) {
      for (final a in activities) {
        if (a.botId == _selectedBotId &&
            a.pendingApproval?.id == _selectedApprovalId) {
          return a;
        }
      }
    }
    if (_selectedBotId != null) {
      for (final a in activities) {
        if (a.botId == _selectedBotId) return a;
      }
    }
    for (final a in activities) {
      if (a.status == 'waiting_approval' || a.status == 'waiting_input') {
        return a;
      }
    }
    return activities.first;
  }

  void _notifyFocusSession() {
    final focus = _resolveFocus(widget.snapshotListenable.value.activities);
    final sid = focus?.sessionId?.trim();
    if (sid != _lastNotifiedSessionId) {
      _lastNotifiedSessionId = sid;
      widget.onFocusSessionChanged(sid);
    }
  }

  void _resetInterruptConfirmations() {
    _confirmAllTimer?.cancel();
    _confirmBotTimer?.cancel();
    _confirmInterruptAll = false;
    _confirmInterruptBotId = null;
  }

  Future<void> _handleInterruptAll() async {
    if (_interruptingAll || _choosingAll || _interruptingBotId != null) return;
    final names = {
      for (final a in widget.snapshotListenable.value.activities)
        a.botId: a.botName,
    };
    if (names.isEmpty) return;
    if (names.length > 1) {
      setState(_resetInterruptConfirmations);
      _confirmed = _running;
      _choosingAll = true;
      final accepted = await showAppModalBottomSheet<bool>(
        context: context,
        isScrollControlled: true,
        maxHeightRatio: .72,
        showDragHandle: true,
        builder: (ctx) => ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.symmetric(horizontal: 16),
          children: [
            Text(ctx.tr('确认全部中止？'), style: Theme.of(ctx).textTheme.titleMedium),
            Text(
              ctx
                  .tr('将同时中止 {n} 位成员的当前任务')
                  .replaceFirst('{n}', names.length.toString()),
            ),
            for (final name in names.values) ListTile(title: Text(name)),
            FilledButton(
              key: const ValueKey('botgroup-live-confirm-all-btn'),
              style: FilledButton.styleFrom(
                backgroundColor: Theme.of(ctx).colorScheme.error,
                foregroundColor: Theme.of(ctx).colorScheme.onError,
              ),
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(ctx.tr('确认全部中止')),
            ),
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(ctx.tr('继续运行')),
            ),
          ],
        ),
      );
      _choosingAll = false;
      if (!mounted) return;
      if (accepted != true || !_sameTargets) {
        _onSnapshotChanged();
        return;
      }
    } else if (!_confirmInterruptAll || !_sameTargets) {
      _confirmed = _running;
      AppHaptics.tick();
      _confirmAllTimer?.cancel();
      setState(() {
        _confirmInterruptAll = true;
        _confirmInterruptBotId = null;
      });
      _confirmAllTimer = Timer(const Duration(seconds: 3), () {
        if (mounted) setState(() => _confirmInterruptAll = false);
      });
      return;
    }
    _confirmAllTimer?.cancel();
    AppHaptics.action();
    setState(() {
      _confirmInterruptAll = false;
      _interruptingAll = true;
    });
    try {
      await widget.onInterrupt();
    } finally {
      if (mounted) setState(() => _interruptingAll = false);
    }
  }

  Future<void> _handleInterruptBot(String botId) async {
    if (_interruptingBotId != null || _choosingAll || _interruptingAll) return;
    if (_confirmInterruptBotId != botId || !_sameTargets) {
      _confirmed = _running;
      AppHaptics.tick();
      _confirmBotTimer?.cancel();
      setState(() {
        _confirmInterruptBotId = botId;
        _confirmInterruptAll = false;
      });
      _confirmBotTimer = Timer(const Duration(seconds: 3), () {
        if (mounted) setState(() => _confirmInterruptBotId = null);
      });
      return;
    }
    _confirmBotTimer?.cancel();
    AppHaptics.action();
    setState(() {
      _confirmInterruptBotId = null;
      _interruptingBotId = botId;
    });
    try {
      await widget.onInterrupt(botId: botId);
    } finally {
      if (mounted) setState(() => _interruptingBotId = null);
    }
  }

  Future<void> _handleApproval(
    BotGroupPendingApprovalModel pending,
    String decision,
  ) async {
    if (_resolvingApprovalId == pending.id) return;
    AppHaptics.action();
    setState(() {
      _resolvingApprovalId = pending.id;
      _resolvingDecision = decision;
      _approvalError = null;
    });
    try {
      await widget.onResolveApproval(pending.sessionId, pending.id, decision);
    } catch (error) {
      if (mounted) {
        setState(() {
          _approvalError = error.toString().replaceFirst('Exception: ', '');
        });
      }
    } finally {
      if (mounted && _resolvingApprovalId == pending.id) {
        setState(() {
          _resolvingApprovalId = null;
          _resolvingDecision = null;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;

    return ValueListenableBuilder<BotGroupLiveSheetSnapshot>(
      valueListenable: widget.snapshotListenable,
      builder: (context, snapshot, _) {
        final activities = snapshot.activities;
        final memberById = {for (final m in snapshot.members) m.botId: m};
        final focus = _resolveFocus(activities);
        final now = DateTime.now();

        final content = KeyedSubtree(
          key: const ValueKey('botgroup-live-sheet'),
          child: Builder(
            builder: (context) {
              if (focus == null) {
                return Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 20),
                  child: Center(
                    child: Text(
                      context.tr('当前所有协作已结束'),
                      style: Theme.of(
                        context,
                      ).textTheme.bodyMedium?.copyWith(color: tokens.textMuted),
                    ),
                  ),
                );
              }

              final focusMember = memberById[focus.botId];
              final focusTrace = focus.sessionId != null
                  ? snapshot.tracesBySession[focus.sessionId!]
                  : null;
              final isWaiting = focus.status == 'waiting_approval';
              final pending = focus.pendingApproval;
              final silenceText = !isWaiting
                  ? formatShortSilence(focus.updatedAt ?? focus.startedAt, now)
                  : '';

              return Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (widget.onSide != null)
                    TextButton(
                      onPressed: () {
                        Navigator.pop(context);
                        widget.onSide!(focus.botId);
                      },
                      child: Text(context.tr('旁聊 TA')),
                    ),
                  if (_confirmInterruptAll || _confirmInterruptBotId != null)
                    Semantics(
                      liveRegion: true,
                      label: context.tr('确认打断？'),
                      child: Align(
                        alignment: Alignment.centerRight,
                        child: TextButton(
                          onPressed: () =>
                              setState(_resetInterruptConfirmations),
                          child: Text(context.tr('取消')),
                        ),
                      ),
                    ),
                  ...buildLiveSheetControls(
                    context,
                    activities: activities,
                    focus: focus,
                    memberById: memberById,
                    confirmInterruptAll: _confirmInterruptAll,
                    interruptingAll: _interruptingAll,
                    handleInterruptAll: _handleInterruptAll,
                    onSelect: (act) {
                      _resetInterruptConfirmations();
                      setState(() {
                        _selectedBotId = act.botId;
                        _selectedApprovalId = act.pendingApproval?.id;
                      });
                      _notifyFocusSession();
                    },
                  ),
                  const Divider(height: 1),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
                    child: buildFocusHeader(
                      context,
                      focus: focus,
                      member: focusMember,
                      isWaiting: isWaiting,
                      silenceText: silenceText,
                      multiMember: activities.length > 1,
                      confirmInterruptBotId: _confirmInterruptBotId,
                      interruptingBotId: _interruptingBotId,
                      handleInterruptBot: _handleInterruptBot,
                    ),
                  ),
                  // 焦点成员内容：短内容紧贴包裹，超 0.78 屏高才平滑内滚
                  Flexible(
                    fit: FlexFit.loose,
                    child: SingleChildScrollView(
                      key: ValueKey(focus.liveKey),
                      padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (isWaiting && pending != null)
                            buildApprovalCard(
                              context,
                              pending,
                              resolvingApprovalId: _resolvingApprovalId,
                              resolvingDecision: _resolvingDecision,
                              approvalError: _approvalError,
                              handleApproval: _handleApproval,
                            ),
                          if (focus.plan != null && !focus.plan!.isEmpty) ...[
                            PlanSheetSection(plan: focus.plan!),
                            const SizedBox(height: 12),
                          ],
                          if (!isWaiting || pending == null)
                            ...buildLiveTraceCards(context, focus, focusTrace),
                        ],
                      ),
                    ),
                  ),
                ],
              );
            },
          ),
        );
        // 系统禁用动画时直接切换高度，避免零时长 AnimatedSize 在布局期间再次触发布局。
        if (AppMotion.disabled(context)) return content;
        return AnimatedSize(
          duration: AppMotion.resolve(
            context,
            const Duration(milliseconds: 180),
          ),
          curve: Curves.easeOutCubic,
          alignment: Alignment.topCenter,
          child: content,
        );
      },
    );
  }
}
