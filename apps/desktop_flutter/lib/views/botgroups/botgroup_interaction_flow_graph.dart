/// 协作群成员交互流发散树编译、几何布局与因果溯源算法（1:1 对齐 Console `botgroup-interaction-flow.ts`）。
library;

import 'dart:math' as math;

import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/models/taskbot.dart';

import 'botgroup_delegation_model.dart';
import 'botgroup_ui_helpers.dart';

enum InteractionFlowNodeStatus { queued, running, completed, waiting, skipped }

enum InteractionFlowNodeKind { root, step, synthesis, decision, folded }

enum InteractionFlowRoundBadgeState { running, queued, waiting, done }

const interactionFlowMaxRounds = 5;
const interactionFlowMaxNodes = 30;

final class FlowLayoutMetrics {
  const FlowLayoutMetrics._();

  static const double nodeW = 214;
  static const double nodeH = 98;
  static const double colGap = 56;
  static const double rowGap = 18;
  static const double padX = 24;
  static const double padTop = 46;
  static const double padBottom = 22;
}

final class InteractionFlowFoldedItem {
  const InteractionFlowFoldedItem({
    required this.id,
    required this.name,
    required this.status,
    this.seq,
    required this.summary,
  });

  final String id;
  final String name;
  final InteractionFlowNodeStatus status;
  final int? seq;
  final String summary;
}

final class InteractionFlowNode {
  InteractionFlowNode({
    required this.id,
    required this.kind,
    required this.col,
    this.botId,
    required this.name,
    this.role,
    this.memberRole,
    this.avatar,
    required this.status,
    this.seq,
    this.dispatchSeq,
    required this.summary,
    required this.task,
    required this.output,
    required this.timeLabel,
    required this.elapsedLabel,
    required this.occurrenceIndex,
    this.isSynthesis = false,
    this.isVirtual = false,
    this.foldedItems,
  });

  final String id;
  final InteractionFlowNodeKind kind;
  int col;
  final String? botId;
  final String name;
  final String? role;
  final String? memberRole;
  final TaskBotAvatarConfig? avatar;
  InteractionFlowNodeStatus status;
  final int? seq;
  final int? dispatchSeq;
  String summary;
  final String task;
  final String output;
  final String timeLabel;
  final String elapsedLabel;
  int occurrenceIndex;
  final bool isSynthesis;
  final bool isVirtual;
  final List<InteractionFlowFoldedItem>? foldedItems;
}

final class InteractionFlowEdge {
  InteractionFlowEdge({
    required this.id,
    required this.from,
    required this.to,
    required this.state,
    this.isOrphan = false,
    this.isFanIn = false,
  });

  final String id;
  final String from;
  final String to;
  InteractionFlowNodeStatus state;
  final bool isOrphan;
  final bool isFanIn;
}

final class InteractionFlowRound {
  const InteractionFlowRound({
    required this.id,
    required this.rootSeq,
    required this.isLatest,
    required this.tabLabel,
    required this.title,
    required this.badgeState,
    required this.runningCount,
    required this.queuedCount,
    required this.waitingCount,
    required this.completedCount,
    required this.totalSteps,
    required this.rawNodeCount,
    required this.foldedCount,
    required this.durationLabel,
    required this.nodes,
    required this.edges,
    required this.colTitles,
  });

  final String id;
  final int rootSeq;
  final bool isLatest;
  final String tabLabel;
  final String title;
  final InteractionFlowRoundBadgeState badgeState;
  final int runningCount;
  final int queuedCount;
  final int waitingCount;
  final int completedCount;
  final int totalSteps;
  final int rawNodeCount;
  final int foldedCount;
  final String durationLabel;
  final List<InteractionFlowNode> nodes;
  final List<InteractionFlowEdge> edges;
  final List<String> colTitles;
}

final class InteractionFlowPosition {
  const InteractionFlowPosition({
    required this.x,
    required this.y,
    required this.branchIndex,
  });

  final double x;
  final double y;
  final int branchIndex;
}

final class InteractionFlowLayout {
  const InteractionFlowLayout({
    required this.width,
    required this.height,
    required this.maxCol,
    required this.colXs,
    required this.positions,
  });

  final double width;
  final double height;
  final int maxCol;
  final List<double> colXs;
  final Map<String, InteractionFlowPosition> positions;
}

final class _OpenDispatch {
  _OpenDispatch({
    required this.key,
    required this.parentNodeId,
    required this.parentCol,
    required this.dispatchSeq,
    this.targetBotId,
    required this.targetName,
    this.targetRole,
    this.targetMemberRole,
    this.targetAvatar,
    required this.task,
    required this.timeLabel,
  });

  final String key;
  final String parentNodeId;
  final int parentCol;
  final int dispatchSeq;
  final String? targetBotId;
  final String targetName;
  final String? targetRole;
  final String? targetMemberRole;
  final TaskBotAvatarConfig? targetAvatar;
  final String task;
  final String timeLabel;
  int? fulfilledBySeq;
  String? skippedReason;
}

const _roleDisplayLabel = <String, String>{
  'lead': '负责人',
  'dev': '研发',
  'specialist': '专家',
  'ops': '运维',
  'reviewer': '评审',
};

final _fencedCodeRe = RegExp(r'```[\s\S]*?```');
final _inlineCodeRe = RegExp(r'`([^`]+)`');
final _mdLinkRe = RegExp(r'\[([^\]]+)\]\([^)]+\)');
final _headingPrefixRe = RegExp(r'^#{1,6}\s+', multiLine: true);
final _quotePrefixRe = RegExp(r'^>\s*', multiLine: true);
final _boldRe = RegExp(r'\*\*([^*]+)\*\*');
final _whitespaceRe = RegExp(r'\s+');
final _leadingMentionRe = RegExp(r'^@\S+\s*');
final _askPrefixRe = RegExp(r'^待拍板：');

String _formatRoleLabel(String? role, String? focus) {
  final mapped = (role != null && role.isNotEmpty)
      ? (_roleDisplayLabel[role] ?? role)
      : '';
  final cleanFocus = focus?.trim() ?? '';
  if (mapped.isNotEmpty && cleanFocus.isNotEmpty) return '$mapped · $cleanFocus';
  if (mapped.isNotEmpty) return mapped;
  if (cleanFocus.isNotEmpty) return cleanFocus;
  return '群成员';
}

