import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/agent_provider_config.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_view_parts.dart';
import 'provider_presets_catalog.dart';

/// 1:1 复刻 Console `PiCompatEditor`（7 项布尔三态 + 输出 Token 字段）。
final class PiCompatEditor extends StatelessWidget {
  const PiCompatEditor({
    super.key,
    required this.value,
    required this.onChanged,
  });

  final Map<String, dynamic> value;
  final ValueChanged<Map<String, dynamic>> onChanged;

  static const _boolFields = <(String key, String label)>[
    ('supportsStore', '支持 store 参数'),
    ('supportsDeveloperRole', '支持 developer 角色'),
    ('supportsReasoningEffort', '支持 reasoning_effort'),
    ('supportsUsageInStreaming', '流式返回用量（stream_options）'),
    ('requiresToolResultName', '工具结果要求 name 字段'),
    ('requiresAssistantAfterToolResult', '工具结果后要求 assistant 消息'),
    ('supportsStrictMode', '支持 strict JSON Schema'),
  ];

  void _setBool(String key, String mode) {
    final next = Map<String, dynamic>.from(value);
    if (mode == 'auto') {
      next.remove(key);
    } else {
      next[key] = mode == 'yes';
    }
    onChanged(next);
  }

  void _setMaxTokensField(String field) {
    final next = Map<String, dynamic>.from(value);
    if (field == 'auto') {
      next.remove('maxTokensField');
    } else {
      next['maxTokensField'] = field;
    }
    onChanged(next);
  }

  @override
  Widget build(BuildContext context) {
    final maxTokensField = value['maxTokensField']?.toString() ?? 'auto';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final (key, label) in _boolFields) ...[
          Row(
            children: [
              Expanded(child: Text(label, style: DesktopType.caption)),
              DesktopSegmentedControl<String>(
                height: 24,
                value: !value.containsKey(key)
                    ? 'auto'
                    : value[key] == true
                    ? 'yes'
                    : 'no',
                onChanged: (mode) => _setBool(key, mode),
                options: const [
                  (value: 'auto', label: '自动', icon: null),
                  (value: 'yes', label: '支持', icon: null),
                  (value: 'no', label: '禁用', icon: null),
                ],
              ),
            ],
          ),
          const SizedBox(height: 6),
        ],
        const SizedBox(height: 4),
        DropdownButtonFormField<String>(
          initialValue: const {'max_tokens', 'max_completion_tokens'}
                  .contains(maxTokensField)
              ? maxTokensField
              : 'auto',
          decoration: const InputDecoration(labelText: '输出 Token 字段'),
          items: const [
            DropdownMenuItem(value: 'auto', child: Text('自动')),
            DropdownMenuItem(value: 'max_tokens', child: Text('max_tokens')),
            DropdownMenuItem(
              value: 'max_completion_tokens',
              child: Text('max_completion_tokens'),
            ),
          ],
          onChanged: (v) => _setMaxTokensField(v ?? 'auto'),
        ),
      ],
    );
  }
}

/// 1:1 复刻 Console `ProviderModelEditor` + PI 模型规格详编面板。
final class ProviderModelEditor extends StatefulWidget {
  const ProviderModelEditor({
    super.key,
    required this.api,
    required this.endpoint,
    required this.providerId,
    required this.providerType,
    required this.modelProvider,
    required this.baseUrl,
    required this.models,
    required this.defaultModel,
    required this.modelDefinitions,
    required this.busy,
    required this.onModelsChanged,
    required this.onDefaultModelChanged,
    required this.onDefinitionsChanged,
    required this.onRefreshRemoteModels,
    required this.onTestModel,
  });

  final GatewayApi api;
  final AuthConfig endpoint;
  final String providerId;
  final AgentProviderType providerType;
  final String modelProvider;
  final String baseUrl;
  final List<String> models;
  final String defaultModel;
  final List<Map<String, dynamic>> modelDefinitions;
  final bool busy;
  final ValueChanged<List<String>> onModelsChanged;
  final ValueChanged<String> onDefaultModelChanged;
  final ValueChanged<List<Map<String, dynamic>>> onDefinitionsChanged;
  final Future<void> Function() onRefreshRemoteModels;
  final Future<void> Function(String modelId) onTestModel;

