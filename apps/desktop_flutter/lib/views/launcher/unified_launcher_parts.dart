part of 'unified_launcher_view.dart';

extension _UnifiedLauncherParts on _DesktopUnifiedLauncherViewState {
  Future<void> _submit() async {
    final prompt = _promptController.text.trim();
    if (prompt.isEmpty || _isComposingIme) return;
    if (!_submitGuard.tryAcquire()) return;
    _discardPendingDraft();

    _updateView(() {
      _submitting = true;
      _submitError = null;
      _submitStage = widget.draft.mode == LauncherMode.direct
          ? '正在启动会话…'
          : '正在发送…';
    });

    try {
      final mode = widget.draft.mode;
      if (mode == LauncherMode.direct) {
        final ws = widget.draft.sessionKind == LauncherSessionKind.development
            ? _workspaceController.text.trim()
            : '';
        final entry = await widget.data.createSession(
          prompt: prompt,
          workspace: ws.isEmpty ? null : ws,
        );
        if (!mounted) return;
        final updated = applySentTargetToLauncherDraft(
          currentDraft: widget.draft,
          currentPrefs: widget.prefs,
          mode: mode,
          workspacePath: ws,
          clearDraft: true,
        );
        widget.onDraftChanged(updated.draft);
        widget.onPrefsChanged(updated.prefs);
        _promptController.clear();
        widget.onOpenedSession(entry);
      } else if (mode == LauncherMode.taskbot) {
        final bot = _selectedBot();
        if (bot == null) {
          _updateView(() => _submitError = '请先选择一个可用智能体');
          return;
        }
        await desktopSharedApi(widget.data).sendTaskBotChatMessage(
          widget.data.endpoint,
          bot.id,
          content: prompt,
        );
        if (!mounted) return;
        final updated = applySentTargetToLauncherDraft(
          currentDraft: widget.draft,
          currentPrefs: widget.prefs,
          mode: mode,
          targetId: bot.id,
          clearDraft: true,
        );
        widget.onDraftChanged(updated.draft);
        widget.onPrefsChanged(updated.prefs);
        _promptController.clear();
        widget.onOpenedTaskBot(bot.id);
      } else {
        final group = _selectedGroup();
        if (group == null) {
          _updateView(() => _submitError = '请先选择一个协作群');
          return;
        }
        final mentions = extractBotGroupMentionHandles(prompt, group.members);
        await widget.data.sendBotGroupMessageRich(
          group.id,
          content: prompt,
          mentions: mentions.isEmpty ? null : mentions,
        );
        if (!mounted) return;
        final updated = applySentTargetToLauncherDraft(
          currentDraft: widget.draft,
          currentPrefs: widget.prefs,
          mode: mode,
          targetId: group.id,
          clearDraft: true,
        );
        widget.onDraftChanged(updated.draft);
        widget.onPrefsChanged(updated.prefs);
        _promptController.clear();
        widget.onOpenedBotGroup(group.id);
      }
    } catch (err) {
      if (mounted) {
        _scheduleDraftPersist(_effectiveDraft.copyWith(prompt: prompt));
        _updateView(
          () => _submitError = '发送失败，草稿已保留：${err.toString().replaceFirst('Exception: ', '')}',
        );
        _promptFocus.requestFocus();
      }
    } finally {
      _submitGuard.release();
      if (mounted) {
        _updateView(() {
          _submitting = false;
          _submitStage = '';
        });
      }
    }
  }

