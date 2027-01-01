import 'package:flutter/material.dart' show immutable;
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/agent_provider_config.dart';
import 'package:rcodex_protocol/models/agent_timeline_item.dart';
import 'package:rcodex_protocol/models/approval_request.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/models/diagnostics_info.dart';
import 'package:rcodex_protocol/models/message_quote_ref.dart';
import 'package:rcodex_protocol/models/remote_session.dart';
import 'package:rcodex_protocol/models/session_attachment.dart';
import 'package:rcodex_protocol/models/session_change.dart';
import 'package:rcodex_protocol/models/session_page.dart';
import 'package:rcodex_protocol/models/session_type.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/models/task_board.dart';
import 'package:rcodex_protocol/services/gateway_api_task_board.dart';
import 'package:rcodex_protocol/models/workspace_git_status.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'desktop_botgroup_feed_cache.dart';
import 'desktop_chat_models.dart';

enum DesktopSection {
  sessions('会话', DesktopGlyph.sessions),
  bots('智能体', DesktopGlyph.bot),
  groups('协作群', DesktopGlyph.group),
  providers('模型服务', DesktopGlyph.layers),
  system('设置', DesktopGlyph.server);

  const DesktopSection(this.label, this.icon);
  final String label;
  final DesktopGlyph icon;
}

@immutable
final class DesktopEntry {
  const DesktopEntry({
    required this.id,
    required this.title,
    this.subtitle,
    this.workspace,
    this.model,
    this.provider,
    this.activityAt,
    this._badge,
    this._tone = DesktopTone.neutral,
    this.canSend = true,
    this.running = false,
    this.pendingApprovals = 0,
  });

  final String id;
  final String title;
  final String? subtitle;
  final String? workspace, model, provider;
  final DateTime? activityAt;
  final String? _badge;
  final DesktopTone _tone;
  String? get badge => pendingApprovals > 0 ? '待审批' : _badge;
  DesktopTone get tone => pendingApprovals > 0 ? DesktopTone.warning : _tone;
  final bool canSend;
  final bool running;
  final int pendingApprovals;

  DesktopEntry withActivity({required int count, bool? running}) {
    if (count == pendingApprovals && running == null) return this;
    return DesktopEntry(
      id: id,
      title: title,
      subtitle: subtitle,
      workspace: workspace,
      model: model,
      provider: provider,
      activityAt: activityAt,
      badge: _badge,
      tone: _tone,
      running: running ?? this.running,
      canSend: canSend,
      pendingApprovals: count,
    );
  }
}

typedef DesktopDirectoryPage = ({
  List<DesktopEntry> entries,
  String? next,
  int approvals,
});
typedef DesktopMessage = ({
  String id,
  String author,
  String text,
  bool user,
  bool trace,
});
typedef DesktopHistoryPage = ({List<DesktopMessage> messages, String? older});

final class DesktopData {
  DesktopData(
    this._endpoint, {
    GatewayApi? api,
    BotGroupFeedCache? botGroupFeedCache,
  }) : _api = api ?? GatewayApi(environment: _DesktopEnvironment()),
       _botGroupFeedCache = botGroupFeedCache ?? BotGroupFeedCache();

  static const pageSize = 50;
  static const historySize = 48;
  static const maxDirectorySize = 500;
  static const maxMessageLength = 32768;
  final AuthConfig _endpoint;
  final GatewayApi _api;
  final BotGroupFeedCache _botGroupFeedCache;

  AuthConfig get endpoint => _endpoint;

  GatewayApi get api => _api;

  Future<TaskBoardBadge> taskBoardBadge() => _api.getTaskBoardBadge(_endpoint);

  BotGroupFeedCache get botGroupFeedCache => _botGroupFeedCache;

