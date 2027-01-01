import 'package:flutter/material.dart';
import 'package:flutter_markdown/flutter_markdown.dart';
import 'package:rcodex_protocol/models/agent_timeline_item.dart';
import 'package:rcodex_protocol/models/approval_request.dart';
import 'package:rcodex_protocol/models/gateway_event.dart';
import 'package:rcodex_protocol/models/session_change.dart';
import 'package:rcodex_protocol/models/session_plan_snapshot.dart';
import 'package:rcodex_protocol/models/session_subagent_snapshot.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'package:re_highlight/languages/bash.dart' show langBash;
import 'package:re_highlight/languages/c.dart' show langC;
import 'package:re_highlight/languages/cpp.dart' show langCpp;
import 'package:re_highlight/languages/csharp.dart' show langCsharp;
import 'package:re_highlight/languages/css.dart' show langCss;
import 'package:re_highlight/languages/dart.dart' show langDart;
import 'package:re_highlight/languages/diff.dart' show langDiff;
import 'package:re_highlight/languages/dockerfile.dart' show langDockerfile;
import 'package:re_highlight/languages/go.dart' show langGo;
import 'package:re_highlight/languages/java.dart' show langJava;
import 'package:re_highlight/languages/javascript.dart' show langJavascript;
import 'package:re_highlight/languages/json.dart' show langJson;
import 'package:re_highlight/languages/kotlin.dart' show langKotlin;
import 'package:re_highlight/languages/markdown.dart' show langMarkdown;
import 'package:re_highlight/languages/python.dart' show langPython;
import 'package:re_highlight/languages/ruby.dart' show langRuby;
import 'package:re_highlight/languages/rust.dart' show langRust;
import 'package:re_highlight/languages/shell.dart' show langShell;
import 'package:re_highlight/languages/sql.dart' show langSql;
import 'package:re_highlight/languages/swift.dart' show langSwift;
import 'package:re_highlight/languages/typescript.dart' show langTypescript;
import 'package:re_highlight/languages/xml.dart' show langXml;
import 'package:re_highlight/languages/yaml.dart' show langYaml;
import 'package:re_highlight/re_highlight.dart';
import 'package:re_highlight/styles/dark.dart';
import 'package:re_highlight/styles/github.dart';

import '../gateway/desktop_chat_models.dart';
import '../gateway/desktop_data.dart';

const desktopConversationMaxApprovals = 8;

/// 将协议层强类型追踪步骤列表映射为 `rcodex_ui_kit` 渲染组件模型。
List<DesktopTraceStepData> desktopTraceStepsToUiData(
  List<DesktopTraceStep> steps,
) => steps
    .map(
      (step) => DesktopTraceStepData(
        id: step.id,
        kind: switch (step.kind) {
          DesktopChatTraceStepKind.reasoning => DesktopTraceStepKind.reasoning,
          DesktopChatTraceStepKind.command => DesktopTraceStepKind.command,
          DesktopChatTraceStepKind.tool => DesktopTraceStepKind.tool,
          DesktopChatTraceStepKind.file => DesktopTraceStepKind.file,
          DesktopChatTraceStepKind.approval => DesktopTraceStepKind.approval,
          DesktopChatTraceStepKind.error => DesktopTraceStepKind.error,
        },
        title: step.title,
        detail: step.detail,
        status: switch (step.status) {
          DesktopChatTraceStepStatus.running => DesktopTraceStepStatus.running,
          DesktopChatTraceStepStatus.error => DesktopTraceStepStatus.error,
          DesktopChatTraceStepStatus.done => DesktopTraceStepStatus.done,
        },
        timestamp: step.timestamp,
      ),
    )
    .toList(growable: false);

/// 格式化消息头时钟时间（`HH:mm`，本地时区）。
String formatMessageClockTime(DateTime? time) {
  if (time == null) return '';
  final local = time.toLocal();
  final hh = local.hour.toString().padLeft(2, '0');
  final mm = local.minute.toString().padLeft(2, '0');
  return '$hh:$mm';
}

/// 紧凑格式化 Token 数值（`850` / `12.5K` / `1.2M`）。
String formatCompactTokenCount(int tokens) {
  if (tokens < 0) return '0';
  if (tokens >= 1000000) {
    final tenths = (tokens / 100000).round();
    if (tenths >= 100) return '${(tokens / 1000000).round()}M';
    return '${(tenths / 10).toStringAsFixed(1)}M';
  }
  if (tokens >= 1000) {
    final tenths = (tokens / 100).round();
    if (tenths >= 1000) return '${(tokens / 1000).round()}K';
    return '${(tenths / 10).toStringAsFixed(1)}K';
  }
  return '$tokens';
}

