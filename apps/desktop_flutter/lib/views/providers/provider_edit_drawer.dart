import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/agent_provider_config.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/extension_center.dart';
import 'package:rcodex_protocol/models/runtime_settings.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_view_parts.dart';
import 'provider_account_and_dsh_panels.dart';
import 'provider_gateway_extras.dart';
import 'provider_model_editor.dart';
import 'provider_presets_catalog.dart';

enum ProviderDrawerTab { connection, models, extensions, advanced }

/// 1:1 复刻 Console 720px 右侧 `ProviderEditSheet`：
/// - 吸顶头（品牌图标、名称/类型/地址、启停开关、关闭）
/// - 4 Tab（连接配置 / 模型 / 扩展 / 高级与用量）
/// - 底部保存栏（脏改计数、还原、测试连接、保存配置）+ 未保存离开确认 + 两段式强制删除。
final class ProviderEditDrawer extends StatefulWidget {
  const ProviderEditDrawer({
    super.key,
    required this.api,
    required this.extras,
    required this.endpoint,
    required this.provider,
    required this.allProviders,
    required this.runtimes,
    required this.extensionSources,
    this.initialType,
    this.initialTab = ProviderDrawerTab.connection,
    required this.onSaved,
    required this.onDeleted,
    required this.onOpenRuntimeDrawer,
    required this.onClose,
  });

  final GatewayApi api;
  final ProviderGatewayExtras extras;
  final AuthConfig endpoint;
  final AgentProviderConfigModel? provider;
  final List<AgentProviderConfigModel> allProviders;
  final List<ManagedRuntimeStatusModel> runtimes;
  final List<ExtensionSourceModel> extensionSources;
  final AgentProviderType? initialType;
  final ProviderDrawerTab initialTab;
  final Future<void> Function(AgentProviderConfigModel? saved) onSaved;
  final Future<void> Function(String id, {required bool force}) onDeleted;
  final VoidCallback onOpenRuntimeDrawer;
  final VoidCallback onClose;

  @override
  State<ProviderEditDrawer> createState() => ProviderEditDrawerState();
}

/// 编辑模型源右侧抽屉状态（暴露 [requestClose] 统一遮罩、Esc 与关闭按钮的未保存确认）。
class ProviderEditDrawerState extends State<ProviderEditDrawer> {
  late ProviderDrawerTab _tab = widget.initialTab;
  late AgentProviderType _type;
  late final TextEditingController _displayName;
  late final TextEditingController _providerName;
  late final TextEditingController _baseUrl;
  late final TextEditingController _apiKey;
  late final TextEditingController _modelProvider;
  late final TextEditingController _command;
  late final TextEditingController _homePath;
  late final TextEditingController _sessionDir;
  late final TextEditingController _plugins;
  late final TextEditingController _approvedTools;
  late String _modelApi;
  late Map<String, dynamic> _modelCompat;
  late List<String> _models;
  late String _defaultModel;
  late List<Map<String, dynamic>> _modelDefinitions;
  late String _permissionMode;
  late String _thinkingLevel;
  late String _trustMode;
  late bool _enabled;
  bool _showKey = false;
  bool _clearApiKey = false;
  bool _saving = false;
  bool _testing = false;
  String? _testMessage;
  bool _testOk = true;
  int _dirtyCount = 0;

  String? _selectedExtSourceId;
  String _extCategory = '';
  String _extSearch = '';
  Future<RuntimeExtensionListModel>? _extFuture;
  Future<ProviderUsageMetricModel>? _usageFuture;

  bool get _isCreate => widget.provider == null;