  Future<DesktopDirectoryPage> directory(
    DesktopSection section, {
    String? cursor,
  }) async {
    switch (section) {
      case DesktopSection.sessions:
        final page = await _api.fetchSessionPage(
          _endpoint,
          visibility: SessionVisibility.active,
          limit: pageSize,
          cursor: cursor,
        );
        // 老网关可能返回内部任务，列表和审批计数必须使用同一批可见数据。
        final visible = page.items
            .where((session) => !session.isInternalManaged && !session.isHidden)
            .take(pageSize)
            .toList(growable: false);
        final entries = visible.map(sessionEntry).toList(growable: false);
        final waiting = page.items
            .where((session) => session.status == 'waiting-approval')
            .length;
        final other = page.summary.waitingApprovalCount - waiting;
        return (
          entries: entries,
          next: page.hasMore ? page.nextCursor : null,
          approvals: entries.fold<int>(
            other > 0 ? other : 0,
            (sum, entry) => sum + entry.pendingApprovals,
          ),
        );
      case DesktopSection.bots:
        final bots = await _api.fetchTaskBots(_endpoint);
        final boundedBots = bots.take(maxDirectorySize).toList(growable: false);
        final offset = _directoryOffset(cursor, boundedBots.length);
        final page = boundedBots
            .skip(offset)
            .take(pageSize)
            .toList(growable: false);
        return (
          entries: [
            for (final bot in page)
              DesktopEntry(
                id: bot.id,
                title: bot.name,
                subtitle: bot.description,
                workspace: bot.workspacePath,
                canSend: bot.enabled,
                running: bot.isRunning,
                badge: bot.needsAttention
                    ? '待确认'
                    : bot.isRunning
                    ? '运行中'
                    : !bot.enabled
                    ? '已停用'
                    : null,
                tone: bot.needsAttention
                    ? DesktopTone.warning
                    : bot.isRunning
                    ? DesktopTone.info
                    : DesktopTone.neutral,
              ),
          ],
          next: _nextDirectoryCursor(offset, page.length, boundedBots.length),
          approvals: 0,
        );
      case DesktopSection.groups:
        final groups = await _api.fetchBotGroups(_endpoint);
        final boundedGroups = groups
            .take(maxDirectorySize)
            .toList(growable: false);
        final offset = _directoryOffset(cursor, boundedGroups.length);
        final page = boundedGroups
            .skip(offset)
            .take(pageSize)
            .toList(growable: false);
        return (
          entries: [
            for (final group in page)
              DesktopEntry(
                id: group.id,
                title: group.name,
                subtitle: group.description.isEmpty
                    ? '${group.members.length} 位成员'
                    : group.description,
                workspace: group.workspacePath,
                canSend: group.enabled,
                badge: group.enabled ? null : '已停用',
              ),
          ],
          next: _nextDirectoryCursor(offset, page.length, boundedGroups.length),
          approvals: 0,
        );
      default:
        throw ArgumentError.value(section);
    }
  }

  static DesktopEntry sessionEntry(RemoteSessionModel session) {
    final count = session.pendingApprovalCount ?? 0;
    final pending = count > 0
        ? count
        : session.status == 'waiting-approval'
        ? 1
        : 0;
    final (badge, tone) = switch (session.status) {
      'starting' ||
      'running' ||
      'waiting-approval' => ('运行中', DesktopTone.info),
      'failed' => ('失败', DesktopTone.danger),
      _ => (null, DesktopTone.neutral),
    };
    return DesktopEntry(
      id: session.id,
      title: session.displayName ?? session.title,
      subtitle: session.workspacePath.isEmpty
          ? session.providerDisplayName
          : session.workspacePath,
      workspace: session.workspacePath,
      model: session.effectiveModelLabel,
      provider: session.provider,
      activityAt: DateTime.tryParse(session.effectiveActivityAt)?.toLocal(),
      badge: badge,
      tone: tone,
      running: session.hasActiveTurn || badge == '运行中',
      canSend:
          session.isResumable || session.isAssistant || session.hasActiveTurn,
      pendingApprovals: pending,
    );
  }

