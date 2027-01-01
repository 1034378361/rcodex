/// 智能体模型组纯状态控制器（对齐 Wave 2 技术契约与 UX 2.1/2.2）。
/// - 管理模型组列表、未分组智能体投影、异常源汇总、冲突版本标记与单/批量切换防重入；
/// - 严禁在本模块或打开弹窗/切组热路径触发 `fetchProviderQuotaSummary(refresh: true)` 或 CLI 探测。
library;

import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:rcodex_protocol/models/agent_provider_config.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';

enum BatchSwitchMatchStrategy { sameModelFirst, uniformModel }

/// 生成批量换源唯一幂等键（`mg_<16-hex>`）。
String generateModelGroupRequestId() {
  final rand = Random.secure();
  final buf = StringBuffer('mg_');
  for (var i = 0; i < 16; i++) {
    buf.write(rand.nextInt(16).toRadixString(16));
  }
  return buf.toString();
}

/// 成员单机换模短路防呆：目标规格与当前生效规格完全一致时禁止误移出分组。
bool isNoOpMemberSwitch(
  TaskBotModel bot, {
  required String provider,
  String? providerConfigId,
  String? model,
  String? reasoningEffort,
}) {
  String norm(String? v) => v?.trim() ?? '';
  return norm(bot.provider) == norm(provider) &&
      norm(bot.providerConfigId) == norm(providerConfigId) &&
      norm(bot.model) == norm(model) &&
      norm(bot.reasoningEffort) == norm(reasoningEffort);
}

/// 批量换源单组计划项。
@immutable
final class BatchSwitchPreviewRow {
  const BatchSwitchPreviewRow({
    required this.group,
    required this.sourceModel,
    required this.targetModel,
    required this.memberCount,
    required this.runningMemberCount,
  });

  final TaskBotModelGroup group;
  final String sourceModel;
  final String targetModel;
  final int memberCount;
  final int runningMemberCount;

  BatchSwitchModelGroupItem toRequestItem() => BatchSwitchModelGroupItem(
    groupId: group.id,
    expectedRevision: group.revision,
    model: targetModel,
    reasoningEffort: group.reasoningEffort,
  );
}

/// 计算批量换源影响面预览（`sameModelFirst` 优先同名，否则回退统一目标模型）。
List<BatchSwitchPreviewRow> buildBatchSwitchPlan({
  required List<TaskBotModelGroup> groups,
  required List<TaskBotModel> bots,
  required String sourceProviderConfigId,
  required List<String> targetModels,
  required String fallbackModel,
  required BatchSwitchMatchStrategy strategy,
}) {
  final botById = {for (final b in bots) b.id: b};
  final targetSet = targetModels.toSet();
  final rows = <BatchSwitchPreviewRow>[];
  for (final group in groups) {
    if (group.providerConfigId != sourceProviderConfigId) continue;
    final currentModel = (group.model ?? '').trim();
    final chosenModel =
        strategy == BatchSwitchMatchStrategy.sameModelFirst &&
            currentModel.isNotEmpty &&
            targetSet.contains(currentModel)
        ? currentModel
        : fallbackModel.trim();
    if (chosenModel.isEmpty) continue;
    final runningCount = group.members
        .map((id) => botById[id])
        .where((b) => b != null && b.isRunning)
        .length;
    rows.add(
      BatchSwitchPreviewRow(
        group: group,
        sourceModel: currentModel.isEmpty ? '默认模型' : currentModel,
        targetModel: chosenModel,
        memberCount: group.members.length,
        runningMemberCount: runningCount,
      ),
    );
  }
  return List.unmodifiable(rows);
}

/// 异常模型源摘要（供置顶应急迁移横幅展示）。
@immutable
final class UnhealthySourceSummary {
  const UnhealthySourceSummary({
    required this.providerConfigId,
    required this.displayName,
    required this.groupCount,
    required this.memberCount,
  });

  final String providerConfigId;
  final String displayName;
  final int groupCount;
  final int memberCount;
}

/// 批量换源结果三分流状态。
enum BatchSwitchPhase { idle, submitting, preflightConflict, partialCommitted, succeeded }

/// 模型组视图状态控制器。
final class TaskBotModelGroupController extends ChangeNotifier {
  List<TaskBotModelGroup> _groups = const [];
  List<TaskBotModel> _bots = const [];
  List<AgentProviderConfigModel> _providers = const [];
  String _searchQuery = '';
  final Set<String> _expandedGroupIds = {};
  final Set<String> _selectedUngroupedIds = {};
  final Set<String> _conflictGroupIds = {};
  final Set<String> _inFlightKeys = {};
  bool _ungroupedExpanded = false;

  BatchSwitchPhase _batchPhase = BatchSwitchPhase.idle;
  BatchSwitchModelGroupsResult? _lastBatchResult;
  String? _batchError;

  List<TaskBotModelGroup> get groups => _groups;
  List<TaskBotModel> get bots => _bots;
  List<AgentProviderConfigModel> get providers => _providers;
  String get searchQuery => _searchQuery;
  Set<String> get expandedGroupIds => Set.unmodifiable(_expandedGroupIds);
  Set<String> get selectedUngroupedIds =>
      Set.unmodifiable(_selectedUngroupedIds);
  Set<String> get conflictGroupIds => Set.unmodifiable(_conflictGroupIds);
  bool get ungroupedExpanded => _ungroupedExpanded;
  BatchSwitchPhase get batchPhase => _batchPhase;
  BatchSwitchModelGroupsResult? get lastBatchResult => _lastBatchResult;
  String? get batchError => _batchError;