/// 从会话事件流与时间线提取最新任务计划（按需自动收口终态会话）。
SessionPlanSnapshotModel? desktopExtractLatestPlan(
  List<GatewayEvent> events, {
  Iterable<AgentTimelineItem> timelineItems = const [],
  bool completeIfTerminal = false,
}) => SessionPlanSnapshotModel.fromEvents(
  events,
  timelineItems: timelineItems,
  completeIfTerminalSession: completeIfTerminal,
);

/// 从会话事件流增量提取子代理快照。
SessionSubagentSnapshotModel? desktopExtractSubagents(
  List<GatewayEvent> events, {
  String? provider,
}) => SessionSubagentSnapshotModel.fromEvents(events, provider: provider);

/// 对话区内的 Markdown `<a href="file://...">` / 本地路径文件引用提取。
final class DesktopEmbeddedFileArtifact {
  const DesktopEmbeddedFileArtifact({
    required this.name,
    required this.path,
  });

  final String name;
  final String path;
}

final _fileLinkPattern = RegExp(
  r'\[([^\]]+)\]\((file://[^)\s]+)\)',
  caseSensitive: false,
);

/// 安全提取 `file://` URI 对应的本地路径（兼容 `#L...` 锚点、`?query` 与缺少第三斜杠的 authority 写法）。
String? safeFileUriToPath(String rawHref) {
  final trimmed = rawHref.trim();
  if (trimmed.isEmpty) return null;
  final cleanHref = trimmed.split('#').first.split('?').first.trim();
  if (cleanHref.isEmpty) return null;
  final uri = Uri.tryParse(cleanHref);
  if (uri == null || uri.scheme.toLowerCase() != 'file') return null;
  if (uri.host.isEmpty || uri.host.toLowerCase() == 'localhost') {
    try {
      final isWinDrive = RegExp(r'^/[A-Za-z]:').hasMatch(uri.path);
      return Uri(scheme: 'file', pathSegments: uri.pathSegments)
          .toFilePath(windows: isWinDrive);
    } catch (_) {
      final decoded = Uri.decodeFull(uri.path);
      return decoded.isEmpty ? null : decoded;
    }
  }
  final afterScheme = cleanHref.replaceFirst(
    RegExp(r'^file://', caseSensitive: false),
    '',
  );
  try {
    return '/${Uri.decodeFull(afterScheme)}';
  } catch (_) {
    return '/$afterScheme';
  }
}

/// 从文本中提取不重复的 `file://` 本地文件制品引用。
List<DesktopEmbeddedFileArtifact> extractEmbeddedFileArtifacts(String text) {
  if (text.trim().isEmpty) return const [];
  final seen = <String>{};
  final items = <DesktopEmbeddedFileArtifact>[];
  for (final match in _fileLinkPattern.allMatches(text)) {
    final rawHref = match.group(2)?.trim() ?? '';
    final filePath = safeFileUriToPath(rawHref);
    if (filePath == null || filePath.isEmpty || !seen.add(filePath)) {
      continue;
    }
    final label = match.group(1)?.trim() ?? '';
    final fallbackName = filePath.split(RegExp(r'[\\/]')).last;
    items.add(
      DesktopEmbeddedFileArtifact(
        name: label.isEmpty ? fallbackName : label,
        path: filePath,
      ),
    );
  }
  return List.unmodifiable(items);
}

bool desktopConversationShouldPoll(
  DesktopSection section,
  bool foreground, {
  bool liveConnected = true,
}) =>
    foreground &&
    (section == DesktopSection.bots ||
        section == DesktopSection.groups ||
        (section == DesktopSection.sessions && !liveConnected));