  Future<DesktopHistoryPage> history(
    DesktopSection section,
    DesktopEntry entry, {
    String? older,
  }) async {
    switch (section) {
      case DesktopSection.sessions:
        final page = await _api.fetchSessionTimeline(
          _endpoint,
          entry.id,
          cursor: older,
          limit: historySize,
        );
        return (
          messages: [
            for (final item in page.items.take(historySize))
              if ((item.text ??
                          item.summary ??
                          item.message ??
                          item.title ??
                          item.name)
                      ?.isNotEmpty ==
                  true)
                (
                  id: item.itemId,
                  author: item.kind == 'user-message'
                      ? '你'
                      : item.kind == 'assistant-message'
                      ? '助手'
                      : '执行记录',
                  text: _boundedText(
                    (item.text ??
                        item.summary ??
                        item.message ??
                        item.title ??
                        item.name)!,
                  ),
                  user: item.kind == 'user-message',
                  trace:
                      item.kind != 'user-message' &&
                      item.kind != 'assistant-message',
                ),
          ],
          older: page.hasMore ? page.nextCursor : null,
        );
      case DesktopSection.bots:
        final view = await _api.fetchTaskBotChat(
          _endpoint,
          entry.id,
          limit: historySize,
          beforeMessageId: older,
        );
        final messages = view.thread.messages.take(historySize);
        return (
          messages: [
            for (final message in messages)
              (
                id: message.id,
                author: message.role == 'user' ? '你' : entry.title,
                text: _boundedText(message.content),
                user: message.role == 'user',
                trace: false,
              ),
          ],
          older: view.messagePage?.hasMore == true
              ? view.messagePage?.nextBeforeMessageId
              : null,
        );
      case DesktopSection.groups:
        final timeline = await _api.fetchBotGroupTimeline(
          _endpoint,
          entry.id,
          limit: historySize,
          beforeSeq: int.tryParse(older ?? ''),
        );
        final messages = timeline.messages.take(historySize);
        return (
          messages: [
            for (final message in messages)
              (
                id: message.id,
                author: message.senderName,
                text: _boundedText(message.content),
                user: message.senderType == 'user',
                trace: false,
              ),
          ],
          older: timeline.hasMore && messages.isNotEmpty
              ? '${messages.first.seq}'
              : null,
        );
      default:
        throw ArgumentError.value(section);
    }
  }

  static String _boundedText(String text) => text.length > maxMessageLength
      ? '${text.substring(0, maxMessageLength)}\n\n在完整控制台中查看剩余内容。'
      : text;

  static int _directoryOffset(String? cursor, int total) {
    final parsed = int.tryParse(cursor?.trim() ?? '') ?? 0;
    if (parsed <= 0) return 0;
    if (parsed >= total) return total;
    return parsed;
  }

  static String? _nextDirectoryCursor(int offset, int pageLength, int total) {
    final next = offset + pageLength;
    return next < total ? '$next' : null;
  }

  Future<void> send(
    DesktopSection section,
    DesktopEntry entry,
    String text,
    List<PendingSessionAttachmentModel> files, {
    MessageQuoteRef? quote,
  }) async {
    switch (section) {
      case DesktopSection.sessions:
        final attachments = await _api.uploadSessionAttachments(
          _endpoint,
          sessionId: entry.id,
          files: files,
        );
        await _api.continueSession(
          _endpoint,
          sessionId: entry.id,
          prompt: text,
          quote: quote,
          attachments: attachments,
        );
      case DesktopSection.bots:
        final attachments = files.isEmpty
            ? const <SessionAttachmentModel>[]
            : await _api.uploadTaskBotAttachments(
                _endpoint,
                botId: entry.id,
                files: files,
              );
        await _api.sendTaskBotChatMessage(
          _endpoint,
          entry.id,
          content: text,
          quote: quote,
          attachments: attachments,
        );
      case DesktopSection.groups:
        final attachments = files.isEmpty
            ? const <SessionAttachmentModel>[]
            : await _api.uploadBotGroupAttachments(
                _endpoint,
                groupId: entry.id,
                files: files,
              );
        await _api.sendBotGroupMessage(
          _endpoint,
          entry.id,
          content: text,
          quote: quote,
          attachments: attachments,
        );
      default:
        throw ArgumentError.value(section);
    }
  }

  Future<DesktopEntry> createSession({
    required String prompt,
    String? workspace,
    AgentProviderConfigModel? provider,
  }) async {
    final session = await _api.createSession(
      _endpoint,
      sessionType: workspace == null
          ? SessionType.assistant
          : SessionType.development,
      prompt: prompt,
      workspacePath: workspace,
      provider: provider?.sessionProvider ?? 'codex',
      providerConfigId: provider?.id,
    );
    return sessionEntry(session);
  }

  Future<DesktopEntry> refreshSession(String id) async {
    final session = await _api.fetchSession(_endpoint, id);
    if (session.isInternalManaged) throw StateError('会话不可用');
    return sessionEntry(session);
  }

  Future<List<ApprovalRequestModel>> pendingApprovals(String sessionId) async {
    final approvals = await _api.fetchApprovals(
      _endpoint,
      sessionId,
      pendingOnly: true,
    );
    return approvals
        .where((approval) => approval.isPending)
        .take(8)
        .toList(growable: false);
  }

