part of 'gateway_api.dart';

class TaskBotModelGroup {
  TaskBotModelGroup.fromJson(Map<String, dynamic> data)
    : id = data['id'] as String,
      name = data['name'] as String,
      description = data['description'] as String? ?? '',
      revision = data['revision'] as int,
      provider = (data['provider'] as String?)?.trim() ?? '',
      providerConfigId = (data['providerConfigId'] as String?)?.trim() ?? '',
      source =
          (data['providerDisplayName'] ?? data['providerConfigId'] ?? '')
              as String,
      model = (data['effectiveModel'] ?? data['model']) as String?,
      reasoningEffort = (data['reasoningEffort'] as String?)?.trim(),
      providerHealth = (data['providerHealth'] as String?)?.trim() ?? 'ready',
      members = Set<String>.from(
        (data['memberBotIds'] as List? ?? const []).map((e) => e.toString()),
      );

  final String id, name, description, source;
  final String provider;
  final String providerConfigId;
  final String providerHealth;
  final int revision;
  final String? model;
  final String? reasoningEffort;
  final Set<String> members;

  bool get isHealthy => providerHealth.isEmpty || providerHealth == 'ready';
  String get path => '/taskbots/model-groups/${Uri.encodeComponent(id)}';
}

class TaskBotSwitchImpact {
  TaskBotSwitchImpact.fromJson(Map<String, dynamic> data)
    : affected = (data['willUpdateCount'] as num?)?.toInt() ?? 0,
      running = (data['runningNowCount'] as num?)?.toInt() ?? 0,
      total = (data['totalMembers'] as num?)?.toInt() ?? 0;

  final int affected, running, total;
}

class TaskBotModelGroupSwitchResult {
  const TaskBotModelGroupSwitchResult({
    this.groupId = '',
    this.revision,
    this.updatedBotIds = const [],
    this.deferredRunningBotIds = const [],
    this.materializedFailedBotIds = const [],
  });

  factory TaskBotModelGroupSwitchResult.fromJson(Map<String, dynamic> data) {
    List<String> strList(Object? raw) => raw is List
        ? raw.map((e) => e.toString()).where((e) => e.isNotEmpty).toList()
        : const [];
    return TaskBotModelGroupSwitchResult(
      groupId: data['groupId']?.toString() ?? '',
      revision: (data['revision'] as num?)?.toInt(),
      updatedBotIds: List<String>.unmodifiable(strList(data['updatedBotIds'])),
      deferredRunningBotIds: List<String>.unmodifiable(
        strList(data['deferredRunningBotIds']),
      ),
      materializedFailedBotIds: List<String>.unmodifiable(
        strList(data['materializedFailedBotIds']),
      ),
    );
  }

  final String groupId;
  final int? revision;
  final List<String> updatedBotIds;
  final List<String> deferredRunningBotIds;
  final List<String> materializedFailedBotIds;

  bool get hasMaterializedFailures => materializedFailedBotIds.isNotEmpty;
}

class BatchSwitchModelGroupItem {
  const BatchSwitchModelGroupItem({
    required this.groupId,
    required this.expectedRevision,
    required this.model,
    this.reasoningEffort,
  });

  final String groupId;
  final int expectedRevision;
  final String model;
  final String? reasoningEffort;

  Map<String, dynamic> toJson() => {
    'groupId': groupId,
    'expectedRevision': expectedRevision,
    'model': model,
    if (reasoningEffort != null && reasoningEffort!.trim().isNotEmpty)
      'reasoningEffort': reasoningEffort!.trim(),
  };
}

class BatchSwitchModelGroupsResult {
  const BatchSwitchModelGroupsResult({
    required this.committed,
    this.results = const [],
    this.conflicts = const [],
  });

  factory BatchSwitchModelGroupsResult.fromJson(Map<String, dynamic> data) {
    final rawResults = data['results'];
    final parsedResults = rawResults is List
        ? rawResults
              .whereType<Map>()
              .map(
                (item) => TaskBotModelGroupSwitchResult.fromJson(
                  item.cast<String, dynamic>(),
                ),
              )
              .toList(growable: false)
        : const <TaskBotModelGroupSwitchResult>[];
    final rawConflicts = data['conflicts'];
    final parsedConflicts = rawConflicts is List
        ? rawConflicts
              .whereType<Map>()
              .map(
                (c) => (
                  groupId: c['groupId']?.toString() ?? '',
                  reason: c['reason']?.toString() ?? '',
                ),
              )
              .toList(growable: false)
        : const <({String groupId, String reason})>[];
    return BatchSwitchModelGroupsResult(
      committed: data['committed'] == true,
      results: List.unmodifiable(parsedResults),
      conflicts: List.unmodifiable(parsedConflicts),
    );
  }