/// 将实时 `AgentTimelineItem` 投影为与历史 `_buildRichSessionMessages` 完全同构的 `DesktopRichMessage`。
DesktopRichMessage? desktopRichMessageFromTimelineItem(
  AgentTimelineItem item, {
  String? lastUserPrompt,
}) {
  if (item.kind == 'user-message' || item.kind == 'assistant-message') {
    final rawText =
        item.text ??
        item.summary ??
        item.message ??
        item.title ??
        item.name ??
        '';
    if (rawText.trim().isEmpty) return null;
    final isUser = item.kind == 'user-message';
    return DesktopRichMessage(
      id: item.itemId,
      domain: DesktopChatViewDomain.session,
      author: isUser ? '你' : '助手',
      text: _boundedDesktopText(rawText),
      isUser: isUser,
      isTrace: false,
      createdAt: DateTime.tryParse(item.createdAt)?.toLocal(),
      turnId: item.turnId,
    );
  }
  if (item.kind == 'error') {
    final summary =
        item.message ?? item.summary ?? item.title ?? item.error ?? '执行出错';
    return DesktopRichMessage(
      id: item.itemId,
      domain: DesktopChatViewDomain.session,
      author: '系统错误',
      text: _boundedDesktopText(summary),
      isUser: false,
      isTrace: false,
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
    );
  }
  final step = DesktopTraceStep.fromTimelineItem(item);
  return DesktopRichMessage(
    id: 'trace-${step.id}',
    domain: DesktopChatViewDomain.session,
    author: '执行记录',
    text: step.title,
    isUser: false,
    isTrace: true,
    createdAt: step.timestamp,
    turnId: item.turnId,
    traceSteps: [step],
    traceFailed: step.status == DesktopChatTraceStepStatus.error,
    hasRunningTrace: step.status == DesktopChatTraceStepStatus.running,
  );
}

String _boundedDesktopText(String text) => text.length > DesktopData.maxMessageLength
    ? '${text.substring(0, DesktopData.maxMessageLength)}\n\n在完整控制台中查看剩余内容。'
    : text;

/// 从已有消息列表（含聚合 Trace 组）按 `step.id` 查找已有步骤，供增量 delta 拼接。
DesktopTraceStep? desktopFindTraceStep(
  List<DesktopRichMessage> messages,
  String stepId,
) {
  for (var i = messages.length - 1; i >= 0; i--) {
    final msg = messages[i];
    if (!msg.isTrace) continue;
    for (final step in msg.traceSteps) {
      if (step.id == stepId) return step;
    }
  }
  return null;
}

/// 将单条消息（或单个 Trace 步骤包）原地聚合更新至消息列表，保证与历史加载结构 100% 一致。
void desktopUpsertRichMessage(
  List<DesktopRichMessage> messages,
  DesktopRichMessage incoming,
) {
  if (!incoming.isTrace) {
    final existingIdx = messages.indexWhere((m) => m.id == incoming.id);
    if (existingIdx >= 0) {
      final prev = messages[existingIdx];
      messages[existingIdx] = incoming.copyWith(
        turnFileChanges: incoming.turnFileChanges ?? prev.turnFileChanges,
      );
      return;
    }
    // 后续用户/助手/错误消息到达前，自动收口前方仍在旋转的历史 Trace 步骤（对齐 Console flushTrace）。
    if (messages.isNotEmpty && messages.last.isTrace && messages.last.hasRunningTrace) {
      messages[messages.length - 1] = _settleSingleTraceMessage(
        messages.last,
      );
    }
    messages.add(incoming);
    return;
  }

  final incomingSteps = incoming.traceSteps.isNotEmpty
      ? incoming.traceSteps
      : [
          DesktopTraceStep(
            id: incoming.id.replaceFirst(RegExp(r'^trace-'), ''),
            kind: DesktopChatTraceStepKind.tool,
            title: incoming.text.split('\n').first,
            detail: incoming.text,
            status: incoming.hasRunningTrace
                ? DesktopChatTraceStepStatus.running
                : incoming.traceFailed
                ? DesktopChatTraceStepStatus.error
                : DesktopChatTraceStepStatus.done,
            timestamp: incoming.createdAt,
          ),
        ];
  if (incomingSteps.isEmpty) return;

  // 1) 若任意 incoming step.id 已存在于某条聚合 Trace 中，直接在原 Trace 内就地更新。
  final incomingById = <String, DesktopTraceStep>{
    for (final step in incomingSteps) step.id: step,
  };
  for (var idx = messages.length - 1; idx >= 0; idx--) {
    final candidate = messages[idx];
    if (!candidate.isTrace) continue;
    final hasMatch = candidate.traceSteps.any(
      (step) => incomingById.containsKey(step.id),
    );
    if (!hasMatch) continue;

    final updatedSteps = <DesktopTraceStep>[];
    final appliedIds = <String>{};
    for (final existingStep in candidate.traceSteps) {
      final replacement = incomingById[existingStep.id];
      if (replacement != null) {
        updatedSteps.add(replacement);
        appliedIds.add(existingStep.id);
      } else {
        updatedSteps.add(existingStep);
      }
    }
    for (final step in incomingSteps) {
      if (appliedIds.add(step.id)) {
        updatedSteps.add(step);
      }
    }
    messages[idx] = _rebuildAggregatedTrace(
      candidate,
      updatedSteps,
      turnId: candidate.turnId ?? incoming.turnId,
      turnFileChanges: incoming.turnFileChanges ?? candidate.turnFileChanges,
    );
    return;
  }

  // 2) 若末尾已是同轮次（或无 turnId）的 Trace 组，直接合并追加到同一组，不产生碎片或坍缩跳动。
  if (messages.isNotEmpty && messages.last.isTrace) {
    final last = messages.last;
    final sameTurn =
        last.turnId == null ||
        incoming.turnId == null ||
        last.turnId == incoming.turnId;
    if (sameTurn) {
      final mergedSteps = <DesktopTraceStep>[
        ...last.traceSteps,
        ...incomingSteps,
      ];
      messages[messages.length - 1] = _rebuildAggregatedTrace(
        last,
        mergedSteps,
        turnId: last.turnId ?? incoming.turnId,
        turnFileChanges: incoming.turnFileChanges ?? last.turnFileChanges,
      );
      return;
    }
    if (last.hasRunningTrace) {
      messages[messages.length - 1] = _settleSingleTraceMessage(last);
    }
  }

  final canonicalId = 'trace-${incomingSteps.first.id}';
  messages.add(
    _rebuildAggregatedTrace(
      incoming,
      incomingSteps,
      explicitId: canonicalId,
    ),
  );
}