  @override
  State<ProviderModelEditor> createState() => _ProviderModelEditorState();
}

class _ProviderModelEditorState extends State<ProviderModelEditor> {
  String _filter = '';
  bool _adding = false;
  final _newModel = TextEditingController();
  String? _selectedModel;
  bool _lookupBusy = false;

  @override
  void dispose() {
    _newModel.dispose();
    super.dispose();
  }

  void _addModel() {
    final raw = _newModel.text.trim();
    if (raw.isEmpty) return;
    if (raw.length > 256 || raw.contains(',') || raw.contains('\n')) {
      desktopToast(context, '模型 ID 须为单行且不超过 256 字符，不能包含逗号或换行。');
      return;
    }
    if (widget.models.contains(raw)) {
      desktopToast(context, '该模型已存在于列表中。');
      return;
    }
    if (widget.models.length >= AgentProviderConfigModel.maxModels) {
      desktopToast(
        context,
        '模型总数已达上限（${AgentProviderConfigModel.maxModels} 个）。',
      );
      return;
    }
    widget.onModelsChanged([...widget.models, raw]);
    _newModel.clear();
    setState(() {
      _adding = false;
      _selectedModel = raw;
    });
  }

  void _removeModel(String model) {
    if (model == widget.defaultModel) {
      desktopToast(context, '无法删除默认模型，请先切换其他默认模型。');
      return;
    }
    final nextModels = widget.models
        .where((item) => item != model)
        .toList(growable: false);
    final nextDefs = widget.modelDefinitions
        .where((def) => def['id']?.toString() != model)
        .toList(growable: false);
    widget.onModelsChanged(nextModels);
    widget.onDefinitionsChanged(nextDefs);
    if (_selectedModel == model) setState(() => _selectedModel = null);
  }

  Map<String, dynamic> _definitionFor(String modelId) {
    for (final def in widget.modelDefinitions) {
      if (def['id']?.toString() == modelId) {
        return Map<String, dynamic>.from(def);
      }
    }
    return <String, dynamic>{'id': modelId};
  }

  void _updateDefinition(String modelId, Map<String, dynamic> updated) {
    final next = <Map<String, dynamic>>[];
    var replaced = false;
    for (final def in widget.modelDefinitions) {
      if (def['id']?.toString() == modelId) {
        next.add(updated);
        replaced = true;
      } else {
        next.add(def);
      }
    }
    if (!replaced) next.add(updated);
    widget.onDefinitionsChanged(next);
  }

