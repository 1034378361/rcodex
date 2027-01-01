part of 'desktop_conversation.dart';

extension _SessionHistory on _DesktopConversationState {
  // 旧会话可能只有事件记录。独立标记事件游标，避免与时间线游标混用。
  Future<(DesktopSessionTimelineSnapshot, SessionEventPage?)> _loadHistory(
    DesktopData data,
    String id,
    String? cursor,
  ) async {
    const prefix = 'events:';
    if (cursor == null || !cursor.startsWith(prefix)) {
      final snapshot = await data.sessionHistoryRich(id, older: cursor);
      if (cursor != null ||
          snapshot.messages.isNotEmpty ||
          snapshot.older != null) {
        return (snapshot, null);
      }
    }
    final page = await data.api.fetchSessionEventPage(
      data.endpoint,
      id,
      limit: 160,
      includeRaw: false,
      before: cursor?.substring(prefix.length),
    );
    final messages = <DesktopRichMessage>[];
    for (final event in page.events) {
      if (event.isInternalSessionEvent ||
          (event.sessionId != null && event.sessionId != id)) {
        continue;
      }
      _applyEventToRichMessages(messages, event);
    }
    desktopApplyTurnFileChanges(messages, page.turnFileChanges);
    final next = page.nextBefore;
    return (
      DesktopSessionTimelineSnapshot(
        messages: messages,
        older:
            page.hasMore &&
                next != null &&
                next.isNotEmpty &&
                '$prefix$next' != cursor
            ? '$prefix$next'
            : null,
        turnFileCounts: page.turnFileCounts,
        turnFileChanges: page.turnFileChanges,
      ),
      page,
    );
  }

  bool _applyEventToRichMessages(
    List<DesktopRichMessage> messages,
    GatewayEvent event,
  ) {
    switch (event.type) {
      case 'session-returned-attachments':
        final batch = SessionReturnedAttachmentsBatch.tryFromPayload(
          event.payload,
        );
        if (batch == null) return false;
        final existing = messages.reversed
            .where(
              (m) =>
                  !m.isTrace &&
                  !m.isUser &&
                  (batch.turnId == null || m.turnId == batch.turnId),
            )
            .firstOrNull;
        final target =
            existing ??
            DesktopRichMessage(
              id: 'returned-${batch.turnId ?? event.timestamp}',
              domain: DesktopChatViewDomain.session,
              author: '助手',
              text: '',
              turnId: batch.turnId,
              isUser: false,
              createdAt: DateTime.tryParse(event.timestamp)?.toLocal(),
            );
        final attachments = {for (final a in target.attachments) a.id: a};
        for (final a in batch.attachments) {
          attachments[a.id] = SessionAttachmentModel(
            id: a.id,
            originalName: a.name,
            mimeType: a.mimeType,
            size: a.sizeBytes,
            kind: a.kind,
            relativePath: a.relativePath,
            absolutePath: '',
          );
        }
        desktopUpsertRichMessage(
          messages,
          target.copyWith(
            attachments: attachments.values.toList(growable: false),
          ),
        );
        return true;
      case 'session-user-input':
      case 'user-message':
        final text = event.payload?['prompt']?.toString().trim() ?? '';
        final raw = event.payload?['attachments'];
        final inputs = [
          if (raw is List)
            for (final a in raw.whereType<Map<String, dynamic>>())
              SessionAttachmentModel.fromJson(a),
        ];
        if (text.isEmpty && inputs.isEmpty) return false;
        final id =
            event.payload?['id']?.toString() ??
            event.payload?['messageId']?.toString() ??
            event.payload?['clientUserMessageId']?.toString() ??
            'user-${event.timestamp}';
        desktopUpsertRichMessage(
          messages,
          DesktopRichMessage(
            id: id,
            domain: DesktopChatViewDomain.session,
            author: '你',
            attachments: inputs,
            quote: MessageQuoteRef.tryFromJson(event.payload?['quote']),
            text: _bounded(text),
            isUser: true,
            isTrace: false,
            createdAt: DateTime.tryParse(event.timestamp)?.toLocal(),
          ),
        );
        return true;
      case 'approval-resolved':
        return DesktopConversationProjection.applyTraceEvent(messages, event);
      case 'session-output':
        if (DesktopConversationProjection.applyTraceEvent(messages, event)) {
          return true;
        }
        return _applySessionOutput(messages, event);
      case 'session-finished':
        final failed =
            event.payload?['status']?.toString().trim().toLowerCase() ==
            'failed';
        return desktopSettleTraceMessages(messages, markFailed: failed);
      default:
        return false;
    }
  }