DesktopRichMessage _rebuildAggregatedTrace(
  DesktopRichMessage base,
  List<DesktopTraceStep> rawSteps, {
  String? explicitId,
  String? turnId,
  SessionTurnFileChangesModel? turnFileChanges,
}) {
  final steps = List<DesktopTraceStep>.unmodifiable(rawSteps);
  final hasRunning = steps.any(
    (s) => s.status == DesktopChatTraceStepStatus.running,
  );
  final failed = steps.last.status == DesktopChatTraceStepStatus.error;
  final nextId = explicitId ?? base.id;
  return DesktopRichMessage(
    id: nextId.startsWith('trace-') ? nextId : 'trace-${steps.first.id}',
    domain: base.domain,
    author: '执行记录',
    text: steps.map((s) => s.title).join('\n'),
    isUser: false,
    isTrace: true,
    createdAt: base.createdAt ?? steps.first.timestamp,
    turnId: turnId ?? base.turnId,
    traceSteps: steps,
    traceFailed: failed,
    hasRunningTrace: hasRunning,
    turnFileChanges: turnFileChanges ?? base.turnFileChanges,
  );
}

DesktopRichMessage _settleSingleTraceMessage(
  DesktopRichMessage msg, {
  bool markFailed = false,
}) {
  if (!msg.isTrace || msg.traceSteps.isEmpty) return msg;
  final settled = <DesktopTraceStep>[
    for (final step in msg.traceSteps)
      if (step.status == DesktopChatTraceStepStatus.running)
        DesktopTraceStep(
          id: step.id,
          kind: step.kind,
          title: step.title,
          detail: step.detail,
          status: markFailed
              ? DesktopChatTraceStepStatus.error
              : DesktopChatTraceStepStatus.done,
          timestamp: step.timestamp,
          elapsedSeconds: step.elapsedSeconds,
          item: step.item,
        )
      else
        step,
  ];
  return _rebuildAggregatedTrace(msg, settled);
}

/// 终态收口：在 `turn/completed`、`session-finished` 或会话停止时强制结束残留 `running` 步骤。
bool desktopSettleTraceMessages(
  List<DesktopRichMessage> messages, {
  String? turnId,
  bool markFailed = false,
}) {
  var changed = false;
  for (var i = 0; i < messages.length; i++) {
    final m = messages[i];
    if (!m.isTrace) continue;
    final matchesTurn =
        turnId == null || turnId.isEmpty || m.turnId == null || m.turnId == turnId;
    if (!matchesTurn) continue;
    final needsSettle =
        m.hasRunningTrace ||
        m.traceSteps.any((s) => s.status == DesktopChatTraceStepStatus.running);
    if (!needsSettle) continue;
    messages[i] = _settleSingleTraceMessage(m, markFailed: markFailed);
    changed = true;
  }
  return changed;
}

/// 按轮次将 `turnFileChanges` 附着到末条助手回复（或回落至同轮末条 Trace）。
bool desktopApplyTurnFileChanges(
  List<DesktopRichMessage> messages,
  Map<String, SessionTurnFileChangesModel> turnFileChanges,
) {
  if (turnFileChanges.isEmpty) return false;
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
  var changed = false;
  for (final entry in attachIndexByTurn.entries) {
    final changes = turnFileChanges[entry.key];
    if (changes == null) continue;
    final existing = messages[entry.value];
    if (existing.turnFileChanges?.totalCount == changes.totalCount &&
        existing.turnFileChanges?.files.length == changes.files.length) {
      continue;
    }
    messages[entry.value] = existing.copyWith(turnFileChanges: changes);
    changed = true;
  }
  return changed;
}

