/// 全局「待我处理」待决策聚合数据模型（1:1 对齐 Gateway `/needs-input` 与 WS `needs-input-updated`）。
library;

final class NeedsInputCountsModel {
  const NeedsInputCountsModel({
    this.session = 0,
    this.taskbot = 0,
    this.botgroup = 0,
  });

  final int session;
  final int taskbot;
  final int botgroup;

  int get total => session + taskbot + botgroup;

  factory NeedsInputCountsModel.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const NeedsInputCountsModel();
    return NeedsInputCountsModel(
      session: _readInt(json['session']),
      taskbot: _readInt(json['taskbot']),
      botgroup: _readInt(json['botgroup']),
    );
  }

  Map<String, dynamic> toJson() => {
    'session': session,
    'taskbot': taskbot,
    'botgroup': botgroup,
  };

  @override
  bool operator ==(Object other) =>
      other is NeedsInputCountsModel &&
      other.session == session &&
      other.taskbot == taskbot &&
      other.botgroup == botgroup;

  @override
  int get hashCode => Object.hash(session, taskbot, botgroup);
}

final class NeedsInputReviewOptionModel {
  const NeedsInputReviewOptionModel({
    required this.optionIndex,
    required this.optionId,
    this.nextTargetName = '',
    this.nextTaskPreview = '',
  });

  final int optionIndex;
  final String optionId;
  final String nextTargetName;
  final String nextTaskPreview;

  factory NeedsInputReviewOptionModel.fromJson(Map<String, dynamic> json) =>
      NeedsInputReviewOptionModel(
        optionIndex: _readInt(json['optionIndex'], fallback: -1),
        optionId: _readString(json['optionId']),
        nextTargetName: _readString(json['nextTargetName']),
        nextTaskPreview: _readString(json['nextTaskPreview']),
      );

  Map<String, dynamic> toJson() => {
    'optionIndex': optionIndex,
    'optionId': optionId,
    if (nextTargetName.isNotEmpty) 'nextTargetName': nextTargetName,
    if (nextTaskPreview.isNotEmpty) 'nextTaskPreview': nextTaskPreview,
  };
}

final class NeedsInputReviewModel {
  const NeedsInputReviewModel({
    required this.revision,
    this.directEnabled = false,
    this.optionId = '',
    this.options = const [],
  });

  final int revision;
  final bool directEnabled;
  final String optionId;
  final List<NeedsInputReviewOptionModel> options;

  NeedsInputReviewOptionModel? optionForIndex(int index) {
    for (final opt in options) {
      if (opt.optionIndex == index) return opt;
    }
    return null;
  }

  factory NeedsInputReviewModel.fromJson(Map<String, dynamic> json) {
    final rawOptions = json['options'];
    return NeedsInputReviewModel(
      revision: _readInt(json['revision']),
      directEnabled: json['directEnabled'] == true,
      optionId: _readString(json['optionId']),
      options: rawOptions is List
          ? rawOptions
                .whereType<Map>()
                .map(
                  (e) => NeedsInputReviewOptionModel.fromJson(
                    e.cast<String, dynamic>(),
                  ),
                )
                .toList(growable: false)
          : const [],
    );
  }

  Map<String, dynamic> toJson() => {
    'revision': revision,
    'directEnabled': directEnabled,
    if (optionId.isNotEmpty) 'optionId': optionId,
    'options': [for (final opt in options) opt.toJson()],
  };
}

final class NeedsInputTargetModel {
  const NeedsInputTargetModel({
    this.sessionId,
    this.approvalId,
    this.requestId,
    this.botId,
    this.threadId,
    this.groupId,
    this.messageId,
    this.seq,
  });

  final String? sessionId;
  final String? approvalId;
  final String? requestId;
  final String? botId;
  final String? threadId;
  final String? groupId;
  final String? messageId;
  final int? seq;

  factory NeedsInputTargetModel.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const NeedsInputTargetModel();
    return NeedsInputTargetModel(
      sessionId: _optString(json['sessionId']),
      approvalId: _optString(json['approvalId']),
      requestId: _optString(json['requestId']),
      botId: _optString(json['botId']),
      threadId: _optString(json['threadId']),
      groupId: _optString(json['groupId']),
      messageId: _optString(json['messageId']),
      seq: _optInt(json['seq']),
    );
  }

  Map<String, dynamic> toJson() => {
    if (sessionId != null) 'sessionId': sessionId,
    if (approvalId != null) 'approvalId': approvalId,
    if (requestId != null) 'requestId': requestId,
    if (botId != null) 'botId': botId,
    if (threadId != null) 'threadId': threadId,
    if (groupId != null) 'groupId': groupId,
    if (messageId != null) 'messageId': messageId,
    if (seq != null) 'seq': seq,
  };
}

final class NeedsInputInlinePayloadModel {
  const NeedsInputInlinePayloadModel({
    this.questionId,
    this.options = const [],
    this.allowAlways = false,
    this.review,
  });

  final String? questionId;
  final List<String> options;
  final bool allowAlways;
  final NeedsInputReviewModel? review;

  factory NeedsInputInlinePayloadModel.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const NeedsInputInlinePayloadModel();
    final rawOptions = json['options'];
    final rawReview = json['review'];
    return NeedsInputInlinePayloadModel(
      questionId: _optString(json['questionId']),
      options: rawOptions is List
          ? rawOptions
                .map((e) => e?.toString() ?? '')
                .where((s) => s.isNotEmpty)
                .toList(growable: false)
          : const [],
      allowAlways: json['allowAlways'] == true,
      review: rawReview is Map
          ? NeedsInputReviewModel.fromJson(rawReview.cast<String, dynamic>())
          : null,
    );
  }

  Map<String, dynamic> toJson() => {
    if (questionId != null) 'questionId': questionId,
    if (options.isNotEmpty) 'options': options,
    if (allowAlways) 'allowAlways': true,
    if (review != null) 'review': review!.toJson(),
  };
}

