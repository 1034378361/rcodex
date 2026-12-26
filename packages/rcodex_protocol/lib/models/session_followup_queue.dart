import 'gateway_event.dart';
import 'remote_session.dart';

/// 会话运行中追问的默认入队模式。
abstract final class SessionMidTurnInputMode {
  static const String steer = 'steer';
  static const String queueDefault = 'queue_default';

  static String? parse(Object? raw) {
    final text = raw?.toString().trim();
    if (text == steer || text == queueDefault) return text;
    return null;
  }
}

/// 单条排队追问摘要（与 Gateway `session-followup-queue` 契约严格对齐）。
class QueuedInputSummary {
  const QueuedInputSummary({
    required this.queueId,
    required this.promptPreview,
    this.clientUserMessageId,
    this.attachmentCount = 0,
    this.createdAt = '',
    this.position,
  });

  final String queueId;
  final String? clientUserMessageId;
  final String promptPreview;
  final int attachmentCount;
  final String createdAt;
  final int? position;

  factory QueuedInputSummary.fromJson(Map<String, dynamic> json) {
    return QueuedInputSummary(
      queueId: json['queueId']?.toString().trim() ?? '',
      clientUserMessageId: _optionalTrimmed(json['clientUserMessageId']),
      promptPreview: json['promptPreview']?.toString().trim() ?? '',
      attachmentCount: (json['attachmentCount'] as num?)?.toInt() ?? 0,
      createdAt: json['createdAt']?.toString() ?? '',
      position: (json['position'] as num?)?.toInt(),
    );
  }
}

/// 会话级排队追问快照（严格按 sessionId 隔离）。
class SessionFollowUpQueueSnapshot {
  const SessionFollowUpQueueSnapshot({
    required this.sessionId,
    required this.items,
    this.reason,
  });

  final String sessionId;
  final List<QueuedInputSummary> items;
  final String? reason;

  bool get isEmpty => items.isEmpty;
  bool get isPausedOnError => reason == 'paused_on_error' && items.isNotEmpty;

  static SessionFollowUpQueueSnapshot? fromEvent(GatewayEvent event) {
    if (event.type != 'session-followup-queue') return null;
    final payload = event.payload;
    if (payload == null) return null;
    final sessionId =
        _optionalTrimmed(payload['sessionId']) ??
        _optionalTrimmed(event.sessionId) ??
        '';
    if (sessionId.isEmpty) return null;
    final rawItems = payload['items'];
    final items = <QueuedInputSummary>[];
    if (rawItems is List) {
      for (final item in rawItems) {
        if (item is Map) {
          final parsed = QueuedInputSummary.fromJson(
            item.cast<String, dynamic>(),
          );
          if (parsed.queueId.isNotEmpty) {
            items.add(parsed);
          }
        }
      }
    }
    return SessionFollowUpQueueSnapshot(
      sessionId: sessionId,
      items: List<QueuedInputSummary>.unmodifiable(items),
      reason: _optionalTrimmed(payload['reason']),
    );
  }
}

/// `POST /sessions/:id/steer` 回执（向后兼容，可携带 `queuedInput`）。
class SteerSessionResult {
  const SteerSessionResult({required this.session, this.queuedInput});

  final RemoteSessionModel session;
  final QueuedInputSummary? queuedInput;
}

/// `DELETE /sessions/:id/queued-inputs/:queueId` 回执。
class CancelQueuedInputResult {
  const CancelQueuedInputResult({
    required this.cancelled,
    required this.queue,
  });

  final bool cancelled;
  final List<QueuedInputSummary> queue;
}

/// `POST /sessions/:id/queued-inputs/:queueId/send-now` 回执（服务端原子取原完整正文与附件立即发送）。
class SendQueuedInputNowResult {
  const SendQueuedInputNowResult({
    required this.session,
    required this.queue,
  });

  final RemoteSessionModel session;
  final List<QueuedInputSummary> queue;
}

String? _optionalTrimmed(Object? raw) {
  final value = raw?.toString().trim();
  if (value == null || value.isEmpty) return null;
  return value;
}