  Future<void> resolveBotGroupApproval(
    String groupId,
    String sessionId,
    String approvalId,
    String decision,
  ) => _api.resolveBotGroupApproval(
    _endpoint,
    groupId,
    sessionId: sessionId,
    approvalId: approvalId,
    decision: decision,
  );

  Future<ApprovalRequestModel> resolveApproval(
    String sessionId,
    String approvalId,
    String decision,
  ) => _api.resolveApproval(
    _endpoint,
    sessionId: sessionId,
    approvalId: approvalId,
    decision: decision,
  );

  Future<void> interruptSession(String id) =>
      _api.interruptSession(_endpoint, sessionId: id);
  Future<DiagnosticsInfoModel> diagnostics() =>
      _api.fetchDiagnostics(_endpoint);
  Future<List<AgentProviderConfigModel>> providers() =>
      _api.fetchProviders(_endpoint);
  Future<void> refreshModels(String id) =>
      _api.refreshProviderModels(_endpoint, id);
  Future<WorkspaceGitStatusModel> gitStatus(DesktopEntry entry) =>
      _api.fetchWorkspaceGitStatus(_endpoint, workspacePath: entry.workspace!);
  Future<SessionChangesSummaryModel> changes(String id) =>
      _api.fetchSessionChanges(_endpoint, id);
  Future<SessionFileDiffChunkModel> diff(String id, String path, int cursor) =>
      _api.fetchSessionFileDiff(_endpoint, id, path: path, cursor: cursor);

  /// 会话强类型时间线：保留 Trace 单步、错误卡、回合文件改动与时间戳。
  Future<DesktopSessionTimelineSnapshot> sessionHistoryRich(
    String sessionId, {
    String? older,
  }) async {
    final page = await _api.fetchSessionTimeline(
      _endpoint,
      sessionId,
      cursor: older,
      limit: historySize,
    );
    final items = page.items.take(historySize).toList(growable: false);
    final messages = _buildRichSessionMessages(items, page.turnFileChanges);
    return DesktopSessionTimelineSnapshot(
      messages: messages,
      older: page.hasMore ? page.nextCursor : null,
      snapshotSequence: page.snapshotSequence,
      latestSequence: page.latestSequence,
      turnFileCounts: page.turnFileCounts,
      turnFileChanges: page.turnFileChanges,
    );
  }

  /// 智能体强类型时间线：保留附件、任务回执、实时活动与待审批状态。
  Future<DesktopTaskBotTimelineSnapshot> taskBotHistoryRich(
    String botId, {
    String? botName,
    TaskBotAvatarConfig? botAvatar,
    String? older,
  }) async {
    final view = await _api.fetchTaskBotChat(
      _endpoint,
      botId,
      limit: historySize,
      beforeMessageId: older,
    );
    final resolvedAuthor = (botName != null && botName.trim().isNotEmpty)
        ? botName.trim()
        : (view.thread.title.trim().isNotEmpty
              ? view.thread.title.trim()
              : '智能体');
    final messages = [
      for (final message in view.thread.messages.take(historySize))
        DesktopRichMessage(
          id: message.id,
          domain: DesktopChatViewDomain.taskBot,
          author: message.isUser ? '你' : resolvedAuthor,
          text: _boundedText(message.content),
          isUser: message.isUser,
          createdAt: DateTime.tryParse(message.createdAt ?? '')?.toLocal(),
          attachments: message.attachments,
          provider: message.provider,
          model: message.model,
          sourceLabel: message.sourceLabel,
          avatar: message.isUser ? null : botAvatar,
          taskBotMessage: message,
        ),
    ];
    return DesktopTaskBotTimelineSnapshot(
      view: view,
      thread: view.thread,
      messages: List.unmodifiable(messages),
      older: view.messagePage?.hasMore == true
          ? view.messagePage?.nextBeforeMessageId
          : null,
    );
  }

