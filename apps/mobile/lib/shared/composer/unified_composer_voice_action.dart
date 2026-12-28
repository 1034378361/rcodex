part of 'unified_chat_composer_view.dart';

extension _ComposerActionSlot on _UnifiedChatComposerShellState {
  /// 语音手势槽始终位于首位，只有共存态才在右侧追加停止或发送钮。
  Widget _buildComposerActionSlot({
    required BuildContext context,
    required AppThemeTokens tokens,
    required ColorScheme colorScheme,
    required bool isDark,
    required double actionSize,
    required bool compact,
    required UnifiedComposerVoiceController? voiceCtrl,
    required bool voiceReady,
    required bool voiceInSession,
  }) {
    return ValueListenableBuilder<bool>(
      key: const ValueKey('composer-action-slot'),
      valueListenable: widget.hasTextListenable,
      builder: (context, hasText, _) {
        final hasInput =
            hasText ||
            widget.pendingAttachments.isNotEmpty ||
            widget.pendingWorkspaceFileRefs.isNotEmpty;
        final busy =
            !voiceInSession && (widget.submitting || widget.interrupting);
        final canSubmit = !voiceInSession && widget.enabled && hasInput;
        final inline =
            voiceReady &&
            !busy &&
            !voiceInSession &&
            (widget.canInterrupt || hasInput);
        final showInterrupt =
            !voiceInSession && widget.canInterrupt && !canSubmit;
        final showVoiceMode =
            voiceInSession ||
            (!inline && !busy && widget.enabled && voiceReady);
        final activeVoicePhase = showVoiceMode ? voiceCtrl!.phase : null;
        final accessibleNav = MediaQuery.accessibleNavigationOf(context);

        final VoidCallback? onPressed;
        if (busy) {
          onPressed = null;
        } else if (showInterrupt) {
          onPressed = () {
            if (voiceCtrl?.isBusyOrActive == true) return;
            AppHaptics.action();
            widget.onInterrupt?.call();
          };
        } else if (showVoiceMode) {
          if (voiceCtrl!.isTranscribingUi) {
            onPressed = () =>
                unawaited(voiceCtrl.cancelActive(emitNotice: true));
          } else if (activeVoicePhase == ComposerVoicePhase.locked) {
            onPressed = () {
              AppHaptics.confirm();
              unawaited(voiceCtrl.finishRecording());
            };
          } else if (accessibleNav) {
            onPressed = () {
              AppHaptics.action();
              unawaited(voiceCtrl.beginRecording(startLocked: true));
            };
          } else {
            onPressed = () {};
          }
        } else if (canSubmit) {
          onPressed = () {
            if (voiceCtrl?.isBusyOrActive != true) _handleGuardedSubmit();
          };
        } else {
          onPressed = null;
        }

        final disabledBg = busy
            ? (showInterrupt
                  ? tokens.motion.stopActionBg.withValues(alpha: 0.78)
                  : tokens.warning)
            : (showInterrupt
                  ? tokens.motion.stopActionBg.withValues(alpha: 0.36)
                  : tokens.primary.withValues(alpha: isDark ? 0.22 : 0.16));

        final Color actionBg;
        final Color actionFg;
        Color? arcColor;
        if (showInterrupt) {
          actionBg = tokens.motion.stopActionBg;
          actionFg = tokens.motion.stopActionFg;
        } else if (activeVoicePhase == ComposerVoicePhase.cancelPreview) {
          actionBg = tokens.danger;
          // 暗色 #F87171 压白字仅 2.77:1，必须使用 onDarkAction。
          actionFg = tokens.onDarkAction;
        } else if (activeVoicePhase == ComposerVoicePhase.transcribing ||
            activeVoicePhase == ComposerVoicePhase.polishing) {
          actionBg = isDark
              ? Color.lerp(tokens.surfaceRaised, tokens.primary, 0.10)!
              : tokens.surfaceSoft;
          actionFg = tokens.textPrimary;
          arcColor = tokens.primary;
        } else if (activeVoicePhase == ComposerVoicePhase.idle) {
          actionBg = isDark
              ? Color.lerp(tokens.surfaceRaised, tokens.primary, 0.14)!
              : tokens.primarySoft;
          actionFg = tokens.primary;
        } else {
          actionBg = tokens.primary;
          actionFg = colorScheme.onPrimary;
        }

        final tooltip = busy
            ? (widget.busyTooltip ?? context.tr('正在等待当前轮终止'))
            : showInterrupt
            ? (widget.interruptTooltip ?? context.tr('中断当前轮'))
            : activeVoicePhase == ComposerVoicePhase.transcribing ||
                  activeVoicePhase == ComposerVoicePhase.polishing
            ? context.tr('取消识别')
            : activeVoicePhase == ComposerVoicePhase.locked
            ? context.tr('完成')
            : showVoiceMode
            ? context.tr('按住说话')
            : (widget.sendTooltip ?? context.tr('发送'));
        final effectiveButtonKey = showInterrupt
            ? (widget.stopButtonKey ?? widget.actionButtonKey)
            : widget.actionButtonKey;

        final button = _MorphingComposerActionButton(
          buttonKey: effectiveButtonKey,
          tooltip: tooltip,
          actionSize: actionSize,
          compact: compact,
          canSubmit: canSubmit,
          busy: busy,
          showInterrupt: showInterrupt,
          backgroundColor: actionBg,
          disabledBackgroundColor: disabledBg,
          foregroundColor: actionFg,
          disabledForegroundColor: canSubmit || busy
              ? actionFg
              : tokens.textMuted.withValues(alpha: 0.72),
          iconKeyPrefix: widget.actionIconKeyPrefix,
          errorCount: widget.submitErrorCount,
          voicePhase: activeVoicePhase,
          arcColor: arcColor,
          onPressed: onPressed,
        );

        if ((!inline && !showVoiceMode) || voiceCtrl == null) return button;

        void startLocked() {
          AppHaptics.action();
          widget.focusNode.unfocus();
          unawaited(voiceCtrl.beginRecording(startLocked: true));
        }

        final reduced = AppMotion.isReduced(context);
        final pressed =
            _startedInline &&
            _activeVoicePointerId != null &&
            voiceCtrl.isRecordingUi;
        final mic = inline
            ? SizedBox(
                width: 44,
                height: actionSize,
                child: IconButton(
                  key: ValueKey('${widget.actionIconKeyPrefix}-inline-voice'),
                  tooltip: context.tr('按住说话'),
                  padding: EdgeInsets.zero,
                  color: tokens.textSecondary,
                  iconSize: compact ? 20 : 21,
                  icon: const Icon(Icons.mic_rounded),
                  onPressed: accessibleNav ? startLocked : () {},
                ),
              )
            : button;

        // 始终使用全局按下点计算位移。右侧主钮退场、键盘收起都不会改变手势原点。
        final slot = Listener(
          key: ValueKey('${widget.actionIconKeyPrefix}-voice-slot'),
          behavior: HitTestBehavior.opaque,
          onPointerDown: (event) {
            if (accessibleNav ||
                voiceCtrl.isBusyOrActive ||
                _activeVoicePointerId != null) {
              return;
            }
            _startedInline = inline;
            _activeVoicePointerId = event.pointer;
            _voicePointerOrigin = event.position;
            _lastHapticVoicePhase = ComposerVoicePhase.idle;
            AppHaptics.action();
            if (widget.focusNode.hasFocus) widget.focusNode.unfocus();
            unawaited(voiceCtrl.beginRecording(startLocked: false));
          },
          onPointerMove: (event) {
            if (_activeVoicePointerId != event.pointer ||
                _voicePointerOrigin == null) {
              return;
            }
            final delta = event.position - _voicePointerOrigin!;
            voiceCtrl.updateDragDelta(delta.dx, delta.dy);
            if (voiceCtrl.phase != _lastHapticVoicePhase) {
              _lastHapticVoicePhase = voiceCtrl.phase;
              if (voiceCtrl.phase == ComposerVoicePhase.cancelPreview) {
                AppHaptics.tick();
              } else if (voiceCtrl.phase == ComposerVoicePhase.lockHover) {
                AppHaptics.confirm();
              }
            }
          },
          onPointerUp: (event) {
            if (_activeVoicePointerId != event.pointer) return;
            _activeVoicePointerId = null;
            _voicePointerOrigin = null;
            unawaited(voiceCtrl.releasePointer());
          },
          onPointerCancel: (event) {
            if (_activeVoicePointerId != event.pointer) return;
            _activeVoicePointerId = null;
            _voicePointerOrigin = null;
            unawaited(voiceCtrl.cancelActive(emitNotice: false));
          },
          child: AnimatedScale(
            scale: pressed && !reduced ? 0.90 : 1,
            duration: reduced
                ? Duration.zero
                : const Duration(milliseconds: 120),
            child: DecoratedBox(
              position: DecorationPosition.foreground,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: pressed
                    ? tokens.primary.withValues(alpha: isDark ? 0.14 : 0.08)
                    : null,
              ),
              child: mic,
            ),
          ),
        );
        return Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            slot,
            if (inline) ...[SizedBox(width: compact ? 4 : 6), button],
          ],
        );
      },
    );
  }
}
