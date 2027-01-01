/// 按 Provider 批量原子换源弹窗（对齐 Wave 2 UI 规范 2.2 与 UX 2.2）。
/// - 仅消费 `/providers` 配置列表（严禁触发 `agy -p /quota` 或 CLI 配额探测）；
/// - 单次原子提交 `batchSwitchTaskBotModelGroups`（严禁前端循环 PATCH）；
/// - 完整三分流反馈：预检 409/400 冲突卡 / `committed=true` 写穿部分失败仅给「重新同步状态」 / 全量成功收口。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/agent_provider_config.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import 'model_group_batch_switch_parts.dart';
import 'taskbot_model_group_controller.dart';

final class ModelGroupBatchSwitchDialog extends StatefulWidget {
  const ModelGroupBatchSwitchDialog({
    super.key,
    required this.data,
    required this.groups,
    required this.bots,
    required this.providers,
    this.initialSourceProviderConfigId,
    required this.onSynced,
  });

  final DesktopData data;
  final List<TaskBotModelGroup> groups;
  final List<TaskBotModel> bots;
  final List<AgentProviderConfigModel> providers;
  final String? initialSourceProviderConfigId;
  final Future<void> Function() onSynced;

  static Future<void> show(
    BuildContext context, {
    required DesktopData data,
    required List<TaskBotModelGroup> groups,
    required List<TaskBotModel> bots,
    required List<AgentProviderConfigModel> providers,
    String? initialSourceProviderConfigId,
    required Future<void> Function() onSynced,
  }) => showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (_) => ModelGroupBatchSwitchDialog(
      data: data,
      groups: groups,
      bots: bots,
      providers: providers,
      initialSourceProviderConfigId: initialSourceProviderConfigId,
      onSynced: onSynced,
    ),
  );

  @override
  State<ModelGroupBatchSwitchDialog> createState() =>
      _ModelGroupBatchSwitchDialogState();
}

