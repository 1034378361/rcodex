/// 三域共用消息重编辑状态机（对齐 Console `message-reedit.tsx` 的 `useMessageReedit`）。
/// - 维护单调递增 `revision` 令牌与互斥锁 `_busy`，防止运行态中止异步返回覆盖用户新草稿或切会话态；
/// - 若当前输入框已有非空且与目标不同的草稿，必先通过 `onConfirmReplace` 弹窗确认。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

/// 重编辑结果状态（供调用方判断与单测断言）。
enum MessageReeditOutcome {
  applied,
  cancelledByUser,
  discardedStaleRevision,
  lockedBusy,
  stopFailed,
}

/// 三域共享重编辑控制器。
final class MessageReeditController extends ChangeNotifier {
  int _revision = 0;
  bool _busy = false;
  String? _activeMessageId;
  String? _errorMessage;

  int get revision => _revision;
  bool get busy => _busy;
  String? get activeMessageId => _activeMessageId;
  bool get isActive => _activeMessageId != null;
  String? get errorMessage => _errorMessage;

  /// 当用户主动编辑输入草稿（或切会话）时递增 revision，使在途异步中止回执失效。
  void bumpRevision() {
    _revision += 1;
  }

  /// 发起重编辑流程：
  /// 1. 若互斥锁已被占用直接返回 `lockedBusy`；
  /// 2. 若 `currentDraft` 非空且与 `targetText` 不同，先调用 `onConfirmReplace(running)` 确认；
  /// 3. 若 `running == true`，先执行 `onStop()`；异步返回后核验 `revision`，不一致立即丢弃；
  /// 4. 成功时回填目标文本并进入编辑态，失败时保留原草稿并透出错误提示。
  Future<MessageReeditOutcome> beginReedit({
    required String messageId,
    required String targetText,
    required String currentDraft,
    required bool running,
    required Future<bool> Function(bool isRunning) onConfirmReplace,
    Future<void> Function()? onStop,
    required ValueChanged<String> onApplyText,
  }) async {
    if (_busy) return MessageReeditOutcome.lockedBusy;

    final normalizedDraft = currentDraft.trim();
    final normalizedTarget = targetText.trim();
    final startRevision = _revision;

    if (normalizedDraft.isNotEmpty && normalizedDraft != normalizedTarget) {
      final confirmed = await onConfirmReplace(running);
      if (!confirmed) return MessageReeditOutcome.cancelledByUser;
      if (_revision != startRevision) {
        return MessageReeditOutcome.discardedStaleRevision;
      }
    }

    _errorMessage = null;
    if (running && onStop != null) {
      _busy = true;
      notifyListeners();
      try {
        await onStop();
      } catch (_) {
        if (_revision != startRevision) {
          _busy = false;
          notifyListeners();
          return MessageReeditOutcome.discardedStaleRevision;
        }
        _busy = false;
        _errorMessage = '中止失败，请重试';
        notifyListeners();
        return MessageReeditOutcome.stopFailed;
      }
      _busy = false;
      if (_revision != startRevision) {
        notifyListeners();
        return MessageReeditOutcome.discardedStaleRevision;
      }
    }

    _activeMessageId = messageId;
    _errorMessage = null;
    onApplyText(targetText);
    notifyListeners();
    return MessageReeditOutcome.applied;
  }

  /// 退出重编辑态并清空重编辑错误提示；仅当真正处于重编辑活跃态时才触发 `onClearText`，避免仅清错误条时误删保留草稿。
  void cancel({VoidCallback? onClearText}) {
    _revision += 1;
    final wasActive = _activeMessageId != null;
    final changed = wasActive || _errorMessage != null || _busy;
    _activeMessageId = null;
    _errorMessage = null;
    _busy = false;
    if (wasActive) {
      onClearText?.call();
    }
    if (changed) notifyListeners();
  }

  /// 切换会话/智能体/协作群时强制复位，防止串会话或旧回调覆盖新草稿。
  void resetForContextChange() {
    _revision += 1;
    if (_activeMessageId == null && _errorMessage == null && !_busy) return;
    _activeMessageId = null;
    _errorMessage = null;
    _busy = false;
    notifyListeners();
  }

  /// 用户手动清空输入内容后自动退出重编辑提示条。
  void clearIfDraftEmpty(String draft) {
    if (_activeMessageId != null && draft.trim().isEmpty && !_busy) {
      _activeMessageId = null;
      _errorMessage = null;
      notifyListeners();
    }
  }
}

/// 标准防覆盖确认弹窗（「替换当前输入内容？」）。
Future<bool> showConfirmReplaceDraftDialog(
  BuildContext context, {
  required bool running,
}) async {
  final tokens = RcodexDesktopTokens.of(context);
  final result = await showDialog<bool>(
    context: context,
    builder: (dialogContext) => Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.all(24),
      child: DesktopSurface(
        elevation: DesktopElevation.l4,
        radius: DesktopRadius.xxl,
        padding: const EdgeInsets.all(20),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 400),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                '替换当前输入内容？',
                style: DesktopType.title.copyWith(color: tokens.textPrimary),
              ),
              const SizedBox(height: 8),
              Text(
                running
                    ? '当前任务仍在运行。继续操作将中止当前运行，并用该消息内容替换输入框里的草稿。'
                    : '输入框中已有未发送草稿，继续操作将使用该消息内容覆盖当前草稿。',
                style: DesktopType.body.copyWith(
                  fontSize: 13.5,
                  color: tokens.textSecondary,
                ),
              ),
              const SizedBox(height: 18),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  DesktopButton(
                    height: 32,
                    kind: DesktopButtonKind.secondary,
                    onPressed: () => Navigator.of(dialogContext).pop(false),
                    child: const Text('取消'),
                  ),
                  const SizedBox(width: 8),
                  DesktopButton(
                    height: 32,
                    kind: running
                        ? DesktopButtonKind.danger
                        : DesktopButtonKind.primary,
                    onPressed: () => Navigator.of(dialogContext).pop(true),
                    child: Text(running ? '中止并替换' : '替换并编辑'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    ),
  );
  return result == true;
}
