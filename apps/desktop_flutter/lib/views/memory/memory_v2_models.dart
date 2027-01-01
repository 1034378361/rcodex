/// 记忆共治中心 V2 全层级强类型模型与完整 Console API 客户端。
/// 1:1 对齐 apps/console/src/lib/memory-api.ts 全部 26 个 `/memory/v2/*` 接口。
library;

import 'dart:convert';

import 'package:rcodex_protocol/services/gateway_endpoint.dart';

import '../../gateway/desktop_data.dart';

/// 带 HTTP 状态码的记忆治理异常，便于上层精准识别 `409` 乐观锁冲突。
final class MemoryV2Exception implements Exception {
  const MemoryV2Exception(
    this.message, {
    this.statusCode = 0,
    this.code = '',
  });

  final String message;
  final int statusCode;
  final String code;

  bool get isConflict => statusCode == 409;

  @override
  String toString() => message;
}

final class MemoryUsageTotalsModel {
  const MemoryUsageTotalsModel({
    this.findCalls = 0,
    this.findCacheHits = 0,
    this.findSkippedLowSignal = 0,
    this.findAvgLatencyMs = 0,
    this.savedRequestsTotal = 0,
    this.writeCalls = 0,
    this.distillCalls = 0,
    this.distillItems = 0,
    this.repoMapSkippedRemote = 0,
  });

  factory MemoryUsageTotalsModel.fromJson(Map<String, dynamic> json) =>
      MemoryUsageTotalsModel(
        findCalls: _int(json['findCalls']),
        findCacheHits: _int(json['findCacheHits']),
        findSkippedLowSignal: _int(json['findSkippedLowSignal']),
        findAvgLatencyMs: _int(json['findAvgLatencyMs']),
        savedRequestsTotal: _int(json['savedRequestsTotal']),
        writeCalls: _int(json['writeCalls']),
        distillCalls: _int(json['distillCalls']),
        distillItems: _int(json['distillItems']),
        repoMapSkippedRemote: _int(json['repoMapSkippedRemote']),
      );

  final int findCalls;
  final int findCacheHits;
  final int findSkippedLowSignal;
  final int findAvgLatencyMs;
  final int savedRequestsTotal;
  final int writeCalls;
  final int distillCalls;
  final int distillItems;
  final int repoMapSkippedRemote;
}

final class MemoryProjectFacet {
  const MemoryProjectFacet({
    required this.id,
    required this.name,
    this.canonicalRepoRoot = '',
    this.activeCount = 0,
    this.staleCount = 0,
  });

  final String id;
  final String name;
  final String canonicalRepoRoot;
  final int activeCount;
  final int staleCount;
}

final class MemoryGroupFacet {
  const MemoryGroupFacet({
    required this.id,
    required this.name,
    this.activeCount = 0,
  });

  final String id;
  final String name;
  final int activeCount;
}

final class MemoryBotFacet {
  const MemoryBotFacet({
    required this.id,
    required this.name,
    this.projectCount = 0,
    this.globalCount = 0,
  });

  final String id;
  final String name;
  final int projectCount;
  final int globalCount;

  int get totalCount => projectCount + globalCount;
}

final class MemoryGovernanceStatusModel {
  const MemoryGovernanceStatusModel({
    this.mode = 'fallback',
    this.healthState = 'unknown',
    this.healthMessage = '',
    this.engineVersion = '',
    this.circuitState = 'closed',
    this.circuitCooldownRemainingMs = 0,
    this.studioUrl,
    this.legacyMigrationAvailable = false,
    this.totalEntries = 0,
    this.pinnedEntries = 0,
    this.pendingProposals = 0,
    this.staleEntries = 0,
    this.openConflicts = 0,
    this.forgottenEntries = 0,
    this.totalHits = 0,
    this.totalReads = 0,
    this.adoptionRate,
    this.todayDayKey = '',
    this.todayUsage,
    this.lifetimeUsage,
    this.trackedDays = 0,
    this.projects = const [],
    this.groups = const [],
    this.bots = const [],
    this.projectFacets = const [],
    this.groupFacets = const [],
    this.botFacets = const [],
  });

  factory MemoryGovernanceStatusModel.fromJson(Map<String, dynamic> json) {
    final rawHealth = json['health'];
    final healthMap = rawHealth is Map
        ? rawHealth.cast<String, dynamic>()
        : const <String, dynamic>{};
    final mode = '${json['mode'] ?? 'fallback'}';
    final healthState = rawHealth is String && rawHealth.isNotEmpty
        ? rawHealth
        : '${healthMap['state'] ?? json['state'] ?? mode}';
    final healthMessage =
        '${healthMap['message'] ?? json['degradedReason'] ?? json['message'] ?? ''}';
    final counts = (json['counts'] as Map?)?.cast<String, dynamic>() ?? {};
    final usageStats =
        (json['usageStats'] as Map?)?.cast<String, dynamic>() ?? {};
    final usage = (json['usage'] as Map?)?.cast<String, dynamic>() ?? {};
    final today = usageStats.isNotEmpty
        ? usageStats
        : (usage['today'] as Map?)?.cast<String, dynamic>();
    final lifetime =
        (usageStats['lifetime'] as Map?)?.cast<String, dynamic>() ??
        (usage['lifetime'] as Map?)?.cast<String, dynamic>();
    final facets = (json['facets'] as Map?)?.cast<String, dynamic>() ?? {};

    final projects = (facets['projects'] is List
            ? facets['projects'] as List
            : const [])
        .whereType<Map>()
        .map((m) {
          final item = m.cast<String, dynamic>();
          final id = '${item['projectId'] ?? item['id'] ?? ''}';
          return MemoryProjectFacet(
            id: id,
            name: '${item['name'] ?? item['label'] ?? id}',
            canonicalRepoRoot: '${item['canonicalRepoRoot'] ?? ''}',
            activeCount: _int(item['activeCount']),
            staleCount: _int(item['staleCount']),
          );
        })
        .where((e) => e.id.isNotEmpty)
        .toList(growable: false);

    final groups = (facets['groups'] is List
            ? facets['groups'] as List
            : const [])
        .whereType<Map>()
        .map((m) {
          final item = m.cast<String, dynamic>();
          final id = '${item['groupId'] ?? item['id'] ?? ''}';
          return MemoryGroupFacet(
            id: id,
            name: '${item['name'] ?? item['label'] ?? id}',
            activeCount: _int(item['activeCount']),
          );
        })
        .where((e) => e.id.isNotEmpty)
        .toList(growable: false);

    final bots = (facets['bots'] is List ? facets['bots'] as List : const [])
        .whereType<Map>()
        .map((m) {
          final item = m.cast<String, dynamic>();
          final id = '${item['botId'] ?? item['id'] ?? ''}';
          return MemoryBotFacet(
            id: id,
            name: '${item['name'] ?? item['label'] ?? id}',
            projectCount: _int(item['projectCount']),
            globalCount: _int(item['globalCount']),
          );
        })
        .where((e) => e.id.isNotEmpty)
        .toList(growable: false);

    final rawStudio = json['studioUrl'];
    final studioUrl = rawStudio is String && rawStudio.trim().isNotEmpty
        ? rawStudio.trim()
        : null;

    return MemoryGovernanceStatusModel(
      mode: mode,
      healthState: healthState,
      healthMessage: healthMessage,
      engineVersion: '${json['engineVersion'] ?? ''}',
      circuitState: '${json['circuitState'] ?? 'closed'}',
      circuitCooldownRemainingMs: _int(json['circuitCooldownRemainingMs']),
      studioUrl: studioUrl,
      legacyMigrationAvailable: json['legacyMigrationAvailable'] == true,
      totalEntries: _int(counts['active'] ?? counts['total']),
      pinnedEntries: _int(counts['pinned']),
      pendingProposals: _int(
        counts['pendingApprovals'] ?? counts['pendingProposals'],
      ),
      staleEntries: _int(counts['staleEntries'] ?? counts['stale']),
      openConflicts: _int(counts['openConflicts'] ?? counts['conflicts']),
      forgottenEntries: _int(
        counts['trash'] ?? counts['forgottenEntries'] ?? counts['forgotten'],
      ),
      totalHits: _int(counts['totalHits']),
      totalReads: _int(counts['totalReads']),
      adoptionRate: _nullableDouble(counts['adoptionRate']),
      todayDayKey: '${usageStats['dayKey'] ?? usage['dayKey'] ?? ''}',
      todayUsage: today != null ? MemoryUsageTotalsModel.fromJson(today) : null,
      lifetimeUsage: lifetime != null
          ? MemoryUsageTotalsModel.fromJson(lifetime)
          : null,
      trackedDays: _int(lifetime?['trackedDays']),
      projects: projects,
      groups: groups,
      bots: bots,
      projectFacets: [
        for (final p in projects) (id: p.id, name: p.name),
      ],
      groupFacets: [
        for (final g in groups) (id: g.id, name: g.name),
      ],
      botFacets: [
        for (final b in bots) (id: b.id, name: b.name),
      ],
    );
  }

