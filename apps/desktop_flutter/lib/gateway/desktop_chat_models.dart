/// 三域（会话 / 智能体 / 协作群）强类型聊天与实时活动数据模型（CR-01 / CR-03 / CR-04 / BG-03）。
library;

import 'package:flutter/foundation.dart';
import 'package:rcodex_protocol/models/agent_timeline_item.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/models/message_quote_ref.dart';
import 'package:rcodex_protocol/models/session_attachment.dart';
import 'package:rcodex_protocol/models/session_change.dart';
import 'package:rcodex_protocol/models/taskbot.dart';

enum DesktopChatViewDomain { session, taskBot, botGroup }

enum DesktopChatTraceStepKind { reasoning, command, tool, file, approval, error }

enum DesktopChatTraceStepStatus { running, error, done }

@immutable
final class DesktopTraceStep {
  const DesktopTraceStep({
    required this.id,
    required this.kind,
    required this.title,
    this.detail,
    required this.status,
    this.timestamp,
    this.elapsedSeconds,
    this.item,
  });

  final String id;
  final DesktopChatTraceStepKind kind;
  final String title;
  final String? detail;
  final DesktopChatTraceStepStatus status;
  final DateTime? timestamp;
  final int? elapsedSeconds;
  final AgentTimelineItem? item;

  factory DesktopTraceStep.fromTimelineItem(AgentTimelineItem item) {
    final kind = _resolveStepKind(item);
    final status = _resolveStepStatus(item, kind);
    final rawTitle =
        item.title ??
        item.summary ??
        item.name ??
        item.message ??
        item.kind;
    final rawDetail = item.error ??
        item.text ??
        (item.detail != null && item.detail!.isNotEmpty
            ? item.detail!.values.map((v) => v?.toString() ?? '').where((s) => s.isNotEmpty).join('\n')
            : null);

    return DesktopTraceStep(
      id: item.itemId,
      kind: kind,
      title: rawTitle.trim().isEmpty ? item.kind : rawTitle.trim(),
      detail: (rawDetail != null && rawDetail.trim().isNotEmpty)
          ? rawDetail.trim()
          : null,
      status: status,
      timestamp: DateTime.tryParse(item.createdAt)?.toLocal(),
      elapsedSeconds: item.elapsedSeconds,
      item: item,
    );
  }

  static DesktopChatTraceStepKind _resolveStepKind(AgentTimelineItem item) {
    final k = item.kind.toLowerCase();
    if (k == 'error' || item.error != null && item.error!.trim().isNotEmpty) {
      return DesktopChatTraceStepKind.error;
    }
    if (k.contains('reason') || k.contains('think')) {
      return DesktopChatTraceStepKind.reasoning;
    }
    if (k.contains('command') || k.contains('exec') || k.contains('shell')) {
      return DesktopChatTraceStepKind.command;
    }
    if (k.contains('approval')) {
      return DesktopChatTraceStepKind.approval;
    }
    if (k.contains('file') || k.contains('diff') || k.contains('patch')) {
      return DesktopChatTraceStepKind.file;
    }
    return DesktopChatTraceStepKind.tool;
  }

  static DesktopChatTraceStepStatus _resolveStepStatus(
    AgentTimelineItem item,
    DesktopChatTraceStepKind kind,
  ) {
    final s = item.status?.toLowerCase() ?? '';
    if (kind == DesktopChatTraceStepKind.error ||
        s == 'failed' ||
        s == 'error' ||
        s == 'cancelled' ||
        s == 'denied') {
      return DesktopChatTraceStepStatus.error;
    }
    if (s == 'running' || s == 'in_progress' || s == 'pending' || s == 'starting') {
      return DesktopChatTraceStepStatus.running;
    }
    return DesktopChatTraceStepStatus.done;
  }
}

@immutable
final class DesktopSessionErrorCardData {
  const DesktopSessionErrorCardData({
    required this.itemId,
    required this.summary,
    this.errorCode,
    this.detail,
    this.promptText,
    this.timestamp,
    this.isPermissionDenied = false,
  });

  final String itemId;
  final String summary;
  final String? errorCode;
  final String? detail;
  final String? promptText;
  final DateTime? timestamp;
  final bool isPermissionDenied;
}

