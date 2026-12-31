/// 记忆卫生体检与本地→OpenViking 同步协议模型（对齐 `/memory/v2/hygiene/checkup`、`batch-pinned-action`、`local-to-ov/*`）。
library;

class MemoryHygieneSummaryModel {
  const MemoryHygieneSummaryModel({
    this.totalCandidates = 0,
    this.staleCount = 0,
    this.conflictCount = 0,
    this.pinnedCount = 0,
    this.estimatedSavedChars = 0,
  });

  final int totalCandidates;
  final int staleCount;
  final int conflictCount;
  final int pinnedCount;
  final int estimatedSavedChars;

  int get estimatedSavedTokens => (estimatedSavedChars / 4).ceil();

  factory MemoryHygieneSummaryModel.fromJson(Map<String, dynamic> json) =>
      MemoryHygieneSummaryModel(
        totalCandidates: _intVal(json['totalCandidates']),
        staleCount: _intVal(json['staleCount']),
        conflictCount: _intVal(json['conflictCount']),
        pinnedCount: _intVal(json['pinnedCount']),
        estimatedSavedChars: _intVal(json['estimatedSavedChars']),
      );
}

class MemoryHygieneItemModel {
  const MemoryHygieneItemModel({
    required this.id,
    required this.title,
    this.version = 1,
    this.pinned = false,
    this.issueType = '',
    this.suggestedAction = '',
    this.previewCompactAbstract,
    this.snippet = '',
  });

  final String id;
  final String title;
  final int version;
  final bool pinned;
  final String issueType;
  final String suggestedAction;
  final String? previewCompactAbstract;
  final String snippet;

  factory MemoryHygieneItemModel.fromJson(Map<String, dynamic> json) =>
      MemoryHygieneItemModel(
        id: json['id']?.toString().trim() ?? '',
        title: json['title']?.toString().trim().isNotEmpty == true
            ? json['title'].toString().trim()
            : (json['id']?.toString().trim() ?? ''),
        version: _intVal(json['version'], fallback: 1),
        pinned: json['pinned'] == true,
        issueType: json['issueType']?.toString().trim() ?? '',
        suggestedAction: json['suggestedAction']?.toString().trim() ?? '',
        previewCompactAbstract: json['previewCompactAbstract']?.toString().trim(),
        snippet: (json['abstract'] ?? json['snippet'] ?? '').toString().trim(),
      );
}

class MemoryHygieneCheckupModel {
  const MemoryHygieneCheckupModel({
    this.engineMode = 'local_managed',
    this.summary = const MemoryHygieneSummaryModel(),
    this.staleItems = const [],
    this.conflictItems = const [],
    this.pinnedItems = const [],
  });

  final String engineMode;
  final MemoryHygieneSummaryModel summary;
  final List<MemoryHygieneItemModel> staleItems;
  final List<MemoryHygieneItemModel> conflictItems;
  final List<MemoryHygieneItemModel> pinnedItems;

  factory MemoryHygieneCheckupModel.fromJson(Map<String, dynamic> json) {
    List<MemoryHygieneItemModel> parseList(String key) => json[key] is List
        ? (json[key] as List)
              .whereType<Map>()
              .map(
                (e) => MemoryHygieneItemModel.fromJson(
                  Map<String, dynamic>.from(e),
                ),
              )
              .where((item) => item.id.isNotEmpty)
              .toList(growable: false)
        : const [];
    return MemoryHygieneCheckupModel(
      engineMode: json['engineMode']?.toString().trim() ?? 'local_managed',
      summary: json['summary'] is Map
          ? MemoryHygieneSummaryModel.fromJson(
              Map<String, dynamic>.from(json['summary'] as Map),
            )
          : const MemoryHygieneSummaryModel(),
      staleItems: parseList('staleItems'),
      conflictItems: parseList('conflictItems'),
      pinnedItems: parseList('pinnedItems'),
    );
  }
}

class MemorySkippedActionItem {
  const MemorySkippedActionItem({required this.id, required this.code});

  final String id;
  final String code;

  factory MemorySkippedActionItem.fromJson(Map<String, dynamic> json) =>
      MemorySkippedActionItem(
        id: json['id']?.toString().trim() ?? '',
        code: json['code']?.toString().trim() ?? 'skipped',
      );
}