  final String mode;
  final String healthState;
  final String healthMessage;
  final String engineVersion;
  final String circuitState;
  final int circuitCooldownRemainingMs;
  final String? studioUrl;
  final bool legacyMigrationAvailable;
  final int totalEntries;
  final int pinnedEntries;
  final int pendingProposals;
  final int staleEntries;
  final int openConflicts;
  final int forgottenEntries;
  final int totalHits;
  final int totalReads;
  final double? adoptionRate;
  final String todayDayKey;
  final MemoryUsageTotalsModel? todayUsage;
  final MemoryUsageTotalsModel? lifetimeUsage;
  final int trackedDays;
  final List<MemoryProjectFacet> projects;
  final List<MemoryGroupFacet> groups;
  final List<MemoryBotFacet> bots;
  final List<({String id, String name})> projectFacets;
  final List<({String id, String name})> groupFacets;
  final List<({String id, String name})> botFacets;

  bool get isHealthy =>
      healthState == 'healthy' || healthState == 'ok' || healthState == 'openviking';

  bool get isDegraded =>
      healthState == 'degraded' || circuitState == 'open';

  bool get isDisabled => healthState == 'disabled' || mode == 'disabled';
}

final class MemoryV2Entry {
  const MemoryV2Entry({
    required this.id,
    required this.scope,
    required this.tier,
    required this.status,
    required this.title,
    this.version = 1,
    this.summary = '',
    this.uri = '',
    this.projectId,
    this.groupId,
    this.botId,
    this.category = '',
    this.pinned = false,
    this.relatedPaths = const [],
    this.sourceCommit = '',
    this.baselineCommit = '',
    this.currentHeadCommit = '',
    this.staleReason = '',
    this.staleChangedFiles = const [],
    this.moreFilesCount = 0,
    this.sourceRef = '',
    this.sourceBotId = '',
    this.hitCount = 0,
    this.lastHitAt = '',
    this.readCount = 0,
    this.lastReadAt = '',
    this.createdAt = '',
    this.updatedAt = '',
    this.forgottenAt = '',
    this.purgeAt = '',
    this.promotedToUri = '',
  });

  factory MemoryV2Entry.fromJson(Map<String, dynamic> json) => MemoryV2Entry(
    id: '${json['id'] ?? ''}',
    version: _int(json['version'], fallback: 1).clamp(1, 1 << 30),
    scope: '${json['scope'] ?? 'project'}',
    tier: '${json['tier'] ?? 'L2_EXPERIENCE'}',
    status: '${json['status'] ?? 'active'}',
    title: '${json['title'] ?? json['subject'] ?? '未命名记忆'}',
    summary: '${json['abstract'] ?? json['summary'] ?? json['content'] ?? ''}',
    uri: '${json['uri'] ?? ''}',
    projectId: json['projectId'] as String?,
    groupId: json['groupId'] as String?,
    botId: json['botId'] as String?,
    category: '${json['kind'] ?? json['category'] ?? 'experience'}',
    pinned: json['pinned'] == true,
    relatedPaths: _stringList(json['relatedPaths']),
    sourceCommit: '${json['sourceCommit'] ?? ''}',
    baselineCommit: '${json['baselineCommit'] ?? json['sourceCommit'] ?? ''}',
    currentHeadCommit: '${json['currentHeadCommit'] ?? ''}',
    staleReason: '${json['staleReason'] ?? ''}',
    staleChangedFiles: _stringList(json['staleChangedFiles']),
    moreFilesCount: _int(json['moreFilesCount']),
    sourceRef: '${json['sourceRef'] ?? ''}',
    sourceBotId: '${json['sourceBotId'] ?? ''}',
    hitCount: _int(json['hitCount']),
    lastHitAt: '${json['lastHitAt'] ?? ''}',
    readCount: _int(json['readCount']),
    lastReadAt: '${json['lastReadAt'] ?? ''}',
    createdAt: '${json['createdAt'] ?? ''}',
    updatedAt: '${json['updatedAt'] ?? json['createdAt'] ?? ''}',
    forgottenAt: '${json['forgottenAt'] ?? ''}',
    purgeAt: '${json['purgeAt'] ?? ''}',
    promotedToUri: '${json['promotedToUri'] ?? ''}',
  );

  final String id;
  final int version;
  final String scope;
  final String tier;
  final String status;
  final String title;
  final String summary;
  final String uri;
  final String? projectId;
  final String? groupId;
  final String? botId;
  final String category;
  final bool pinned;
  final List<String> relatedPaths;
  final String sourceCommit;
  final String baselineCommit;
  final String currentHeadCommit;
  final String staleReason;
  final List<String> staleChangedFiles;
  final int moreFilesCount;
  final String sourceRef;
  final String sourceBotId;
  final int hitCount;
  final String lastHitAt;
  final int readCount;
  final String lastReadAt;
  final String createdAt;
  final String updatedAt;
  final String forgottenAt;
  final String purgeAt;
  final String promotedToUri;

  String get kind => category;

  MemoryV2Entry copyWith({
    int? version,
    String? title,
    String? summary,
    String? scope,
    String? status,
    String? category,
    bool? pinned,
    List<String>? relatedPaths,
    String? updatedAt,
  }) => MemoryV2Entry(
    id: id,
    version: version ?? this.version,
    scope: scope ?? this.scope,
    tier: tier,
    status: status ?? this.status,
    title: title ?? this.title,
    summary: summary ?? this.summary,
    uri: uri,
    projectId: projectId,
    groupId: groupId,
    botId: botId,
    category: category ?? this.category,
    pinned: pinned ?? this.pinned,
    relatedPaths: relatedPaths ?? this.relatedPaths,
    sourceCommit: sourceCommit,
    baselineCommit: baselineCommit,
    currentHeadCommit: currentHeadCommit,
    staleReason: staleReason,
    staleChangedFiles: staleChangedFiles,
    moreFilesCount: moreFilesCount,
    sourceRef: sourceRef,
    sourceBotId: sourceBotId,
    hitCount: hitCount,
    lastHitAt: lastHitAt,
    readCount: readCount,
    lastReadAt: lastReadAt,
    createdAt: createdAt,
    updatedAt: updatedAt ?? this.updatedAt,
    forgottenAt: forgottenAt,
    purgeAt: purgeAt,
    promotedToUri: promotedToUri,
  );
}

final class MemoryEntryListResult {
  const MemoryEntryListResult({
    required this.items,
    required this.total,
    this.nextCursor,
    this.effectiveSearchMode = 'keyword',
    this.degradedReason = '',
  });

  final List<MemoryV2Entry> items;
  final int total;
  final String? nextCursor;
  final String effectiveSearchMode;
  final String degradedReason;
}

final class MemoryEntryContentResult {
  const MemoryEntryContentResult({
    required this.id,
    required this.level,
    required this.content,
    this.uri = '',
    this.version = 1,
    this.estimatedTokens = 0,
    this.truncated = false,
    this.source = 'openviking',
  });

  factory MemoryEntryContentResult.fromJson(Map<String, dynamic> json) =>
      MemoryEntryContentResult(
        id: '${json['id'] ?? ''}',
        uri: '${json['uri'] ?? ''}',
        version: _int(json['version'], fallback: 1),
        level: '${json['level'] ?? 'overview'}',
        content: '${json['content'] ?? json['text'] ?? ''}',
        estimatedTokens: _int(json['estimatedTokens']),
        truncated: json['truncated'] == true,
        source: '${json['source'] ?? 'openviking'}',
      );

  final String id;
  final String uri;
  final int version;
  final String level;
  final String content;
  final int estimatedTokens;
  final bool truncated;
  final String source;
}

final class MemoryCreateEntryResult {
  const MemoryCreateEntryResult({
    required this.status,
    this.entry,
    this.conflictId,
    this.redactedSecretCount = 0,
  });

  final String status;
  final MemoryV2Entry? entry;
  final String? conflictId;
  final int redactedSecretCount;
}