@immutable
final class DesktopRichMessage {
  const DesktopRichMessage({
    required this.id,
    required this.domain,
    required this.author,
    required this.text,
    required this.isUser,
    this.isTrace = false,
    this.streaming = false,
    this.tokensPerSecond,
    this.sourceLabel,
    this.createdAt,
    this.turnId,
    this.attachments = const [],
    this.traceSteps = const [],
    this.traceFailed = false,
    this.hasRunningTrace = false,
    this.errorCard,
    this.turnFileChanges,
    this.provider,
    this.model,
    this.reasoningEffort,
    this.avatar,
    this.botGroupMessage,
    this.taskBotMessage,
    this.seq,
    this.quote,
    this.quoteDeleted = false,
  });

  final String id;
  final DesktopChatViewDomain domain;
  final String author;
  final String text;
  final bool isUser;
  final bool isTrace;
  final bool streaming;
  final double? tokensPerSecond;
  final String? sourceLabel;
  final DateTime? createdAt;
  final String? turnId;
  final List<SessionAttachmentModel> attachments;
  final List<DesktopTraceStep> traceSteps;
  final bool traceFailed;
  final bool hasRunningTrace;
  final DesktopSessionErrorCardData? errorCard;
  final SessionTurnFileChangesModel? turnFileChanges;
  final String? provider;
  final String? model;
  final String? reasoningEffort;
  final TaskBotAvatarConfig? avatar;
  final BotGroupMessageModel? botGroupMessage;
  final TaskBotChatMessage? taskBotMessage;
  final int? seq;
  final MessageQuoteRef? quote;
  final bool quoteDeleted;

  DesktopRichMessage copyWith({
    List<SessionAttachmentModel>? attachments,
    String? author,
    String? text,
    DateTime? createdAt,
    String? turnId,
    bool? isTrace,
    bool? streaming,
    double? tokensPerSecond,
    SessionTurnFileChangesModel? turnFileChanges,
    List<DesktopTraceStep>? traceSteps,
    bool? traceFailed,
    bool? hasRunningTrace,
    int? seq,
    MessageQuoteRef? quote,
    bool? quoteDeleted,
  }) => DesktopRichMessage(
    id: id,
    domain: domain,
    author: author ?? this.author,
    text: text ?? this.text,
    isUser: isUser,
    isTrace: isTrace ?? this.isTrace,
    streaming: streaming ?? this.streaming,
    tokensPerSecond: tokensPerSecond ?? this.tokensPerSecond,
    sourceLabel: sourceLabel,
    createdAt: createdAt ?? this.createdAt,
    turnId: turnId ?? this.turnId,
    attachments: attachments ?? this.attachments,
    traceSteps: traceSteps ?? this.traceSteps,
    traceFailed: traceFailed ?? this.traceFailed,
    hasRunningTrace: hasRunningTrace ?? this.hasRunningTrace,
    errorCard: errorCard,
    turnFileChanges: turnFileChanges ?? this.turnFileChanges,
    provider: provider,
    model: model,
    reasoningEffort: reasoningEffort,
    avatar: avatar,
    botGroupMessage: botGroupMessage,
    taskBotMessage: taskBotMessage,
    seq: seq ?? this.seq,
    quote: quote ?? this.quote,
    quoteDeleted: quoteDeleted ?? this.quoteDeleted,
  );
}

@immutable
final class DesktopSessionTimelineSnapshot {
  const DesktopSessionTimelineSnapshot({
    required this.messages,
    this.older,
    this.snapshotSequence = 0,
    this.latestSequence = 0,
    this.turnFileCounts = const {},
    this.turnFileChanges = const {},
  });

  final List<DesktopRichMessage> messages;
  final String? older;
  final int snapshotSequence;
  final int latestSequence;
  final Map<String, int> turnFileCounts;
  final Map<String, SessionTurnFileChangesModel> turnFileChanges;
}

@immutable
final class DesktopTaskBotTimelineSnapshot {
  const DesktopTaskBotTimelineSnapshot({
    required this.view,
    required this.thread,
    required this.messages,
    this.older,
  });

  final TaskBotPrimaryChatView view;
  final TaskBotChatThread thread;
  final List<DesktopRichMessage> messages;
  final String? older;
}

@immutable
final class DesktopBotGroupTimelineSnapshot {
  const DesktopBotGroupTimelineSnapshot({
    required this.group,
    required this.messages,
    required this.rawMessages,
    required this.liveActivities,
    required this.latestSeq,
    required this.hasMore,
    this.older,
  });

  final BotGroupModel group;
  final List<DesktopRichMessage> messages;
  final List<BotGroupMessageModel> rawMessages;
  final List<BotGroupLiveActivityModel> liveActivities;
  final int latestSeq;
  final bool hasMore;
  final String? older;
}