  Future<void> _lookupReference(String modelId) async {
    if (_lookupBusy) return;
    setState(() => _lookupBusy = true);
    try {
      final meta = await widget.api.fetchPiModelMetadata(
        widget.endpoint,
        modelId: modelId,
        modelProvider: widget.modelProvider.isEmpty
            ? 'openai'
            : widget.modelProvider,
        baseUrl: widget.baseUrl.isEmpty ? null : widget.baseUrl,
      );
      if (!mounted) return;
      final rec = meta.recommendation;
      final preset = meta.preset;
      final price = meta.price;
      final next = _definitionFor(modelId);
      next['id'] = modelId;
      for (final source in [preset, rec]) {
        if (source['reasoning'] != null) next['reasoning'] = source['reasoning'];
        if (source['input'] != null) next['input'] = source['input'];
        if (source['contextWindow'] != null) {
          next['contextWindow'] = source['contextWindow'];
        }
        if (source['maxTokens'] != null) next['maxTokens'] = source['maxTokens'];
      }
      if (price.isNotEmpty) {
        next['cost'] = price;
      } else if (rec['cost'] is Map) {
        next['cost'] = Map<String, dynamic>.from(rec['cost'] as Map);
      }
      _updateDefinition(modelId, next);
      desktopToast(context, '已填入参考模型规格', tone: DesktopTone.success);
    } catch (error) {
      if (mounted) desktopToast(context, '$error');
    } finally {
      if (mounted) setState(() => _lookupBusy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final filtered = widget.models
        .where((m) => _filter.isEmpty || m.toLowerCase().contains(_filter))
        .toList(growable: false);
    final isPi = widget.providerType == AgentProviderType.piAgent;
    final selected = _selectedModel;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Wrap(
          spacing: 8,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            SizedBox(
              width: 190,
              height: 30,
              child: TextField(
                style: DesktopType.caption,
                onChanged: (v) =>
                    setState(() => _filter = v.trim().toLowerCase()),
                decoration: const InputDecoration(
                  hintText: '筛选模型…',
                  contentPadding: EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 4,
                  ),
                ),
              ),
            ),
            DesktopBadge('共 ${widget.models.length} 个'),
            const SizedBox(width: 4),
            DesktopButton(
              height: 28,
              kind: DesktopButtonKind.secondary,
              onPressed: widget.busy
                  ? null
                  : () => setState(() => _adding = !_adding),
              child: const Text('添加模型'),
            ),
            DesktopButton(
              height: 28,
              kind: DesktopButtonKind.secondary,
              onPressed: widget.busy
                  ? null
                  : () => unawaited(widget.onRefreshRemoteModels()),
              child: const Text('刷新远端模型'),
            ),
          ],
        ),
        if (_adding) ...[
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: SizedBox(
                  height: 32,
                  child: TextField(
                    controller: _newModel,
                    style: DesktopType.code.copyWith(fontSize: 12),
                    decoration: const InputDecoration(
                      hintText: '输入模型 ID',
                      contentPadding: EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 4,
                      ),
                    ),
                    onSubmitted: (_) => _addModel(),
                  ),
                ),
              ),
              const SizedBox(width: 6),
              DesktopButton(
                height: 28,
                kind: DesktopButtonKind.primary,
                onPressed: _addModel,
                child: const Text('确认添加'),
              ),
              const SizedBox(width: 4),
              DesktopButton(
                height: 28,
                onPressed: () => setState(() => _adding = false),
                child: const Text('取消'),
              ),
            ],
          ),
        ],
        const SizedBox(height: 12),
        if (filtered.isEmpty)
          const DesktopEmpty('暂无匹配模型')
        else
          for (final model in filtered) ...[
            DesktopCard(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              borderColor: selected == model
                  ? tokens.semantic(DesktopTone.info).base
                  : null,
              onTap: isPi ? () => setState(() => _selectedModel = model) : null,
              child: Row(
                children: [
                  DesktopModelBrandIcon(
                    modelId: model,
                    provider: widget.providerType.wireValue,
                    size: 15,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      model,
                      style: DesktopType.code.copyWith(fontSize: 12),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  if (model == widget.defaultModel)
                    const Padding(
                      padding: EdgeInsets.only(right: 6),
                      child: DesktopBadge('默认', tone: DesktopTone.success),
                    )
                  else
                    Padding(
                      padding: const EdgeInsets.only(right: 4),
                      child: DesktopButton(
                        height: 24,
                        onPressed: widget.busy
                            ? null
                            : () => widget.onDefaultModelChanged(model),
                        child: const Text('设为默认'),
                      ),
                    ),
                  DesktopButton(
                    height: 24,
                    onPressed: widget.busy
                        ? null
                        : () => unawaited(widget.onTestModel(model)),
                    child: const Text('测试'),
                  ),
                  const SizedBox(width: 4),
                  DesktopIconAction(
                    DesktopGlyph.trash2,
                    '移除模型',
                    widget.busy ? null : () => _removeModel(model),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 6),
          ],
        if (isPi && selected != null && widget.models.contains(selected)) ...[
          const SizedBox(height: 14),
          _PiModelSpecPanel(
            key: ValueKey('spec-$selected'),
            modelId: selected,
            def: _definitionFor(selected),
            busy: widget.busy || _lookupBusy,
            onLookup: () => _lookupReference(selected),
            onTest: () => widget.onTestModel(selected),
            onReset: () {
              final next = widget.modelDefinitions
                  .where((d) => d['id']?.toString() != selected)
                  .toList(growable: false);
              widget.onDefinitionsChanged(next);
            },
            onChanged: (nextDef) => _updateDefinition(selected, nextDef),
            tokens: tokens,
          ),
        ],
      ],
    );
  }
}

