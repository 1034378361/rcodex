/// 会话追问队列与消息引用回跳辅助方法（供 `desktop_conversation.dart` 薄接入）。
library;

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/message_quote_ref.dart';
import 'package:rcodex_protocol/models/session_followup_queue.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_chat_models.dart';
import '../../gateway/desktop_data.dart';
import 'session_followup_queue_bar.dart';
import 'session_followup_queue_model.dart';

/// 从 `GatewayEvent` 安全提取可选整型序号（用于游标防回滚）。
int? extractFollowUpEventSeq(Map<String, dynamic>? payload) {
  final raw = payload?['seq'] ?? payload?['sequence'] ?? payload?['revision'];
  if (raw is int) return raw > 0 ? raw : null;
  if (raw is num) {
    final val = raw.toInt();
    return val > 0 ? val : null;
  }
  return null;
}

/// 将 `DesktopRichMessage` 转换为 `MessageQuoteRef`。
MessageQuoteRef buildSessionMessageQuote(DesktopRichMessage msg) =>
    MessageQuoteRef(
      messageId: msg.id,
      seq: msg.seq,
      senderRole: msg.isUser ? 'user' : 'assistant',
      senderName: msg.author,
      excerpt: MessageQuoteRef.normalizeExcerpt(
        msg.text,
        hasImageAttachment: msg.attachments.any((a) => a.isImage),
        firstAttachmentName: msg.attachments.isNotEmpty
            ? msg.attachments.first.originalName
            : null,
      ),
    );

/// 取消指定排队追问（含并发防重入锁与权威回执同步）。
Future<bool> performCancelQueuedSessionInput({
  required DesktopData data,
  required String sessionId,
  required QueuedInputSummary item,
  required SessionFollowUpQueueController controller,
}) async {
  if (!controller.tryLock(sessionId, item.queueId)) return false;
  try {
    final receipt = await data.api.cancelQueuedSessionInput(
      data.endpoint,
      sessionId: sessionId,
      queueId: item.queueId,
    );
    controller.replaceFromReceipt(sessionId, receipt.queue);
    return receipt.cancelled;
  } finally {
    controller.releaseLock(sessionId, item.queueId);
  }
}

/// 原子立即发送指定排队追问（含并发防重入锁与权威回执同步）。
Future<void> performSendQueuedSessionInputNow({
  required DesktopData data,
  required String sessionId,
  required QueuedInputSummary item,
  required SessionFollowUpQueueController controller,
}) async {
  if (!controller.tryLock(sessionId, item.queueId)) return;
  try {
    final receipt = await data.api.sendQueuedSessionInputNow(
      data.endpoint,
      sessionId: sessionId,
      queueId: item.queueId,
    );
    controller.replaceFromReceipt(
      sessionId,
      receipt.queue,
      clearReason: true,
    );
  } finally {
    controller.releaseLock(sessionId, item.queueId);
  }
}

/// 逐条清空当前会话所有排队追问（在 `paused_on_error` 多条态使用）。
Future<void> performCancelAllQueuedSessionInputs({
  required DesktopData data,
  required String sessionId,
  required SessionFollowUpQueueController controller,
}) async {
  final snapshot = List<QueuedInputSummary>.from(
    controller.stateFor(sessionId).items,
  );
  for (final item in snapshot) {
    try {
      await performCancelQueuedSessionInput(
        data: data,
        sessionId: sessionId,
        item: item,
        controller: controller,
      );
    } catch (error) {
      if (kDebugMode) {
        debugPrint('cancelAll queued input error: $error');
      }
    }
  }
}

/// 组装会话追问队列条（供 `DesktopConversation` 薄接入，保持主容器精简）。
Widget? buildSessionFollowUpQueueHeader({
  required bool isSessionSection,
  required DesktopData data,
  required String sessionId,
  required SessionFollowUpQueueController controller,
  required ValueChanged<String> onRefillDraft,
}) {
  if (!isSessionSection) return null;
  final queueState = controller.stateFor(sessionId);
  if (queueState.isEmpty) return null;
  return SessionFollowUpQueueBar(
    items: queueState.items,
    pausedOnError: queueState.isPausedOnError,
    busy: queueState.isBusy,
    onSendNow: (item) => performSendQueuedSessionInputNow(
      data: data,
      sessionId: sessionId,
      item: item,
      controller: controller,
    ),
    onCancelItem: (item) => performCancelQueuedSessionInput(
      data: data,
      sessionId: sessionId,
      item: item,
      controller: controller,
    ),
    onCancelAll: () => performCancelAllQueuedSessionInputs(
      data: data,
      sessionId: sessionId,
      controller: controller,
    ),
    onCancelAndRefill: (item) async {
      final cancelled = await performCancelQueuedSessionInput(
        data: data,
        sessionId: sessionId,
        item: item,
        controller: controller,
      );
      if (cancelled && item.promptPreview.isNotEmpty) {
        onRefillDraft(item.promptPreview);
      }
    },
  );
}

/// 在消息列表中查找引用目标 ID（优先 `messageId`，回退 `seq` 匹配）。
String? resolveQuotedMessageTargetId(
  List<DesktopRichMessage>? messages,
  MessageQuoteRef? quote,
) {
  if (messages == null || quote == null) return null;
  for (final m in messages) {
    if (m.id == quote.messageId) return m.id;
  }
  if (quote.seq != null && quote.seq! > 0) {
    for (final m in messages) {
      if (m.seq == quote.seq) return m.id;
    }
  }
  return null;
}

/// 提示引用原消息已不可见或已删除。
void showQuoteTargetMissingSnack(BuildContext context) {
  DesktopToastHost.show(
    context,
    '原消息已删除或不在当前视图中',
    tone: DesktopTone.warning,
    duration: const Duration(seconds: 2),
  );
}