/// 比较两条富消息核心渲染内容是否一致，避免静默轮询时无意义整表重建与闪跳。
bool desktopSameRichMessage(DesktopRichMessage a, DesktopRichMessage b) {
  if (identical(a, b)) return true;
  if (a.id != b.id ||
      a.author != b.author ||
      a.text != b.text ||
      a.isUser != b.isUser ||
      a.isTrace != b.isTrace ||
      a.streaming != b.streaming ||
      a.traceFailed != b.traceFailed ||
      a.hasRunningTrace != b.hasRunningTrace ||
      a.turnId != b.turnId ||
      a.tokensPerSecond != b.tokensPerSecond ||
      a.attachments.length != b.attachments.length ||
      a.traceSteps.length != b.traceSteps.length ||
      (a.errorCard == null) != (b.errorCard == null) ||
      a.turnFileChanges?.totalCount != b.turnFileChanges?.totalCount ||
      a.turnFileChanges?.files.length != b.turnFileChanges?.files.length) {
    return false;
  }
  for (var i = 0; i < a.traceSteps.length; i++) {
    final sa = a.traceSteps[i];
    final sb = b.traceSteps[i];
    if (sa.id != sb.id ||
        sa.kind != sb.kind ||
        sa.title != sb.title ||
        sa.detail != sb.detail ||
        sa.status != sb.status) {
      return false;
    }
  }
  return true;
}

bool desktopRichMessageListsEqual(
  List<DesktopRichMessage> left,
  List<DesktopRichMessage> right,
) {
  if (identical(left, right)) return true;
  if (left.length != right.length) return false;
  for (var i = 0; i < left.length; i++) {
    if (!desktopSameRichMessage(left[i], right[i])) return false;
  }
  return true;
}

/// 对齐历史全量与当前消息：复用完全未变化的消息对象引用，减少子卡片重建。
List<DesktopRichMessage> desktopReconcileRichMessages(
  List<DesktopRichMessage>? current,
  List<DesktopRichMessage> incoming,
) {
  if (current == null || current.isEmpty) return incoming;
  if (desktopRichMessageListsEqual(current, incoming)) return current;
  final currentById = <String, DesktopRichMessage>{
    for (final m in current) m.id: m,
  };
  return List<DesktopRichMessage>.unmodifiable([
    for (final m in incoming)
      if (currentById[m.id] case final prev?
          when desktopSameRichMessage(prev, m))
        prev
      else
        m,
  ]);
}

/// 会话/智能体对话列表共享的丝滑贴底协调器：
/// - 用户通过触控板、滚轮或拖拽上滑时立即解除自动贴底，绝不反向拉扯；
/// - 流式输出时采用单帧合并 `jumpTo` 跟随最新高度，避免高频 `animateTo` 重启卡顿；
/// - 点击「回到底部」时才执行 220ms 缓动滚动。
final class DesktopChatScrollCoordinator {
  DesktopChatScrollCoordinator({this.onShowJumpChanged});

  final ValueChanged<bool>? onShowJumpChanged;
  final ScrollController controller = ScrollController();

  bool _stickToBottom = true;
  bool _showJumpBottom = false;
  bool _followBottomScheduled = false;
  bool _programmaticScroll = false;
  double _lastPixels = 0;
  double _lastMaxExtent = 0;
  bool _attached = false;

  bool get stickToBottom => _stickToBottom;
  bool get showJumpBottom => _showJumpBottom;

  void attach() {
    if (_attached) return;
    _attached = true;
    controller.addListener(_onScroll);
  }

  void dispose() {
    if (_attached) {
      controller.removeListener(_onScroll);
      _attached = false;
    }
    controller.dispose();
  }

  void reset({bool stickToBottom = true}) {
    _stickToBottom = stickToBottom;
    _programmaticScroll = false;
    _lastPixels = 0;
    _lastMaxExtent = 0;
    _setShowJump(false);
  }

  void _setShowJump(bool next) {
    if (_showJumpBottom == next) return;
    _showJumpBottom = next;
    onShowJumpChanged?.call(next);
  }