String _formatClockLabel(String? iso) {
  if (iso == null || iso.isEmpty) return '';
  final dt = DateTime.tryParse(iso)?.toLocal();
  if (dt == null) return '';
  final hh = dt.hour.toString().padLeft(2, '0');
  final mm = dt.minute.toString().padLeft(2, '0');
  return '$hh:$mm';
}

String _formatDurationCompact(double? durationMs) {
  if (durationMs == null || !durationMs.isFinite || durationMs <= 0) {
    return '';
  }
  final sec = math.max(1, (durationMs / 1000).round());
  if (sec < 60) return '${sec}s';
  final min = sec ~/ 60;
  final rem = sec % 60;
  return rem > 0 ? '${min}m ${rem}s' : '${min}m';
}

String _formatLiveElapsed(String? startedAt, int? nowMs) {
  if (startedAt == null || nowMs == null) return '';
  final start = DateTime.tryParse(startedAt);
  if (start == null) return '';
  final diff = math.max(1000, nowMs - start.millisecondsSinceEpoch).toDouble();
  return _formatDurationCompact(diff);
}

String _summarizeText(String? raw, [int maxLen = 72]) {
  if (raw == null || raw.isEmpty) return '';
  final cleaned = raw
      .replaceAll(_fencedCodeRe, ' ')
      .replaceAllMapped(_inlineCodeRe, (m) => m.group(1) ?? '')
      .replaceAllMapped(_mdLinkRe, (m) => m.group(1) ?? '')
      .replaceAll(_headingPrefixRe, '')
      .replaceAll(_quotePrefixRe, '')
      .replaceAllMapped(_boldRe, (m) => m.group(1) ?? '')
      .replaceAll(_whitespaceRe, ' ')
      .trim();
  if (cleaned.isEmpty) return '';
  if (cleaned.length <= maxLen) return cleaned;
  return '${cleaned.substring(0, maxLen - 1).trimRight()}…';
}

String _truncateTabSnippet(String raw, [int maxChars = 8]) {
  final clean = _summarizeText(
    raw,
    36,
  ).replaceFirst(_leadingMentionRe, '').trim();
  if (clean.isEmpty) return '协作';
  return clean.length > maxChars ? '${clean.substring(0, maxChars)}…' : clean;
}

bool _matchesMember(
  String? botId,
  String? name,
  String? candidateBotId,
  String? candidateName,
) {
  if (botId != null &&
      botId.isNotEmpty &&
      candidateBotId != null &&
      candidateBotId.isNotEmpty &&
      botId == candidateBotId) {
    return true;
  }
  final a = name?.trim().toLowerCase();
  final b = candidateName?.trim().toLowerCase();
  return a != null && a.isNotEmpty && b != null && b.isNotEmpty && a == b;
}

bool _isProgressMessage(BotGroupMessageModel msg) => msg.kind == 'bot_progress';

bool _isEffectiveAdminMessage(BotGroupMessageModel msg) =>
    msg.senderType == 'user' &&
    msg.kind == 'chat' &&
    msg.content.trim().isNotEmpty;

bool _isPassOrSkipStageEvent(BotGroupMessageModel msg) {
  if (msg.kind != 'stage_event' || msg.senderType != 'bot') return false;
  final action = msg.metaAction ?? '';
  if (action == 'pass' || action == 'skipped' || action == 'skip') return true;
  return msg.content.contains('[PASS]') || msg.content.contains('跳过本轮');
}

String _computeRoundDurationLabel(
  List<BotGroupMessageModel> roundMessages,
  InteractionFlowRoundBadgeState state,
  int? nowMs,
) {
  if (roundMessages.isEmpty) return '';
  final statusLabel = switch (state) {
    InteractionFlowRoundBadgeState.running => '进行中',
    InteractionFlowRoundBadgeState.queued => '排队中',
    InteractionFlowRoundBadgeState.waiting => '待拍板',
    InteractionFlowRoundBadgeState.done => '',
  };
  final start = DateTime.tryParse(roundMessages.first.createdAt ?? '');
  final endMs =
      (state == InteractionFlowRoundBadgeState.running ||
              state == InteractionFlowRoundBadgeState.queued) &&
          nowMs != null
      ? nowMs
      : DateTime.tryParse(
          roundMessages.last.createdAt ?? '',
        )?.millisecondsSinceEpoch;
  if (start != null &&
      endMs != null &&
      endMs >= start.millisecondsSinceEpoch) {
    final diff = _formatDurationCompact(
      (endMs - start.millisecondsSinceEpoch).toDouble(),
    );
    if (diff.isNotEmpty) {
      return statusLabel.isNotEmpty ? '$statusLabel · $diff' : '耗时 $diff';
    }
  }
  return statusLabel.isNotEmpty ? statusLabel : '已收口';
}

({int running, int queued, int waiting, int completed, int skipped})
_countFlowStatuses(List<InteractionFlowNode> nodes) {
  var running = 0;
  var queued = 0;
  var waiting = 0;
  var completed = 0;
  var skipped = 0;
  for (final node in nodes) {
    switch (node.status) {
      case InteractionFlowNodeStatus.running:
        running++;
      case InteractionFlowNodeStatus.queued:
        queued++;
      case InteractionFlowNodeStatus.waiting:
        waiting++;
      case InteractionFlowNodeStatus.completed:
        completed++;
      case InteractionFlowNodeStatus.skipped:
        skipped++;
    }
  }
  return (
    running: running,
    queued: queued,
    waiting: waiting,
    completed: completed,
    skipped: skipped,
  );
}

InteractionFlowNodeStatus? _getInFlightStatus(
  ({int running, int queued, int waiting, int completed, int skipped}) counts,
) {
  if (counts.running > 0) return InteractionFlowNodeStatus.running;
  if (counts.queued > 0) return InteractionFlowNodeStatus.queued;
  if (counts.waiting > 0) return InteractionFlowNodeStatus.waiting;
  return null;
}