final class NeedsInputItemModel {
  const NeedsInputItemModel({
    required this.id,
    required this.domain,
    required this.kind,
    required this.actionMode,
    required this.title,
    this.sourceTitle = '',
    this.summary = '',
    this.riskLevel,
    this.createdAt,
    this.expiresAt,
    this.target = const NeedsInputTargetModel(),
    this.inlinePayload = const NeedsInputInlinePayloadModel(),
    this.raw = const {},
  });

  final String id;
  final String domain;
  final String kind;
  final String actionMode;
  final String title;
  final String sourceTitle;
  final String summary;
  final String? riskLevel;
  final String? createdAt;
  final String? expiresAt;
  final NeedsInputTargetModel target;
  final NeedsInputInlinePayloadModel inlinePayload;
  final Map<String, dynamic> raw;

  factory NeedsInputItemModel.fromJson(Map<String, dynamic> json) {
    final rawTarget = json['target'];
    final rawPayload = json['inlinePayload'];
    return NeedsInputItemModel(
      id: _readString(json['id']),
      domain: _readString(json['domain']),
      kind: _readString(json['kind']),
      actionMode: _readString(json['actionMode']),
      title: _readString(json['title']),
      sourceTitle: _readString(json['sourceTitle']),
      summary: _readString(json['summary']),
      riskLevel: _optString(json['riskLevel']),
      createdAt: _optString(json['createdAt']),
      expiresAt: _optString(json['expiresAt']),
      target: rawTarget is Map
          ? NeedsInputTargetModel.fromJson(rawTarget.cast<String, dynamic>())
          : const NeedsInputTargetModel(),
      inlinePayload: rawPayload is Map
          ? NeedsInputInlinePayloadModel.fromJson(
              rawPayload.cast<String, dynamic>(),
            )
          : const NeedsInputInlinePayloadModel(),
      raw: Map<String, dynamic>.from(json),
    );
  }

  Map<String, dynamic> toPayloadMap() => raw.isNotEmpty
      ? raw
      : {
          'id': id,
          'domain': domain,
          'kind': kind,
          'actionMode': actionMode,
          'title': title,
          if (sourceTitle.isNotEmpty) 'sourceTitle': sourceTitle,
          if (summary.isNotEmpty) 'summary': summary,
          if (riskLevel != null) 'riskLevel': riskLevel,
          if (createdAt != null) 'createdAt': createdAt,
          if (expiresAt != null) 'expiresAt': expiresAt,
          'target': target.toJson(),
          'inlinePayload': inlinePayload.toJson(),
        };
}

final class NeedsInputSummaryModel {
  const NeedsInputSummaryModel({
    this.revision = 0,
    this.totalPendingCount = 0,
    this.runningSummary = 0,
    this.truncated = false,
    this.byDomain = const NeedsInputCountsModel(),
    this.items = const [],
  });

  final int revision;
  final int totalPendingCount;
  final int runningSummary;
  final bool truncated;
  final NeedsInputCountsModel byDomain;
  final List<NeedsInputItemModel> items;

  factory NeedsInputSummaryModel.fromJson(Map<String, dynamic> json) {
    final rawItems = json['items'];
    final parsedItems = rawItems is List
        ? rawItems
              .whereType<Map>()
              .map(
                (e) => NeedsInputItemModel.fromJson(e.cast<String, dynamic>()),
              )
              .where((item) => item.id.isNotEmpty)
              .toList(growable: false)
        : const <NeedsInputItemModel>[];

    final rawCounts = json['byDomain'] is Map
        ? (json['byDomain'] as Map).cast<String, dynamic>()
        : (json['counts'] is Map
              ? (json['counts'] as Map).cast<String, dynamic>()
              : null);
    final byDomain = rawCounts != null
        ? NeedsInputCountsModel.fromJson(rawCounts)
        : NeedsInputCountsModel(
            session: parsedItems.where((i) => i.domain == 'session').length,
            taskbot: parsedItems.where((i) => i.domain == 'taskbot').length,
            botgroup: parsedItems.where((i) => i.domain == 'botgroup').length,
          );

    final totalRaw =
        _optInt(json['totalPendingCount']) ?? _optInt(json['total']);
    final runningRaw = _optInt(json['runningSummary']) ??
        _optInt(json['runningCount']) ??
        (json['running'] is Map
            ? _optInt((json['running'] as Map)['total'])
            : _optInt(json['running'])) ??
        0;

    return NeedsInputSummaryModel(
      revision: _readInt(json['revision']),
      totalPendingCount: totalRaw ?? parsedItems.length,
      runningSummary: runningRaw,
      truncated: json['truncated'] == true || parsedItems.length >= 100,
      byDomain: byDomain,
      items: parsedItems,
    );
  }
}

int _readInt(Object? value, {int fallback = 0}) {
  if (value is int) return value;
  if (value is num && value.isFinite) return value.toInt();
  if (value is String) return int.tryParse(value.trim()) ?? fallback;
  return fallback;
}

int? _optInt(Object? value) {
  if (value is int) return value;
  if (value is num && value.isFinite) return value.toInt();
  if (value is String) return int.tryParse(value.trim());
  return null;
}

String _readString(Object? value) => value?.toString().trim() ?? '';

String? _optString(Object? value) {
  final s = value?.toString().trim() ?? '';
  return s.isEmpty ? null : s;
}