final class _ModelGroupBatchSwitchDialogState
    extends State<ModelGroupBatchSwitchDialog> {
  late String _sourceId;
  String _targetId = '';
  BatchSwitchMatchStrategy _strategy = BatchSwitchMatchStrategy.sameModelFirst;
  String _fallbackModel = '';
  late String _clientRequestId;
  bool _submitting = false;
  BatchSwitchPhase _phase = BatchSwitchPhase.idle;
  BatchSwitchModelGroupsResult? _result;
  String? _errorText;

  @override
  void initState() {
    super.initState();
    _clientRequestId = generateModelGroupRequestId();
    final sourceCandidates = _sourceProviderIds();
    final initial = widget.initialSourceProviderConfigId?.trim() ?? '';
    _sourceId = sourceCandidates.contains(initial)
        ? initial
        : (sourceCandidates.isNotEmpty ? sourceCandidates.first : '');
    _pickDefaultTarget();
  }

  List<String> _sourceProviderIds() {
    final unhealthy = <String>{};
    final all = <String>{};
    for (final g in widget.groups) {
      if (g.providerConfigId.isEmpty) continue;
      all.add(g.providerConfigId);
      if (!g.isHealthy) unhealthy.add(g.providerConfigId);
    }
    final ordered = [...unhealthy, ...all.where((id) => !unhealthy.contains(id))];
    return ordered;
  }

  List<AgentProviderConfigModel> _targetProviders() => widget.providers
      .where((p) => p.enabled && p.id != _sourceId)
      .toList(growable: false);

  List<String> _modelsForProvider(String providerConfigId) {
    final match = widget.providers
        .where((p) => p.id == providerConfigId)
        .firstOrNull;
    if (match == null) return const [];
    final models = <String>{
      if (match.defaultModel?.trim().isNotEmpty == true)
        match.defaultModel!.trim(),
      ...match.models.map((m) => m.trim()).where((m) => m.isNotEmpty),
    };
    return models.toList(growable: false);
  }

  String _providerLabel(String providerConfigId) {
    final match = widget.providers
        .where((p) => p.id == providerConfigId)
        .firstOrNull;
    if (match != null && match.displayName.trim().isNotEmpty) {
      return match.displayName.trim();
    }
    final group = widget.groups
        .where((g) => g.providerConfigId == providerConfigId)
        .firstOrNull;
    if (group != null && group.source.trim().isNotEmpty) {
      return group.source.trim();
    }
    return providerConfigId;
  }

  void _pickDefaultTarget() {
    final targets = _targetProviders();
    _targetId = targets.isNotEmpty ? targets.first.id : '';
    final models = _modelsForProvider(_targetId);
    _fallbackModel = models.isNotEmpty ? models.first : '';
  }

  void _resetKey() {
    _clientRequestId = generateModelGroupRequestId();
  }

  Future<void> _submit(List<BatchSwitchPreviewRow> plan) async {
    if (_submitting ||
        _phase == BatchSwitchPhase.partialCommitted ||
        plan.isEmpty ||
        _sourceId.isEmpty ||
        _targetId.isEmpty) {
      return;
    }
    setState(() {
      _submitting = true;
      _errorText = null;
    });
    try {
      final result = await widget.data.api
          .batchSwitchTaskBotModelGroups(
            widget.data.endpoint,
            clientRequestId: _clientRequestId,
            sourceProviderConfigId: _sourceId,
            targetProviderConfigId: _targetId,
            items: plan.map((r) => r.toRequestItem()).toList(growable: false),
          );
      if (!mounted) return;
      if (result.hasPartialFailure) {
        setState(() {
          _result = result;
          _phase = BatchSwitchPhase.partialCommitted;
        });
        await widget.onSynced();
        return;
      }
      await widget.onSynced();
      if (!mounted) return;
      Navigator.of(context).pop();
    } catch (error) {
      if (!mounted) return;
      final text = error.toString().replaceFirst(RegExp(r'^Exception:\s*'), '');
      final isConflict = text.contains('409') || text.contains('conflict');
      if (isConflict) _resetKey();
      setState(() {
        _errorText = isConflict
            ? '部分分组版本已变更，整批未提交。请刷新最新配置后重试。'
            : '批量换源未确认完成：$text';
        _phase = isConflict
            ? BatchSwitchPhase.preflightConflict
            : BatchSwitchPhase.idle;
      });
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    final danger = tokens.semantic(DesktopTone.danger);
    final sources = _sourceProviderIds();
    final targets = _targetProviders();
    final targetModels = _modelsForProvider(_targetId);
    final plan = buildBatchSwitchPlan(
      groups: widget.groups,
      bots: widget.bots,
      sourceProviderConfigId: _sourceId,
      targetModels: targetModels,
      fallbackModel: _fallbackModel,
      strategy: _strategy,
    );
    final isPartial = _phase == BatchSwitchPhase.partialCommitted;

    return PopScope(
      canPop: !_submitting,
      child: Dialog(
        backgroundColor: Colors.transparent,
        insetPadding: const EdgeInsets.all(24),
        child: DesktopSurface(
          elevation: DesktopElevation.l4,
          radius: DesktopRadius.xxl,
          child: ConstrainedBox(
            constraints: BoxConstraints(
              maxWidth: 560,
              maxHeight: MediaQuery.sizeOf(context).height * 0.82,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 16, 12, 12),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          '按 Provider 批量换源',
                          style: DesktopType.title.copyWith(
                            color: tokens.textPrimary,
                          ),
                        ),
                      ),
                      DesktopButton.icon(
                        tooltip: '关闭',
                        onPressed: _submitting
                            ? null
                            : () => Navigator.of(context).pop(),
                        child: const DesktopIcon(DesktopGlyph.close, size: 15),
                      ),
                    ],
                  ),
                ),
                Divider(height: 1, color: tokens.borderSubtle),
                Flexible(
                  child: DesktopScrollEdgeFade(
                    child: SingleChildScrollView(
                      padding: const EdgeInsets.all(20),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: BatchSwitchLabeledDropdown(
                                  label: '来源 Provider',
                                  value: sources.contains(_sourceId)
                                      ? _sourceId
                                      : null,
                                  items: [
                                    for (final id in sources)
                                      DropdownMenuItem(
                                        value: id,
                                        child: Text(_providerLabel(id)),
                                      ),
                                  ],
                                  onChanged: _submitting || isPartial
                                      ? null
                                      : (next) {
                                          if (next == null) return;
                                          setState(() {
                                            _sourceId = next;
                                            _pickDefaultTarget();
                                            _resetKey();
                                          });
                                        },
                                ),
                              ),
                              const SizedBox(width: 12),
                              Expanded(
                                child: BatchSwitchLabeledDropdown(
                                  label: '目标 Provider',
                                  value: targets.any((p) => p.id == _targetId)
                                      ? _targetId
                                      : null,
                                  items: [
                                    for (final p in targets)
                                      DropdownMenuItem(
                                        value: p.id,
                                        child: Text(p.displayName),
                                      ),
                                  ],
                                  onChanged: _submitting || isPartial
                                      ? null
                                      : (next) {
                                          if (next == null) return;
                                          setState(() {
                                            _targetId = next;
                                            final m = _modelsForProvider(next);
                                            _fallbackModel =
                                                m.isNotEmpty ? m.first : '';
                                            _resetKey();
                                          });
                                        },
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 14),
                          DesktopSegmentedControl<BatchSwitchMatchStrategy>(
                            value: _strategy,
                            height: 32,
                            onChanged: _submitting || isPartial
                                ? (_) {}
                                : (next) => setState(() {
                                    _strategy = next;
                                    _resetKey();
                                  }),
                            options: const [
                              (
                                value: BatchSwitchMatchStrategy.sameModelFirst,
                                label: '优先同名模型',
                                icon: null,
                              ),
                              (
                                value: BatchSwitchMatchStrategy.uniformModel,
                                label: '统一指定模型',
                                icon: null,
                              ),
                            ],
                          ),
                          if (targetModels.isNotEmpty) ...[
                            const SizedBox(height: 12),
                            BatchSwitchLabeledDropdown(
                              label: _strategy ==
                                      BatchSwitchMatchStrategy.sameModelFirst
                                  ? '无同名时回退模型'
                                  : '目标模型',
                              value: targetModels.contains(_fallbackModel)
                                  ? _fallbackModel
                                  : null,
                              items: [
                                for (final m in targetModels)
                                  DropdownMenuItem(value: m, child: Text(m)),
                              ],
                              onChanged: _submitting || isPartial
                                  ? null
                                  : (next) {
                                      if (next == null) return;
                                      setState(() {
                                        _fallbackModel = next;
                                        _resetKey();
                                      });
                                    },
                            ),
                          ],
                          const SizedBox(height: 16),
                          BatchSwitchPreviewWell(plan: plan),
                          if (_errorText != null) ...[
                            const SizedBox(height: 12),
                            Container(
                              padding: const EdgeInsets.all(10),
                              decoration: BoxDecoration(
                                color: danger.soft,
                                borderRadius: BorderRadius.circular(
                                  DesktopRadius.md,
                                ),
                              ),
                              child: Text(
                                _errorText!,
                                style: DesktopType.caption.copyWith(
                                  color: danger.foreground,
                                ),
                              ),
                            ),
                          ],
                          if (isPartial && _result != null) ...[
                            const SizedBox(height: 12),
                            Container(
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: warning.soft,
                                borderRadius: BorderRadius.circular(
                                  DesktopRadius.md,
                                ),
                                border: Border.all(color: warning.border),
                              ),
                              child: Text(
                                '分组切换已提交，但有 ${_result!.materializedFailedBotIds.length} 位成员同步失败（不会重复切换）。请点击下方「重新同步状态」核对。',
                                style: DesktopType.caption.copyWith(
                                  color: warning.foreground,
                                  fontFeatures: DesktopType.figures,
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ),
                ),
                Divider(height: 1, color: tokens.borderSubtle),
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 12, 20, 16),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      if (!isPartial) ...[
                        DesktopButton(
                          height: 32,
                          kind: DesktopButtonKind.secondary,
                          onPressed: _submitting
                              ? null
                              : () => Navigator.of(context).pop(),
                          child: const Text('取消'),
                        ),
                        const SizedBox(width: 8),
                        DesktopButton(
                          height: 32,
                          kind: DesktopButtonKind.primary,
                          onPressed: _submitting || plan.isEmpty
                              ? null
                              : () => unawaited(_submit(plan)),
                          child: Text(_submitting ? '正在换源…' : '确认原子换源'),
                        ),
                      ] else
                        DesktopButton(
                          height: 32,
                          kind: DesktopButtonKind.primary,
                          onPressed: () {
                            unawaited(widget.onSynced());
                            Navigator.of(context).pop();
                          },
                          child: const Text('重新同步状态'),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