  KeyEventResult _handleKeyEvent(FocusNode _, KeyEvent event) {
    if (event is! KeyDownEvent) return KeyEventResult.ignored;
    if (_mentionOpen) {
      final candidates = _mentionCandidates();
      if (event.logicalKey == LogicalKeyboardKey.escape) {
        _closeMention();
        return KeyEventResult.handled;
      }
      if (event.logicalKey == LogicalKeyboardKey.arrowDown &&
          candidates.isNotEmpty) {
        _updateView(
          () => _mentionActiveIndex =
              (_mentionActiveIndex + 1) % candidates.length,
        );
        return KeyEventResult.handled;
      }
      if (event.logicalKey == LogicalKeyboardKey.arrowUp &&
          candidates.isNotEmpty) {
        _updateView(
          () => _mentionActiveIndex =
              (_mentionActiveIndex - 1 + candidates.length) % candidates.length,
        );
        return KeyEventResult.handled;
      }
      if (event.logicalKey == LogicalKeyboardKey.enter &&
          !_isComposingIme &&
          candidates.isNotEmpty) {
        _insertMention(
          candidates[_mentionActiveIndex.clamp(0, candidates.length - 1)]
              .handle,
        );
        return KeyEventResult.handled;
      }
    }
    if (event.logicalKey == LogicalKeyboardKey.enter &&
        !HardwareKeyboard.instance.isShiftPressed &&
        !_isComposingIme) {
      unawaited(_submit());
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  Widget _buildModeContext(RcodexDesktopTokens tokens) {
    if (widget.draft.mode == LauncherMode.direct) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              DesktopSegmentedControl<LauncherSessionKind>(
                value: widget.draft.sessionKind,
                height: 28,
                onChanged: (next) => _commitDraftImmediately(
                  _effectiveDraft.copyWith(sessionKind: next),
                ),
                options: const [
                  (
                    value: LauncherSessionKind.development,
                    label: '研发会话',
                    icon: null,
                  ),
                  (
                    value: LauncherSessionKind.assistant,
                    label: '日常助手',
                    icon: null,
                  ),
                ],
              ),
              const SizedBox(width: 10),
              if (widget.draft.sessionKind == LauncherSessionKind.development)
                Expanded(
                  child: DesktopSurface(
                    elevation: DesktopElevation.input,
                    radius: DesktopRadius.lg,
                    child: SizedBox(
                      height: 36,
                      child: Row(
                        children: [
                          const SizedBox(width: 10),
                          Expanded(
                            child: TextField(
                              controller: _workspaceController,
                              onChanged: (val) => _scheduleDraftPersist(
                                _effectiveDraft.copyWith(workspacePath: val),
                              ),
                              style: DesktopType.caption.copyWith(
                                color: tokens.textPrimary,
                              ),
                              decoration: const InputDecoration(
                                border: InputBorder.none,
                                enabledBorder: InputBorder.none,
                                focusedBorder: InputBorder.none,
                                filled: false,
                                isDense: true,
                                contentPadding: EdgeInsets.zero,
                                hintText: '工作区目录路径（可选）',
                              ),
                            ),
                          ),
                          DesktopButton.icon(
                            tooltip: '浏览目录',
                            size: 28,
                            onPressed: () => unawaited(_pickWorkspace()),
                            child: const DesktopIcon(
                              DesktopGlyph.folderOpen,
                              size: 14,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ],
      );
    }

    if (widget.draft.mode == LauncherMode.taskbot) {
      final ranked = rankLauncherTaskBots(_bots, widget.prefs.recentBotIds);
      if (ranked.isEmpty) {
        return _buildEmptyTargetBar(
          tokens,
          _loadingTargets ? '正在加载智能体…' : '暂无可用智能体',
          actionLabel: widget.onOpenMarketplace != null ? '逛人才市场' : null,
          onAction: widget.onOpenMarketplace,
        );
      }
      final current = _selectedBot()!;
      return Wrap(
        spacing: 6,
        runSpacing: 6,
        children: [
          for (final bot in ranked.take(8))
            DesktopButton(
              height: 32,
              selected: bot.id == current.id,
              kind: bot.id == current.id
                  ? DesktopButtonKind.secondary
                  : DesktopButtonKind.ghost,
              onPressed: () => _commitDraftImmediately(
                _effectiveDraft.copyWith(selectedBotId: bot.id),
              ),
              child: Text(bot.name),
            ),
        ],
      );
    }

    final ranked = rankLauncherBotGroups(_groups, widget.prefs.recentGroupIds);
    if (ranked.isEmpty) {
      return _buildEmptyTargetBar(
        tokens,
        _loadingTargets ? '正在加载协作群…' : '暂无协作群，可先前往协作群页创建',
      );
    }
    final current = _selectedGroup()!;
    return Wrap(
      spacing: 6,
      runSpacing: 6,
      children: [
        for (final group in ranked.take(8))
          DesktopButton(
            height: 32,
            selected: group.id == current.id,
            kind: group.id == current.id
                ? DesktopButtonKind.secondary
                : DesktopButtonKind.ghost,
            onPressed: () {
              // 切换协作群立即关闭旧群 @ 浮层，严禁串群误插。
              _closeMention();
              _commitDraftImmediately(
                _effectiveDraft.copyWith(selectedGroupId: group.id),
              );
            },
            child: Text(group.name),
          ),
      ],
    );
  }

  Widget _buildEmptyTargetBar(
    RcodexDesktopTokens tokens,
    String text, {
    String? actionLabel,
    VoidCallback? onAction,
  }) => DesktopSurface(
    elevation: DesktopElevation.well,
    radius: DesktopRadius.lg,
    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
    child: Row(
      children: [
        Expanded(
          child: Text(
            text,
            style: DesktopType.caption.copyWith(color: tokens.textMuted),
          ),
        ),
        if (actionLabel != null && onAction != null)
          DesktopButton(
            height: 26,
            kind: DesktopButtonKind.secondary,
            onPressed: onAction,
            child: Text(actionLabel),
          ),
      ],
    ),
  );

  Widget _buildMentionPopup(
    RcodexDesktopTokens tokens,
    List<({String handle, String label})> items,
  ) => Padding(
    padding: const EdgeInsets.only(bottom: 6),
    child: DesktopSurface(
      elevation: DesktopElevation.l4,
      radius: DesktopRadius.xl,
      padding: const EdgeInsets.all(6),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxHeight: 200),
        child: ListView.builder(
          shrinkWrap: true,
          itemCount: items.length,
          itemBuilder: (_, idx) {
            final item = items[idx];
            final active = idx == _mentionActiveIndex;
            return InkWell(
              borderRadius: BorderRadius.circular(DesktopRadius.md),
              onTap: () => _insertMention(item.handle),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                decoration: BoxDecoration(
                  color: active ? tokens.surfaceWell : Colors.transparent,
                  borderRadius: BorderRadius.circular(DesktopRadius.md),
                ),
                child: Text(
                  item.label,
                  style: DesktopType.caption.copyWith(color: tokens.textPrimary),
                ),
              ),
            );
          },
        ),
      ),
    ),
  );

  Widget _buildQuickChips(RcodexDesktopTokens tokens) {
    final recents = widget.draft.mode == LauncherMode.direct &&
            widget.draft.sessionKind == LauncherSessionKind.development
        ? widget.prefs.recentWorkspaces.take(kLauncherQuickRecentCount).toList()
        : const <String>[];
    if (recents.isNotEmpty) {
      return Wrap(
        spacing: 8,
        runSpacing: 6,
        alignment: WrapAlignment.center,
        children: [
          for (final ws in recents)
            DesktopSurface(
              elevation: DesktopElevation.l2,
              radius: DesktopRadius.pill,
              onTap: () {
                _workspaceController.text = ws;
                _commitDraftImmediately(
                  _effectiveDraft.copyWith(workspacePath: ws),
                );
              },
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              child: Text(
                ws,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.caption.copyWith(color: tokens.textSecondary),
              ),
            ),
        ],
      );
    }
    return Wrap(
      spacing: 8,
      runSpacing: 6,
      alignment: WrapAlignment.center,
      children: [
        for (final prompt in _DesktopUnifiedLauncherViewState._examplePrompts)
          DesktopSurface(
            elevation: DesktopElevation.l2,
            radius: DesktopRadius.pill,
            onTap: () {
              _promptController.text = prompt;
              _promptController.selection = TextSelection.collapsed(
                offset: prompt.length,
              );
              _promptFocus.requestFocus();
            },
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            child: Text(
              prompt,
              style: DesktopType.caption.copyWith(color: tokens.textSecondary),
            ),
          ),
      ],
    );
  }
}