({InteractionFlowNodeStatus status, String output}) _resolveLiveProgress(
  BotGroupLiveActivityModel activity,
  String runningFallback,
) {
  if (activity.waitingForInput) {
    final summary = activity.pendingInput?.summary.trim() ?? '';
    return (
      status: InteractionFlowNodeStatus.waiting,
      output: summary.isEmpty ? '待你回答' : summary,
    );
  }
  if (activity.status == 'waiting_approval') {
    final summary = activity.pendingApproval?.summary ?? '';
    return (
      status: InteractionFlowNodeStatus.waiting,
      output: summary.isNotEmpty
          ? summary
          : (activity.label.isNotEmpty ? activity.label : '敏感操作待管理员审批'),
    );
  }
  if (activity.status == 'queued') {
    return (
      status: InteractionFlowNodeStatus.queued,
      output: activity.label.isNotEmpty ? activity.label : '已派发，等待成员开始执行…',
    );
  }
  final previewSummary = _summarizeText(activity.preview, 64);
  return (
    status: InteractionFlowNodeStatus.running,
    output: activity.label.isNotEmpty
        ? activity.label
        : (previewSummary.isNotEmpty ? previewSummary : runningFallback),
  );
}

({
  List<InteractionFlowNode> nodes,
  List<InteractionFlowEdge> edges,
  int foldedCount,
})
_foldExcessNodesIfNeeded(
  List<InteractionFlowNode> nodes,
  List<InteractionFlowEdge> edges,
  String rootId,
) {
  if (nodes.length <= interactionFlowMaxNodes) {
    return (nodes: nodes, edges: edges, foldedCount: 0);
  }

  const maxKeptBeforeFold = interactionFlowMaxNodes - 1;
  final keepIds = <String>{rootId};

  for (final node in nodes) {
    if (keepIds.length >= maxKeptBeforeFold) break;
    if (node.status == InteractionFlowNodeStatus.running ||
        node.status == InteractionFlowNodeStatus.waiting ||
        node.isSynthesis ||
        node.kind == InteractionFlowNodeKind.synthesis) {
      keepIds.add(node.id);
    }
  }

  final reverseByRecency = nodes.where((n) => !keepIds.contains(n.id)).toList()
    ..sort((a, b) {
      final colCmp = b.col.compareTo(a.col);
      if (colCmp != 0) return colCmp;
      return (b.seq ?? 0).compareTo(a.seq ?? 0);
    });

  for (final node in reverseByRecency) {
    if (keepIds.length >= maxKeptBeforeFold) break;
    keepIds.add(node.id);
  }

  final foldedNodes = nodes.where((n) => !keepIds.contains(n.id)).toList();
  if (foldedNodes.isEmpty) {
    return (nodes: nodes, edges: edges, foldedCount: 0);
  }

  final foldedIdSet = {for (final n in foldedNodes) n.id};
  final foldedSummaryItems = [
    for (final n in foldedNodes)
      InteractionFlowFoldedItem(
        id: n.id,
        name: n.name,
        status: n.status,
        seq: n.seq,
        summary: n.summary,
      ),
  ];

  final foldedNode = InteractionFlowNode(
    id: 'folded-$rootId',
    kind: InteractionFlowNodeKind.folded,
    col: 1,
    name: '已折叠历史批次',
    role: '${foldedNodes.length} 个中间步骤',
    status:
        _getInFlightStatus(_countFlowStatuses(foldedNodes)) ??
        InteractionFlowNodeStatus.completed,
    summary: '已折叠 ${foldedNodes.length} 步过程',
    task: '早期 ${foldedNodes.length} 步已自动折叠以保持画布流畅',
    output: foldedNodes
        .take(4)
        .map(
          (item) =>
              '${item.name}${item.seq != null ? ' #${item.seq}' : ''}：${item.summary}',
        )
        .join('\n'),
    timeLabel: foldedNodes.first.timeLabel,
    elapsedLabel: '',
    occurrenceIndex: 1,
    foldedItems: foldedSummaryItems,
  );

  for (final n in nodes) {
    if (keepIds.contains(n.id) && n.id != rootId) {
      n.col = math.max(2, n.col);
    }
  }

  final nextNodes = <InteractionFlowNode>[
    ...nodes.where((n) => n.id == rootId),
    foldedNode,
    ...nodes.where((n) => keepIds.contains(n.id) && n.id != rootId),
  ];

  final edgeDedup = <String, InteractionFlowEdge>{};
  for (final edge in edges) {
    final from = foldedIdSet.contains(edge.from) ? foldedNode.id : edge.from;
    final to = foldedIdSet.contains(edge.to) ? foldedNode.id : edge.to;
    if (from == to) continue;
    final key = '$from->$to';
    edgeDedup.putIfAbsent(
      key,
      () => InteractionFlowEdge(
        id: 'edge-$key',
        from: from,
        to: to,
        state: to == foldedNode.id ? foldedNode.status : edge.state,
        isOrphan: edge.isOrphan,
        isFanIn: edge.isFanIn,
      ),
    );
  }

  final hasIncoming = {for (final e in edgeDedup.values) e.to};
  for (final n in nextNodes) {
    if (n.id != rootId && !hasIncoming.contains(n.id)) {
      final from = n.id == foldedNode.id ? rootId : foldedNode.id;
      final key = '$from->${n.id}';
      edgeDedup[key] = InteractionFlowEdge(
        id: 'edge-$key',
        from: from,
        to: n.id,
        state: n.status,
      );
    }
  }

  final nodeMap = {for (final n in nextNodes) n.id: n};
  var changed = true;
  var guard = 0;
  while (changed && guard < nextNodes.length) {
    changed = false;
    guard++;
    for (final edge in edgeDedup.values) {
      final src = nodeMap[edge.from];
      final dst = nodeMap[edge.to];
      if (src != null && dst != null && dst.col <= src.col) {
        dst.col = src.col + 1;
        changed = true;
      }
    }
  }

  return (
    nodes: nextNodes,
    edges: edgeDedup.values.toList(growable: false),
    foldedCount: foldedNodes.length,
  );
}