  void _onScroll() {
    if (!controller.hasClients) return;
    final position = controller.position;
    final pixels = position.pixels;
    final maxExtent = position.maxScrollExtent;
    final distance = maxExtent - pixels;
    final scrolledUpByUser =
        !_programmaticScroll &&
        maxExtent >= _lastMaxExtent - 0.5 &&
        pixels < _lastPixels - 1.0;
    if (scrolledUpByUser) {
      _stickToBottom = false;
    } else if (distance <= 24) {
      _stickToBottom = true;
    } else if (distance >= 72) {
      _stickToBottom = false;
    }
    _lastPixels = pixels;
    _lastMaxExtent = maxExtent;
    _setShowJump(distance > 200);
  }

  bool handleNotification(ScrollNotification notification) {
    if (notification is ScrollStartNotification &&
        notification.dragDetails != null) {
      _programmaticScroll = false;
    } else if (notification is ScrollUpdateNotification &&
        notification.dragDetails != null &&
        (notification.scrollDelta ?? 0) < -0.5) {
      _stickToBottom = false;
    }
    return false;
  }

  void followBottomIfSticking(bool Function() isMounted) {
    if (!_stickToBottom || _followBottomScheduled) return;
    _followBottomScheduled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _followBottomScheduled = false;
      if (!isMounted() || !controller.hasClients || !_stickToBottom) return;
      final target = controller.position.maxScrollExtent;
      if ((target - controller.position.pixels).abs() > 0.5) {
        _programmaticScroll = true;
        controller.jumpTo(target);
        _programmaticScroll = false;
      }
      _lastPixels = controller.position.pixels;
      _lastMaxExtent = target;
      _setShowJump(false);
    });
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  void scrollToBottom(bool Function() isMounted, {bool animated = true}) {
    _stickToBottom = true;
    if (!animated) {
      followBottomIfSticking(isMounted);
      return;
    }
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!isMounted() || !controller.hasClients || !_stickToBottom) return;
      final target = controller.position.maxScrollExtent;
      _programmaticScroll = true;
      controller
          .animateTo(
            target,
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOutCubic,
          )
          .whenComplete(() {
            _programmaticScroll = false;
            if (isMounted() && controller.hasClients) {
              _lastPixels = controller.position.pixels;
              _lastMaxExtent = controller.position.maxScrollExtent;
            }
          });
      _setShowJump(false);
    });
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  void restoreOffset(bool Function() isMounted, double offset) {
    if (offset <= 0) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!isMounted() || !controller.hasClients) return;
      final target = offset.clamp(0.0, controller.position.maxScrollExtent);
      _programmaticScroll = true;
      controller.jumpTo(target);
      _programmaticScroll = false;
      _lastPixels = controller.position.pixels;
      _lastMaxExtent = controller.position.maxScrollExtent;
    });
  }

  void preserveOnPrepend(
    bool Function() isMounted,
    double previousMaxExtent,
    double previousPixels,
  ) {
    _stickToBottom = false;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!isMounted() || !controller.hasClients) return;
      final delta = controller.position.maxScrollExtent - previousMaxExtent;
      if (delta > 0) {
        _programmaticScroll = true;
        controller.jumpTo(previousPixels + delta);
        _programmaticScroll = false;
      }
      _lastPixels = controller.position.pixels;
      _lastMaxExtent = controller.position.maxScrollExtent;
    });
  }
}

bool desktopConversationLoadIsCurrent({
  required int requestGeneration,
  required int currentGeneration,
  required String requestEntryId,
  required String currentEntryId,
}) =>
    requestGeneration == currentGeneration && requestEntryId == currentEntryId;

void trimDesktopConversationApprovals(List<ApprovalRequestModel> approvals) {
  if (approvals.length <= desktopConversationMaxApprovals) return;
  approvals.removeRange(desktopConversationMaxApprovals, approvals.length);
}

final class DesktopConversationProjection {
  const DesktopConversationProjection._();