  @override
  void initState() {
    super.initState();
    final p = widget.provider;
    _type = p?.type ?? widget.initialType ?? AgentProviderType.openAiCompatible;
    _displayName = TextEditingController(
      text: p?.displayName ?? providerTypeDisplayLabel(_type),
    );
    _providerName = TextEditingController(text: p?.providerName ?? '');
    _baseUrl = TextEditingController(text: p?.baseUrl ?? '');
    _apiKey = TextEditingController();
    _modelProvider = TextEditingController(text: p?.modelProvider ?? '');
    _command = TextEditingController(
      text: p?.command ??
          (_type == AgentProviderType.claudeCode
              ? 'claude'
              : _type == AgentProviderType.deepSeekHarness
              ? 'dsh'
              : ''),
    );
    _homePath = TextEditingController(text: p?.homePath ?? '');
    _sessionDir = TextEditingController(text: p?.sessionDir ?? '');
    _plugins = TextEditingController(text: p?.plugins.join('\n') ?? '');
    _approvedTools = TextEditingController(
      text: p?.approvedTools.join('\n') ?? '',
    );
    _modelApi = p?.modelApi ?? 'auto';
    _modelCompat = Map<String, dynamic>.from(p?.modelCompat ?? const {});
    _models = List<String>.from(p?.models ?? const []);
    _defaultModel = p?.defaultModel ?? '';
    _modelDefinitions = p?.modelDefinitions
            .map((e) => Map<String, dynamic>.from(e))
            .toList() ??
        [];
    _permissionMode = p?.permissionMode ?? 'default';
    _thinkingLevel = p?.thinkingLevel ?? 'medium';
    _trustMode = p?.trustMode ?? 'ask';
    _enabled = p?.enabled ?? true;

    for (final c in [
      _displayName,
      _providerName,
      _baseUrl,
      _apiKey,
      _modelProvider,
      _command,
      _homePath,
      _sessionDir,
      _plugins,
      _approvedTools,
    ]) {
      c.addListener(_markDirty);
    }

    if (p != null) {
      final matchedSources = _matchingExtensionSources();
      if (matchedSources.isNotEmpty) {
        _selectedExtSourceId = matchedSources.first.sourceId;
        _extCategory = matchedSources.first.categories.isNotEmpty
            ? matchedSources.first.categories.first.id
            : '';
        _loadExtensions();
      }
      _usageFuture = widget.extras
          .fetchProviderUsageAnalytics(
            widget.endpoint,
            providerId: p.id,
          )
          .catchError((Object _) => const ProviderUsageMetricModel());
    }
  }

  void _markDirty() {
    if (mounted) setState(() => _dirtyCount += 1);
  }

  void _resetToOriginal() {
    final p = widget.provider;
    if (p == null) {
      widget.onClose();
      return;
    }
    setState(() {
      _displayName.text = p.displayName;
      _providerName.text = p.providerName ?? '';
      _baseUrl.text = p.baseUrl ?? '';
      _apiKey.clear();
      _clearApiKey = false;
      _modelProvider.text = p.modelProvider ?? '';
      _command.text = p.command ?? '';
      _homePath.text = p.homePath ?? '';
      _sessionDir.text = p.sessionDir ?? '';
      _plugins.text = p.plugins.join('\n');
      _approvedTools.text = p.approvedTools.join('\n');
      _modelApi = p.modelApi;
      _modelCompat = Map<String, dynamic>.from(p.modelCompat);
      _models = List<String>.from(p.models);
      _defaultModel = p.defaultModel ?? '';
      _modelDefinitions = p.modelDefinitions
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      _permissionMode = p.permissionMode ?? 'default';
      _thinkingLevel = p.thinkingLevel ?? 'medium';
      _trustMode = p.trustMode ?? 'ask';
      _enabled = p.enabled;
      _dirtyCount = 0;
    });
  }

  @override
  void dispose() {
    _displayName.dispose();
    _providerName.dispose();
    _baseUrl.dispose();
    _apiKey.dispose();
    _modelProvider.dispose();
    _command.dispose();
    _homePath.dispose();
    _sessionDir.dispose();
    _plugins.dispose();
    _approvedTools.dispose();
    super.dispose();
  }

  List<ExtensionSourceModel> _matchingExtensionSources() {
    final targetProvider = _type.sessionProvider;
    return widget.extensionSources
        .where(
          (s) =>
              s.providerType == targetProvider ||
              s.providerType == _type.wireValue ||
              s.sourceId == targetProvider ||
              s.sourceId.startsWith('$targetProvider:'),
        )
        .toList(growable: false);
  }

  void _loadExtensions() {
    final sid = _selectedExtSourceId;
    if (sid == null || _extCategory.isEmpty) return;
    setState(() {
      _extFuture = widget.api.fetchRuntimeExtensions(
        widget.endpoint,
        sourceId: sid,
        category: _extCategory,
      );
    });
  }

  ManagedRuntimeStatusModel? _matchingRuntime() {
    final w = _type.wireValue;
    final sp = _type.sessionProvider;
    for (final rt in widget.runtimes) {
      if (rt.id == w || rt.id == sp) return rt;
    }
    return null;
  }