  final bool committed;
  final List<TaskBotModelGroupSwitchResult> results;
  final List<({String groupId, String reason})> conflicts;

  List<String> get succeededGroupIds => results
      .where((r) => !r.hasMaterializedFailures)
      .map((r) => r.groupId)
      .toList(growable: false);

  List<String> get failedGroupIds => results
      .where((r) => r.hasMaterializedFailures)
      .map((r) => r.groupId)
      .toList(growable: false);

  List<String> get updatedBotIds =>
      results.expand((r) => r.updatedBotIds).toList(growable: false);

  List<String> get deferredRunningBotIds =>
      results.expand((r) => r.deferredRunningBotIds).toList(growable: false);

  List<String> get materializedFailedBotIds =>
      results.expand((r) => r.materializedFailedBotIds).toList(growable: false);

  bool get hasPartialFailure =>
      committed && materializedFailedBotIds.isNotEmpty;
}

extension TaskBotModelGroupsApi on GatewayApi {
  Future<List<TaskBotModelGroup>> fetchTaskBotModelGroups(
    AuthConfig config,
  ) async {
    final data = await _taskBotRequest(
      config,
      '/taskbots/model-groups',
      cacheGet: false,
    );
    return (data['groups'] as List)
        .map((e) => TaskBotModelGroup.fromJson(e as Map<String, dynamic>))
        .toList();
  }

  Future<void> saveTaskBotModelGroup(
    AuthConfig config,
    TaskBotModelGroup? group,
    String name,
    String description, {
    Map<String, dynamic>? target,
  }) async {
    await _taskBotRequest(
      config,
      group?.path ?? '/taskbots/model-groups',
      method: group == null ? 'POST' : 'PATCH',
      body: {
        if (group == null) ...?target,
        'name': name,
        'description': description,
        if (group != null) 'expectedRevision': group.revision,
      },
    );
  }

  Future<void> deleteTaskBotModelGroup(
    AuthConfig config,
    TaskBotModelGroup group,
  ) async {
    await _taskBotRequest(config, group.path, method: 'DELETE');
  }

  Future<void> changeTaskBotMembership(
    AuthConfig config,
    TaskBotModelGroup group, {
    required List<String> add,
    required List<String> remove,
    Map<String, int>? confirmedSources,
  }) async {
    await _taskBotRequest(
      config,
      '${group.path}/members',
      method: 'PUT',
      body: {
        'addBotIds': add,
        'removeBotIds': remove,
        'expectedRevision': group.revision,
        if (confirmedSources != null && confirmedSources.isNotEmpty) ...{
          'allowTransfer': true,
          'expectedSourceRevisions': confirmedSources,
        },
      },
    );
  }

  Future<TaskBotSwitchImpact> previewTaskBotSwitch(
    AuthConfig config,
    TaskBotModelGroup group,
    Map<String, dynamic> target,
  ) async {
    final data = await _taskBotRequest(
      config,
      '${group.path}/switch-preview',
      method: 'POST',
      body: {...target, 'expectedRevision': group.revision},
    );
    if (data['valid'] != true) throw const FormatException();
    return TaskBotSwitchImpact.fromJson(
      data['summary'] as Map<String, dynamic>,
    );
  }

  Future<TaskBotModelGroupSwitchResult> switchTaskBotModelGroup(
    AuthConfig config,
    TaskBotModelGroup group,
    Map<String, dynamic> target,
  ) async {
    final data = await _taskBotRequest(
      config,
      '${group.path}/switch',
      method: 'POST',
      body: {...target, 'expectedRevision': group.revision},
    );
    return TaskBotModelGroupSwitchResult.fromJson({
      'groupId': group.id,
      ...data,
    });
  }

  /// 原子批量换源（`POST /taskbots/model-groups/batch-switch`），零 CLI 配额热探测。
  Future<BatchSwitchModelGroupsResult> batchSwitchTaskBotModelGroups(
    AuthConfig config, {
    required String clientRequestId,
    required String sourceProviderConfigId,
    required String targetProviderConfigId,
    required List<BatchSwitchModelGroupItem> items,
  }) async {
    final data = await _taskBotRequest(
      config,
      '/taskbots/model-groups/batch-switch',
      method: 'POST',
      body: {
        'clientRequestId': clientRequestId,
        'sourceProviderConfigId': sourceProviderConfigId,
        'targetProviderConfigId': targetProviderConfigId,
        'items': items.map((item) => item.toJson()).toList(growable: false),
      },
    );
    return BatchSwitchModelGroupsResult.fromJson(data);
  }
}