  /// 协作群强类型时间线：完整保留 `BotGroupMessageModel` 与 `liveActivities`，并写入 LRU 缓存。
  Future<DesktopBotGroupTimelineSnapshot> botGroupHistoryRich(
    String groupId, {
    String? older,
  }) async {
    final timeline = await _api.fetchBotGroupTimeline(
      _endpoint,
      groupId,
      limit: historySize,
      beforeSeq: int.tryParse(older ?? ''),
    );
    _botGroupFeedCache.putTimeline(timeline, mergeExisting: older != null);
    final rawMessages = timeline.messages
        .take(historySize)
        .toList(growable: false);
    final richMessages = [
      for (final message in rawMessages) toRichBotGroupMessage(message),
    ];
    return DesktopBotGroupTimelineSnapshot(
      group: timeline.group,
      messages: List.unmodifiable(richMessages),
      rawMessages: rawMessages,
      liveActivities: timeline.liveActivities,
      latestSeq: timeline.latestSeq,
      hasMore: timeline.hasMore,
      older: timeline.hasMore && rawMessages.isNotEmpty
          ? '${rawMessages.first.seq}'
          : null,
    );
  }

  static DesktopRichMessage toRichBotGroupMessage(
    BotGroupMessageModel message,
  ) => DesktopRichMessage(
    id: message.id,
    domain: DesktopChatViewDomain.botGroup,
    author: message.senderName,
    text: _boundedText(message.content),
    isUser: message.senderType == 'user',
    isTrace: message.kind == 'bot_progress' || message.kind == 'stage_event',
    createdAt: DateTime.tryParse(message.createdAt ?? '')?.toLocal(),
    attachments: message.attachments,
    model: message.senderModel,
    reasoningEffort: message.senderReasoningEffort,
    avatar: message.senderAvatar,
    botGroupMessage: message,
  );

  Future<RemoteSessionModel> updateSessionRuntimeConfig(
    String sessionId, {
    String? model,
    String? reasoningEffort,
    String? serviceTier,
    String? permissionMode,
  }) => _api.updateSessionRuntimeConfig(
    _endpoint,
    sessionId: sessionId,
    model: model,
    reasoningEffort: reasoningEffort,
    serviceTier: serviceTier,
    permissionMode: permissionMode,
  );

  Future<RemoteSessionModel> updateSessionMemoryMode(
    String sessionId, {
    required bool enabled,
  }) => _api.updateSessionMemoryMode(
    _endpoint,
    sessionId: sessionId,
    enabled: enabled,
  );

  Future<RemoteSessionModel> steerSession(
    String sessionId, {
    required String prompt,
    String? clientUserMessageId,
    String? deliveryMode,
    List<SessionAttachmentModel> attachments = const [],
  }) => _api.steerSession(
    _endpoint,
    sessionId: sessionId,
    prompt: prompt,
    clientUserMessageId: clientUserMessageId,
    deliveryMode: deliveryMode,
    attachments: attachments,
  );

  /// 轮询等待会话退出活跃运行态，供「打断并新开」等串行控制使用。
  Future<RemoteSessionModel> waitUntilSessionIdle(
    String sessionId, {
    Duration timeout = const Duration(seconds: 30),
    Duration pollInterval = const Duration(milliseconds: 250),
  }) async {
    final deadline = DateTime.now().add(timeout);
    while (true) {
      final session = await _api.fetchSession(_endpoint, sessionId);
      if (!session.hasActiveTurn &&
          session.status != 'running' &&
          session.status != 'starting') {
        return session;
      }
      if (DateTime.now().isAfter(deadline)) {
        return session;
      }
      await Future<void>.delayed(pollInterval);
    }
  }

  Future<BotGroupSendResult> sendBotGroupMessageRich(
    String groupId, {
    required String content,
    List<String>? mentions,
    List<PendingSessionAttachmentModel> files = const [],
    bool preferQueue = false,
    bool forceInterrupt = false,
    MessageQuoteRef? quote,
  }) async {
    final attachments = files.isEmpty
        ? const <SessionAttachmentModel>[]
        : await _api.uploadBotGroupAttachments(
            _endpoint,
            groupId: groupId,
            files: files,
          );
    return _api.sendBotGroupMessage(
      _endpoint,
      groupId,
      content: content,
      mentions: mentions,
      attachments: attachments,
      preferQueue: preferQueue,
      forceInterrupt: forceInterrupt,
      quote: quote,
    );
  }

  Future<void> interruptBotGroup(
    String groupId, {
    String? botId,
    bool resetSession = false,
  }) => _api.interruptBotGroup(
    _endpoint,
    groupId,
    botId: botId,
    resetSession: resetSession,
  );

  Future<void> resetBotGroupContext(String groupId) =>
      _api.resetBotGroupContext(_endpoint, groupId);