  AgentProviderConfigDraft _buildDraft() {
    List<String> linesOf(TextEditingController c) => c.text
        .split('\n')
        .map((s) => s.trim())
        .where((s) => s.isNotEmpty)
        .take(256)
        .toList(growable: false);

    return AgentProviderConfigDraft(
      type: _type,
      displayName: _displayName.text.trim(),
      baseUrl: _baseUrl.text.trim(),
      apiKey: _apiKey.text,
      clearApiKey: _clearApiKey,
      models: _models,
      defaultModel: _defaultModel,
      modelsSource: widget.provider?.modelsSource ?? 'manual',
      providerName: _providerName.text.trim(),
      enabled: _enabled,
      command: _command.text.trim(),
      homePath: _homePath.text.trim(),
      permissionMode: _permissionMode,
      modelProvider: _modelProvider.text.trim(),
      modelApi: _modelApi,
      modelCompat: _modelCompat,
      modelDefinitions: _modelDefinitions,
      thinkingLevel: _thinkingLevel,
      sessionDir: _sessionDir.text.trim(),
      trustMode: _trustMode,
      approvedTools: linesOf(_approvedTools),
      plugins: linesOf(_plugins),
    );
  }

  bool _validateBeforeSaveOrTest() {
    if (_displayName.text.trim().isEmpty) {
      desktopToast(context, '请填写显示名称');
      return false;
    }
    if (_type == AgentProviderType.openAiCompatible &&
        _baseUrl.text.trim().isEmpty) {
      desktopToast(context, '请先填写 Base URL');
      return false;
    }
    for (final def in _modelDefinitions) {
      final ctx = def['contextWindow'] as int?;
      final maxOut = def['maxTokens'] as int?;
      if (ctx != null && maxOut != null && maxOut > ctx) {
        desktopToast(context, '模型 ${def['id']} 的最大输出 Token 不得大于上下文窗口');
        return false;
      }
    }
    return true;
  }

  Future<void> _handleSave() async {
    if (_saving || !_validateBeforeSaveOrTest()) return;
    setState(() => _saving = true);
    try {
      final draft = _buildDraft();
      final saved = _isCreate
          ? await widget.api.createProvider(widget.endpoint, draft)
          : await widget.api.updateProvider(
              widget.endpoint,
              widget.provider!.id,
              draft,
            );
      if (!mounted) return;
      setState(() {
        _saving = false;
        _dirtyCount = 0;
      });
      desktopToast(context, '已保存模型源配置', tone: DesktopTone.success);
      await widget.onSaved(saved);
    } catch (error) {
      if (!mounted) return;
      setState(() => _saving = false);
      desktopToast(context, '$error', tone: DesktopTone.danger);
    }
  }

  Future<void> _handleTest({String? modelOverride}) async {
    if (_testing || _isCreate) return;
    if (!_validateBeforeSaveOrTest()) return;
    setState(() {
      _testing = true;
      _testMessage = null;
    });
    try {
      final draft = _buildDraft();
      final res = await widget.api.testProvider(
        widget.endpoint,
        widget.provider!.id,
        modelOverride == null
            ? draft
            : AgentProviderConfigDraft(
                type: draft.type,
                displayName: draft.displayName,
                baseUrl: draft.baseUrl,
                apiKey: draft.apiKey,
                models: draft.models,
                defaultModel: modelOverride,
                enabled: draft.enabled,
              ),
      );
      if (!mounted) return;
      final msg = res.message?.trim() ?? '';
      setState(() {
        _testing = false;
        _testOk = res.ok;
        _testMessage = msg.isNotEmpty
            ? msg
            : (res.ok ? '连接测试通过' : '连接测试未通过');
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _testing = false;
        _testOk = false;
        _testMessage = '$error';
      });
    }
  }

  Future<void> _handleRefreshModels() async {
    if (_isCreate) return;
    try {
      final updated = await widget.api.refreshProviderModels(
        widget.endpoint,
        widget.provider!.id,
      );
      if (!mounted) return;
      setState(() {
        _models = List<String>.from(updated.models);
        if (_defaultModel.isEmpty && updated.defaultModel != null) {
          _defaultModel = updated.defaultModel!;
        }
      });
      desktopToast(
        context,
        '已刷新 · 共 ${updated.models.length} 个模型',
        tone: DesktopTone.success,
      );
    } catch (error) {
      if (mounted) desktopToast(context, '刷新模型失败：$error');
    }
  }

