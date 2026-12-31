/// 协作群右侧需求导轨锚点模型（对齐 `GET /botgroups/:groupId/demand-anchors`）。
class BotGroupDemandAnchorItemModel {
  const BotGroupDemandAnchorItemModel({
    required this.seq,
    required this.createdAt,
    required this.senderName,
    required this.preview,
    this.attachmentCount = 0,
    this.hasImage = false,
    this.isDecision = false,
  });

  final int seq;
  final String createdAt;
  final String senderName;
  final String preview;
  final int attachmentCount;
  final bool hasImage;
  final bool isDecision;

  factory BotGroupDemandAnchorItemModel.fromJson(Map<String, dynamic> json) {
    return BotGroupDemandAnchorItemModel(
      seq: (json['seq'] as num?)?.toInt() ?? 0,
      createdAt: json['createdAt']?.toString() ?? '',
      senderName: json['senderName']?.toString().trim() ?? '',
      preview: json['preview']?.toString().trim() ?? '',
      attachmentCount: (json['attachmentCount'] as num?)?.toInt() ?? 0,
      hasImage: json['hasImage'] == true,
      isDecision: json['isDecision'] == true,
    );
  }
}

class BotGroupDemandAnchorsPageModel {
  const BotGroupDemandAnchorsPageModel({
    required this.groupId,
    this.items = const [],
    this.latestSeq = 0,
    this.hasMore = false,
    this.nextBeforeSeq,
    this.scanTruncated = false,
  });

  final String groupId;
  final List<BotGroupDemandAnchorItemModel> items;
  final int latestSeq;
  final bool hasMore;
  final int? nextBeforeSeq;
  final bool scanTruncated;

  factory BotGroupDemandAnchorsPageModel.fromJson(Map<String, dynamic> json) {
    final rawItems = json['items'];
    final items = rawItems is List
        ? rawItems
              .whereType<Map>()
              .map(
                (e) => BotGroupDemandAnchorItemModel.fromJson(
                  e.cast<String, dynamic>(),
                ),
              )
              .where((item) => item.seq > 0 && item.preview.isNotEmpty)
              .toList(growable: false)
        : const <BotGroupDemandAnchorItemModel>[];
    return BotGroupDemandAnchorsPageModel(
      groupId: json['groupId']?.toString().trim() ?? '',
      items: items,
      latestSeq: (json['latestSeq'] as num?)?.toInt() ?? 0,
      hasMore: json['hasMore'] == true,
      nextBeforeSeq: (json['nextBeforeSeq'] as num?)?.toInt(),
      scanTruncated: json['scanTruncated'] == true,
    );
  }
}

/// 按 `seq` 升序去重归并需求锚点（用于历史分页前插与实时新消息增量追加）。
List<BotGroupDemandAnchorItemModel> mergeDemandAnchors(
  List<BotGroupDemandAnchorItemModel> existing,
  List<BotGroupDemandAnchorItemModel> incoming,
) {
  final bySeq = <int, BotGroupDemandAnchorItemModel>{
    for (final item in existing)
      if (item.seq > 0) item.seq: item,
    for (final item in incoming)
      if (item.seq > 0) item.seq: item,
  };
  final merged = bySeq.values.toList()
    ..sort((a, b) => a.seq.compareTo(b.seq));
  return List<BotGroupDemandAnchorItemModel>.unmodifiable(merged);
}