({List<InteractionFlowNode> nodes, List<String> colTitles})
_normalizeColumnsAndTitles(List<InteractionFlowNode> nodes) {
  final uniqueCols = {for (final n in nodes) n.col}.toList()..sort();
  final colIndexMap = <int, int>{
    for (var i = 0; i < uniqueCols.length; i++) uniqueCols[i]: i,
  };

  for (final n in nodes) {
    n.col = colIndexMap[n.col] ?? 0;
  }

  final byCol = <int, List<InteractionFlowNode>>{};
  for (final node in nodes) {
    byCol.putIfAbsent(node.col, () => []).add(node);
  }

  final maxCol = uniqueCols.length - 1;
  final colTitles = <String>[];
  for (var c = 0; c <= maxCol; c++) {
    final colNodes = byCol[c] ?? const [];
    if (c == 0) {
      colTitles.add('需求起点');
    } else if (colNodes.any((n) => n.kind == InteractionFlowNodeKind.decision)) {
      colTitles.add('管理员拍板');
    } else if (c == maxCol &&
        colNodes.any(
          (n) => n.isSynthesis || n.status == InteractionFlowNodeStatus.waiting,
        )) {
      colTitles.add('汇总收口');
    } else if (c == maxCol && maxCol == 1 && colNodes.length == 1) {
      colTitles.add('成员响应');
    } else if (colNodes.any((n) => n.kind == InteractionFlowNodeKind.folded)) {
      colTitles.add('过程批次');
    } else if (colNodes.length > 1) {
      colTitles.add('并行推进');
    } else if (c == 1 && maxCol >= 2) {
      colTitles.add('任务拆解');
    } else if (c == maxCol) {
      colTitles.add('阶段收口');
    } else {
      colTitles.add('接力推进');
    }
  }

  return (nodes: nodes, colTitles: colTitles);
}

void _resolveAskUserNode(
  InteractionFlowNode? askNode,
  List<InteractionFlowEdge> edges,
  String fallbackSummary,
) {
  if (askNode == null) return;
  if (askNode.status == InteractionFlowNodeStatus.waiting) {
    askNode.status = InteractionFlowNodeStatus.completed;
  }
  final stripped = askNode.summary.replaceFirst(_askPrefixRe, '').trim();
  askNode.summary = stripped.isNotEmpty ? stripped : fallbackSummary;
  for (final edge in edges) {
    if (edge.to == askNode.id &&
        edge.state == InteractionFlowNodeStatus.waiting) {
      edge.state = InteractionFlowNodeStatus.completed;
    }
  }
}