  bool isBusy(String key) => _inFlightKeys.contains(key);

  bool tryLock(String key) {
    if (_inFlightKeys.contains(key)) return false;
    _inFlightKeys.add(key);
    notifyListeners();
    return true;
  }

  void releaseLock(String key) {
    if (_inFlightKeys.remove(key)) notifyListeners();
  }

  void updateSnapshot({
    List<TaskBotModelGroup>? groups,
    List<TaskBotModel>? bots,
    List<AgentProviderConfigModel>? providers,
  }) {
    if (groups != null) _groups = List.unmodifiable(groups);
    if (bots != null) _bots = List.unmodifiable(bots);
    if (providers != null) _providers = List.unmodifiable(providers);
    final validUngrouped = ungroupedBots.map((b) => b.id).toSet();
    _selectedUngroupedIds.removeWhere((id) => !validUngrouped.contains(id));
    final validGroups = _groups.map((g) => g.id).toSet();
    _conflictGroupIds.removeWhere((id) => !validGroups.contains(id));
    notifyListeners();
  }

  void setSearchQuery(String query) {
    final normalized = query.trim().toLowerCase();
    if (_searchQuery == normalized) return;
    _searchQuery = normalized;
    notifyListeners();
  }

  void toggleGroupExpanded(String groupId) {
    if (!_expandedGroupIds.add(groupId)) _expandedGroupIds.remove(groupId);
    notifyListeners();
  }

  void toggleUngroupedExpanded() {
    _ungroupedExpanded = !_ungroupedExpanded;
    notifyListeners();
  }

  void toggleUngroupedSelection(String botId) {
    if (!_selectedUngroupedIds.add(botId)) _selectedUngroupedIds.remove(botId);
    notifyListeners();
  }

  void clearUngroupedSelection() {
    if (_selectedUngroupedIds.isEmpty) return;
    _selectedUngroupedIds.clear();
    notifyListeners();
  }

  void markConflict(String groupId) {
    if (_conflictGroupIds.add(groupId)) notifyListeners();
  }

  void clearConflict(String groupId) {
    if (_conflictGroupIds.remove(groupId)) notifyListeners();
  }

  /// 排序后的可见分组：异常源优先 → 成员数降序 → 名称字典序。
  List<TaskBotModelGroup> get filteredGroups {
    final list = _groups.where((g) {
      if (_searchQuery.isEmpty) return true;
      return g.name.toLowerCase().contains(_searchQuery) ||
          g.source.toLowerCase().contains(_searchQuery) ||
          (g.model ?? '').toLowerCase().contains(_searchQuery);
    }).toList();
    list.sort((a, b) {
      if (a.isHealthy != b.isHealthy) return a.isHealthy ? 1 : -1;
      if (a.members.length != b.members.length) {
        return b.members.length.compareTo(a.members.length);
      }
      return a.name.compareTo(b.name);
    });
    return List.unmodifiable(list);
  }

  /// 未加入任何模型组的智能体投影。
  List<TaskBotModel> get ungroupedBots {
    final grouped = <String>{};
    for (final g in _groups) {
      grouped.addAll(g.members);
    }
    return List.unmodifiable(
      _bots.where((b) => !grouped.contains(b.id)),
    );
  }

  /// 异常模型源汇总（用于应急迁移横幅）。
  List<UnhealthySourceSummary> get unhealthySources {
    final bySource = <String, ({String name, int groups, Set<String> bots})>{};
    for (final g in _groups) {
      if (g.isHealthy) continue;
      final key = g.providerConfigId.isNotEmpty ? g.providerConfigId : g.source;
      final prev = bySource[key];
      bySource[key] = (
        name: g.source.isNotEmpty ? g.source : key,
        groups: (prev?.groups ?? 0) + 1,
        bots: {...?prev?.bots, ...g.members},
      );
    }
    return bySource.entries
        .map(
          (e) => UnhealthySourceSummary(
            providerConfigId: e.key,
            displayName: e.value.name,
            groupCount: e.value.groups,
            memberCount: e.value.bots.length,
          ),
        )
        .toList(growable: false);
  }

  /// 记录批量换源三分流结果。
  void recordBatchResult(BatchSwitchModelGroupsResult result) {
    _lastBatchResult = result;
    _batchError = null;
    if (result.hasPartialFailure) {
      // committed=true 且存在写穿失败成员时，锁定重复提交并仅允许重新同步状态。
      _batchPhase = BatchSwitchPhase.partialCommitted;
    } else if (result.committed) {
      _batchPhase = BatchSwitchPhase.succeeded;
    } else {
      _batchPhase = BatchSwitchPhase.preflightConflict;
    }
    notifyListeners();
  }

  void recordBatchError(String message, {bool isConflict = false}) {
    _batchError = message;
    _batchPhase = isConflict
        ? BatchSwitchPhase.preflightConflict
        : BatchSwitchPhase.idle;
    notifyListeners();
  }

  void resetBatchState() {
    _batchPhase = BatchSwitchPhase.idle;
    _lastBatchResult = null;
    _batchError = null;
    notifyListeners();
  }
}
