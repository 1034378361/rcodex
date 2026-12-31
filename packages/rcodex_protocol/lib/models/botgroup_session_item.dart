/// 协作群成员会话审计摘要模型（对齐 `GET /botgroups/:groupId/sessions`）。
class BotGroupSessionItemModel {
  const BotGroupSessionItemModel({
    required this.sessionId,
    required this.botId,
    this.botName = '',
    this.status = 'idle',
    this.rebuildReason,
    this.capsuleChars = 0,
    this.cacheHitRate,
    this.turnCount = 0,
    this.updatedAt,
  });

  final String sessionId;
  final String botId;
  final String botName;
  final String status;
  final String? rebuildReason;
  final int capsuleChars;
  final double? cacheHitRate;
  final int turnCount;
  final String? updatedAt;

  factory BotGroupSessionItemModel.fromJson(Map<String, dynamic> json) {
    final rawRate = json['cacheHitRate'] ?? json['inputCacheHitRate'];
    double? parsedRate;
    if (rawRate is num) {
      final v = rawRate.toDouble();
      parsedRate = v > 1.0 ? (v / 100.0).clamp(0.0, 1.0) : v.clamp(0.0, 1.0);
    }
    final rawReason = json['rebuildReason']?.toString().trim();
    return BotGroupSessionItemModel(
      sessionId: (json['sessionId'] ?? json['id'])?.toString().trim() ?? '',
      botId: json['botId']?.toString().trim() ?? '',
      botName: (json['botName'] ?? json['displayName'])?.toString().trim() ?? '',
      status: json['status']?.toString().trim() ?? 'idle',
      rebuildReason: (rawReason != null && rawReason.isNotEmpty)
          ? rawReason
          : null,
      capsuleChars: (json['capsuleChars'] as num?)?.toInt() ?? 0,
      cacheHitRate: parsedRate,
      turnCount: (json['turnCount'] as num?)?.toInt() ?? 0,
      updatedAt: json['updatedAt']?.toString(),
    );
  }
}
