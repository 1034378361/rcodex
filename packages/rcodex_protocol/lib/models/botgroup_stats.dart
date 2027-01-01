part of 'botgroup.dart';

class BotGroupPauseState {
  const BotGroupPauseState._(
    this.id,
    this.reason,
    this.canContinue,
    this.taskRootSeq,
    this._data,
  );
  final String id, reason;
  final bool canContinue;
  final int? taskRootSeq;
  final Map<String, dynamic> _data;
  Map<String, dynamic> toJson() => Map.of(_data);

  static BotGroupPauseState? parse(Object? value) {
    if (value is! Map<String, dynamic>) return null;
    final id = value['id'],
        reason = value['reason'],
        root = value['taskRootSeq'];
    if (id is! String ||
        id.trim().isEmpty ||
        !const {
          'interrupted_recovery',
          'hop_limit',
          'pingpong_limit',
          'awaiting_confirmation',
          'all_passed',
        }.contains(reason)) {
      return null;
    }
    return BotGroupPauseState._(
      id,
      reason as String,
      reason != 'all_passed' && value['canContinue'] == true,
      root is int && root > 0 ? root : null,
      Map.unmodifiable(value),
    );
  }
}

class BotGroupStatsModel {
  const BotGroupStatsModel({
    this.messageCount = 0,
    this.latestSeq = 0,
    this.lastMessagePreview,
    this.lastMessageSenderName,
    this.lastMessageAt,
    this.activeWorkerCount = 0,
    this.activeWorkerSummary,
    this.pendingApprovalCount = 0,
    this.pendingInputCount = 0,
    this.pendingAsk = false,
    this.pauseState,
    this.pendingAskCount = 0,
    this.pendingAskQuestion,
    this.pendingAsks = const [],
    this.hasPendingAsksField = false,
  });

  final int messageCount;
  final int latestSeq;
  final String? lastMessagePreview;
  final String? lastMessageSenderName;
  final String? lastMessageAt;
  final int activeWorkerCount;
  final String? activeWorkerSummary;
  final int pendingApprovalCount;
  final int pendingInputCount;
  final bool pendingAsk;
  final BotGroupPauseState? pauseState;
  final int pendingAskCount;
  final String? pendingAskQuestion;
  final List<BotGroupPendingAskItem> pendingAsks;
  final bool hasPendingAsksField;

  Map<String, dynamic> toJson() => {
    'messageCount': messageCount,
    'latestSeq': latestSeq,
    if (lastMessagePreview != null) 'lastMessagePreview': lastMessagePreview,
    if (lastMessageSenderName != null)
      'lastMessageSenderName': lastMessageSenderName,
    if (lastMessageAt != null) 'lastMessageAt': lastMessageAt,
    'activeWorkerCount': activeWorkerCount,
    if (activeWorkerSummary != null) 'activeWorkerSummary': activeWorkerSummary,
    if (pendingApprovalCount > 0) 'pendingApprovalCount': pendingApprovalCount,
    if (pendingInputCount > 0) 'pendingInputCount': pendingInputCount,
    if (pendingAsk) 'pendingAsk': pendingAsk,
    'pauseState': ?pauseState?.toJson(),
    if (pendingAskCount > 0) 'pendingAskCount': pendingAskCount,
    if (pendingAskQuestion != null) 'pendingAskQuestion': pendingAskQuestion,
    if (hasPendingAsksField || pendingAsks.isNotEmpty)
      'pendingAsks': pendingAsks.map((e) => e.toJson()).toList(growable: false),
  };

  factory BotGroupStatsModel.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const BotGroupStatsModel();
    final hasPendingAsksField = json['pendingAsks'] is List;
    final parsedPendingAsks = hasPendingAsksField
        ? (json['pendingAsks'] as List)
              .whereType<Map>()
              .map(
                (e) =>
                    BotGroupPendingAskItem.fromJson(e.cast<String, dynamic>()),
              )
              .where((item) => item.seq > 0)
              .toList(growable: false)
        : const <BotGroupPendingAskItem>[];
    final rawAskCount =
        (json['pendingAskCount'] as num?)?.toInt() ??
        (json['pendingAskUserCount'] as num?)?.toInt() ??
        (hasPendingAsksField
            ? parsedPendingAsks.length
            : (json['pendingAsk'] == true ? 1 : 0));
    final fallbackQuestion = parsedPendingAsks.isNotEmpty
        ? parsedPendingAsks.last.question
        : null;
    return BotGroupStatsModel(
      messageCount: (json['messageCount'] as num?)?.toInt() ?? 0,
      latestSeq: (json['latestSeq'] as num?)?.toInt() ?? 0,
      lastMessagePreview: json['lastMessagePreview']?.toString(),
      lastMessageSenderName: json['lastMessageSenderName']?.toString(),
      lastMessageAt: json['lastMessageAt']?.toString(),
      activeWorkerCount: (json['activeWorkerCount'] as num?)?.toInt() ?? 0,
      activeWorkerSummary: json['activeWorkerSummary']?.toString(),
      pendingApprovalCount:
          (json['pendingApprovalCount'] as num?)?.toInt() ?? 0,
      pendingInputCount: (json['pendingInputCount'] as num?)?.toInt() ?? 0,
      pendingAsk:
          json['pendingAsk'] == true ||
          rawAskCount > 0 ||
          parsedPendingAsks.isNotEmpty,
      pauseState: BotGroupPauseState.parse(json['pauseState']),
      pendingAskCount: rawAskCount,
      pendingAskQuestion:
          json['pendingAskQuestion']?.toString() ?? fallbackQuestion,
      pendingAsks: parsedPendingAsks,
      hasPendingAsksField: hasPendingAsksField,
    );
  }

  BotGroupStatsModel copyWith({
    bool? pendingAsk,
    BotGroupPauseState? pauseState,
    bool clearPause = false,
    int? pendingAskCount,
    String? pendingAskQuestion,
    bool clearPendingAskQuestion = false,
    List<BotGroupPendingAskItem>? pendingAsks,
    bool? hasPendingAsksField,
  }) {
    return BotGroupStatsModel(
      messageCount: messageCount,
      latestSeq: latestSeq,
      lastMessagePreview: lastMessagePreview,
      lastMessageSenderName: lastMessageSenderName,
      lastMessageAt: lastMessageAt,
      activeWorkerCount: activeWorkerCount,
      activeWorkerSummary: activeWorkerSummary,
      pendingApprovalCount: pendingApprovalCount,
      pendingInputCount: pendingInputCount,
      pendingAsk: pendingAsk ?? this.pendingAsk,
      pauseState: clearPause ? null : pauseState ?? this.pauseState,
      pendingAskCount: pendingAskCount ?? this.pendingAskCount,
      pendingAskQuestion: clearPendingAskQuestion
          ? null
          : (pendingAskQuestion ?? this.pendingAskQuestion),
      pendingAsks: pendingAsks ?? this.pendingAsks,
      hasPendingAsksField: hasPendingAsksField ?? this.hasPendingAsksField,
    );
  }
}