  Future<void> _handleDelete() async {
    final p = widget.provider;
    if (p == null) return;
    final ok = await desktopConfirm(
      context,
      '确认删除模型源？',
      '将删除「${p.displayName}」，已有历史会话保留但新会话不可再选用。',
      '长按删除',
      holdToConfirm: true,
    );
    if (!ok || !mounted) return;
    try {
      await widget.onDeleted(p.id, force: false);
    } on GatewayApiException catch (err) {
      if (!mounted) return;
      if (err.statusCode == 409) {
        final forceOk = await desktopConfirm(
          context,
          '强制删除模型源？',
          '该模型源正被已有智能体或定时任务引用，强制删除后引用项将失效，确认继续？',
          '长按强制删除',
          holdToConfirm: true,
        );
        if (forceOk && mounted) {
          await widget.onDeleted(p.id, force: true);
        }
      } else {
        desktopToast(context, err.message);
      }
    } catch (error) {
      if (mounted) desktopToast(context, '$error');
    }
  }

  /// 统一关闭入口：存在未保存改动时弹出放弃确认弹窗。
  Future<void> requestClose() => _requestClose();

  Future<void> _requestClose() async {
    if (_dirtyCount > 0) {
      final discard = await desktopConfirm(
        context,
        '放弃未保存的更改？',
        '当前有 $_dirtyCount 项未保存更改，离开后将不会生效。',
        '放弃更改',
      );
      if (!discard || !mounted) return;
    }
    widget.onClose();
  }