InteractionFlowRound _buildSingleRound({
  required List<BotGroupMessageModel> roundMessages,
  required List<BotGroupMemberModel> members,
  required List<BotGroupLiveActivityModel> liveActivities,
  required bool isLatest,
  int? nowMs,
  String? adminDisplayName,
}) {
  final rootMsg = roundMessages.first;
  final memberById = {for (final m in members) m.botId: m};

  final resolvedAdminName =
      (adminDisplayName != null && adminDisplayName.trim().isNotEmpty)
      ? adminDisplayName.trim()
      : (rootMsg.senderName.isNotEmpty ? rootMsg.senderName : '管理员');
  final rootTitle = _summarizeText(rootMsg.content, 64);
  final rootNode = InteractionFlowNode(
    id: 'root-${rootMsg.seq}',
    kind: InteractionFlowNodeKind.root,
    col: 0,
    name: resolvedAdminName,
    role: '发起人',
    status: InteractionFlowNodeStatus.completed,
    seq: rootMsg.seq,
    summary: _summarizeText(rootMsg.content, 52).isNotEmpty
        ? _summarizeText(rootMsg.content, 52)
        : '发起协作请求',
    task: _summarizeText(rootMsg.content, 240).isNotEmpty
        ? _summarizeText(rootMsg.content, 240)
        : '发起协作请求',
    output: '已发布需求至协作群（消息 #${rootMsg.seq}）',
    timeLabel: _formatClockLabel(rootMsg.createdAt),
    elapsedLabel: '',
    occurrenceIndex: 1,
  );

  final nodes = <InteractionFlowNode>[rootNode];
  final nodeById = <String, InteractionFlowNode>{rootNode.id: rootNode};
  final msgSeqToNodeId = <int, String>{rootMsg.seq: rootNode.id};
  final edges = <InteractionFlowEdge>[];
  final edgeDedup = <String>{};
  final openDispatches = <_OpenDispatch>[];
  final activeAskUserNodeIds = <String>[];
  var latestAdminAnchorId = rootNode.id;

  void pushEdge(
    String fromId,
    String toId,
    InteractionFlowNodeStatus state, {
    bool isOrphan = false,
    bool isFanIn = false,
  }) {
    if (fromId == toId) return;
    final key = '$fromId->$toId';
    if (!edgeDedup.add(key)) return;
    edges.add(
      InteractionFlowEdge(
        id: 'edge-$key',
        from: fromId,
        to: toId,
        state: state,
        isOrphan: isOrphan,
        isFanIn: isFanIn,
      ),
    );
  }

  void registerDispatchesForMsg(
    BotGroupMessageModel msg,
    InteractionFlowNode parentNode,
  ) {
    final targets = extractDelegationTargets(msg, members);
    for (var idx = 0; idx < targets.length; idx++) {
      final t = targets[idx];
      openDispatches.add(
        _OpenDispatch(
          key: 'dispatch-${msg.seq}-${t.botId ?? t.name}-$idx',
          parentNodeId: parentNode.id,
          parentCol: parentNode.col,
          dispatchSeq: msg.seq,
          targetBotId: t.botId,
          targetName: t.name,
          targetRole: _formatRoleLabel(t.role, t.focus),
          targetMemberRole: t.role,
          targetAvatar: t.avatar,
          task: t.task,
          timeLabel: _formatClockLabel(msg.createdAt),
        ),
      );
    }
  }

  registerDispatchesForMsg(rootMsg, rootNode);

  var hitContextReset = false;
  final effectiveMessages = <BotGroupMessageModel>[rootMsg];

  for (var i = 1; i < roundMessages.length; i++) {
    final msg = roundMessages[i];
    if (msg.kind == 'stage_event' && msg.metaAction == 'reset_context') {
      hitContextReset = true;
      for (final askId in activeAskUserNodeIds) {
        _resolveAskUserNode(nodeById[askId], edges, '已完成');
      }
      activeAskUserNodeIds.clear();
      break;
    }

    if (_isEffectiveAdminMessage(msg)) {
      effectiveMessages.add(msg);
      final askParents = activeAskUserNodeIds
          .map((id) => nodeById[id])
          .whereType<InteractionFlowNode>()
          .toList(growable: false);
      final parentList = askParents.isNotEmpty
          ? askParents
          : [nodeById[latestAdminAnchorId] ?? rootNode];

      for (final askNode in askParents) {
        _resolveAskUserNode(askNode, edges, '已响应');
      }
      activeAskUserNodeIds.clear();

      var col = 1;
      for (final p in parentList) {
        col = math.max(col, p.col + 1);
      }
      final decisionSummary = _summarizeText(msg.content, 52);
      final parentNames = parentList.map((p) => p.name).join('、');
      final decisionNode = InteractionFlowNode(
        id: 'msg-${msg.seq}',
        kind: InteractionFlowNodeKind.decision,
        col: col,
        name: (adminDisplayName != null && adminDisplayName.trim().isNotEmpty)
            ? adminDisplayName.trim()
            : (msg.senderName.isNotEmpty ? msg.senderName : '管理员'),
        role: '决策拍板',
        status: InteractionFlowNodeStatus.completed,
        seq: msg.seq,
        dispatchSeq: parentList.first.seq,
        summary: decisionSummary.isNotEmpty ? decisionSummary : '确认方案并继续推进',
        task: askParents.isNotEmpty
            ? '响应 $parentNames 的拍板请求'
            : _summarizeText(msg.content, 160),
        output: _summarizeText(msg.content, 200).isNotEmpty
            ? _summarizeText(msg.content, 200)
            : '管理员已确认方案',
        timeLabel: _formatClockLabel(msg.createdAt),
        elapsedLabel: '',
        occurrenceIndex: 1,
      );

      nodes.add(decisionNode);
      nodeById[decisionNode.id] = decisionNode;
      msgSeqToNodeId[msg.seq] = decisionNode.id;
      latestAdminAnchorId = decisionNode.id;

      final isFanIn = parentList.length > 1;
      for (final parent in parentList) {
        pushEdge(
          parent.id,
          decisionNode.id,
          InteractionFlowNodeStatus.completed,
          isFanIn: isFanIn,
        );
      }
      registerDispatchesForMsg(msg, decisionNode);
      continue;
    }

    if (_isPassOrSkipStageEvent(msg)) {
      final botId =
          msg.senderBotId ??
          resolveGroupMemberByToken(msg.senderName, members)?.botId;
      _OpenDispatch? matched;
      for (final d in openDispatches) {
        if (d.fulfilledBySeq == null &&
            d.skippedReason == null &&
            _matchesMember(botId, msg.senderName, d.targetBotId, d.targetName)) {
          matched = d;
          break;
        }
      }
      if (matched != null) {
        final reason = _summarizeText(msg.content, 48);
        matched.skippedReason = reason.isNotEmpty ? reason : '本步选择 [PASS] 跳过';
        matched.fulfilledBySeq = msg.seq;
        final skipNode = InteractionFlowNode(
          id: 'skip-${msg.seq}',
          kind: InteractionFlowNodeKind.step,
          col: matched.parentCol + 1,
          botId: botId,
          name: msg.senderName.isNotEmpty ? msg.senderName : matched.targetName,
          role: matched.targetRole,
          memberRole: matched.targetMemberRole,
          avatar: msg.senderAvatar ?? matched.targetAvatar,
          status: InteractionFlowNodeStatus.skipped,
          seq: msg.seq,
          dispatchSeq: matched.dispatchSeq,
          summary: matched.skippedReason!,
          task: matched.task.isNotEmpty ? matched.task : '评估是否需要介入处理',
          output: matched.skippedReason!,
          timeLabel: _formatClockLabel(msg.createdAt),
          elapsedLabel: '',
          occurrenceIndex: 1,
        );
        nodes.add(skipNode);
        nodeById[skipNode.id] = skipNode;
        pushEdge(
          matched.parentNodeId,
          skipNode.id,
          InteractionFlowNodeStatus.skipped,
        );
      }
      continue;
    }

    if (msg.kind != 'chat' ||
        msg.senderType != 'bot' ||
        _isProgressMessage(msg) ||
        msg.content.trim().isEmpty) {
      continue;
    }
    effectiveMessages.add(msg);

    final resolvedMember =
        (msg.senderBotId != null ? memberById[msg.senderBotId!] : null) ??
        resolveGroupMemberByToken(msg.senderName, members);
    final botId = msg.senderBotId ?? resolvedMember?.botId;
    final displayName =
        (resolvedMember != null && resolvedMember.displayName.isNotEmpty)
        ? resolvedMember.displayName
        : (msg.senderName.isNotEmpty ? msg.senderName : '群成员');
    final isSynthesis = msg.synthesis;
    final sourceSeqs = msg.sourceMessageSeqs ?? const <int>[];

    final matchedDispatches = <_OpenDispatch>[];
    if (sourceSeqs.isNotEmpty) {
      for (final d in openDispatches) {
        if (d.fulfilledBySeq != null) continue;
        if (sourceSeqs.contains(d.dispatchSeq) &&
            _matchesMember(botId, displayName, d.targetBotId, d.targetName)) {
          matchedDispatches.add(d);
        }
      }
    }
    final hasResolvedSourceParent = sourceSeqs.any(
      (srcSeq) => srcSeq != msg.seq && msgSeqToNodeId.containsKey(srcSeq),
    );
    if (matchedDispatches.isEmpty && !hasResolvedSourceParent) {
      for (var j = openDispatches.length - 1; j >= 0; j--) {
        final d = openDispatches[j];
        if (d.fulfilledBySeq == null &&
            d.dispatchSeq < msg.seq &&
            _matchesMember(botId, displayName, d.targetBotId, d.targetName)) {
          matchedDispatches.add(d);
          break;
        }
      }
    }

    final parentIds = <String>{};
    for (final d in matchedDispatches) {
      d.fulfilledBySeq = msg.seq;
      parentIds.add(d.parentNodeId);
    }
    for (final srcSeq in sourceSeqs) {
      final srcNodeId = msgSeqToNodeId[srcSeq];
      if (srcNodeId != null && srcNodeId != 'msg-${msg.seq}') {
        parentIds.add(srcNodeId);
      }
    }

    if (isSynthesis && parentIds.length <= 1) {
      final nodesWithOutgoing = {for (final e in edges) e.from};
      final phaseFloorSeq = latestAdminAnchorId != rootNode.id
          ? (nodeById[latestAdminAnchorId]?.seq ?? rootNode.seq ?? 0)
          : (rootNode.seq ?? 0);
      for (final n in nodes) {
        if (n.id != rootNode.id &&
            (n.seq ?? 0) > phaseFloorSeq &&
            !nodesWithOutgoing.contains(n.id) &&
            (n.status == InteractionFlowNodeStatus.completed ||
                n.status == InteractionFlowNodeStatus.waiting)) {
          parentIds.add(n.id);
        }
      }
    }

    var isOrphan = false;
    if (parentIds.isEmpty) {
      parentIds.add(latestAdminAnchorId);
      isOrphan = true;
    }

    final parentList = parentIds
        .map((id) => nodeById[id])
        .whereType<InteractionFlowNode>()
        .toList(growable: false);

    var col = 1;
    if (parentList.isNotEmpty) {
      col = parentList.map((p) => p.col).reduce(math.max) + 1;
    }

    final hasAskUser = msg.askUser;
    final askUserWaiting = hasAskUser && isLatest;
    final status = askUserWaiting
        ? InteractionFlowNodeStatus.waiting
        : InteractionFlowNodeStatus.completed;

    final taskText = matchedDispatches.isNotEmpty &&
            matchedDispatches.first.task.isNotEmpty
        ? matchedDispatches.first.task
        : (isSynthesis
              ? '汇总并行分支产出并推进收口'
              : '响应来自 ${parentList.isNotEmpty ? parentList.first.name : '管理员'} 的协作请求');

    final askQuestion = msg.askUserQuestion?.trim() ?? '';
    final contentSummary = _summarizeText(msg.content, 68);
    final outputSummary = askUserWaiting && askQuestion.isNotEmpty
        ? '待拍板：${_summarizeText(askQuestion, 64)}'
        : (contentSummary.isNotEmpty ? contentSummary : '已完成本步回复');

    final node = InteractionFlowNode(
      id: 'msg-${msg.seq}',
      kind: isSynthesis
          ? InteractionFlowNodeKind.synthesis
          : InteractionFlowNodeKind.step,
      col: col,
      botId: botId,
      name: displayName,
      role: _formatRoleLabel(
        resolvedMember == null
            ? null
            : (resolvedMember.isLead
                  ? 'lead'
                  : (resolvedMember.canWriteFiles ? 'dev' : 'specialist')),
        resolvedMember?.focus,
      ),
      memberRole: resolvedMember == null
          ? null
          : (resolvedMember.isLead
                ? 'lead'
                : (resolvedMember.canWriteFiles ? 'dev' : 'specialist')),
      avatar: msg.senderAvatar ?? resolvedMember?.avatar,
      status: status,
      seq: msg.seq,
      dispatchSeq:
          matchedDispatches.isNotEmpty ? matchedDispatches.first.dispatchSeq : null,
      summary: outputSummary,
      task: _summarizeText(taskText, 160),
      output: _summarizeText(msg.content, 200).isNotEmpty
          ? _summarizeText(msg.content, 200)
          : outputSummary,
      timeLabel: _formatClockLabel(msg.createdAt),
      elapsedLabel: _formatDurationCompact(msg.usage?.durationMs),
      occurrenceIndex: 1,
      isSynthesis: isSynthesis,
    );

    nodes.add(node);
    nodeById[node.id] = node;
    msgSeqToNodeId[msg.seq] = node.id;

    final isFanIn = parentList.length > 1;
    for (final parent in parentList) {
      pushEdge(parent.id, node.id, status, isOrphan: isOrphan, isFanIn: isFanIn);
    }

    if (hasAskUser) {
      activeAskUserNodeIds.add(node.id);
    } else {
      registerDispatchesForMsg(msg, node);
    }
  }

  final matchedLiveBotIds = <String>{};
  final roundMessageSeqs = !hitContextReset && liveActivities.isNotEmpty
      ? {for (final m in roundMessages) m.seq}
      : const <int>{};
  final roundActivities = hitContextReset
      ? const <BotGroupLiveActivityModel>[]
      : liveActivities
            .where((activity) {
              final seqs = activity.sourceMessageSeqs;
              if (seqs != null && seqs.isNotEmpty) {
                return seqs.any(roundMessageSeqs.contains);
              }
              return isLatest;
            })
            .toList(growable: false);
  final liveByBotId = {for (final a in roundActivities) a.botId: a};
  final canShowQueue = !hitContextReset && (isLatest || roundActivities.isNotEmpty);
  var queueBoundarySeq = 0;
  for (final node in nodes) {
    if (node.isSynthesis ||
        node.kind == InteractionFlowNodeKind.decision ||
        node.status == InteractionFlowNodeStatus.waiting) {
      queueBoundarySeq = math.max(queueBoundarySeq, node.seq ?? 0);
    }
  }
  final lastMessageNode = nodes.last;

  for (final d in openDispatches) {
    if (d.fulfilledBySeq != null) continue;
    final candidateLive =
        d.targetBotId != null ? liveByBotId[d.targetBotId!] : null;
    final normalizedLive =
        (candidateLive != null && candidateLive.sourceMessageSeqs?.isEmpty == true)
        ? BotGroupLiveActivityModel(
            botId: candidateLive.botId,
            botName: candidateLive.botName,
            status: candidateLive.status,
            label: candidateLive.label,
            model: candidateLive.model,
            sessionId: candidateLive.sessionId,
            pendingApproval: candidateLive.pendingApproval,
            botAvatar: candidateLive.botAvatar,
            reasoning: candidateLive.reasoning,
            preview: candidateLive.preview,
            startedAt: candidateLive.startedAt,
            updatedAt: candidateLive.updatedAt,
            steps: candidateLive.steps,
          )
        : candidateLive;
    final matchedLive = findDelegationLiveActivity(
      d.dispatchSeq,
      d.targetBotId,
      d.targetName,
      normalizedLive,
      roundMessages,
      members,
    );

    var status = InteractionFlowNodeStatus.skipped;
    var output = '本轮未产生独立发言';
    var elapsed = '';
    var isVirtual = false;

    if (matchedLive != null) {
      matchedLiveBotIds.add(matchedLive.botId);
      final progress = _resolveLiveProgress(matchedLive, '正在执行任务…');
      status = progress.status;
      output = progress.output;
      isVirtual = true;
      elapsed = _formatLiveElapsed(matchedLive.startedAt, nowMs);
    } else if (canShowQueue && queueBoundarySeq <= d.dispatchSeq) {
      status = InteractionFlowNodeStatus.queued;
      isVirtual = true;
      output = '已派发，等待成员开始执行…';
    }

    final virtualNode = InteractionFlowNode(
      id: 'virtual-${d.key}',
      kind: InteractionFlowNodeKind.step,
      col: d.parentCol + 1,
      botId: d.targetBotId,
      name: d.targetName,
      role: d.targetRole,
      memberRole: d.targetMemberRole,
      avatar: d.targetAvatar,
      status: status,
      dispatchSeq: d.dispatchSeq,
      summary: _summarizeText(d.task.isNotEmpty ? d.task : output, 56).isNotEmpty
          ? _summarizeText(d.task.isNotEmpty ? d.task : output, 56)
          : output,
      task: _summarizeText(d.task.isNotEmpty ? d.task : '承接上游派发任务', 160),
      output: _summarizeText(output, 180),
      timeLabel: d.timeLabel,
      elapsedLabel: elapsed,
      occurrenceIndex: 1,
      isVirtual: isVirtual,
    );

    nodes.add(virtualNode);
    nodeById[virtualNode.id] = virtualNode;
    pushEdge(d.parentNodeId, virtualNode.id, status);
  }

  for (final act in roundActivities) {
    if (matchedLiveBotIds.contains(act.botId)) continue;
    final actSeqs = (act.sourceMessageSeqs ?? const <int>[])
        .where(roundMessageSeqs.contains)
        .toList(growable: false);
    final parentCandidates = actSeqs
        .map((s) => msgSeqToNodeId[s])
        .whereType<String>()
        .map((id) => nodeById[id])
        .whereType<InteractionFlowNode>()
        .toList(growable: false);
    final fallbackParents =
        parentCandidates.isNotEmpty ? parentCandidates : [lastMessageNode];
    final col = fallbackParents.map((p) => p.col).reduce(math.max) + 1;
    final progress = _resolveLiveProgress(act, '正在汇总或执行中…');
    final member = memberById[act.botId];

    final liveNode = InteractionFlowNode(
      id: 'live-${act.botId}-${rootMsg.seq}',
      kind: fallbackParents.length > 1
          ? InteractionFlowNodeKind.synthesis
          : InteractionFlowNodeKind.step,
      col: col,
      botId: act.botId,
      name: (member != null && member.displayName.isNotEmpty)
          ? member.displayName
          : act.botName,
      role: _formatRoleLabel(
        member == null
            ? null
            : (member.isLead
                  ? 'lead'
                  : (member.canWriteFiles ? 'dev' : 'specialist')),
        member?.focus,
      ),
      memberRole: member == null
          ? null
          : (member.isLead
                ? 'lead'
                : (member.canWriteFiles ? 'dev' : 'specialist')),
      avatar: act.botAvatar ?? member?.avatar,
      status: progress.status,
      dispatchSeq: actSeqs.isNotEmpty ? actSeqs.first : rootMsg.seq,
      summary: _summarizeText(progress.output, 56),
      task: fallbackParents.length > 1 ? '汇总上游并发结果' : '实时承接本轮协作',
      output: _summarizeText(progress.output, 180),
      timeLabel: _formatClockLabel(act.startedAt),
      elapsedLabel: _formatLiveElapsed(act.startedAt, nowMs),
      occurrenceIndex: 1,
      isVirtual: true,
      isSynthesis: fallbackParents.length > 1,
    );

    nodes.add(liveNode);
    nodeById[liveNode.id] = liveNode;
    final isFanIn = fallbackParents.length > 1;
    for (final p in fallbackParents) {
      pushEdge(p.id, liveNode.id, progress.status, isFanIn: isFanIn);
    }
  }

  final orderedForCount = [...nodes]
    ..sort((a, b) {
      final colCmp = a.col.compareTo(b.col);
      if (colCmp != 0) return colCmp;
      return (a.seq ?? 0).compareTo(b.seq ?? 0);
    });
  final seenBotCount = <String, int>{};
  for (final node in orderedForCount) {
    final botId = node.botId;
    if (botId == null) continue;
    final nextCount = (seenBotCount[botId] ?? 0) + 1;
    seenBotCount[botId] = nextCount;
    node.occurrenceIndex = nextCount;
  }

  final rawNodeCount = nodes.length;
  final counts = _countFlowStatuses(nodes);
  final inFlight = _getInFlightStatus(counts);
  final badgeState = switch (inFlight) {
    InteractionFlowNodeStatus.running => InteractionFlowRoundBadgeState.running,
    InteractionFlowNodeStatus.queued => InteractionFlowRoundBadgeState.queued,
    InteractionFlowNodeStatus.waiting => InteractionFlowRoundBadgeState.waiting,
    _ => InteractionFlowRoundBadgeState.done,
  };

  final foldedResult = _foldExcessNodesIfNeeded(nodes, edges, rootNode.id);
  final normalized = _normalizeColumnsAndTitles(foldedResult.nodes);

  final snippet = _truncateTabSnippet(rootMsg.content);
  final tabLabel = isLatest ? '本轮 · $snippet' : '#${rootMsg.seq} · $snippet';

  return InteractionFlowRound(
    id: 'round-${rootMsg.seq}',
    rootSeq: rootMsg.seq,
    isLatest: isLatest,
    tabLabel: tabLabel,
    title: rootTitle.isNotEmpty ? rootTitle : '群内协作需求',
    badgeState: badgeState,
    runningCount: counts.running,
    queuedCount: counts.queued,
    waitingCount: counts.waiting,
    completedCount: counts.completed,
    totalSteps: rawNodeCount,
    rawNodeCount: rawNodeCount,
    foldedCount: foldedResult.foldedCount,
    durationLabel: _computeRoundDurationLabel(
      effectiveMessages,
      badgeState,
      nowMs,
    ),
    nodes: normalized.nodes,
    edges: foldedResult.edges,
    colTitles: normalized.colTitles,
  );
}

