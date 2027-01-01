/// 「发起需求」统一启动台视图（1:1 对齐 Wave 1 UX/UI 规范：direct / taskbot / botgroup 三模式、
/// `@` 提及浮层、IME 守卫、同步防重入提交锁、按 spaceKey 隔离草稿与最近目标）。
library;

import 'dart:async';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';
import 'unified_launcher_model.dart';

part 'unified_launcher_parts.dart';

final class DesktopUnifiedLauncherView extends StatefulWidget {
  const DesktopUnifiedLauncherView({
    super.key,
    required this.data,
    required this.draft,
    required this.prefs,
    required this.onDraftChanged,
    required this.onPrefsChanged,
    required this.onOpenedSession,
    required this.onOpenedTaskBot,
    required this.onOpenedBotGroup,
    this.onOpenMarketplace,
    this.onOpenProviders,
    this.initialBots,
    this.initialGroups,
  });

  final DesktopData data;
  final LauncherDraft draft;
  final LauncherPrefs prefs;
  final ValueChanged<LauncherDraft> onDraftChanged;
  final ValueChanged<LauncherPrefs> onPrefsChanged;
  final ValueChanged<DesktopEntry> onOpenedSession;
  final ValueChanged<String> onOpenedTaskBot;
  final ValueChanged<String> onOpenedBotGroup;
  final VoidCallback? onOpenMarketplace;
  final VoidCallback? onOpenProviders;
  final List<TaskBotModel>? initialBots;
  final List<BotGroupModel>? initialGroups;

  @override
  State<DesktopUnifiedLauncherView> createState() =>
      _DesktopUnifiedLauncherViewState();
}