  static bool applyTraceEvent(
    List<DesktopRichMessage> messages,
    GatewayEvent event,
  ) {
    final payload = event.payload ?? const {};
    final isApproval = event.type == 'approval-resolved';
    if (!isApproval && event.type != 'session-output') return false;
    final raw = payload['jsonPayload'];
    final json = raw is Map ? raw : const {};
    final method = (payload['eventType'] ?? json['method'] ?? '').toString();
    final rawItem = isApproval ? payload['approval'] : json['item'];
    final item = rawItem is Map ? rawItem : const {};
    final isReasoning =
        item['type'] == 'reasoning' || method.startsWith('item/reasoning/');
    final isFile =
        item['type'] == 'fileChange' || method.startsWith('item/fileChange/');
    if (!isApproval && !isReasoning && !isFile) return false;
    final turnId = (item['turnId'] ?? json['turnId'] ?? payload['turnId'])
        ?.toString();
    final rawId =
        item['id'] ?? item['itemId'] ?? json['itemId'] ?? payload['itemId'];
    final id = isApproval
        ? 'ap-${rawId ?? event.timestamp}'
        : rawId?.toString() ??
              '${isFile ? 'file' : 'reason'}-${turnId ?? event.timestamp}';
    final previous = desktopFindTraceStep(messages, id);
    final failed = isApproval
        ? (payload['decision'] ?? item['status']) == 'rejected'
        : const ['failed', 'error'].contains(item['status']) ||
              (item['exitCode'] is num && item['exitCode'] != 0);
    final completed =
        isApproval ||
        method.endsWith('/completed') ||
        item['status'] == 'completed';
    final delta = payload['chunk'] ?? json['delta'] ?? item['delta'];
    final text =
        delta ??
        item['text'] ??
        item['summary'] ??
        item['content'] ??
        json['text'] ??
        json['summary'] ??
        payload['text'];
    var detail = text is List
        ? text
              .map((block) => block is Map ? block['text'] ?? '' : block)
              .join('\n')
        : text?.toString() ?? '';
    if (delta != null && !completed) {
      detail = '${previous?.detail ?? ''}$detail';
    }
    if (detail.isEmpty) detail = previous?.detail ?? '';
    SessionTurnFileChangesModel? changes;
    String title;
    if (isApproval) {
      final methodName = item['requestMethod'] ?? item['method'];
      final label = [
        item['summary'],
        item['title'],
        item['command'],
        methodName == 'computer-use-human-input' ? '浏览器任务需要人工接管' : methodName,
        '权限审批',
      ].whereType<String>().firstWhere((value) => value.trim().isNotEmpty);
      title = '审批结果（${failed ? '已拒绝' : '已允许'}）：${label.characters.take(72)}';
      detail = '';
    } else if (isReasoning) {
      title = '思考过程';
      if (!completed && detail.length > 500) {
        detail = detail.substring(detail.length - 500);
      }
      if (completed && detail.length > 700) detail = detail.substring(0, 700);
    } else {
      title = item['title']?.toString() ?? previous?.title ?? '修改文件';
      final rows = item['changes'] ?? json['changes'];
      if (rows is List) {
        final files = <String, SessionChangedFileModel>{};
        for (final message in messages.reversed) {
          if (!message.isTrace || message.turnId != turnId) break;
          for (final file
              in message.turnFileChanges?.files ??
                  const <SessionChangedFileModel>[]) {
            files[file.path] = file;
          }
        }
        for (final row in rows.whereType<Map>().take(256)) {
          final path =
              (row['path'] ?? row['filePath'])?.toString().trim() ?? '';
          if (path.isEmpty) continue;
          final kind = row['kind'] ?? row['status'] ?? 'modified';
          files[path] = SessionChangedFileModel.fromJson({
            'path': path,
            'status': switch (kind) {
              'create' => 'added',
              'delete' => 'deleted',
              _ => kind,
            },
            'insertions': row['insertions'],
            'deletions': row['deletions'],
          });
        }
        if (files.isNotEmpty) {
          changes = SessionTurnFileChangesModel(
            files: files.values.take(256).toList(),
            totalCount: files.length,
            truncated: files.length > 256 || rows.length > 256,
          );
          detail = files.keys.join('\n');
        }
      }
    }
    final step = DesktopTraceStep(
      id: id,
      kind: isApproval
          ? DesktopChatTraceStepKind.approval
          : isFile
          ? DesktopChatTraceStepKind.file
          : DesktopChatTraceStepKind.reasoning,
      title: title,
      detail: detail.isEmpty ? null : _boundedDesktopText(detail),
      status: failed
          ? DesktopChatTraceStepStatus.error
          : completed
          ? DesktopChatTraceStepStatus.done
          : DesktopChatTraceStepStatus.running,
      timestamp:
          previous?.timestamp ?? DateTime.tryParse(event.timestamp)?.toLocal(),
    );
    desktopUpsertRichMessage(
      messages,
      DesktopRichMessage(
        id: 'trace-$id',
        domain: DesktopChatViewDomain.session,
        author: '执行记录',
        text: title,
        isUser: false,
        isTrace: true,
        createdAt: step.timestamp,
        turnId: turnId,
        traceSteps: [step],
        turnFileChanges: changes,
      ),
    );
    return true;
  }