  static List<DesktopRichMessage> _buildRichSessionMessages(
    List<AgentTimelineItem> items,
    Map<String, SessionTurnFileChangesModel> turnFileChanges,
  ) {
    final messages = <DesktopRichMessage>[];
    final pendingTraceSteps = <DesktopTraceStep>[];
    String? traceTurnId;
    String? lastUserPrompt;

    void flushTraceGroup() {
      if (pendingTraceSteps.isEmpty) return;
      final steps = List<DesktopTraceStep>.unmodifiable(pendingTraceSteps);
      pendingTraceSteps.clear();
      final hasRunning = steps.any(
        (s) => s.status == DesktopChatTraceStepStatus.running,
      );
      final failed =
          !hasRunning &&
          steps.any((s) => s.status == DesktopChatTraceStepStatus.error);
      messages.add(
        DesktopRichMessage(
          id: 'trace-${steps.first.id}',
          domain: DesktopChatViewDomain.session,
          author: '执行记录',
          text: steps.map((s) => s.title).join('\n'),
          isUser: false,
          isTrace: true,
          createdAt: steps.first.timestamp,
          turnId: traceTurnId,
          traceSteps: steps,
          traceFailed: failed,
          hasRunningTrace: hasRunning,
        ),
      );
      traceTurnId = null;
    }

    for (final item in items) {
      if (item.kind == 'user-message' || item.kind == 'assistant-message') {
        flushTraceGroup();
        final rawText =
            item.text ??
            item.summary ??
            item.message ??
            item.title ??
            item.name ??
            '';
        if (rawText.trim().isEmpty) continue;
        final isUser = item.kind == 'user-message';
        if (isUser) lastUserPrompt = rawText.trim();
        messages.add(
          DesktopRichMessage(
            id: item.itemId,
            domain: DesktopChatViewDomain.session,
            author: isUser ? '你' : '助手',
            text: _boundedText(rawText),
            isUser: isUser,
            createdAt: DateTime.tryParse(item.createdAt)?.toLocal(),
            turnId: item.turnId,
          ),
        );
        continue;
      }

      if (item.kind == 'error') {
        flushTraceGroup();
        final summary =
            item.message ?? item.summary ?? item.title ?? item.error ?? '执行出错';
        messages.add(
          DesktopRichMessage(
            id: item.itemId,
            domain: DesktopChatViewDomain.session,
            author: '系统错误',
            text: _boundedText(summary),
            isUser: false,
            createdAt: DateTime.tryParse(item.createdAt)?.toLocal(),
            turnId: item.turnId,
            errorCard: DesktopSessionErrorCardData(
              itemId: item.itemId,
              summary: summary,
              errorCode: item.status,
              detail: item.error ?? item.text,
              promptText: lastUserPrompt,
              timestamp: DateTime.tryParse(item.createdAt)?.toLocal(),
              isPermissionDenied: item.permissionDenied != null,
            ),
          ),
        );
        continue;
      }

      if (pendingTraceSteps.isNotEmpty &&
          traceTurnId != null &&
          item.turnId != null &&
          traceTurnId != item.turnId) {
        flushTraceGroup();
      }
      traceTurnId ??= item.turnId;
      pendingTraceSteps.add(DesktopTraceStep.fromTimelineItem(item));
    }
    flushTraceGroup();

    // 将每轮 turnFileChanges 优先挂到该轮末条助手消息，若无助手消息则挂到该轮末条 Trace。
    if (turnFileChanges.isNotEmpty) {
      final attachIndexByTurn = <String, int>{};
      for (var i = 0; i < messages.length; i++) {
        final m = messages[i];
        final tid = m.turnId;
        if (tid == null || !turnFileChanges.containsKey(tid)) continue;
        if (!m.isUser && !m.isTrace && m.errorCard == null) {
          attachIndexByTurn[tid] = i;
        } else if (m.isTrace && !attachIndexByTurn.containsKey(tid)) {
          attachIndexByTurn[tid] = i;
        }
      }
      for (final entry in attachIndexByTurn.entries) {
        final changes = turnFileChanges[entry.key];
        if (changes != null) {
          messages[entry.value] = messages[entry.value].copyWith(
            turnFileChanges: changes,
          );
        }
      }
    }

    return List.unmodifiable(messages);
  }
}

// 连接切换后不要沿用同一地址上另一个账户的 ETag 响应。
final class _DesktopEnvironment extends GatewayApiEnvironment {
  @override
  final etagCache = GatewayHttpEtagCache();
}