final class _DesktopUnifiedLauncherViewState
    extends State<DesktopUnifiedLauncherView> {
  final _promptController = TextEditingController();
  final _workspaceController = TextEditingController();
  final _promptFocus = FocusNode();
  final _submitGuard = LauncherSubmitGuard();

  List<TaskBotModel> _bots = const [];
  List<BotGroupModel> _groups = const [];
  bool _loadingTargets = false;
  bool _submitting = false;
  String _submitStage = '';
  String? _submitError;

  // 协作群 @ 提及候选浮层状态（切群或切模式必须立即关闭，严禁串群误插）
  bool _mentionOpen = false;
  String _mentionQuery = '';
  int _mentionStart = -1;
  int _mentionActiveIndex = 0;

  // Round 2 QA P2 收口：输入草稿落盘 300ms 防抖，切模式/提交/销毁时立即 flush 零丢字。
  late final LauncherDraftDebouncer _draftDebouncer = LauncherDraftDebouncer(
    onCommit: (draft) => widget.onDraftChanged(draft),
  );

  void _scheduleDraftPersist(LauncherDraft nextDraft) =>
      _draftDebouncer.schedule(nextDraft);

  void _flushPendingDraftDeferred(ValueChanged<LauncherDraft> callback) {
    final pending = _draftDebouncer.takePending();
    if (pending == null) return;
    scheduleMicrotask(() => callback(pending));
  }

  void _discardPendingDraft() => _draftDebouncer.discard();

  static const List<String> _examplePrompts = [
    '帮我梳理当前仓库的模块依赖与潜在性能瓶颈',
    '根据最新变更起草一份简洁的发布说明',
    '检查最近的测试失败原因并给出最小修复方案',
  ];
  void _updateView(VoidCallback change) => setState(change);
  @override
  void initState() {
    super.initState();
    _promptController.text = widget.draft.prompt;
    _workspaceController.text = widget.draft.workspacePath;
    _promptController.addListener(_onPromptEdited);
    if (widget.initialBots != null) _bots = widget.initialBots!;
    if (widget.initialGroups != null) _groups = widget.initialGroups!;
    if (widget.initialBots == null || widget.initialGroups == null) {
      unawaited(_loadTargets());
    }
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _promptFocus.requestFocus();
    });
  }

  LauncherDraft get _effectiveDraft => _draftDebouncer.pending ?? widget.draft;

  void _commitDraftImmediately(LauncherDraft nextDraft) {
    _discardPendingDraft();
    widget.onDraftChanged(nextDraft);
  }

  @override
  void didUpdateWidget(covariant DesktopUnifiedLauncherView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_draftDebouncer.hasPending &&
        oldWidget.draft.prompt != widget.draft.prompt &&
        _promptController.text != widget.draft.prompt) {
      _promptController.text = widget.draft.prompt;
    }
    if (!_draftDebouncer.hasPending &&
        oldWidget.draft.workspacePath != widget.draft.workspacePath &&
        _workspaceController.text != widget.draft.workspacePath) {
      _workspaceController.text = widget.draft.workspacePath;
    }
    if (!identical(oldWidget.data, widget.data)) {
      _flushPendingDraftDeferred(oldWidget.onDraftChanged);
      _closeMention();
      unawaited(_loadTargets());
    }
  }

  @override
  void dispose() {
    _flushPendingDraftDeferred(widget.onDraftChanged);
    _promptController.removeListener(_onPromptEdited);
    _promptController.dispose();
    _workspaceController.dispose();
    _promptFocus.dispose();
    super.dispose();
  }

  Future<void> _loadTargets() async {
    final data = widget.data;
    setState(() => _loadingTargets = true);
    try {
      final api = desktopSharedApi(data);
      final results = await Future.wait<Object?>([
        api.fetchTaskBots(data.endpoint).catchError((Object _) => <TaskBotModel>[]),
        api.fetchBotGroups(data.endpoint).catchError((Object _) => <BotGroupModel>[]),
      ]);
      if (!mounted || !identical(widget.data, data)) return;
      setState(() {
        _bots = (results[0] as List<TaskBotModel>?) ?? const [];
        _groups = (results[1] as List<BotGroupModel>?) ?? const [];
        _loadingTargets = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loadingTargets = false);
    }
  }

  BotGroupModel? _selectedGroup() {
    final ranked = rankLauncherBotGroups(_groups, widget.prefs.recentGroupIds);
    if (ranked.isEmpty) return null;
    final desired = widget.draft.selectedGroupId.isNotEmpty
        ? widget.draft.selectedGroupId
        : widget.prefs.lastGroupId;
    return ranked.firstWhere(
      (g) => g.id == desired,
      orElse: () => ranked.first,
    );
  }

  TaskBotModel? _selectedBot() {
    final ranked = rankLauncherTaskBots(_bots, widget.prefs.recentBotIds);
    if (ranked.isEmpty) return null;
    final desired = widget.draft.selectedBotId.isNotEmpty
        ? widget.draft.selectedBotId
        : widget.prefs.lastBotId;
    return ranked.firstWhere(
      (b) => b.id == desired,
      orElse: () => ranked.first,
    );
  }

  void _closeMention() {
    if (!_mentionOpen && _mentionQuery.isEmpty && _mentionStart == -1) return;
    setState(() {
      _mentionOpen = false;
      _mentionQuery = '';
      _mentionStart = -1;
      _mentionActiveIndex = 0;
    });
  }

  void _onPromptEdited() {
    final text = _promptController.text;
    final currentDraft = _effectiveDraft;
    if (text != currentDraft.prompt) {
      _scheduleDraftPersist(currentDraft.copyWith(prompt: text));
    }
    if (widget.draft.mode != LauncherMode.botgroup || _selectedGroup() == null) {
      _closeMention();
      return;
    }
    final sel = _promptController.selection;
    if (!sel.isValid || !sel.isCollapsed) {
      _closeMention();
      return;
    }
    final before = text.substring(0, sel.baseOffset);
    final atIdx = before.lastIndexOf('@');
    if (atIdx < 0) {
      _closeMention();
      return;
    }
    final tail = before.substring(atIdx + 1);
    if (tail.contains(RegExp(r'\s'))) {
      _closeMention();
      return;
    }
    setState(() {
      _mentionOpen = true;
      _mentionStart = atIdx;
      _mentionQuery = tail.toLowerCase();
      _mentionActiveIndex = 0;
    });
  }

  List<({String handle, String label})> _mentionCandidates() {
    final group = _selectedGroup();
    if (group == null) return const [];
    final all = <({String handle, String label})>[
      (handle: 'all', label: '全体成员'),
      for (final m in group.members)
        if (m.available)
          (handle: m.handle, label: '${m.displayName} (@${m.handle})'),
    ];
    if (_mentionQuery.isEmpty) return all;
    return all
        .where(
          (item) =>
              item.handle.toLowerCase().contains(_mentionQuery) ||
              item.label.toLowerCase().contains(_mentionQuery),
        )
        .toList(growable: false);
  }

  void _insertMention(String handle) {
    final text = _promptController.text;
    final selEnd = _promptController.selection.isValid
        ? _promptController.selection.baseOffset
        : text.length;
    final start = _mentionStart >= 0 && _mentionStart <= selEnd
        ? _mentionStart
        : selEnd;
    final insertText = '@$handle ';
    final updated = text.replaceRange(start, selEnd, insertText);
    _promptController.value = TextEditingValue(
      text: updated,
      selection: TextSelection.collapsed(offset: start + insertText.length),
    );
    _closeMention();
    _promptFocus.requestFocus();
  }

  void _switchMode(LauncherMode mode) {
    if (mode == _effectiveDraft.mode) return;
    final next = _effectiveDraft.copyWith(mode: mode);
    _closeMention();
    _commitDraftImmediately(next);
    widget.onPrefsChanged(widget.prefs.copyWith(mode: mode));
  }

  Future<void> _pickWorkspace() async {
    final selected = await FilePicker.platform.getDirectoryPath(
      dialogTitle: '选择工作区目录',
    );
    if (!mounted || selected == null || selected.trim().isEmpty) return;
    _workspaceController.text = selected.trim();
    _commitDraftImmediately(
      _effectiveDraft.copyWith(workspacePath: selected.trim()),
    );
  }

  bool get _isComposingIme {
    final composing = _promptController.value.composing;
    return composing.isValid && !composing.isCollapsed;
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final anim = DesktopMotion.resolve(context, DesktopMotion.standard);
    final mentionItems = _mentionOpen
        ? _mentionCandidates()
        : const <({String handle, String label})>[];

    return ColoredBox(
      color: tokens.surfaceL0,
      child: Stack(
        fit: StackFit.expand,
        children: [
          const Positioned(
            top: 0,
            left: 0,
            right: 0,
            child: IgnorePointer(child: DesktopContourBackdrop()),
          ),
          DesktopScrollEdgeFade(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(24, 64, 24, 32),
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 740),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        '你想推进什么？',
                        textAlign: TextAlign.center,
                        style: DesktopType.display.copyWith(
                          fontSize: 24,
                          letterSpacing: -0.4,
                          color: tokens.textPrimary,
                        ),
                      ),
                      const SizedBox(height: 18),
                      Center(
                        child: DesktopSegmentedControl<LauncherMode>(
                          value: widget.draft.mode,
                          height: 34,
                          onChanged: _submitting ? (_) {} : _switchMode,
                          options: const [
                            (value: LauncherMode.direct, label: '直接对话', icon: null),
                            (value: LauncherMode.taskbot, label: '智能体', icon: null),
                            (value: LauncherMode.botgroup, label: '协作群', icon: null),
                          ],
                        ),
                      ),
                      const SizedBox(height: 14),
                      if (anim == Duration.zero)
                        _buildModeContext(tokens)
                      else
                        AnimatedSize(
                          duration: anim,
                          curve: DesktopMotion.easeOut,
                          child: _buildModeContext(tokens),
                        ),
                      const SizedBox(height: 12),
                      if (_mentionOpen && mentionItems.isNotEmpty)
                        _buildMentionPopup(tokens, mentionItems),
                      Focus(
                        onKeyEvent: _handleKeyEvent,
                        child: DesktopComposerShell(
                          focused: _promptFocus.hasFocus,
                          child: Padding(
                            padding: const EdgeInsets.fromLTRB(16, 14, 14, 10),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                TextField(
                                  controller: _promptController,
                                  focusNode: _promptFocus,
                                  enabled: !_submitting,
                                  minLines: 3,
                                  maxLines: 8,
                                  style: DesktopType.body.copyWith(
                                    color: tokens.textPrimary,
                                  ),
                                  decoration: const InputDecoration(
                                    border: InputBorder.none,
                                    enabledBorder: InputBorder.none,
                                    focusedBorder: InputBorder.none,
                                    filled: false,
                                    contentPadding: EdgeInsets.zero,
                                    hintText: '描述目标、上下文或直接 @ 群成员…（Enter 发送，Shift+Enter 换行）',
                                  ),
                                ),
                                if (_submitError != null) ...[
                                  const SizedBox(height: 8),
                                  Text(
                                    _submitError!,
                                    style: DesktopType.caption.copyWith(
                                      color: tokens
                                          .semantic(DesktopTone.danger)
                                          .foreground,
                                    ),
                                  ),
                                ],
                                const SizedBox(height: 10),
                                Row(
                                  children: [
                                    if (widget.draft.mode ==
                                            LauncherMode.botgroup &&
                                        _selectedGroup() != null)
                                      DesktopButton(
                                        height: 28,
                                        kind: DesktopButtonKind.ghost,
                                        onPressed: _submitting
                                            ? null
                                            : () {
                                                final nextText =
                                                    '${_promptController.text}@';
                                                _promptController.value =
                                                    TextEditingValue(
                                                      text: nextText,
                                                      selection:
                                                          TextSelection.collapsed(
                                                            offset:
                                                                nextText.length,
                                                          ),
                                                    );
                                                _promptFocus.requestFocus();
                                              },
                                        child: const Text('@ 提及成员'),
                                      ),
                                    const Spacer(),
                                    if (_submitting && _submitStage.isNotEmpty) ...[
                                      Text(
                                        _submitStage,
                                        style: DesktopType.caption.copyWith(
                                          color: tokens.textMuted,
                                        ),
                                      ),
                                      const SizedBox(width: 8),
                                    ],
                                    DesktopButton(
                                      height: 30,
                                      kind: DesktopButtonKind.primary,
                                      onPressed: _submitting
                                          ? null
                                          : () => unawaited(_submit()),
                                      child: const Text('发送'),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(height: 14),
                      _buildQuickChips(tokens),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

}