final class MemoryProposalItem {
  const MemoryProposalItem({
    required this.id,
    required this.kind,
    required this.status,
    required this.scope,
    required this.title,
    this.targetType = '',
    this.operation = 'create',
    this.content = '',
    this.beforeText = '',
    this.beforeHash = '',
    this.patchSummary = '',
    this.reason = '',
    this.proposedBy = '',
    this.sourceRef = '',
    this.relatedPaths = const [],
    this.affectedBots = const [],
    this.affectedProjects = const [],
    this.rollbackToken = '',
    this.rollbackExpiresAt = '',
    this.decisionNote = '',
    this.projectId,
    this.groupId,
    this.botId,
    this.sourceEntryId,
    this.createdAt = '',
    this.decidedAt = '',
  });

  factory MemoryProposalItem.fromJson(Map<String, dynamic> json) {
    final diff = json['diff'] is Map
        ? (json['diff'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final evidence = json['evidence'] is Map
        ? (json['evidence'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final scopeCtx = json['scopeContext'] is Map
        ? (json['scopeContext'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final impact = json['impactScope'] is Map
        ? (json['impactScope'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final targetType = '${json['targetType'] ?? ''}';
    final inferredScope = json['scope'] ??
        (targetType == 'bot_global_promotion'
            ? 'bot_global'
            : (targetType == 'bot_soul' || targetType == 'bot_skill'
                  ? 'bot_project'
                  : 'project'));
    return MemoryProposalItem(
      id: '${json['id'] ?? ''}',
      targetType: targetType,
      operation: '${json['operation'] ?? 'create'}',
      kind: '${json['kind'] ?? 'rule'}',
      status: '${json['status'] ?? 'pending_approval'}',
      scope: '$inferredScope',
      title: '${json['title'] ?? json['targetTitle'] ?? '未命名提案'}',
      content:
          '${json['content'] ?? json['proposedContent'] ?? diff['afterText'] ?? ''}',
      beforeText: '${diff['beforeText'] ?? ''}',
      beforeHash: '${diff['beforeHash'] ?? ''}',
      patchSummary: '${diff['patchSummary'] ?? ''}',
      reason: '${json['reason'] ?? json['rationale'] ?? ''}',
      proposedBy:
          '${json['proposedBy'] ?? json['authorName'] ?? evidence['sourceBotId'] ?? ''}',
      sourceRef: '${evidence['sourceRef'] ?? ''}',
      relatedPaths: _stringList(evidence['relatedPaths']),
      affectedBots: _stringList(impact['affectedBots']),
      affectedProjects: _stringList(impact['affectedProjects']),
      rollbackToken: '${json['rollbackToken'] ?? ''}',
      rollbackExpiresAt: '${json['rollbackExpiresAt'] ?? ''}',
      decisionNote: '${json['decisionNote'] ?? ''}',
      projectId: (json['projectId'] ?? scopeCtx['projectId']) as String?,
      groupId: (json['groupId'] ?? scopeCtx['groupId']) as String?,
      botId: (json['botId'] ?? scopeCtx['botId']) as String?,
      sourceEntryId: json['sourceEntryId'] as String?,
      createdAt: '${json['createdAt'] ?? ''}',
      decidedAt: '${json['decidedAt'] ?? ''}',
    );
  }

  final String id;
  final String targetType;
  final String operation;
  final String kind;
  final String status;
  final String scope;
  final String title;
  final String content;
  final String beforeText;
  final String beforeHash;
  final String patchSummary;
  final String reason;
  final String proposedBy;
  final String sourceRef;
  final List<String> relatedPaths;
  final List<String> affectedBots;
  final List<String> affectedProjects;
  final String rollbackToken;
  final String rollbackExpiresAt;
  final String decisionNote;
  final String? projectId;
  final String? groupId;
  final String? botId;
  final String? sourceEntryId;
  final String createdAt;
  final String decidedAt;
}

final class MemoryConflictItem {
  const MemoryConflictItem({
    required this.id,
    required this.status,
    required this.reason,
    this.scope = 'project',
    this.overlapPaths = const [],
    this.existingVersion = 1,
    this.entryA,
    this.entryB,
    this.createdAt = '',
    this.resolvedAt = '',
    this.resolution = '',
  });

  factory MemoryConflictItem.fromJson(Map<String, dynamic> json) {
    final existingMap = (json['existingSnapshot'] ?? json['entryA']) is Map
        ? ((json['existingSnapshot'] ?? json['entryA']) as Map)
              .cast<String, dynamic>()
        : null;
    final incomingMap = (json['incomingDraft'] ?? json['entryB']) is Map
        ? ((json['incomingDraft'] ?? json['entryB']) as Map)
              .cast<String, dynamic>()
        : null;
    final scope = '${json['scope'] ?? 'project'}';
    final entryA = existingMap != null
        ? MemoryV2Entry.fromJson({'scope': scope, ...existingMap})
        : null;
    final entryB = incomingMap != null
        ? MemoryV2Entry.fromJson({
            'id': '${incomingMap['id'] ?? 'incoming'}',
            'scope': scope,
            'status': 'draft',
            ...incomingMap,
          })
        : null;
    return MemoryConflictItem(
      id: '${json['id'] ?? ''}',
      status: '${json['status'] ?? 'open'}',
      reason:
          '${json['conflictReason'] ?? json['reason'] ?? json['summary'] ?? '内容存在冲突'}',
      scope: scope,
      overlapPaths: _stringList(json['overlapPaths']),
      existingVersion: entryA?.version ?? 1,
      entryA: entryA,
      entryB: entryB,
      createdAt: '${json['createdAt'] ?? ''}',
      resolvedAt: '${json['resolvedAt'] ?? ''}',
      resolution: '${json['resolution'] ?? ''}',
    );
  }

  final String id;
  final String status;
  final String reason;
  final String scope;
  final List<String> overlapPaths;
  final int existingVersion;
  final MemoryV2Entry? entryA;
  final MemoryV2Entry? entryB;
  final String createdAt;
  final String resolvedAt;
  final String resolution;
}

final class MemoryRepoMapModule {
  const MemoryRepoMapModule({
    required this.slug,
    required this.moduleKey,
    this.fileCount = 0,
    this.uri = '',
    this.sampleFiles = const [],
    this.summary = '',
  });

  final String slug;
  final String moduleKey;
  final int fileCount;
  final String uri;
  final List<String> sampleFiles;
  final String summary;
}

final class MemoryRepoMapModel {
  const MemoryRepoMapModel({
    required this.projectId,
    this.canonicalRepoRoot = '',
    this.lastSyncedCommit = '',
    this.currentHeadCommit = '',
    this.behindHead = false,
    this.headCommit = '',
    this.moduleCount = 0,
    this.syncedAt = '',
    this.syncInProgress = false,
    this.cooldownRemainingMs = 0,
    this.indexMarkdown = '',
    this.moduleItems = const [],
    this.modules = const [],
  });

  factory MemoryRepoMapModel.fromJson(Map<String, dynamic> json) {
    final modulesRaw = json['modules'] is List
        ? json['modules'] as List
        : const [];
    final moduleItems = modulesRaw
        .whereType<Map>()
        .map((m) {
          final map = m.cast<String, dynamic>();
          final key =
              '${map['moduleKey'] ?? map['slug'] ?? map['path'] ?? map['name'] ?? ''}';
          final slug = '${map['slug'] ?? key}';
          return MemoryRepoMapModule(
            slug: slug,
            moduleKey: key,
            fileCount: _int(map['fileCount']),
            uri: '${map['uri'] ?? ''}',
            sampleFiles: _stringList(map['sampleFiles']),
            summary: '${map['summary'] ?? ''}',
          );
        })
        .where((m) => m.moduleKey.isNotEmpty)
        .toList(growable: false);
    final currentHead =
        '${json['currentHeadCommit'] ?? json['headCommit'] ?? ''}';
    final lastSynced = '${json['lastSyncedCommit'] ?? ''}';
    return MemoryRepoMapModel(
      projectId: '${json['projectId'] ?? ''}',
      canonicalRepoRoot: '${json['canonicalRepoRoot'] ?? ''}',
      lastSyncedCommit: lastSynced,
      currentHeadCommit: currentHead,
      behindHead: json['behindHead'] == true,
      headCommit: currentHead.isNotEmpty ? currentHead : lastSynced,
      moduleCount: _int(json['moduleCount'] ?? moduleItems.length),
      syncedAt: '${json['updatedAt'] ?? json['syncedAt'] ?? ''}',
      syncInProgress: json['syncInProgress'] == true,
      cooldownRemainingMs: _int(json['cooldownRemainingMs']),
      indexMarkdown: '${json['indexMarkdown'] ?? ''}',
      moduleItems: moduleItems,
      modules: [
        for (final m in moduleItems)
          (path: m.moduleKey, fileCount: m.fileCount, summary: m.summary),
      ],
    );
  }

  final String projectId;
  final String canonicalRepoRoot;
  final String lastSyncedCommit;
  final String currentHeadCommit;
  final bool behindHead;
  final String headCommit;
  final int moduleCount;
  final String syncedAt;
  final bool syncInProgress;
  final int cooldownRemainingMs;
  final String indexMarkdown;
  final List<MemoryRepoMapModule> moduleItems;
  final List<({String path, int fileCount, String summary})> modules;
}

final class LegacyMigrationPreviewModel {
  const LegacyMigrationPreviewModel({
    this.sqliteEntryCount = 0,
    this.botMemoryFilesCount = 0,
    this.alreadyMigratedCount = 0,
    this.pendingCount = 0,
  });

  factory LegacyMigrationPreviewModel.fromJson(Map<String, dynamic> json) =>
      LegacyMigrationPreviewModel(
        sqliteEntryCount: _int(json['sqliteEntryCount']),
        botMemoryFilesCount: _int(json['botMemoryFilesCount']),
        alreadyMigratedCount: _int(json['alreadyMigratedCount']),
        pendingCount: _int(json['pendingCount']),
      );

  final int sqliteEntryCount;
  final int botMemoryFilesCount;
  final int alreadyMigratedCount;
  final int pendingCount;
}

final class LegacyMigrationResultModel {
  const LegacyMigrationResultModel({
    this.importedCount = 0,
    this.skippedDuplicateCount = 0,
    this.redactedSecretCount = 0,
    this.failedCount = 0,
  });

  factory LegacyMigrationResultModel.fromJson(Map<String, dynamic> json) =>
      LegacyMigrationResultModel(
        importedCount: _int(json['importedCount']),
        skippedDuplicateCount: _int(json['skippedDuplicateCount']),
        redactedSecretCount: _int(json['redactedSecretCount']),
        failedCount: _int(json['failedCount']),
      );

  final int importedCount;
  final int skippedDuplicateCount;
  final int redactedSecretCount;
  final int failedCount;
}

final class DreamConfigModel {
  const DreamConfigModel({
    this.enabled = true,
    this.cron = '03:00',
    this.minIncrementalTrigger = 8,
    this.idleOnly = true,
    this.grayZoneMin = 0.78,
    this.similarityThreshold = 0.90,
    this.maxCandidatesPerRun = 12,
    this.model = '',
    this.resolvedModel = '',
    this.dailyTokenBudget = 50000,
    this.retentionDays = 30,
    this.scopes = const ['project', 'group', 'bot_project', 'bot_global', 'user'],
    this.autoMergeHighConfidence = true,
  });

  factory DreamConfigModel.fromJson(Map<String, dynamic> json) {
    final map = json['config'] is Map
        ? (json['config'] as Map).cast<String, dynamic>()
        : json;
    final rawScopes = _stringList(map['scopes']);
    return DreamConfigModel(
      enabled: (map['autoEnabled'] ?? map['enabled']) != false,
      cron: '${map['scheduleTime'] ?? map['cron'] ?? '03:00'}',
      minIncrementalTrigger: _int(map['minIncrementalTrigger'], fallback: 8)
          .clamp(1, 200),
      idleOnly: map['idleOnly'] != false,
      grayZoneMin: _double(map['grayZoneMin'], fallback: 0.30)
          .clamp(0.25, 0.85),
      similarityThreshold: _double(
        map['autoMergeMin'] ?? map['similarityThreshold'],
        fallback: 0.90,
      ).clamp(0.70, 0.98),
      maxCandidatesPerRun: _int(
        map['maxClustersPerRun'] ?? map['maxCandidatesPerRun'],
        fallback: 12,
      ).clamp(1, 32),
      model: '${map['model'] ?? ''}',
      resolvedModel: '${map['resolvedModel'] ?? ''}',
      dailyTokenBudget: _int(map['dailyTokenBudget'], fallback: 50000)
          .clamp(10000, 2000000),
      retentionDays: _int(map['retentionDays'], fallback: 30).clamp(7, 90),
      scopes: rawScopes.isNotEmpty
          ? rawScopes
          : const ['project', 'group', 'bot_project', 'bot_global', 'user'],
      autoMergeHighConfidence: map['autoMergeHighConfidence'] != false,
    );
  }

  final bool enabled;
  final String cron;
  final int minIncrementalTrigger;
  final bool idleOnly;
  final double grayZoneMin;
  final double similarityThreshold;
  final int maxCandidatesPerRun;
  final String model;
  final String resolvedModel;
  final int dailyTokenBudget;
  final int retentionDays;
  final List<String> scopes;
  final bool autoMergeHighConfidence;

  double get autoMergeMin => similarityThreshold;

  DreamConfigModel copyWith({
    bool? enabled,
    String? cron,
    int? minIncrementalTrigger,
    bool? idleOnly,
    double? grayZoneMin,
    double? similarityThreshold,
    int? maxCandidatesPerRun,
    String? model,
    int? dailyTokenBudget,
    int? retentionDays,
    List<String>? scopes,
  }) => DreamConfigModel(
    enabled: enabled ?? this.enabled,
    cron: cron ?? this.cron,
    minIncrementalTrigger: minIncrementalTrigger ?? this.minIncrementalTrigger,
    idleOnly: idleOnly ?? this.idleOnly,
    grayZoneMin: grayZoneMin ?? this.grayZoneMin,
    similarityThreshold: similarityThreshold ?? this.similarityThreshold,
    maxCandidatesPerRun: maxCandidatesPerRun ?? this.maxCandidatesPerRun,
    model: model ?? this.model,
    resolvedModel: resolvedModel,
    dailyTokenBudget: dailyTokenBudget ?? this.dailyTokenBudget,
    retentionDays: retentionDays ?? this.retentionDays,
    scopes: scopes ?? this.scopes,
    autoMergeHighConfidence: autoMergeHighConfidence,
  );
}

final class DreamSimilarityBucketModel {
  const DreamSimilarityBucketModel({
    required this.bucket,
    this.min = 0,
    this.max = 1,
    this.count = 0,
    this.mergedCount = 0,
  });

  factory DreamSimilarityBucketModel.fromJson(Map<String, dynamic> json) =>
      DreamSimilarityBucketModel(
        bucket: '${json['bucket'] ?? ''}',
        min: _double(json['min']),
        max: _double(json['max'], fallback: 1),
        count: _int(json['count']),
        mergedCount: _int(json['mergedCount']),
      );

  final String bucket;
  final double min;
  final double max;
  final int count;
  final int mergedCount;
}

final class DreamMergeEntrySnapshotModel {
  const DreamMergeEntrySnapshotModel({
    required this.id,
    required this.title,
    this.uri = '',
    this.scope = 'project',
    this.kind = 'experience',
    this.similarity,
    this.abstract = '',
    this.body = '',
    this.relatedPaths = const [],
  });

  factory DreamMergeEntrySnapshotModel.fromJson(Map<String, dynamic> json) =>
      DreamMergeEntrySnapshotModel(
        id: '${json['id'] ?? ''}',
        uri: '${json['uri'] ?? ''}',
        title: '${json['title'] ?? '未命名记忆'}',
        scope: '${json['scope'] ?? 'project'}',
        kind: '${json['kind'] ?? 'experience'}',
        similarity: _nullableDouble(json['similarity']),
        abstract: '${json['abstract'] ?? json['summary'] ?? ''}',
        body: '${json['body'] ?? json['content'] ?? ''}',
        relatedPaths: _stringList(json['relatedPaths']),
      );

  final String id;
  final String uri;
  final String title;
  final String scope;
  final String kind;
  final double? similarity;
  final String abstract;
  final String body;
  final List<String> relatedPaths;
}

final class DreamMergeRecordModel {
  const DreamMergeRecordModel({
    required this.mergeId,
    required this.scope,
    this.kind = 'experience',
    this.avgSimilarity = 0,
    this.maxSimilarity = 0,
    this.sourceEntries = const [],
    this.targetEntry,
    this.savedTokensEstimate = 0,
    this.reason = '',
    this.rolledBack = false,
    this.rolledBackAt = '',
  });

  factory DreamMergeRecordModel.fromJson(Map<String, dynamic> json) {
    final sourcesRaw = json['sourceEntries'] is List
        ? json['sourceEntries'] as List
        : const [];
    final targetRaw = json['targetEntry'];
    return DreamMergeRecordModel(
      mergeId: '${json['mergeId'] ?? json['id'] ?? ''}',
      scope: '${json['scope'] ?? 'project'}',
      kind: '${json['kind'] ?? 'experience'}',
      avgSimilarity: _double(json['avgSimilarity']),
      maxSimilarity: _double(json['maxSimilarity']),
      sourceEntries: sourcesRaw
          .whereType<Map>()
          .map(
            (e) => DreamMergeEntrySnapshotModel.fromJson(
              e.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      targetEntry: targetRaw is Map
          ? DreamMergeEntrySnapshotModel.fromJson(
              targetRaw.cast<String, dynamic>(),
            )
          : null,
      savedTokensEstimate: _int(json['savedTokensEstimate']),
      reason: '${json['reason'] ?? ''}',
      rolledBack: json['rolledBack'] == true,
      rolledBackAt: '${json['rolledBackAt'] ?? ''}',
    );
  }

  final String mergeId;
  final String scope;
  final String kind;
  final double avgSimilarity;
  final double maxSimilarity;
  final List<DreamMergeEntrySnapshotModel> sourceEntries;
  final DreamMergeEntrySnapshotModel? targetEntry;
  final int savedTokensEstimate;
  final String reason;
  final bool rolledBack;
  final String rolledBackAt;
}

final class DreamRunItem {
  const DreamRunItem({
    required this.id,
    required this.trigger,
    required this.status,
    this.dryRun = false,
    this.scannedCount = 0,
    this.mergedCount = 0,
    this.archivedSources = 0,
    this.writeTimeDeduped = 0,
    this.estimatedTokensSaved = 0,
    this.tokensUsed = 0,
    this.avgSimilarity,
    this.durationMs,
    this.model = '',
    this.reverted = false,
    this.rolledBackAt = '',
    this.startedAt = '',
    this.finishedAt = '',
    this.summary = '',
    this.merges,
  });

  factory DreamRunItem.fromJson(Map<String, dynamic> json) {
    final mergesRaw = json['merges'];
    return DreamRunItem(
      id: '${json['runId'] ?? json['id'] ?? ''}',
      trigger: '${json['trigger'] ?? 'manual'}',
      status: '${json['status'] ?? 'completed'}',
      dryRun: json['dryRun'] == true,
      scannedCount: _int(json['scannedCount']),
      mergedCount: _int(json['mergedClusters'] ?? json['mergedCount']),
      archivedSources: _int(json['archivedSources']),
      writeTimeDeduped: _int(json['writeTimeDeduped']),
      estimatedTokensSaved: _int(json['estimatedTokensSaved']),
      tokensUsed: _int(json['tokensUsed']),
      avgSimilarity: _nullableDouble(json['avgSimilarity']),
      durationMs: json['durationMs'] is num
          ? (json['durationMs'] as num).round()
          : null,
      model: '${json['model'] ?? ''}',
      reverted: (json['rolledBack'] ?? json['reverted']) == true,
      rolledBackAt: '${json['rolledBackAt'] ?? ''}',
      startedAt: '${json['startedAt'] ?? json['createdAt'] ?? ''}',
      finishedAt: '${json['finishedAt'] ?? ''}',
      summary: '${json['summary'] ?? json['error'] ?? ''}',
      merges: mergesRaw is List
          ? mergesRaw
                .whereType<Map>()
                .map(
                  (e) => DreamMergeRecordModel.fromJson(
                    e.cast<String, dynamic>(),
                  ),
                )
                .toList(growable: false)
          : null,
    );
  }

  final String id;
  final String trigger;
  final String status;
  final bool dryRun;
  final int scannedCount;
  final int mergedCount;
  final int archivedSources;
  final int writeTimeDeduped;
  final int estimatedTokensSaved;
  final int tokensUsed;
  final double? avgSimilarity;
  final int? durationMs;
  final String model;
  final bool reverted;
  final String rolledBackAt;
  final String startedAt;
  final String finishedAt;
  final String summary;
  final List<DreamMergeRecordModel>? merges;
}

final class DreamTrendPoint {
  const DreamTrendPoint({
    required this.date,
    this.runs = 0,
    this.mergedClusters = 0,
    this.archivedSources = 0,
    this.writeTimeDeduped = 0,
    this.tokensSaved = 0,
  });

  final String date;
  final int runs;
  final int mergedClusters;
  final int archivedSources;
  final int writeTimeDeduped;
  final int tokensSaved;
}

final class DreamOverviewModel {
  const DreamOverviewModel({
    this.running = false,
    this.runningStage = '',
    this.resolvedModel = '',
    this.availableModels = const [],
    this.lastRunAt = '',
    this.lastRunDurationMs,
    this.nextScheduledAt = '',
    this.todayUsedTokens = 0,
    this.dailyBudgetTokens = 50000,
    this.totalRuns = 0,
    this.totalMerged = 0,
    this.totalArchivedSources = 0,
    this.totalDeduped = 0,
    this.estimatedTokensSaved = 0,
    this.avgClusterSimilarity,
    this.conflictBlockedCount = 0,
    this.totalReverted = 0,
    this.rollbackRate,
    this.trendPoints = const [],
    this.similarityHistogram = const [],
    this.trends = const [],
    this.runs = const [],
    this.config = const DreamConfigModel(),
  });

  factory DreamOverviewModel.fromJson(Map<String, dynamic> json) {
    final runtime = (json['runtime'] as Map?)?.cast<String, dynamic>() ?? {};
    final kpi = (json['kpi'] as Map?)?.cast<String, dynamic>() ?? {};
    final trendsRaw = (json['dailyTrend'] ?? json['trends']) is List
        ? (json['dailyTrend'] ?? json['trends']) as List
        : const [];
    final histRaw = json['similarityHistogram'] is List
        ? json['similarityHistogram'] as List
        : const [];
    final runsRaw = (json['recentRuns'] ?? json['runs']) is List
        ? (json['recentRuns'] ?? json['runs']) as List
        : const [];
    final trendPoints = trendsRaw
        .whereType<Map>()
        .map((t) {
          final m = t.cast<String, dynamic>();
          return DreamTrendPoint(
            date: '${m['date'] ?? ''}',
            runs: _int(m['runs'] ?? m['scanned'] ?? m['scannedCount']),
            mergedClusters: _int(
              m['mergedClusters'] ?? m['merged'] ?? m['mergedCount'],
            ),
            archivedSources: _int(m['archivedSources']),
            writeTimeDeduped: _int(m['writeTimeDeduped']),
            tokensSaved: _int(m['tokensSaved']),
          );
        })
        .toList(growable: false);
    final config = json['config'] is Map
        ? DreamConfigModel.fromJson(
            (json['config'] as Map).cast<String, dynamic>(),
          )
        : const DreamConfigModel();
    return DreamOverviewModel(
      running: runtime['running'] == true,
      runningStage: '${runtime['runningStage'] ?? ''}',
      resolvedModel:
          '${json['effectiveModel'] ?? json['resolvedModel'] ?? runtime['effectiveModel'] ?? runtime['resolvedModel'] ?? config.resolvedModel}',
      availableModels: _stringList(json['availableModels']),
      lastRunAt: '${runtime['lastRunAt'] ?? ''}',
      lastRunDurationMs: runtime['lastRunDurationMs'] is num
          ? (runtime['lastRunDurationMs'] as num).round()
          : null,
      nextScheduledAt: '${runtime['nextScheduledAt'] ?? ''}',
      todayUsedTokens: _int(runtime['todayUsedTokens']),
      dailyBudgetTokens: _int(
        runtime['dailyBudgetTokens'],
        fallback: config.dailyTokenBudget,
      ),
      totalRuns: _int(kpi['totalRuns']),
      totalMerged: _int(
        kpi['totalMergedClusters'] ??
            kpi['totalMerged'] ??
            kpi['mergedEntries'],
      ),
      totalArchivedSources: _int(kpi['totalArchivedSources']),
      totalDeduped: _int(
        kpi['totalWriteTimeDeduped'] ??
            kpi['totalDeduped'] ??
            kpi['dedupedCount'],
      ),
      estimatedTokensSaved: _int(kpi['estimatedTokensSaved']),
      avgClusterSimilarity: _nullableDouble(kpi['avgClusterSimilarity']),
      conflictBlockedCount: _int(kpi['conflictBlockedCount']),
      totalReverted: _int(kpi['rollbackCount30d'] ?? kpi['totalReverted']),
      rollbackRate: _nullableDouble(kpi['rollbackRate']),
      trendPoints: trendPoints,
      similarityHistogram: histRaw
          .whereType<Map>()
          .map(
            (b) => DreamSimilarityBucketModel.fromJson(
              b.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      trends: [
        for (final p in trendPoints)
          (date: p.date, merged: p.mergedClusters, scanned: p.runs),
      ],
      runs: runsRaw
          .whereType<Map>()
          .map((r) => DreamRunItem.fromJson(r.cast<String, dynamic>()))
          .take(30)
          .toList(growable: false),
      config: config,
    );
  }

  final bool running;
  final String runningStage;
  final String resolvedModel;
  final List<String> availableModels;
  final String lastRunAt;
  final int? lastRunDurationMs;
  final String nextScheduledAt;
  final int todayUsedTokens;
  final int dailyBudgetTokens;
  final int totalRuns;
  final int totalMerged;
  final int totalArchivedSources;
  final int totalDeduped;
  final int estimatedTokensSaved;
  final double? avgClusterSimilarity;
  final int conflictBlockedCount;
  final int totalReverted;
  final double? rollbackRate;
  final List<DreamTrendPoint> trendPoints;
  final List<DreamSimilarityBucketModel> similarityHistogram;
  final List<({String date, int merged, int scanned})> trends;
  final List<DreamRunItem> runs;
  final DreamConfigModel config;
}

/// 记忆治理 V2 完整 API 客户端（复用 DesktopData.api.environment）。
final class MemoryV2Client {
  const MemoryV2Client(this.data);

  final DesktopData data;

  Future<MemoryGovernanceStatusModel> fetchStatus({bool probe = false}) async {
    final json = await _req(
      probe ? '/memory/v2/health/probe' : '/memory/v2/status',
      method: probe ? 'POST' : 'GET',
    );
    return MemoryGovernanceStatusModel.fromJson(json);
  }

  Future<MemoryEntryListResult> listEntries({
    String query = '',
    String scope = 'all',
    String tier = 'all',
    String status = 'active',
    String sort = 'updated_desc',
    String searchMode = 'auto',
    String? projectId,
    String? groupId,
    String? botId,
    String? botSubScope,
    String? category,
    String? cursor,
    int limit = 50,
    int offset = 0,
  }) async {
    final normalizedScope = switch (scope) {
      'botgroup' => 'group',
      'global' => 'user',
      _ => scope,
    };
    final q = <String, String>{
      'limit': '${limit.clamp(1, 50)}',
      if (status.isNotEmpty && status != 'all') 'status': status,
      if (status == 'all') 'status': 'all',
      if (query.trim().isNotEmpty) 'query': query.trim(),
      if (normalizedScope != 'all') 'scope': normalizedScope,
      if (sort.isNotEmpty) 'sort': sort,
      if (searchMode.isNotEmpty) 'searchMode': searchMode,
      if (projectId != null && projectId.isNotEmpty) 'projectId': projectId,
      if (groupId != null && groupId.isNotEmpty) 'groupId': groupId,
      if (botId != null && botId.isNotEmpty) 'botId': botId,
      if (botSubScope != null && botSubScope.isNotEmpty)
        'botSubScope': botSubScope,
      if (category != null && category.isNotEmpty) 'category': category,
      if (cursor != null && cursor.isNotEmpty) 'cursor': cursor,
    };
    final json = await _req('/memory/v2/entries', query: q);
    final raw = json['items'] is List ? json['items'] as List : const [];
    final rawCursor = json['nextCursor'];
    return MemoryEntryListResult(
      items: raw
          .whereType<Map>()
          .map((e) => MemoryV2Entry.fromJson(e.cast<String, dynamic>()))
          .toList(growable: false),
      total: _int(json['totalEstimate'] ?? json['total'] ?? raw.length),
      nextCursor: rawCursor is String && rawCursor.isNotEmpty
          ? rawCursor
          : null,
      effectiveSearchMode: '${json['effectiveSearchMode'] ?? 'keyword'}',
      degradedReason: '${json['degradedReason'] ?? ''}',
    );
  }

  Future<MemoryEntryContentResult> fetchEntryContentDetail(
    String id, {
    String level = 'overview',
  }) async {
    final normalizedLevel = _normalizeLevel(level);
    final json = await _req(
      '/memory/v2/entries/${Uri.encodeComponent(id)}/content',
      query: {'level': normalizedLevel},
    );
    return MemoryEntryContentResult.fromJson({
      'id': id,
      'level': normalizedLevel,
      ...json,
    });
  }

  Future<String> fetchEntryContent(String id, {String level = 'overview'}) async {
    final detail = await fetchEntryContentDetail(id, level: level);
    return detail.content;
  }

  Future<MemoryCreateEntryResult> createEntry({
    required String scope,
    required String title,
    required String content,
    String tier = 'L2_EXPERIENCE',
    String? kind,
    String? projectId,
    String? groupId,
    String? botId,
    bool pinned = false,
    List<String> relatedPaths = const [],
    bool forceCreate = false,
  }) async {
    final normalizedScope = switch (scope) {
      'botgroup' => 'group',
      'global' => 'user',
      _ => scope,
    };
    final inferredKind =
        kind ??
        (tier == 'L3_CONSTITUTION'
            ? 'rule'
            : (normalizedScope == 'user' ? 'preference' : 'experience'));
    final json = await _req(
      '/memory/v2/entries',
      method: 'POST',
      body: {
        'scope': normalizedScope,
        'kind': inferredKind,
        'title': title,
        'content': content,
        'pinned': pinned,
        if (projectId != null && projectId.isNotEmpty) 'projectId': projectId,
        if (groupId != null && groupId.isNotEmpty) 'groupId': groupId,
        if (botId != null && botId.isNotEmpty) 'botId': botId,
        if (relatedPaths.isNotEmpty) 'relatedPaths': relatedPaths,
        if (forceCreate) 'forceCreate': true,
      },
    );
    final entryMap = json['entry'] is Map
        ? (json['entry'] as Map).cast<String, dynamic>()
        : (json['id'] != null ? json : null);
    return MemoryCreateEntryResult(
      status: '${json['status'] ?? 'created'}',
      entry: entryMap != null ? MemoryV2Entry.fromJson(entryMap) : null,
      conflictId: json['conflictId'] as String?,
      redactedSecretCount: _int(json['redactedSecretCount']),
    );
  }

  Future<MemoryV2Entry?> updateEntry(
    String id, {
    required int version,
    String? title,
    String? content,
    String? tier,
    List<String>? relatedPaths,
    bool refreshBaseline = false,
    String? targetScope,
    String? targetProjectId,
    String? targetGroupId,
    String? targetBotId,
    bool confirmPinned = false,
  }) async {
    final json = await _req(
      '/memory/v2/entries/${Uri.encodeComponent(id)}',
      method: 'PATCH',
      body: {
        'version': version < 1 ? 1 : version,
        'title': ?title,
        'content': ?content,
        'relatedPaths': ?relatedPaths,
        if (refreshBaseline) 'refreshBaseline': true,
        if (targetScope != null && targetScope.isNotEmpty)
          'targetScope': targetScope,
        if (targetProjectId != null && targetProjectId.isNotEmpty)
          'targetProjectId': targetProjectId,
        if (targetGroupId != null && targetGroupId.isNotEmpty)
          'targetGroupId': targetGroupId,
        if (targetBotId != null && targetBotId.isNotEmpty)
          'targetBotId': targetBotId,
        'confirmPinned': confirmPinned,
      },
    );
    return json['entry'] is Map
        ? MemoryV2Entry.fromJson(
            (json['entry'] as Map).cast<String, dynamic>(),
          )
        : null;
  }

  Future<MemoryV2Entry?> togglePin(
    String id, {
    required bool pinned,
    int version = 1,
  }) async {
    final json = await _req(
      '/memory/v2/entries/${Uri.encodeComponent(id)}/pin',
      method: 'POST',
      body: {'pinned': pinned, 'version': version < 1 ? 1 : version},
    );
    return json['entry'] is Map
        ? MemoryV2Entry.fromJson(
            (json['entry'] as Map).cast<String, dynamic>(),
          )
        : null;
  }

  Future<void> forgetEntry(
    String id, {
    int version = 1,
    String reason = '',
    bool confirmPinned = false,
    bool recordFingerprint = false,
  }) async {
    await _req(
      '/memory/v2/entries/${Uri.encodeComponent(id)}/forget',
      method: 'POST',
      body: {
        'version': version < 1 ? 1 : version,
        if (reason.isNotEmpty) 'reason': reason,
        'confirmPinned': confirmPinned,
        if (recordFingerprint) 'recordFingerprint': true,
      },
    );
  }

  Future<({List<String> succeededIds, int failedCount})> batchForget(
    List<String> ids, {
    bool confirmPinned = true,
  }) async {
    final json = await _req(
      '/memory/v2/entries/batch-forget',
      method: 'POST',
      body: {'entryIds': ids, 'confirmPinned': confirmPinned},
    );
    return (
      succeededIds: _stringList(json['succeededIds']),
      failedCount: json['failed'] is List ? (json['failed'] as List).length : 0,
    );
  }

  Future<void> restoreEntry(String id) async {
    await _req(
      '/memory/v2/entries/${Uri.encodeComponent(id)}/restore',
      method: 'POST',
    );
  }

  Future<void> batchRestore(List<String> ids) async {
    await _req(
      '/memory/v2/entries/batch-restore',
      method: 'POST',
      body: {'entryIds': ids},
    );
  }

  Future<void> deletePermanent(
    String id, {
    bool clearFingerprint = false,
  }) async {
    await _req(
      '/memory/v2/entries/${Uri.encodeComponent(id)}',
      method: 'DELETE',
      query: {'permanent': 'true'},
      body: {'confirmed': true, 'clearFingerprint': clearFingerprint},
    );
  }

  Future<int> purgeTrash({String mode = 'all'}) async {
    final json = await _req(
      '/memory/v2/trash/purge',
      method: 'POST',
      body: {'mode': mode, 'confirmed': true},
    );
    return json['purgedIds'] is List ? (json['purgedIds'] as List).length : 0;
  }

  Future<void> markStale(String id, {int? version}) async {
    await _req(
      '/memory/v2/entries/${Uri.encodeComponent(id)}/mark-stale',
      method: 'POST',
      body: {if (version != null && version >= 1) 'version': version},
    );
  }

  Future<void> distill() async {
    await _req('/memory/v2/auto-govern', method: 'POST');
  }

  Future<({List<MemoryProposalItem> items, String? nextCursor, int total})>
      listProposalsPage({
    String status = 'pending_approval',
    String? targetType,
    String? cursor,
    int limit = 50,
  }) async {
    final normalizedStatus = status == 'pending' ? 'pending_approval' : status;
    final json = await _req(
      '/memory/v2/proposals',
      query: {
        if (normalizedStatus != 'all') 'status': normalizedStatus,
        if (targetType != null && targetType.isNotEmpty)
          'targetType': targetType,
        if (cursor != null && cursor.isNotEmpty) 'cursor': cursor,
        'limit': '${limit.clamp(1, 80)}',
      },
    );
    final raw = json['items'] is List
        ? json['items'] as List
        : (json['proposals'] is List ? json['proposals'] as List : const []);
    final rawCursor = json['nextCursor'];
    return (
      items: raw
          .whereType<Map>()
          .map((e) => MemoryProposalItem.fromJson(e.cast<String, dynamic>()))
          .toList(growable: false),
      nextCursor: rawCursor is String && rawCursor.isNotEmpty
          ? rawCursor
          : null,
      total: _int(json['total'] ?? raw.length),
    );
  }

  Future<List<MemoryProposalItem>> listProposals({
    String status = 'pending_approval',
  }) async => (await listProposalsPage(status: status, limit: 80)).items;

  Future<MemoryProposalItem> createProposal({
    required String targetType,
    required String title,
    String? content,
    String? sourceEntryId,
    String? projectId,
    String? groupId,
    String? botId,
    String? rationale,
  }) async {
    final scopeContext = <String, dynamic>{
      if (projectId != null && projectId.isNotEmpty) 'projectId': projectId,
      if (groupId != null && groupId.isNotEmpty) 'groupId': groupId,
      if (botId != null && botId.isNotEmpty) 'botId': botId,
    };
    final json = await _req(
      '/memory/v2/proposals',
      method: 'POST',
      body: {
        'targetType': targetType,
        'title': title,
        'content': ?content,
        if (sourceEntryId != null && sourceEntryId.isNotEmpty)
          'sourceEntryId': sourceEntryId,
        if (scopeContext.isNotEmpty) 'scopeContext': scopeContext,
        if (rationale != null && rationale.trim().isNotEmpty)
          'rationale': rationale.trim(),
      },
    );
    final proposalMap = json['proposal'] is Map
        ? (json['proposal'] as Map).cast<String, dynamic>()
        : json;
    return MemoryProposalItem.fromJson(proposalMap);
  }

  Future<MemoryProposalItem?> decideProposal(
    String id, {
    required String decision,
    String note = '',
    String? editedTitle,
    String? editedContent,
    String? expectedBeforeHash,
    bool blockSimilar = false,
  }) async {
    final json = await _req(
      '/memory/v2/proposals/${Uri.encodeComponent(id)}/decision',
      method: 'POST',
      body: {
        'decision': decision,
        if (note.isNotEmpty) 'rejectReason': note,
        'editedTitle': ?editedTitle,
        'editedContent': ?editedContent,
        if (expectedBeforeHash != null && expectedBeforeHash.isNotEmpty)
          'expectedBeforeHash': expectedBeforeHash,
        if (blockSimilar) 'blockSimilar': true,
      },
    );
    return json['proposal'] is Map
        ? MemoryProposalItem.fromJson(
            (json['proposal'] as Map).cast<String, dynamic>(),
          )
        : null;
  }

  Future<void> revertProposal(
    String id, {
    required String rollbackToken,
  }) async {
    await _req(
      '/memory/v2/proposals/${Uri.encodeComponent(id)}/revert',
      method: 'POST',
      body: {'rollbackToken': rollbackToken},
    );
  }

  Future<List<MemoryV2Entry>> listStale({String? projectId}) async {
    final json = await _req(
      '/memory/v2/stale',
      query: {
        'limit': '80',
        if (projectId != null && projectId.isNotEmpty) 'projectId': projectId,
      },
    );
    final raw = json['items'] is List ? json['items'] as List : const [];
    return raw
        .whereType<Map>()
        .map((e) => MemoryV2Entry.fromJson(e.cast<String, dynamic>()))
        .toList(growable: false);
  }

  Future<void> refreshStaleBaseline(String id, {int version = 1}) async {
    await _req(
      '/memory/v2/entries/${Uri.encodeComponent(id)}/refresh-baseline',
      method: 'POST',
      body: {'version': version < 1 ? 1 : version},
    );
  }

  Future<({List<String> succeededIds, int failedCount})> batchStaleAction(
    List<String> ids,
    String action, {
    bool confirmPinned = true,
  }) async {
    final normalizedAction = action == 'refresh' ? 'refresh_baseline' : action;
    final json = await _req(
      '/memory/v2/stale/batch',
      method: 'POST',
      body: {
        'entryIds': ids,
        'action': normalizedAction,
        'confirmPinned': confirmPinned,
      },
    );
    return (
      succeededIds: _stringList(json['succeededIds']),
      failedCount: json['failed'] is List ? (json['failed'] as List).length : 0,
    );
  }

  Future<List<MemoryConflictItem>> listConflicts({
    String status = 'open',
    String? projectId,
  }) async {
    final json = await _req(
      '/memory/v2/conflicts',
      query: {
        'status': status,
        'limit': '50',
        if (projectId != null && projectId.isNotEmpty) 'projectId': projectId,
      },
    );
    final raw = json['items'] is List
        ? json['items'] as List
        : (json['conflicts'] is List ? json['conflicts'] as List : const []);
    return raw
        .whereType<Map>()
        .map((e) => MemoryConflictItem.fromJson(e.cast<String, dynamic>()))
        .toList(growable: false);
  }

  Future<void> resolveConflict(
    String id,
    String strategy, {
    int expectedExistingVersion = 1,
    String? mergedTitle,
    String? mergedContent,
    bool blockIncomingSimilar = false,
    bool confirmOverridePinned = true,
  }) async {
    final normalizedStrategy = switch (strategy) {
      'keep_a' => 'keep_old',
      'keep_b' => 'keep_new',
      _ => strategy,
    };
    await _req(
      '/memory/v2/conflicts/${Uri.encodeComponent(id)}/resolve',
      method: 'POST',
      body: {
        'strategy': normalizedStrategy,
        'expectedExistingVersion':
            expectedExistingVersion < 1 ? 1 : expectedExistingVersion,
        'mergedTitle': ?mergedTitle,
        'mergedContent': ?mergedContent,
        if (blockIncomingSimilar) 'blockIncomingSimilar': true,
        'confirmOverridePinned': confirmOverridePinned,
      },
    );
  }

  Future<MemoryRepoMapModel?> fetchRepoMap(String projectId) async {
    final json = await _req(
      '/memory/v2/repo-map/${Uri.encodeComponent(projectId)}',
    );
    return MemoryRepoMapModel.fromJson(json);
  }

  Future<({String uri, String content})> fetchRepoMapModule(
    String projectId,
    String moduleSlug,
  ) async {
    final json = await _req(
      '/memory/v2/repo-map/${Uri.encodeComponent(projectId)}',
      query: {'moduleSlug': moduleSlug},
    );
    return (
      uri: '${json['uri'] ?? ''}',
      content: '${json['content'] ?? ''}',
    );
  }

  Future<MemoryRepoMapModel> syncRepoMap(
    String projectId, {
    bool forceFull = false,
  }) async {
    final json = await _req(
      '/memory/v2/repo-map/${Uri.encodeComponent(projectId)}/sync',
      method: 'POST',
      body: {'forceFull': forceFull},
    );
    return MemoryRepoMapModel.fromJson(json);
  }

  Future<LegacyMigrationPreviewModel> previewLegacyMigration() async {
    final json = await _req('/memory/v2/legacy-migration/preview');
    return LegacyMigrationPreviewModel.fromJson(json);
  }

  Future<LegacyMigrationResultModel> runLegacyMigration() async {
    final json = await _req('/memory/v2/legacy-migration/run', method: 'POST');
    return LegacyMigrationResultModel.fromJson(json);
  }

  Future<DreamOverviewModel> fetchDreamOverview({
    int days = 14,
    String filter = 'all',
  }) async {
    final json = await _req(
      '/memory/v2/dream/overview',
      query: {'days': '$days', if (filter != 'all') 'filter': filter},
    );
    return DreamOverviewModel.fromJson(json);
  }

  Future<({List<DreamRunItem> items, int total})> listDreamRuns({
    int limit = 20,
    int offset = 0,
  }) async {
    final json = await _req(
      '/memory/v2/dream/runs',
      query: {'limit': '$limit', 'offset': '$offset'},
    );
    final raw = json['items'] is List ? json['items'] as List : const [];
    return (
      items: raw
          .whereType<Map>()
          .map((e) => DreamRunItem.fromJson(e.cast<String, dynamic>()))
          .toList(growable: false),
      total: _int(json['total'] ?? raw.length),
    );
  }

  Future<DreamRunItem> getDreamRun(String runId) async {
    final json = await _req(
      '/memory/v2/dream/runs/${Uri.encodeComponent(runId)}',
    );
    final map = json['run'] is Map
        ? (json['run'] as Map).cast<String, dynamic>()
        : json;
    return DreamRunItem.fromJson(map);
  }

  Future<void> triggerDreamRun({bool dryRun = false}) async {
    await _req(
      '/memory/v2/dream/run',
      method: 'POST',
      body: {if (dryRun) 'dryRun': true},
    );
  }

  Future<void> updateDreamConfig({
    required bool enabled,
    required String cron,
    required double similarityThreshold,
    required int maxCandidatesPerRun,
    bool autoMergeHighConfidence = true,
    double? grayZoneMin,
    int? minIncrementalTrigger,
    bool? idleOnly,
    String? model,
    int? dailyTokenBudget,
    int? retentionDays,
    List<String>? scopes,
  }) async {
    final normalizedTime = RegExp(r'^\d{2}:\d{2}$').hasMatch(cron.trim())
        ? cron.trim()
        : '03:00';
    final clampedGray = grayZoneMin?.clamp(0.25, 0.85).toDouble();
    final minAuto = clampedGray != null
        ? (clampedGray + 0.05).clamp(0.70, 0.98).toDouble()
        : 0.70;
    final clampedAuto = similarityThreshold.clamp(minAuto, 0.98).toDouble();
    await _req(
      '/memory/v2/dream/config',
      method: 'PATCH',
      body: {
        'autoEnabled': enabled,
        'scheduleTime': normalizedTime,
        if (minIncrementalTrigger != null)
          'minIncrementalTrigger': minIncrementalTrigger.clamp(1, 200),
        'idleOnly': ?idleOnly,
        'grayZoneMin': ?clampedGray,
        'autoMergeMin': clampedAuto,
        'maxClustersPerRun': maxCandidatesPerRun.clamp(1, 32),
        'model': ?model,
        if (dailyTokenBudget != null)
          'dailyTokenBudget': dailyTokenBudget.clamp(10000, 2000000),
        if (retentionDays != null)
          'retentionDays': retentionDays.clamp(7, 90),
        if (scopes != null && scopes.isNotEmpty) 'scopes': scopes,
      },
    );
  }

  Future<int> rollbackDreamMerge(String mergeId) async {
    final json = await _req(
      '/memory/v2/dream/merges/${Uri.encodeComponent(mergeId)}/rollback',
      method: 'POST',
    );
    return _int(json['restoredCount']);
  }

  Future<int> rollbackDreamRun(String runId) async {
    final json = await _req(
      '/memory/v2/dream/runs/${Uri.encodeComponent(runId)}/rollback',
      method: 'POST',
    );
    return _int(json['restoredCount']);
  }

  Future<List<({String id, String name})>> listProjects() async {
    final json = await _req('/memory/projects');
    final raw = json['projects'] is List ? json['projects'] as List : const [];
    return raw
        .whereType<Map>()
        .map(
          (p) => (
            id: '${p['id'] ?? ''}',
            name: '${p['name'] ?? p['id'] ?? '未命名项目'}',
          ),
        )
        .where((p) => p.id.isNotEmpty)
        .toList(growable: false);
  }

  Future<List<({String id, String name})>> listBotGroups() async {
    try {
      final json = await _req('/botgroups');
      final raw = json['groups'] is List ? json['groups'] as List : const [];
      return raw
          .whereType<Map>()
          .map(
            (g) => (
              id: '${g['id'] ?? ''}',
              name: '${g['name'] ?? g['id'] ?? '未命名协作群'}',
            ),
          )
          .where((g) => g.id.isNotEmpty)
          .toList(growable: false);
    } catch (_) {
      return const [];
    }
  }

  Future<Map<String, dynamic>> _req(
    String path, {
    String method = 'GET',
    Map<String, String>? query,
    Map<String, dynamic>? body,
  }) async {
    final client = data.api.environment.httpClient;
    final uri = GatewayEndpoint.buildHttpUri(
      data.endpoint,
      path,
      queryParameters: query,
    );
    final headers = <String, String>{
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      if (data.endpoint.token.trim().isNotEmpty)
        'Authorization': 'Bearer ${data.endpoint.token.trim()}',
    };
    final response = await (switch (method) {
      'POST' => client.post(
        uri,
        headers: headers,
        body: jsonEncode(body ?? const <String, dynamic>{}),
      ),
      'PATCH' => client.patch(
        uri,
        headers: headers,
        body: jsonEncode(body ?? const <String, dynamic>{}),
      ),
      'PUT' => client.put(
        uri,
        headers: headers,
        body: jsonEncode(body ?? const <String, dynamic>{}),
      ),
      'DELETE' => client.delete(
        uri,
        headers: headers,
        body: body != null ? jsonEncode(body) : null,
      ),
      _ => client.get(uri, headers: headers),
    }).timeout(const Duration(seconds: 15));

    final raw = utf8.decode(response.bodyBytes);
    final decoded = raw.trim().isEmpty
        ? const <String, dynamic>{}
        : jsonDecode(raw);
    final map = decoded is Map
        ? decoded.cast<String, dynamic>()
        : <String, dynamic>{};
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final msg =
          '${map['message'] ?? map['error'] ?? 'HTTP ${response.statusCode}'}';
      final code = '${map['error'] ?? ''}';
      throw MemoryV2Exception(
        msg,
        statusCode: response.statusCode,
        code: code,
      );
    }
    return map;
  }
}

String _normalizeLevel(String level) => switch (level) {
  'L0' => 'abstract',
  'L1' => 'overview',
  'L2' || 'L3' => 'full',
  'abstract' || 'overview' || 'full' => level,
  _ => 'overview',
};

List<String> _stringList(Object? raw) {
  if (raw is! List) return const [];
  return raw
      .map((e) => '$e'.trim())
      .where((e) => e.isNotEmpty)
      .toList(growable: false);
}

int _int(Object? value, {int fallback = 0}) => switch (value) {
  int v => v,
  num v => v.round(),
  String v => int.tryParse(v) ?? fallback,
  _ => fallback,
};

double _double(Object? value, {double fallback = 0}) => switch (value) {
  double v => v,
  num v => v.toDouble(),
  String v => double.tryParse(v) ?? fallback,
  _ => fallback,
};

double? _nullableDouble(Object? value) => switch (value) {
  double v => v,
  num v => v.toDouble(),
  String v => double.tryParse(v),
  _ => null,
};