final class _PiModelSpecPanel extends StatefulWidget {
  const _PiModelSpecPanel({
    super.key,
    required this.modelId,
    required this.def,
    required this.busy,
    required this.onLookup,
    required this.onTest,
    required this.onReset,
    required this.onChanged,
    required this.tokens,
  });

  final String modelId;
  final Map<String, dynamic> def;
  final bool busy;
  final VoidCallback onLookup;
  final VoidCallback onTest;
  final VoidCallback onReset;
  final ValueChanged<Map<String, dynamic>> onChanged;
  final RcodexDesktopTokens tokens;

  @override
  State<_PiModelSpecPanel> createState() => _PiModelSpecPanelState();
}

class _PiModelSpecPanelState extends State<_PiModelSpecPanel> {
  late final TextEditingController _name = TextEditingController(
    text: widget.def['name']?.toString() ?? '',
  );
  late final TextEditingController _ctxWin = TextEditingController(
    text: widget.def['contextWindow']?.toString() ?? '',
  );
  late final TextEditingController _maxOut = TextEditingController(
    text: widget.def['maxTokens']?.toString() ?? '',
  );
  bool _costOpen = false;
  bool _effortOpen = false;
  bool _compatOpen = false;

  @override
  void dispose() {
    _name.dispose();
    _ctxWin.dispose();
    _maxOut.dispose();
    super.dispose();
  }

  void _patch(String key, Object? val) {
    final next = Map<String, dynamic>.from(widget.def);
    next['id'] = widget.modelId;
    if (val == null || (val is String && val.trim().isEmpty)) {
      next.remove(key);
    } else {
      next[key] = val;
    }
    widget.onChanged(next);
  }