  static AgentTimelinePage? timelinePageFromEvent(GatewayEvent event) {
    if (event.type != 'session-timeline') {
      return null;
    }
    final payload = event.payload;
    final rawItems = payload?['items'];
    if (payload == null || rawItems is! List) {
      return null;
    }
    final items = rawItems
        .whereType<Map>()
        .map((item) => Map<String, dynamic>.from(item))
        .toList(growable: false);
    return AgentTimelinePage.fromJson({
      ...payload,
      'items': items,
      'latestSequence': payload['sequence'] ?? 0,
    });
  }

  static DesktopMessage? messageFromTimeline(AgentTimelineItem item) {
    final text = _timelineText(item);
    if (text == null || text.trim().isEmpty || item.itemId.trim().isEmpty) {
      return null;
    }
    final isUser = item.kind == 'user-message';
    return (
      id: item.itemId,
      author: isUser
          ? '你'
          : item.kind == 'assistant-message'
          ? '助手'
          : '执行记录',
      text: _bounded(text),
      user: isUser,
      trace: !isUser && item.kind != 'assistant-message',
    );
  }

  static String? _timelineText(AgentTimelineItem item) {
    final detail = item.detail ?? const <String, dynamic>{};
    switch (item.kind) {
      case 'user-message':
      case 'assistant-message':
      case 'reasoning':
        return item.text ?? item.summary ?? item.message;
      case 'tool-call':
        final lines = <String>[
          if ((item.title ?? '').trim().isNotEmpty) item.title!.trim(),
          if ((item.name ?? '').trim().isNotEmpty) item.name!.trim(),
          if ((detail['command']?.toString() ?? '').trim().isNotEmpty)
            '命令：${detail['command']}',
          if ((detail['path']?.toString() ?? '').trim().isNotEmpty)
            '路径：${detail['path']}',
          if ((detail['output']?.toString() ?? '').trim().isNotEmpty)
            '输出：${detail['output']}',
          if ((item.message ?? '').trim().isNotEmpty) item.message!.trim(),
          if ((item.summary ?? '').trim().isNotEmpty) item.summary!.trim(),
          if ((item.error ?? '').trim().isNotEmpty) '错误：${item.error}',
        ];
        return lines.isEmpty ? null : lines.join('\n');
      case 'notification':
      case 'error':
      case 'compaction':
      case 'todo':
        return item.message ?? item.summary ?? item.text ?? item.title;
      default:
        return item.text ?? item.message ?? item.summary ?? item.title;
    }
  }

  static String _bounded(String text) => text.length > 32768
      ? '${text.substring(0, 32768)}\n\n在完整控制台中查看剩余内容。'
      : text;
}

final class DesktopCodeSyntaxHighlighter extends SyntaxHighlighter {
  DesktopCodeSyntaxHighlighter(
    TextStyle base, {
    Brightness brightness = Brightness.dark,
  }) : _base = base,
       _theme = {
         for (final entry
             in (brightness == Brightness.dark ? darkTheme : githubTheme)
                 .entries)
           entry.key: base.merge(entry.value),
       };

  // 语法表只初始化一次；消息流式刷新时仅创建轻量渲染器，避免重复注册全部语言。
  static final Highlight _highlight = Highlight()
    ..registerLanguages({
      'bash': langBash,
      'c': langC,
      'cpp': langCpp,
      'csharp': langCsharp,
      'css': langCss,
      'dart': langDart,
      'diff': langDiff,
      'dockerfile': langDockerfile,
      'go': langGo,
      'html': langXml,
      'java': langJava,
      'javascript': langJavascript,
      'json': langJson,
      'kotlin': langKotlin,
      'markdown': langMarkdown,
      'python': langPython,
      'ruby': langRuby,
      'rust': langRust,
      'shell': langShell,
      'sql': langSql,
      'swift': langSwift,
      'typescript': langTypescript,
      'yaml': langYaml,
    });

  static const _languages = [
    'bash',
    'c',
    'cpp',
    'csharp',
    'css',
    'dart',
    'diff',
    'dockerfile',
    'go',
    'html',
    'java',
    'javascript',
    'json',
    'kotlin',
    'markdown',
    'python',
    'ruby',
    'rust',
    'shell',
    'sql',
    'swift',
    'typescript',
    'yaml',
  ];

  final TextStyle _base;
  final Map<String, TextStyle> _theme;

  @override
  TextSpan format(String source) {
    // 限制高亮输入，避免远端异常输出在 UI 线程占用不受控的 CPU 和内存。
    if (source.length > 65536) {
      return TextSpan(text: source, style: _base);
    }
    final result = _highlight.highlightAuto(source, _languages);
    final renderer = TextSpanRenderer(_base, _theme);
    result.render(renderer);
    return renderer.span ?? TextSpan(text: source, style: _base);
  }
}
