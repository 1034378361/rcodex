part of 'gateway_api.dart';

class TaskBotModelGroup {
  TaskBotModelGroup.fromJson(Map<String, dynamic> data)
    : id = data['id'] as String,
      name = data['name'] as String,
      description = data['description'] as String? ?? '',
      revision = data['revision'] as int,
      source =
          (data['providerDisplayName'] ?? data['providerConfigId']) as String,
      model = (data['effectiveModel'] ?? data['model']) as String?,
      members = Set<String>.from(data['memberBotIds'] as List);
  final String id, name, description, source;
  final int revision;
  final String? model;
  final Set<String> members;
  String get path => '/taskbots/model-groups/${Uri.encodeComponent(id)}';
}

class TaskBotSwitchImpact {
  TaskBotSwitchImpact.fromJson(Map<String, dynamic> data)
    : affected = data['willUpdateCount'] as int,
      running = data['runningNowCount'] as int,
      total = data['totalMembers'] as int;
  final int affected, running, total;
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

  Future<void> switchTaskBotModelGroup(
    AuthConfig config,
    TaskBotModelGroup group,
    Map<String, dynamic> target,
  ) async {
    await _taskBotRequest(
      config,
      '${group.path}/switch',
      method: 'POST',
      body: {...target, 'expectedRevision': group.revision},
    );
  }
}