  @override
  Widget build(BuildContext context) {
    final reasoning = widget.def['reasoning'];
    final supportsImage = (widget.def['input'] as List?)?.contains('image');
    final apiOverride = widget.def['api']?.toString() ?? 'inherit';
    final cost = (widget.def['cost'] as Map?)?.cast<String, dynamic>() ?? {};
    final compat =
        (widget.def['compat'] as Map?)?.cast<String, dynamic>() ?? {};
    final effortMap =
        (widget.def['effortMap'] as Map?)?.cast<String, dynamic>() ?? {};

    return DesktopFormSection(
      title: '模型规格 · ${widget.modelId}',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 6,
            children: [
              DesktopButton(
                height: 26,
                kind: DesktopButtonKind.secondary,
                onPressed: widget.busy ? null : widget.onLookup,
                child: const Text('查询参考规格'),
              ),
              DesktopButton(
                height: 26,
                kind: DesktopButtonKind.secondary,
                onPressed: widget.busy ? null : widget.onTest,
                child: const Text('测试模型'),
              ),
              DesktopButton(
                height: 26,
                onPressed: widget.busy ? null : widget.onReset,
                child: const Text('重置为自动'),
              ),
            ],
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _name,
            maxLength: 160,
            decoration: const InputDecoration(
              labelText: '显示名称',
              counterText: '',
            ),
            onChanged: (v) => _patch('name', v.trim()),
          ),
          const SizedBox(height: 8),
          DropdownButtonFormField<String>(
            initialValue: piApiProtocolOptions.any((o) => o.$1 == apiOverride)
                ? apiOverride
                : 'inherit',
            decoration: const InputDecoration(labelText: 'API 协议覆盖'),
            items: [
              const DropdownMenuItem(value: 'inherit', child: Text('继承 Provider')),
              for (final (v, label) in piApiProtocolOptions.skip(1))
                DropdownMenuItem(value: v, child: Text(label)),
            ],
            onChanged: (v) => _patch('api', v == 'inherit' ? null : v),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              const Expanded(child: Text('推理能力', style: DesktopType.caption)),
              DesktopSegmentedControl<String>(
                height: 24,
                value: reasoning is! bool
                    ? 'auto'
                    : reasoning
                    ? 'yes'
                    : 'no',
                onChanged: (m) => _patch('reasoning', m == 'auto' ? null : m == 'yes'),
                options: const [
                  (value: 'auto', label: '自动', icon: null),
                  (value: 'yes', label: '支持', icon: null),
                  (value: 'no', label: '不支持', icon: null),
                ],
              ),
            ],
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              const Expanded(child: Text('图片输入', style: DesktopType.caption)),
              DesktopSegmentedControl<String>(
                height: 24,
                value: widget.def['input'] == null
                    ? 'auto'
                    : supportsImage == true
                    ? 'yes'
                    : 'no',
                onChanged: (m) => _patch(
                  'input',
                  m == 'auto'
                      ? null
                      : (m == 'yes' ? ['text', 'image'] : ['text']),
                ),
                options: const [
                  (value: 'auto', label: '自动', icon: null),
                  (value: 'yes', label: '支持', icon: null),
                  (value: 'no', label: '不支持', icon: null),
                ],
              ),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _ctxWin,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(labelText: '上下文窗口（Token）'),
                  onChanged: (v) => _patch('contextWindow', int.tryParse(v.trim())),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: TextField(
                  controller: _maxOut,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(labelText: '最大输出（Token）'),
                  onChanged: (v) => _patch('maxTokens', int.tryParse(v.trim())),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          _buildFoldHeader(
            '价格（美元 / 百万 Token）',
            _costOpen,
            () => setState(() => _costOpen = !_costOpen),
          ),
          if (_costOpen)
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final (key, label) in const [
                  ('input', '输入'),
                  ('output', '输出'),
                  ('cacheRead', '缓存读取'),
                  ('cacheWrite', '缓存写入'),
                ])
                  SizedBox(
                    width: 140,
                    child: TextFormField(
                      initialValue: cost[key]?.toString() ?? '',
                      keyboardType: const TextInputType.numberWithOptions(
                        decimal: true,
                      ),
                      decoration: InputDecoration(labelText: label),
                      onChanged: (v) {
                        final nextCost = Map<String, dynamic>.from(cost);
                        final numVal = double.tryParse(v.trim());
                        if (numVal == null) {
                          nextCost.remove(key);
                        } else {
                          nextCost[key] = numVal;
                        }
                        _patch('cost', nextCost.isEmpty ? null : nextCost);
                      },
                    ),
                  ),
              ],
            ),
          _buildFoldHeader(
            '推理档位映射',
            _effortOpen,
            () => setState(() => _effortOpen = !_effortOpen),
          ),
          if (_effortOpen)
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final level in const [
                  'off',
                  'minimal',
                  'low',
                  'medium',
                  'high',
                  'xhigh',
                  'max',
                ])
                  SizedBox(
                    width: 120,
                    child: TextFormField(
                      initialValue: effortMap[level]?.toString() ?? '',
                      maxLength: 64,
                      decoration: InputDecoration(
                        labelText: level,
                        hintText: '留空自动 / - 禁用',
                        counterText: '',
                      ),
                      onChanged: (v) {
                        final nextMap = Map<String, dynamic>.from(effortMap);
                        if (v.trim().isEmpty) {
                          nextMap.remove(level);
                        } else {
                          nextMap[level] = v.trim();
                        }
                        _patch('effortMap', nextMap.isEmpty ? null : nextMap);
                      },
                    ),
                  ),
              ],
            ),
          _buildFoldHeader(
            '协议兼容选项',
            _compatOpen,
            () => setState(() => _compatOpen = !_compatOpen),
          ),
          if (_compatOpen)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: PiCompatEditor(
                value: compat,
                onChanged: (nextCompat) =>
                    _patch('compat', nextCompat.isEmpty ? null : nextCompat),
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildFoldHeader(String title, bool open, VoidCallback onTap) {
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(
          children: [
            DesktopIcon(
              open ? DesktopGlyph.chevron : DesktopGlyph.chevronRight,
              size: 13,
              color: widget.tokens.textMuted,
            ),
            const SizedBox(width: 4),
            Text(
              title,
              style: DesktopType.caption.copyWith(fontWeight: FontWeight.w500),
            ),
          ],
        ),
      ),
    );
  }
}