/// 将群消息流、成员花名册和实时活动快照编译为最近 5 轮「从左至右无环发散树」。
List<InteractionFlowRound> buildInteractionFlowRounds({
  required List<BotGroupMessageModel> messages,
  required List<BotGroupMemberModel> members,
  required List<BotGroupLiveActivityModel> liveActivities,
  int? nowMs,
  String? adminDisplayName,
}) {
  if (messages.isEmpty) return const [];

  final sorted = [...messages]..sort((a, b) => a.seq.compareTo(b.seq));
  final rootIndices = <int>[];
  var pendingAskUser = false;

  for (var i = 0; i < sorted.length; i++) {
    final msg = sorted[i];
    if (msg.kind == 'stage_event' && msg.metaAction == 'reset_context') {
      pendingAskUser = false;
      continue;
    }
    if (msg.kind == 'chat' &&
        msg.senderType == 'bot' &&
        !_isProgressMessage(msg) &&
        msg.content.trim().isNotEmpty) {
      if (msg.askUser) {
        pendingAskUser = true;
      }
      continue;
    }
    if (_isEffectiveAdminMessage(msg)) {
      if (rootIndices.isNotEmpty && pendingAskUser && !msg.forcedInterrupt) {
        pendingAskUser = false;
        continue;
      }
      rootIndices.add(i);
      pendingAskUser = false;
    }
  }
  if (rootIndices.isEmpty) return const [];

  final startOffset = math.max(0, rootIndices.length - interactionFlowMaxRounds);
  final recentRootIndices = rootIndices.sublist(startOffset);
  final rounds = <InteractionFlowRound>[];

  for (var idx = recentRootIndices.length - 1; idx >= 0; idx--) {
    final startIdx = recentRootIndices[idx];
    final endIdx = idx + 1 < recentRootIndices.length
        ? recentRootIndices[idx + 1]
        : sorted.length;
    final isLatest = idx == recentRootIndices.length - 1;
    final roundSlice = sorted.sublist(startIdx, endIdx);

    rounds.add(
      _buildSingleRound(
        roundMessages: roundSlice,
        members: members,
        liveActivities: liveActivities,
        isLatest: isLatest,
        nowMs: nowMs,
        adminDisplayName: adminDisplayName,
      ),
    );
  }

  return rounds;
}