  void _maybeSplitDshPaste(String raw) {
    if (_type != AgentProviderType.deepSeekHarness) return;
    final uri = Uri.tryParse(raw.trim());
    if (uri == null ||
        !(uri.scheme == 'http' || uri.scheme == 'https') ||
        !uri.queryParameters.containsKey('token')) {
      return;
    }
    final tok = uri.queryParameters['token']?.trim() ?? '';
    if (tok.isEmpty) return;
    final cleanUri = uri.replace(queryParameters: const {});
    _baseUrl.text = cleanUri.toString().replaceAll(RegExp(r'\?$'), '');
    _apiKey.text = tok;
    desktopToast(context, '已自动拆解 DSH 服务地址与 Auth Token');
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final p = widget.provider;
    final extSources = _matchingExtensionSources();
    final showModelsTab = !_type.usesCliDefaults && !_isCreate;
    final showExtensionsTab = extSources.isNotEmpty && !_isCreate;

    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.escape): () =>
            unawaited(_requestClose()),
      },
      child: Focus(
        autofocus: true,
        child: DesktopFormDrawer(
          title: p == null
              ? '添加${providerTypeDisplayLabel(_type)}'
              : p.displayName,
          subtitle:
              '${providerTypeDisplayLabel(_type)}${_baseUrl.text.trim().isNotEmpty ? ' · ${_baseUrl.text.trim()}' : ''}',
          width: 720,
          onClose: () => unawaited(_requestClose()),
      actions: [
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              _enabled ? '已启用' : '已停用',
              style: DesktopType.caption.copyWith(color: tokens.textMuted),
            ),
            const SizedBox(width: 6),
            DesktopSwitch(
              value: _enabled,
              onChanged: _saving
                  ? null
                  : (v) {
                      setState(() => _enabled = v);
                      _markDirty();
                    },
            ),
          ],
        ),
        const SizedBox(width: 8),
        Text(
          _dirtyCount > 0 ? '有 $_dirtyCount 项未保存更改' : '已同步',
          style: DesktopType.micro.copyWith(
            color: _dirtyCount > 0
                ? tokens.semantic(DesktopTone.warning).foreground
                : tokens.textMuted,
          ),
        ),
        if (!_isCreate && _dirtyCount > 0)
          DesktopButton(
            onPressed: _saving ? null : _resetToOriginal,
            child: const Text('还原'),
          ),
        if (!_isCreate)
          DesktopButton(
            kind: DesktopButtonKind.secondary,
            onPressed: _testing ? null : () => _handleTest(),
            child: Text(_testing ? '测试中…' : '测试连接'),
          ),
        DesktopButton(
          kind: DesktopButtonKind.primary,
          onPressed: _saving ? null : _handleSave,
          child: Text(_saving ? '保存中…' : '保存配置'),
        ),
      ],
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          DesktopSegmentedControl<ProviderDrawerTab>(
            value: _tab,
            onChanged: (next) => setState(() => _tab = next),
            options: [
              const (
                value: ProviderDrawerTab.connection,
                label: '连接配置',
                icon: null,
              ),
              if (showModelsTab)
                (
                  value: ProviderDrawerTab.models,
                  label: '模型 (${_models.length})',
                  icon: null,
                ),
              if (showExtensionsTab)
                (
                  value: ProviderDrawerTab.extensions,
                  label: '扩展 (${extSources.length})',
                  icon: null,
                ),
              const (
                value: ProviderDrawerTab.advanced,
                label: '高级与用量',
                icon: null,
              ),
            ],
          ),
          if (_testMessage != null) ...[
            const SizedBox(height: 12),
            DesktopCard(
              padding: const EdgeInsets.all(10),
              child: Text(
                _testMessage!,
                style: DesktopType.caption.copyWith(
                  color: tokens
                      .semantic(
                        _testOk ? DesktopTone.success : DesktopTone.danger,
                      )
                      .foreground,
                ),
              ),
            ),
          ],
          const SizedBox(height: 16),
          switch (_tab) {
            ProviderDrawerTab.connection => _buildConnectionTab(tokens),
            ProviderDrawerTab.models => ProviderModelEditor(
              api: widget.api,
              endpoint: widget.endpoint,
              providerId: p!.id,
              providerType: _type,
              modelProvider: _modelProvider.text.trim(),
              baseUrl: _baseUrl.text.trim(),
              models: _models,
              defaultModel: _defaultModel,
              modelDefinitions: _modelDefinitions,
              busy: _saving || _testing,
              onModelsChanged: (next) {
                setState(() => _models = next);
                _markDirty();
              },
              onDefaultModelChanged: (next) {
                setState(() => _defaultModel = next);
                _markDirty();
              },
              onDefinitionsChanged: (next) {
                setState(() => _modelDefinitions = next);
                _markDirty();
              },
              onRefreshRemoteModels: _handleRefreshModels,
              onTestModel: (m) => _handleTest(modelOverride: m),
            ),
            ProviderDrawerTab.extensions => _buildExtensionsTab(
              tokens,
              extSources,
            ),
            ProviderDrawerTab.advanced => _buildAdvancedTab(tokens),
          },
        ],
      ),
        ),
      ),
    );
  }

  Widget _buildConnectionTab(RcodexDesktopTokens tokens) {
    final runtime = _matchingRuntime();
    final showBaseUrl =
        _type != AgentProviderType.codex && !_type.usesCliDefaults;
    final showApiKey =
        _type != AgentProviderType.codex &&
        _type != AgentProviderType.deepSeekHarness &&
        !_type.usesCliDefaults &&
        (widget.provider?.requiresApiKey ?? true);
    final showAuthToken = _type == AgentProviderType.deepSeekHarness;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (runtime != null) ...[
          DesktopCard(
            padding: const EdgeInsets.all(12),
            child: Row(
              children: [
                Container(
                  width: 8,
                  height: 8,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: tokens
                        .semantic(
                          runtime.installed
                              ? DesktopTone.success
                              : DesktopTone.warning,
                        )
                        .base,
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    '${runtime.label} ${runtime.version != null ? 'v${runtime.version}' : (runtime.installed ? '已安装' : '未安装')}',
                    style: DesktopType.caption,
                  ),
                ),
                DesktopButton(
                  height: 26,
                  kind: DesktopButtonKind.secondary,
                  onPressed: () {
                    widget.onClose();
                    widget.onOpenRuntimeDrawer();
                  },
                  child: const Text('管理 CLI →'),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
        ],
        DesktopFormSection(
          title: '连接配置',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              DesktopFormField(
                label: '显示名称',
                required: true,
                child: DesktopTextInput(
                  controller: _displayName,
                  hintText: '例如：OpenRouter 聚合',
                ),
              ),
              if (_type == AgentProviderType.openAiCompatible) ...[
                const SizedBox(height: 12),
                DesktopFormField(
                  label: 'Provider 标识',
                  child: DesktopTextInput(
                    controller: _providerName,
                    hintText: '可选，用于区分同协议配置',
                  ),
                ),
              ],
              if (showBaseUrl) ...[
                const SizedBox(height: 12),
                DesktopFormField(
                  label: 'Base URL',
                  required: _type == AgentProviderType.openAiCompatible,
                  child: DesktopTextInput(
                    controller: _baseUrl,
                    style: DesktopType.code.copyWith(fontSize: 12),
                    hintText: 'https://api.example.com/v1',
                    onChanged: _maybeSplitDshPaste,
                  ),
                ),
              ],
              if (_type == AgentProviderType.piAgent) ...[
                const SizedBox(height: 12),
                DesktopFormField(
                  label: '模型 Provider',
                  child: DesktopTextInput(
                    controller: _modelProvider,
                    maxLength: 48,
                  ),
                ),
                const SizedBox(height: 12),
                DesktopFormField(
                  label: 'API 协议',
                  child: DropdownButtonFormField<String>(
                    initialValue:
                        piApiProtocolOptions.any((o) => o.$1 == _modelApi)
                        ? _modelApi
                        : 'auto',
                    items: [
                      for (final (v, label) in piApiProtocolOptions)
                        DropdownMenuItem(value: v, child: Text(label)),
                    ],
                    onChanged: (v) {
                      if (v != null) {
                        setState(() => _modelApi = v);
                        _markDirty();
                      }
                    },
                  ),
                ),
              ],
              if (showApiKey || showAuthToken) ...[
                const SizedBox(height: 12),
                DesktopFormField(
                  label: showAuthToken ? 'Auth Token' : 'API Key',
                  child: DesktopTextInput(
                    controller: _apiKey,
                    obscureText: !_showKey,
                    hintText: showAuthToken
                        ? '粘贴 Auth Token'
                        : (widget.provider?.hasApiKey == true
                              ? '已保存密钥（留空保持不变）'
                              : '粘贴 API Key'),
                    suffixIcon: IconButton(
                      padding: EdgeInsets.zero,
                      onPressed: () => setState(() => _showKey = !_showKey),
                      icon: DesktopIcon(
                        _showKey ? DesktopGlyph.eyeOff : DesktopGlyph.key,
                        size: 14,
                      ),
                    ),
                  ),
                ),
                if (widget.provider?.hasApiKey == true)
                  CheckboxListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    value: _clearApiKey,
                    title: Text(
                      showAuthToken ? '保存时清除已保存 Token' : '保存时清除已保存密钥',
                      style: DesktopType.caption,
                    ),
                    onChanged: (v) {
                      setState(() => _clearApiKey = v == true);
                      _markDirty();
                    },
                  ),
              ],
            ],
          ),
        ),
        if (_type == AgentProviderType.codex && !_isCreate) ...[
          const SizedBox(height: 16),
          OfficialCodexAccountPanel(
            api: widget.api,
            extras: widget.extras,
            endpoint: widget.endpoint,
            providerId: widget.provider!.id,
          ),
        ],
        if (_type == AgentProviderType.antigravity && !_isCreate) ...[
          const SizedBox(height: 16),
          AntigravityAccountPanel(
            api: widget.api,
            endpoint: widget.endpoint,
            providerId: widget.provider!.id,
          ),
        ],
        if (_type == AgentProviderType.devecoCode) ...[
          const SizedBox(height: 16),
          DesktopCard(
            padding: const EdgeInsets.all(12),
            child: Text(
              '由本机 DevEco Code CLI 维护连接参数与账号凭据，无需额外填写 API Key。',
              style: DesktopType.caption.copyWith(color: tokens.textMuted),
            ),
          ),
        ],
        if (_type == AgentProviderType.deepSeekHarness) ...[
          const SizedBox(height: 16),
          DshUpstreamProvidersPanel(
            extras: widget.extras,
            endpoint: widget.endpoint,
            provider: widget.provider,
            allProviders: widget.allProviders,
            draftBaseUrl: _baseUrl.text,
            onReloadProviders: () => unawaited(widget.onSaved(widget.provider)),
          ),
        ],
      ],
    );
  }

  Widget _buildExtensionsTab(
    RcodexDesktopTokens tokens,
    List<ExtensionSourceModel> sources,
  ) {
    final activeSource = sources.firstWhere(
      (s) => s.sourceId == _selectedExtSourceId,
      orElse: () => sources.first,
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Wrap(
          spacing: 8,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            if (sources.length > 1)
              DropdownButton<String>(
                value: activeSource.sourceId,
                items: [
                  for (final s in sources)
                    DropdownMenuItem(
                      value: s.sourceId,
                      child: Text(s.displayName),
                    ),
                ],
                onChanged: (v) {
                  if (v == null) return;
                  final next = sources.firstWhere((s) => s.sourceId == v);
                  setState(() {
                    _selectedExtSourceId = next.sourceId;
                    _extCategory = next.categories.isNotEmpty
                        ? next.categories.first.id
                        : '';
                  });
                  _loadExtensions();
                },
              ),
            if (activeSource.categories.isNotEmpty)
              DesktopSegmentedControl<String>(
                value: _extCategory,
                onChanged: (c) {
                  setState(() => _extCategory = c);
                  _loadExtensions();
                },
                options: [
                  for (final cat in activeSource.categories)
                    (value: cat.id, label: cat.label, icon: null),
                ],
              ),
            SizedBox(
              width: 180,
              height: 30,
              child: TextField(
                onChanged: (v) =>
                    setState(() => _extSearch = v.trim().toLowerCase()),
                style: DesktopType.caption,
                decoration: const InputDecoration(
                  hintText: '搜索名称或描述…',
                  contentPadding: EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 4,
                  ),
                ),
              ),
            ),
            DesktopIconAction(
              DesktopGlyph.refresh,
              '刷新扩展',
              _loadExtensions,
            ),
          ],
        ),
        const SizedBox(height: 12),
        if (_extFuture == null)
          const DesktopEmpty('暂无可扩展目录')
        else
          FutureBuilder<RuntimeExtensionListModel>(
            future: _extFuture,
            builder: (context, snap) {
              if (snap.connectionState != ConnectionState.done) {
                return const DesktopLoading(rows: 3);
              }
              if (snap.hasError) {
                return DesktopEmpty(
                  '加载扩展失败：${snap.error}',
                  action: DesktopButton(
                    onPressed: _loadExtensions,
                    child: const Text('重试'),
                  ),
                );
              }
              final items = snap.requireData.items
                  .where(
                    (i) =>
                        _extSearch.isEmpty ||
                        '${i.name} ${i.description}'
                            .toLowerCase()
                            .contains(_extSearch),
                  )
                  .take(100)
                  .toList(growable: false);
              if (items.isEmpty) return const DesktopEmpty('没有匹配的扩展条目');
              return Column(
                children: [
                  for (final item in items) ...[
                    DesktopCard(
                      padding: const EdgeInsets.all(10),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Wrap(
                                  spacing: 6,
                                  children: [
                                    Text(
                                      item.effectiveDisplayName,
                                      style: DesktopType.ui.copyWith(
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                    if (item.revision?.isNotEmpty == true)
                                      DesktopBadge(item.revision!),
                                    if (item.scope?.isNotEmpty == true)
                                      DesktopBadge(item.scope!),
                                  ],
                                ),
                                if (item.description?.isNotEmpty == true)
                                  Padding(
                                    padding: const EdgeInsets.only(top: 4),
                                    child: Text(
                                      item.description!,
                                      style: DesktopType.caption.copyWith(
                                        color: tokens.textMuted,
                                      ),
                                    ),
                                  ),
                              ],
                            ),
                          ),
                          DesktopBadge(
                            item.status?.isNotEmpty == true
                                ? item.status!
                                : (item.enabled == true ? '已启用' : '可用'),
                            tone: item.enabled == true
                                ? DesktopTone.success
                                : DesktopTone.neutral,
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 6),
                  ],
                ],
              );
            },
          ),
      ],
    );
  }

  Widget _buildAdvancedTab(RcodexDesktopTokens tokens) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_type == AgentProviderType.claudeCode) ...[
          DesktopFormSection(
            title: 'Claude Code 运行参数',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                TextField(
                  controller: _command,
                  decoration: const InputDecoration(labelText: '启动命令'),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _homePath,
                  decoration: const InputDecoration(
                    labelText: 'Home Path',
                    hintText: '~/.claude',
                  ),
                ),
                const SizedBox(height: 8),
                DropdownButtonFormField<String>(
                  initialValue: const {
                    'default',
                    'acceptEdits',
                    'bypassPermissions',
                    'plan',
                    'dontAsk',
                    'auto',
                  }.contains(_permissionMode)
                      ? _permissionMode
                      : 'default',
                  decoration: const InputDecoration(labelText: '权限模式'),
                  items: const [
                    DropdownMenuItem(value: 'default', child: Text('默认')),
                    DropdownMenuItem(value: 'acceptEdits', child: Text('接受编辑')),
                    DropdownMenuItem(
                      value: 'bypassPermissions',
                      child: Text('跳过确认'),
                    ),
                    DropdownMenuItem(value: 'plan', child: Text('计划')),
                    DropdownMenuItem(value: 'dontAsk', child: Text('不询问')),
                    DropdownMenuItem(value: 'auto', child: Text('自动')),
                  ],
                  onChanged: (v) {
                    if (v != null) {
                      setState(() => _permissionMode = v);
                      _markDirty();
                    }
                  },
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
        ],
        if (_type == AgentProviderType.deepSeekHarness) ...[
          DesktopFormSection(
            title: 'DeepSeek Harness 运行参数',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                TextField(
                  controller: _command,
                  decoration: const InputDecoration(labelText: '启动命令'),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _homePath,
                  decoration: const InputDecoration(labelText: 'Home Path'),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _plugins,
                  maxLines: 3,
                  style: DesktopType.code.copyWith(fontSize: 12),
                  decoration: const InputDecoration(labelText: '插件列表（每行一个）'),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
        ],
        if (_type == AgentProviderType.piAgent) ...[
          DesktopFormSection(
            title: 'PI Agent 运行参数',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: const {
                    'off',
                    'minimal',
                    'low',
                    'medium',
                    'high',
                    'xhigh',
                    'max',
                  }.contains(_thinkingLevel)
                      ? _thinkingLevel
                      : 'medium',
                  decoration: const InputDecoration(labelText: '思考级别'),
                  items: const [
                    DropdownMenuItem(value: 'off', child: Text('off')),
                    DropdownMenuItem(value: 'minimal', child: Text('minimal')),
                    DropdownMenuItem(value: 'low', child: Text('low')),
                    DropdownMenuItem(value: 'medium', child: Text('medium')),
                    DropdownMenuItem(value: 'high', child: Text('high')),
                    DropdownMenuItem(value: 'xhigh', child: Text('xhigh')),
                    DropdownMenuItem(value: 'max', child: Text('max')),
                  ],
                  onChanged: (v) {
                    if (v != null) {
                      setState(() => _thinkingLevel = v);
                      _markDirty();
                    }
                  },
                ),
                const SizedBox(height: 8),
                DropdownButtonFormField<String>(
                  initialValue: const {'ask', 'always', 'never'}
                          .contains(_trustMode)
                      ? _trustMode
                      : 'ask',
                  decoration: const InputDecoration(labelText: '信任模式'),
                  items: const [
                    DropdownMenuItem(value: 'ask', child: Text('询问')),
                    DropdownMenuItem(value: 'always', child: Text('始终信任')),
                    DropdownMenuItem(value: 'never', child: Text('从不信任')),
                  ],
                  onChanged: (v) {
                    if (v != null) {
                      setState(() => _trustMode = v);
                      _markDirty();
                    }
                  },
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _sessionDir,
                  decoration: const InputDecoration(labelText: '会话目录'),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _approvedTools,
                  maxLines: 3,
                  style: DesktopType.code.copyWith(fontSize: 12),
                  decoration: const InputDecoration(labelText: '允许工具（每行一个）'),
                ),
                const SizedBox(height: 12),
                PiCompatEditor(
                  value: _modelCompat,
                  onChanged: (next) {
                    setState(() => _modelCompat = next);
                    _markDirty();
                  },
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
        ],
        if (_usageFuture != null) ...[
          DesktopFormSection(
            title: '该模型源 Token 用量（近 30 日）',
            child: FutureBuilder<ProviderUsageMetricModel>(
              future: _usageFuture,
              builder: (context, snap) {
                if (snap.connectionState != ConnectionState.done) {
                  return const DesktopLoading(rows: 1);
                }
                final usage = snap.data ?? const ProviderUsageMetricModel();
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: _UsageMiniTile(
                            '近 30 天总 Token',
                            '${usage.totalTokens}',
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: _UsageMiniTile(
                            '有效计费 Token',
                            '${usage.effectiveTokens}',
                          ),
                        ),
                      ],
                    ),
                    if (!_type.usesCliDefaults &&
                        usage.modelBreakdown.isNotEmpty) ...[
                      const SizedBox(height: 10),
                      const Text('该模型源模型使用分布', style: DesktopType.micro),
                      const SizedBox(height: 6),
                      for (final m in usage.modelBreakdown.take(5))
                        Padding(
                          padding: const EdgeInsets.only(bottom: 4),
                          child: Row(
                            children: [
                              Expanded(
                                child: Text(m.model, style: DesktopType.code),
                              ),
                              Text('${m.tokens}', style: DesktopType.caption),
                            ],
                          ),
                        ),
                    ],
                  ],
                );
              },
            ),
          ),
          const SizedBox(height: 16),
        ],
        if (!_isCreate)
          DesktopFormSection(
            title: '危险区',
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    '删除此模型源（被引用时将提示确认强制删除）。',
                    style: DesktopType.caption.copyWith(color: tokens.textMuted),
                  ),
                ),
                DesktopButton(
                  kind: DesktopButtonKind.danger,
                  onPressed: _saving ? null : _handleDelete,
                  child: const Text('删除模型源'),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

final class _UsageMiniTile extends StatelessWidget {
  const _UsageMiniTile(this.label, this.value);

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: tokens.muted.withValues(alpha: 0.45),
        borderRadius: BorderRadius.circular(DesktopRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: DesktopType.micro.copyWith(color: tokens.textMuted),
          ),
          const SizedBox(height: 4),
          Text(
            value,
            style: DesktopType.code.copyWith(
              fontSize: 16,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}