class MemoryBatchPinnedActionResultModel {
  const MemoryBatchPinnedActionResultModel({
    this.succeededIds = const [],
    this.skipped = const [],
  });

  final List<String> succeededIds;
  final List<MemorySkippedActionItem> skipped;

  factory MemoryBatchPinnedActionResultModel.fromJson(
    Map<String, dynamic> json,
  ) => MemoryBatchPinnedActionResultModel(
    succeededIds: json['succeeded'] is List
        ? (json['succeeded'] as List)
              .whereType<Map>()
              .map((e) => e['id']?.toString().trim() ?? '')
              .where((id) => id.isNotEmpty)
              .toList(growable: false)
        : const [],
    skipped: json['skipped'] is List
        ? (json['skipped'] as List)
              .whereType<Map>()
              .map(
                (e) => MemorySkippedActionItem.fromJson(
                  Map<String, dynamic>.from(e),
                ),
              )
              .where((item) => item.id.isNotEmpty)
              .toList(growable: false)
        : const [],
  );
}

/// 严格分流 `succeeded` 与 `skipped`，严禁把跳过项误报成功。
({List<String> succeeded, List<MemorySkippedActionItem> skipped})
partitionPinnedActionResponse(MemoryBatchPinnedActionResultModel result) => (
  succeeded: List.unmodifiable(result.succeededIds),
  skipped: List.unmodifiable(result.skipped),
);

class LocalToOvSyncPreviewModel {
  const LocalToOvSyncPreviewModel({
    this.pendingCount = 0,
    this.totalCount = 0,
    this.skippedCount = 0,
    this.activeJob,
  });

  final int pendingCount;
  final int totalCount;
  final int skippedCount;
  final LocalToOvSyncJobModel? activeJob;

  factory LocalToOvSyncPreviewModel.fromJson(Map<String, dynamic> json) =>
      LocalToOvSyncPreviewModel(
        pendingCount: _intVal(json['pendingCount'] ?? json['toImportCount']),
        totalCount: _intVal(
          json['eligibleCount'] ?? json['totalCount'] ?? json['localCount'],
        ),
        skippedCount: _intVal(
          json['alreadySyncedCount'] ?? json['skippedCount'],
        ),
        activeJob: json['activeJob'] is Map
            ? LocalToOvSyncJobModel.fromJson(
                Map<String, dynamic>.from(json['activeJob'] as Map),
              )
            : null,
      );
}

class LocalToOvSyncJobModel {
  const LocalToOvSyncJobModel({
    this.status = 'idle',
    this.succeeded = 0,
    this.skipped = 0,
    this.failed = 0,
    this.total = 0,
    this.failedIds = const [],
    this.error,
  });

  final String status;
  final int succeeded;
  final int skipped;
  final int failed;
  final int total;
  final List<String> failedIds;
  final String? error;

  bool get isRunning => status == 'running' || status == 'pending';

  factory LocalToOvSyncJobModel.fromJson(Map<String, dynamic> json) {
    final job = json['job'] is Map
        ? Map<String, dynamic>.from(json['job'] as Map)
        : json;
    final rawFailedItems = job['failedItems'];
    final rawFailedIds = job['failedIds'];
    final parsedFailed = rawFailedItems is List
        ? rawFailedItems
              .map(
                (e) => e is Map
                    ? (e['uri'] ?? e['id'] ?? e['title'] ?? '')
                          .toString()
                          .trim()
                    : e.toString().trim(),
              )
              .where((e) => e.isNotEmpty)
              .toList(growable: false)
        : (rawFailedIds is List
              ? rawFailedIds
                    .map((e) => e.toString().trim())
                    .where((e) => e.isNotEmpty)
                    .toList(growable: false)
              : const <String>[]);
    return LocalToOvSyncJobModel(
      status: job['status']?.toString().trim() ?? 'idle',
      succeeded: _intVal(job['synced'] ?? job['succeeded'] ?? job['imported']),
      skipped: _intVal(job['skipped']),
      failed: _intVal(job['failed']),
      total: _intVal(job['total']),
      failedIds: parsedFailed,
      error: job['error']?.toString().trim(),
    );
  }
}

int _intVal(Object? raw, {int fallback = 0}) {
  if (raw is int) return raw;
  if (raw is num) return raw.round();
  return int.tryParse(raw?.toString() ?? '') ?? fallback;
}