/// 计算发散树的画布几何坐标，保证纵向居中对齐且列间距均匀。
InteractionFlowLayout computeInteractionFlowLayout(InteractionFlowRound round) {
  if (round.nodes.isEmpty) {
    return const InteractionFlowLayout(
      width: 480,
      height: 160,
      maxCol: 0,
      colXs: [],
      positions: {},
    );
  }

  final byCol = <int, List<InteractionFlowNode>>{};
  var maxCol = 0;
  for (final node in round.nodes) {
    maxCol = math.max(maxCol, node.col);
    byCol.putIfAbsent(node.col, () => []).add(node);
  }

  var maxRows = 1;
  for (final list in byCol.values) {
    maxRows = math.max(maxRows, list.length);
  }

  final contentH =
      maxRows * FlowLayoutMetrics.nodeH +
      math.max(0, maxRows - 1) * FlowLayoutMetrics.rowGap;
  final totalH = math.max(
    182.0,
    FlowLayoutMetrics.padTop + contentH + FlowLayoutMetrics.padBottom,
  );
  final totalW =
      FlowLayoutMetrics.padX * 2 +
      (maxCol + 1) * FlowLayoutMetrics.nodeW +
      maxCol * FlowLayoutMetrics.colGap;

  final incomingByNode = <String, List<String>>{};
  for (final edge in round.edges) {
    incomingByNode.putIfAbsent(edge.to, () => []).add(edge.from);
  }

  final positions = <String, InteractionFlowPosition>{};
  final colXs = List<double>.filled(maxCol + 1, 0);

  for (var c = 0; c <= maxCol; c++) {
    final rawList = byCol[c] ?? const <InteractionFlowNode>[];
    final List<InteractionFlowNode> list;
    if (c == 0 || rawList.length <= 1) {
      list = rawList;
    } else {
      final weighted = [
        for (var origIdx = 0; origIdx < rawList.length; origIdx++)
          () {
            final node = rawList[origIdx];
            final parentIds = incomingByNode[node.id] ?? const <String>[];
            var sumY = 0.0;
            var count = 0;
            for (final pid in parentIds) {
              final pPos = positions[pid];
              if (pPos != null) {
                sumY += pPos.y;
                count++;
              }
            }
            return (
              node: node,
              origIdx: origIdx,
              parentY: count > 0 ? sumY / count : double.infinity,
            );
          }(),
      ]..sort((a, b) {
          if ((a.parentY - b.parentY).abs() > 0.5) {
            return a.parentY.compareTo(b.parentY);
          }
          return a.origIdx.compareTo(b.origIdx);
        });
      list = [for (final entry in weighted) entry.node];
    }

    final colH =
        list.length * FlowLayoutMetrics.nodeH +
        math.max(0, list.length - 1) * FlowLayoutMetrics.rowGap;
    final startY = FlowLayoutMetrics.padTop + (contentH - colH) / 2;
    final x =
        FlowLayoutMetrics.padX +
        c * (FlowLayoutMetrics.nodeW + FlowLayoutMetrics.colGap);
    colXs[c] = x;

    for (var idx = 0; idx < list.length; idx++) {
      positions[list[idx].id] = InteractionFlowPosition(
        x: x,
        y: startY + idx * (FlowLayoutMetrics.nodeH + FlowLayoutMetrics.rowGap),
        branchIndex: idx,
      );
    }
  }

  return InteractionFlowLayout(
    width: totalW,
    height: totalH,
    maxCol: maxCol,
    colXs: colXs,
    positions: positions,
  );
}

/// 计算任意节点的完整因果溯源子图（上游祖先 + 下游后代）。
({Set<String> nodeIds, Set<String> edgeIds})
collectInteractionFlowRelatedPath(
  List<InteractionFlowEdge> edges,
  String targetNodeId,
) {
  final nodeIds = <String>{targetNodeId};
  final edgeIds = <String>{};

  final upQueue = <String>[targetNodeId];
  while (upQueue.isNotEmpty) {
    final cur = upQueue.removeAt(0);
    for (final edge in edges) {
      if (edge.to == cur) {
        edgeIds.add(edge.id);
        if (nodeIds.add(edge.from)) {
          upQueue.add(edge.from);
        }
      }
    }
  }

  final downQueue = <String>[targetNodeId];
  while (downQueue.isNotEmpty) {
    final cur = downQueue.removeAt(0);
    for (final edge in edges) {
      if (edge.from == cur) {
        edgeIds.add(edge.id);
        if (nodeIds.add(edge.to)) {
          downQueue.add(edge.to);
        }
      }
    }
  }

  return (nodeIds: nodeIds, edgeIds: edgeIds);
}