  bool _applySessionOutput(
    List<DesktopRichMessage> messages,
    GatewayEvent event,
  ) {
    final payload = event.payload ?? const <String, dynamic>{};
    final rawJsonPayload = payload['jsonPayload'];
    final jsonPayload = rawJsonPayload is Map
        ? Map<String, dynamic>.from(rawJsonPayload)
        : const <String, dynamic>{};
    final rawItem = jsonPayload['item'];
    final item = rawItem is Map
        ? Map<String, dynamic>.from(rawItem)
        : const <String, dynamic>{};
    final itemType = item['type']?.toString() ?? '';
    final eventType =
        (payload['eventType'] ?? jsonPayload['method'])?.toString() ?? '';
    final turnId =
        (item['turnId'] ?? jsonPayload['turnId'] ?? payload['turnId'])
            ?.toString()
            .trim();
    if (eventType == 'turn/completed') {
      final turn = jsonPayload['turn'] is Map
          ? (jsonPayload['turn'] as Map).cast<String, dynamic>()
          : const <String, dynamic>{};
      final turnStatus = turn['status']?.toString().trim().toLowerCase();
      final failed = turnStatus == 'failed' || jsonPayload['error'] != null;
      return desktopSettleTraceMessages(
        messages,
        turnId: (turn['id']?.toString().trim().isNotEmpty == true)
            ? turn['id'].toString().trim()
            : turnId,
        markFailed: failed,
      );
    }

    final rawId =
        (item['id'] ??
                item['itemId'] ??
                jsonPayload['itemId'] ??
                payload['itemId'])
            ?.toString()
            .trim();
    final isAgent =
        itemType == 'agentMessage' ||
        itemType == 'message' ||
        eventType == 'item/agentMessage/delta';
    final isCommand = itemType == 'commandExecution';
    final isDelta =
        eventType.contains('delta') ||
        item.containsKey('delta') ||
        payload['chunk'] != null;
    final text = isAgent
        ? (item['delta'] ??
                  item['text'] ??
                  item['content'] ??
                  payload['chunk'] ??
                  jsonPayload['delta'] ??
                  payload['text'])
              ?.toString()
        : isCommand
        ? _commandText(item)
        : payload['chunk']?.toString();
    if (text == null || text.isEmpty) return false;

    final stepId = rawId?.isNotEmpty == true
        ? rawId!
        : 'live-${isCommand
              ? 'command'
              : isAgent
              ? 'assistant'
              : 'output'}-${turnId?.isNotEmpty == true ? turnId : event.timestamp}';
    if (isAgent) {
      final existingIndex = messages.indexWhere(
        (message) => message.id == stepId,
      );
      final existing = existingIndex >= 0 ? messages[existingIndex] : null;
      final nextText = isDelta && existing != null
          ? '${existing.text}$text'
          : text;
      desktopUpsertRichMessage(
        messages,
        DesktopRichMessage(
          id: stepId,
          domain: DesktopChatViewDomain.session,
          author: '助手',
          text: _bounded(nextText),
          isUser: false,
          isTrace: false,
          createdAt:
              existing?.createdAt ??
              DateTime.tryParse(event.timestamp)?.toLocal(),
          turnId: turnId,
        ),
      );
      return true;
    }

    final existingStep = desktopFindTraceStep(messages, stepId);
    final nextDetail = isDelta && existingStep?.detail != null
        ? '${existingStep!.detail}$text'
        : text;
    final step = DesktopTraceStep(
      id: stepId,
      kind: isCommand
          ? DesktopChatTraceStepKind.command
          : DesktopChatTraceStepKind.tool,
      title: isCommand
          ? (item['command']?.toString().trim().isNotEmpty == true
                ? item['command'].toString().trim()
                : (existingStep?.title ?? '命令执行'))
          : (existingStep?.title ?? '执行记录'),
      detail: _bounded(nextDetail),
      status: item['status']?.toString() == 'failed'
          ? DesktopChatTraceStepStatus.error
          : isCommand && item['status']?.toString() == 'completed'
          ? DesktopChatTraceStepStatus.done
          : DesktopChatTraceStepStatus.running,
      timestamp:
          existingStep?.timestamp ??
          DateTime.tryParse(event.timestamp)?.toLocal(),
    );
    desktopUpsertRichMessage(
      messages,
      DesktopRichMessage(
        id: 'trace-$stepId',
        domain: DesktopChatViewDomain.session,
        author: '执行记录',
        text: step.title,
        isUser: false,
        isTrace: true,
        createdAt: step.timestamp,
        turnId: turnId,
        traceSteps: [step],
        hasRunningTrace: step.status == DesktopChatTraceStepStatus.running,
        traceFailed: step.status == DesktopChatTraceStepStatus.error,
      ),
    );
    return true;
  }

  String? _commandText(Map<String, dynamic> item) {
    final lines = <String>[
      if ((item['command']?.toString() ?? '').trim().isNotEmpty)
        '命令：${item['command']}',
      if ((item['aggregatedOutput']?.toString() ?? '').trim().isNotEmpty)
        '输出：${item['aggregatedOutput']}',
      if ((item['output']?.toString() ?? '').trim().isNotEmpty)
        '输出：${item['output']}',
      if ((item['status']?.toString() ?? '').trim().isNotEmpty)
        '状态：${item['status']}',
    ];
    return lines.isEmpty ? null : lines.join('\n');
  }
}
