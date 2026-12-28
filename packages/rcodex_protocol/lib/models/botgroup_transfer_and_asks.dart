import 'botgroup_review.dart';

/// 跨群一键转单结果（对齐 `POST /botgroups/:sourceGroupId/transfer`）。
class BotGroupTransferResult {
  const BotGroupTransferResult({
    this.ok = true,
    this.dispatchId = '',
    required this.targetGroupId,
    this.targetGroupName = '',
    this.targetMessageSeq = 0,
    this.routedBotIds = const [],
    this.autoCallback = false,
    this.idempotent = false,
  });

  final bool ok;
  final String dispatchId;
  final String targetGroupId;
  final String targetGroupName;
  final int targetMessageSeq;
  final List<String> routedBotIds;
  final bool autoCallback;
  final bool idempotent;

  factory BotGroupTransferResult.fromJson(Map<String, dynamic> json) {
    final rawRouted = json['routedBotIds'];
    return BotGroupTransferResult(
      ok: json['ok'] != false,
      dispatchId: json['dispatchId']?.toString().trim() ?? '',
      targetGroupId: json['targetGroupId']?.toString().trim() ?? '',
      targetGroupName: json['targetGroupName']?.toString().trim() ?? '',
      targetMessageSeq: (json['targetMessageSeq'] as num?)?.toInt() ?? 0,
      routedBotIds: rawRouted is List
          ? rawRouted
                .map((e) => e?.toString().trim() ?? '')
                .where((e) => e.isNotEmpty)
                .toList(growable: false)
          : const [],
      autoCallback: json['autoCallback'] == true,
      idempotent: json['idempotent'] == true,
    );
  }
}

/// 跨群待拍板集中列表单项（对齐 `GET /botgroups/pending-asks`）。
class BotGroupCrossGroupPendingAskItem {
  const BotGroupCrossGroupPendingAskItem({
    required this.groupId,
    required this.groupName,
    required this.askId,
    required this.seq,
    required this.botId,
    required this.senderName,
    required this.question,
    this.review,
    this.options = const [],
    required this.createdAt,
    this.waitingMs = 0,
  });

  final String groupId;
  final String groupName;
  final String askId;
  final int seq;
  final String botId;
  final String senderName;
  final String question;
  final BotGroupReview? review;
  final List<String> options;
  final String createdAt;
  final int waitingMs;

  factory BotGroupCrossGroupPendingAskItem.fromJson(Map<String, dynamic> json) {
    final rawOptions = json['options'];
    return BotGroupCrossGroupPendingAskItem(
      groupId: json['groupId']?.toString().trim() ?? '',
      groupName: json['groupName']?.toString().trim() ?? '',
      askId: json['askId']?.toString().trim() ?? '',
      seq: (json['seq'] as num?)?.toInt() ?? 0,
      botId: json['botId']?.toString().trim() ?? '',
      senderName: json['senderName']?.toString().trim() ?? '',
      question: json['question']?.toString() ?? '',
      review: BotGroupReview.parse(json['review']),
      options: rawOptions is List
          ? rawOptions
                .map((e) => e?.toString() ?? '')
                .where((e) => e.trim().isNotEmpty)
                .toList(growable: false)
          : const [],
      createdAt: json['createdAt']?.toString() ?? '',
      waitingMs: (json['waitingMs'] as num?)?.toInt() ?? 0,
    );
  }
}

/// 跨群待拍板集中入口响应（对齐 `GET /botgroups/pending-asks`）。
class BotGroupCrossGroupPendingAsksResponse {
  const BotGroupCrossGroupPendingAsksResponse({
    this.ok = true,
    this.totalCount = 0,
    this.groupCount = 0,
    this.fetchedAt = '',
    this.items = const [],
  });

  final bool ok;
  final int totalCount;
  final int groupCount;
  final String fetchedAt;
  final List<BotGroupCrossGroupPendingAskItem> items;

  factory BotGroupCrossGroupPendingAsksResponse.fromJson(
    Map<String, dynamic> json,
  ) {
    final rawItems = json['items'];
    final items = rawItems is List
        ? rawItems
              .whereType<Map>()
              .map(
                (e) => BotGroupCrossGroupPendingAskItem.fromJson(
                  e.cast<String, dynamic>(),
                ),
              )
              .where((item) => item.groupId.isNotEmpty && item.seq > 0)
              .toList(growable: false)
        : const <BotGroupCrossGroupPendingAskItem>[];
    final distinctGroups = items.map((e) => e.groupId).toSet().length;
    return BotGroupCrossGroupPendingAsksResponse(
      ok: json['ok'] != false,
      totalCount: (json['totalCount'] as num?)?.toInt() ?? items.length,
      groupCount: (json['groupCount'] as num?)?.toInt() ?? distinctGroups,
      fetchedAt: json['fetchedAt']?.toString() ?? '',
      items: items,
    );
  }
}
