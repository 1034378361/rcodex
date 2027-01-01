import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/agent_provider_config.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'package:url_launcher/url_launcher.dart';

import '../desktop_view_parts.dart';
import 'provider_presets_catalog.dart';

enum AddProviderActionKind { createType, codexImport }

typedef AddProviderChoice = ({
  AddProviderActionKind action,
  AgentProviderType? type,
});

/// 1:1 复刻 Console `AddProviderDialog`。
Future<AddProviderChoice?> showAddProviderDialog(
  BuildContext context, {
  required List<AgentProviderConfigModel> existing,
}) {
  final hasAntigravity = existing.any(
    (p) => p.type == AgentProviderType.antigravity,
  );
  final hasDeveco = existing.any(
    (p) => p.type == AgentProviderType.devecoCode,
  );

  const runtimes = <
    ({
      AgentProviderType type,
      String title,
      String tag,
      String desc,
      bool locked,
    })
  >[
    (
      type: AgentProviderType.codex,
      title: 'Codex 官方',
      tag: 'CLI',
      desc: '使用 ChatGPT 官方账号登录并调用 Codex CLI。',
      locked: false,
    ),
    (
      type: AgentProviderType.claudeCode,
      title: 'Claude Code',
      tag: 'CLI',
      desc: 'Anthropic 官方或兼容端点的 Claude Code 代理运行时。',
      locked: false,
    ),
    (
      type: AgentProviderType.antigravity,
      title: 'Antigravity CLI',
      tag: 'CLI',
      desc: 'Google / Antigravity 多账号官方配额通道。',
      locked: true,
    ),
    (
      type: AgentProviderType.devecoCode,
      title: 'DevEco Code',
      tag: 'CLI',
      desc: '本机 DevEco Code CLI 托管登录与开发环境运行时。',
      locked: true,
    ),
    (
      type: AgentProviderType.piAgent,
      title: 'PI Agent',
      tag: '多协议',
      desc: '原生多协议内核，支持 OpenAI/Anthropic/Gemini 混跑。',
      locked: false,
    ),
    (
      type: AgentProviderType.deepSeekHarness,
      title: 'DeepSeek Harness',
      tag: 'Harness',
      desc: '连接 DSH 运行时并统一管理上游模型提供商。',
      locked: false,
    ),
  ];

  bool isSingletonLocked(AgentProviderType type) {
    if (type == AgentProviderType.antigravity) return hasAntigravity;
    if (type == AgentProviderType.devecoCode) return hasDeveco;
    return false;
  }

  return showDialog<AddProviderChoice>(
    context: context,
    builder: (ctx) {
      final tokens = RcodexDesktopTokens.of(ctx);
      return AlertDialog(
        title: const Text('添加 Agent'),
        content: SizedBox(
          width: 560,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  '选择要接入的编码 Agent、自定义模型接口，或从本机导入配置。',
                  style: DesktopType.caption.copyWith(color: tokens.textMuted),
                ),
                const SizedBox(height: 14),
                Text(
                  '编码 Agent 运行时',
                  style: DesktopType.micro.copyWith(color: tokens.textMuted),
                ),
                const SizedBox(height: 8),
                for (final item in runtimes) ...[
                  _AddChoiceTile(
                    title: item.title,
                    tag: item.tag,
                    desc: item.locked && isSingletonLocked(item.type)
                        ? '已添加，多账号请在现有卡片内切换'
                        : item.desc,
                    disabled: item.locked && isSingletonLocked(item.type),
                    provider: item.type.wireValue,
                    onTap: () => Navigator.pop(
                      ctx,
                      (
                        action: AddProviderActionKind.createType,
                        type: item.type,
                      ),
                    ),
                  ),
                  const SizedBox(height: 6),
                ],
                const SizedBox(height: 10),
                Text(
                  '自定义接口与配置导入',
                  style: DesktopType.micro.copyWith(color: tokens.textMuted),
                ),
                const SizedBox(height: 8),
                _AddChoiceTile(
                  title: 'OpenAI Compatible',
                  tag: 'API',
                  desc: '接入任意 OpenAI Chat Completions 兼容接口或中转站。',
                  provider: 'openai',
                  onTap: () => Navigator.pop(
                    ctx,
                    (
                      action: AddProviderActionKind.createType,
                      type: AgentProviderType.openAiCompatible,
                    ),
                  ),
                ),
                const SizedBox(height: 6),
                _AddChoiceTile(
                  title: '从 Codex 导入',
                  tag: '导入',
                  desc: '读取 Gateway 主机或粘贴 config.toml 片段导入模型配置。',
                  provider: 'codex',
                  onTap: () => Navigator.pop(
                    ctx,
                    (action: AddProviderActionKind.codexImport, type: null),
                  ),
                ),
              ],
            ),
          ),
        ),
        actions: [
          DesktopButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('取消'),
          ),
        ],
      );
    },
  );
}

final class _AddChoiceTile extends StatelessWidget {
  const _AddChoiceTile({
    required this.title,
    required this.tag,
    required this.desc,
    required this.provider,
    required this.onTap,
    this.disabled = false,
  });

  final String title;
  final String tag;
  final String desc;
  final String provider;
  final VoidCallback onTap;
  final bool disabled;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Opacity(
      opacity: disabled ? 0.55 : 1.0,
      child: DesktopCard(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        onTap: disabled ? null : onTap,
        child: Row(
          children: [
            DesktopModelBrandIcon(provider: provider, size: 18),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Text(
                        title,
                        style: DesktopType.ui.copyWith(
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      const SizedBox(width: 6),
                      DesktopBadge(tag, tone: DesktopTone.neutral),
                      if (disabled) ...[
                        const SizedBox(width: 6),
                        const DesktopBadge('已添加', tone: DesktopTone.success),
                      ],
                    ],
                  ),
                  const SizedBox(height: 2),
                  Text(
                    desc,
                    style: DesktopType.caption.copyWith(
                      color: tokens.textMuted,
                    ),
                  ),
                ],
              ),
            ),
            if (!disabled)
              DesktopIcon(
                DesktopGlyph.chevronRight,
                size: 14,
                color: tokens.textMuted,
              ),
          ],
        ),
      ),
    );
  }
}

/// 1:1 复刻 Console `CodexImportDialog`。
Future<bool> showCodexImportDialog(
  BuildContext context, {
  required GatewayApi api,
  required AuthConfig endpoint,
}) async {
  final result = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (ctx) => _CodexImportDialog(api: api, endpoint: endpoint),
  );
  return result == true;
}

final class _CodexImportDialog extends StatefulWidget {
  const _CodexImportDialog({required this.api, required this.endpoint});

  final GatewayApi api;
  final AuthConfig endpoint;

  @override
  State<_CodexImportDialog> createState() => _CodexImportDialogState();
}

class _CodexImportDialogState extends State<_CodexImportDialog> {
  String _source = 'host';
  final _toml = TextEditingController();
  bool _loading = false;
  bool _importing = false;
  String? _error;
  String? _revision;
  List<Map<String, dynamic>> _items = const [];
  String? _selectedKey;

  @override
  void initState() {
    super.initState();
    unawaited(_preview());
  }

  @override
  void dispose() {
    _toml.dispose();
    super.dispose();
  }

  Future<void> _preview() async {
    if (_source == 'paste' && _toml.text.trim().isEmpty) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.api.codexProviderImport(
        widget.endpoint,
        toml: _source == 'paste' ? _toml.text : null,
      );
      if (!mounted) return;
      final candidates =
          ((res['candidates'] as List?) ??
                  (res['items'] as List?) ??
                  const [])
              .whereType<Map>()
              .take(64)
              .map((e) => e.cast<String, dynamic>())
              .toList(growable: false);
      setState(() {
        _revision = res['revision']?.toString();
        _items = candidates;
        _selectedKey = candidates
            .where((c) => (c['reason']?.toString().trim() ?? '').isEmpty)
            .firstOrNull?['key']
            ?.toString();
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = '$error';
        _loading = false;
      });
    }
  }

  Future<void> _confirm() async {
    final key = _selectedKey;
    if (key == null || _importing) return;
    setState(() {
      _importing = true;
      _error = null;
    });
    try {
      await widget.api.codexProviderImport(
        widget.endpoint,
        toml: _source == 'paste' ? _toml.text : null,
        key: key,
        revision: _revision,
      );
      if (mounted) Navigator.pop(context, true);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = '$error';
        _importing = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final selected = _items
        .where((i) => i['key']?.toString() == _selectedKey)
        .firstOrNull;
    final canImport =
        selected != null &&
        (selected['reason']?.toString().trim() ?? '').isEmpty &&
        !_importing;

    return PopScope(
      canPop: !_importing,
      child: AlertDialog(
        title: const Text('从 Codex 导入'),
        content: SizedBox(
          width: 440,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    const Text('配置来源', style: DesktopType.caption),
                    const Spacer(),
                    DesktopSegmentedControl<String>(
                      value: _source,
                      height: 28,
                      onChanged: (next) {
                        setState(() {
                          _source = next;
                          _items = const [];
                          _selectedKey = null;
                          _error = null;
                        });
                        if (next == 'host') unawaited(_preview());
                      },
                      options: const [
                        (value: 'host', label: 'Gateway 主机', icon: null),
                        (value: 'paste', label: '粘贴 TOML 片段', icon: null),
                      ],
                    ),
                  ],
                ),
                if (_source == 'paste') ...[
                  const SizedBox(height: 10),
                  TextField(
                    controller: _toml,
                    maxLines: 5,
                    style: DesktopType.code.copyWith(fontSize: 12),
                    decoration: const InputDecoration(
                      labelText: 'TOML 片段',
                      hintText: '粘贴已移除密钥的 Codex config.toml 片段',
                    ),
                    onChanged: (_) => setState(() {}),
                  ),
                ],
                const SizedBox(height: 10),
                Align(
                  alignment: Alignment.centerRight,
                  child: DesktopButton(
                    height: 28,
                    kind: DesktopButtonKind.secondary,
                    onPressed:
                        _loading ||
                            (_source == 'paste' && _toml.text.trim().isEmpty)
                        ? null
                        : _preview,
                    child: Text(_loading ? '读取中…' : '预览配置'),
                  ),
                ),
                if (_error != null) ...[
                  const SizedBox(height: 8),
                  Text(
                    _error!,
                    style: DesktopType.caption.copyWith(
                      color: tokens.semantic(DesktopTone.danger).foreground,
                    ),
                  ),
                ],
                const SizedBox(height: 10),
                const Text('可导入项', style: DesktopType.micro),
                const SizedBox(height: 6),
                if (_loading)
                  const DesktopLoading(rows: 2)
                else if (_items.isEmpty)
                  Text(
                    '暂无可导入配置项',
                    style: DesktopType.caption.copyWith(
                      color: tokens.textMuted,
                    ),
                  )
                else
                  for (final row in _items) ...[
                    _buildCandidateRow(tokens, row),
                    const SizedBox(height: 6),
                  ],
              ],
            ),
          ),
        ),
        actions: [
          DesktopButton(
            onPressed: _importing ? null : () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          DesktopButton(
            kind: DesktopButtonKind.primary,
            onPressed: canImport ? _confirm : null,
            child: Text(_importing ? '导入中…' : '确认导入'),
          ),
        ],
      ),
    );
  }

  Widget _buildCandidateRow(
    RcodexDesktopTokens tokens,
    Map<String, dynamic> row,
  ) {
    final key = row['key']?.toString() ?? '';
    final reason = row['reason']?.toString().trim() ?? '';
    final blocked = reason.isNotEmpty;
    final selected = key == _selectedKey;
    final hasKey = row['hasApiKey'] == true || row['hasKey'] == true;
    final isCurrent = row['isCurrent'] == true || row['current'] == true;

    return DesktopCard(
      padding: const EdgeInsets.all(10),
      borderColor: selected ? tokens.semantic(DesktopTone.info).base : null,
      onTap: blocked ? null : () => setState(() => _selectedKey = key),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  row['displayName']?.toString() ?? key,
                  style: DesktopType.ui.copyWith(fontWeight: FontWeight.w600),
                ),
              ),
              if (isCurrent) ...[
                const DesktopBadge('当前', tone: DesktopTone.info),
                const SizedBox(width: 4),
              ],
              DesktopBadge(
                blocked
                    ? '不可用'
                    : hasKey
                    ? '含密钥'
                    : '待填密钥',
                tone: blocked
                    ? DesktopTone.danger
                    : hasKey
                    ? DesktopTone.success
                    : DesktopTone.warning,
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            [
              if (row['baseUrl'] != null) row['baseUrl'].toString(),
              if (row['model'] != null) row['model'].toString(),
              if (row['target'] != null) '另存为 ${row['target']}',
            ].join(' · '),
            style: DesktopType.code.copyWith(
              fontSize: 11,
              color: tokens.textMuted,
            ),
          ),
          if (blocked) ...[
            const SizedBox(height: 4),
            Text(
              reason,
              style: DesktopType.caption.copyWith(
                color: tokens.semantic(DesktopTone.warning).foreground,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// 1:1 复刻 Console `QuickConnectPresetDialog`（填 Key 启用弹窗）。
Future<bool> showQuickConnectPresetDialog(
  BuildContext context, {
  required ProviderPresetItem preset,
  required List<AgentProviderConfigModel> providers,
  required GatewayApi api,
  required AuthConfig endpoint,
}) async {
  final result = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (ctx) => _QuickConnectPresetDialog(
      preset: preset,
      providers: providers,
      api: api,
      endpoint: endpoint,
    ),
  );
  return result == true;
}

final class _QuickConnectPresetDialog extends StatefulWidget {
  const _QuickConnectPresetDialog({
    required this.preset,
    required this.providers,
    required this.api,
    required this.endpoint,
  });

  final ProviderPresetItem preset;
  final List<AgentProviderConfigModel> providers;
  final GatewayApi api;
  final AuthConfig endpoint;

  @override
  State<_QuickConnectPresetDialog> createState() =>
      _QuickConnectPresetDialogState();
}

class _QuickConnectPresetDialogState extends State<_QuickConnectPresetDialog> {
  final _apiKey = TextEditingController();
  bool _showKey = false;
  bool _autoFetch = true;
  bool _advancedOpen = false;
  late final Set<PresetRuntimeKind> _selected = {
    widget.preset.supportedRuntimes.first,
  };
  late final Map<PresetRuntimeKind, TextEditingController> _urls = {
    for (final rt in widget.preset.supportedRuntimes)
      rt: TextEditingController(text: widget.preset.endpoints[rt]?.baseUrl ?? ''),
  };
  late final TextEditingController _piProvider = TextEditingController(
    text:
        widget.preset.endpoints[PresetRuntimeKind.piAgent]?.modelProvider ??
        'openai',
  );
  late String _piApi =
      widget.preset.endpoints[PresetRuntimeKind.piAgent]?.modelApi ??
      'openai-completions';
  late final TextEditingController _displayName = TextEditingController(
    text: nextPresetDisplayName(
      widget.preset,
      widget.providers,
      runtime: widget.preset.supportedRuntimes.first,
      withRuntimeSuffix: false,
    ),
  );
  late final TextEditingController _providerName = TextEditingController(
    text: widget.preset.id,
  );

  String _phase = 'idle'; // idle | creating | fetching
  String _error = '';

  @override
  void dispose() {
    _apiKey.dispose();
    for (final c in _urls.values) {
      c.dispose();
    }
    _piProvider.dispose();
    _displayName.dispose();
    _providerName.dispose();
    super.dispose();
  }

  bool get _submitting => _phase != 'idle';

  Future<void> _requestClose() async {
    if (_submitting) return;
    if (_apiKey.text.trim().isNotEmpty) {
      final discard = await desktopConfirm(
        context,
        '放弃未保存的更改？',
        '当前已输入的 API Key 与调整内容尚未保存。',
        '放弃更改',
      );
      if (!discard || !mounted) return;
    }
    Navigator.pop(context, false);
  }

  Future<void> _submit() async {
    if (_submitting) return;
    final key = _apiKey.text.trim();
    if (key.isEmpty) {
      setState(() => _error = '请输入 API Key');
      return;
    }
    if (_selected.isEmpty) {
      setState(() => _error = '请至少选择 1 项接入运行时');
      return;
    }
    final urlPattern = RegExp(r'^https?://\S+', caseSensitive: false);
    for (final rt in _selected) {
      final rawUrl = _urls[rt]?.text.trim() ?? '';
      if (!urlPattern.hasMatch(rawUrl)) {
        setState(() => _error = '请输入有效的 http:// 或 https:// 接口地址');
        return;
      }
    }

    setState(() {
      _phase = 'creating';
      _error = '';
    });

    final created = <AgentProviderConfigModel>[];
    final failures = <String>[];
    final multi = _selected.length > 1;
    final sorted = widget.preset.supportedRuntimes
        .where(_selected.contains)
        .toList(growable: false);

    for (final rt in sorted) {
      final baseUrl = _urls[rt]!.text.trim();
      final name = !multi && _displayName.text.trim().isNotEmpty
          ? _displayName.text.trim()
          : nextPresetDisplayName(
              widget.preset,
              [...widget.providers, ...created],
              runtime: rt,
              withRuntimeSuffix: multi,
            );
      final draft = AgentProviderConfigDraft(
        type: rt.providerType,
        displayName: name,
        baseUrl: baseUrl,
        apiKey: key,
        providerName: rt == PresetRuntimeKind.openAiCompatible
            ? _providerName.text.trim()
            : '',
        modelProvider: rt == PresetRuntimeKind.piAgent
            ? _piProvider.text.trim()
            : '',
        modelApi: rt == PresetRuntimeKind.piAgent ? _piApi : 'auto',
        enabled: true,
      );
      try {
        final item = await widget.api.createProvider(widget.endpoint, draft);
        created.add(item);
      } catch (err) {
        failures.add('${rt.shortLabel}: $err');
      }
    }

    if (created.isNotEmpty && _autoFetch) {
      if (mounted) setState(() => _phase = 'fetching');
      for (final item in created) {
        if (item.type == AgentProviderType.claudeCode) continue;
        try {
          await widget.api.refreshProviderModels(widget.endpoint, item.id);
        } catch (_) {
          // 自动拉取失败保留已创建的配置。
        }
      }
    }

    if (!mounted) return;
    if (created.isNotEmpty) {
      if (failures.isNotEmpty) {
        desktopToast(
          context,
          '已接入 ${created.length} 个运行时，${failures.length} 个未成功。',
          tone: DesktopTone.warning,
        );
      } else {
        desktopToast(context, '已启用 ${widget.preset.name}', tone: DesktopTone.success);
      }
      Navigator.pop(context, true);
    } else {
      setState(() {
        _phase = 'idle';
        _error = failures.isNotEmpty ? failures.first : '启用失败，请检查接口配置。';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) unawaited(_requestClose());
      },
      child: AlertDialog(
        title: Row(
          children: [
            DesktopModelBrandIcon(
              provider: widget.preset.brandKey,
              providerLabel: widget.preset.name,
              size: 18,
            ),
            const SizedBox(width: 8),
            Expanded(child: Text('启用 ${widget.preset.name}')),
          ],
        ),
        content: SizedBox(
          width: 480,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    const Text('API Key *', style: DesktopType.caption),
                    const Spacer(),
                    TextButton(
                      onPressed: () => launchUrl(
                        Uri.parse(widget.preset.keyUrl),
                        mode: LaunchMode.externalApplication,
                      ),
                      child: const Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text('前往获取 Key', style: DesktopType.caption),
                          SizedBox(width: 4),
                          DesktopIcon(DesktopGlyph.open, size: 12),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 4),
                TextField(
                  controller: _apiKey,
                  obscureText: !_showKey,
                  readOnly: _submitting,
                  style: DesktopType.code,
                  decoration: InputDecoration(
                    hintText: 'sk-...',
                    suffixIcon: IconButton(
                      tooltip: _showKey ? '隐藏' : '显示',
                      onPressed: () => setState(() => _showKey = !_showKey),
                      icon: DesktopIcon(
                        _showKey ? DesktopGlyph.eyeOff : DesktopGlyph.key,
                        size: 14,
                        color: tokens.textMuted,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 14),
                const Text('接入运行时（至少选 1 项）', style: DesktopType.caption),
                const SizedBox(height: 6),
                for (final rt in widget.preset.supportedRuntimes)
                  CheckboxListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    value: _selected.contains(rt),
                    title: Text(rt.label, style: DesktopType.ui),
                    onChanged: _submitting
                        ? null
                        : (checked) => setState(() {
                            if (checked == true) {
                              _selected.add(rt);
                            } else {
                              _selected.remove(rt);
                            }
                          }),
                  ),
                const SizedBox(height: 6),
                Row(
                  children: [
                    const Expanded(
                      child: Text('启用后自动拉取可用模型列表', style: DesktopType.caption),
                    ),
                    DesktopSwitch(
                      value: _autoFetch,
                      onChanged: _submitting
                          ? null
                          : (val) => setState(() => _autoFetch = val),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                InkWell(
                  onTap: () => setState(() => _advancedOpen = !_advancedOpen),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 6),
                    child: Row(
                      children: [
                        DesktopIcon(
                          _advancedOpen
                              ? DesktopGlyph.chevron
                              : DesktopGlyph.chevronRight,
                          size: 13,
                          color: tokens.textMuted,
                        ),
                        const SizedBox(width: 4),
                        Text(
                          '高级选项 · 查看或微调各运行时接口地址',
                          style: DesktopType.caption.copyWith(
                            color: tokens.textMuted,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                if (_advancedOpen) ...[
                  const SizedBox(height: 8),
                  for (final rt in _selected) ...[
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: _urls[rt],
                            readOnly: _submitting,
                            style: DesktopType.code.copyWith(fontSize: 12),
                            decoration: InputDecoration(labelText: rt.urlLabel),
                          ),
                        ),
                        const SizedBox(width: 6),
                        DesktopButton(
                          height: 28,
                          onPressed: _submitting
                              ? null
                              : () => setState(() {
                                  _urls[rt]!.text =
                                      widget.preset.endpoints[rt]?.baseUrl ?? '';
                                }),
                          child: const Text('恢复默认'),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                  ],
                  if (_selected.contains(PresetRuntimeKind.piAgent)) ...[
                    TextField(
                      controller: _piProvider,
                      maxLength: 48,
                      decoration: const InputDecoration(
                        labelText: 'PI 模型 Provider',
                        counterText: '',
                      ),
                    ),
                    const SizedBox(height: 8),
                    DropdownButtonFormField<String>(
                      initialValue: _piApi,
                      decoration: const InputDecoration(labelText: 'PI 默认协议'),
                      items: [
                        for (final (v, label) in piApiProtocolOptions)
                          DropdownMenuItem(value: v, child: Text(label)),
                      ],
                      onChanged: _submitting
                          ? null
                          : (v) => setState(() => _piApi = v ?? _piApi),
                    ),
                    const SizedBox(height: 8),
                  ],
                  if (_selected.length == 1) ...[
                    TextField(
                      controller: _displayName,
                      decoration: const InputDecoration(labelText: '显示名称'),
                    ),
                    const SizedBox(height: 8),
                  ],
                  if (_selected.contains(PresetRuntimeKind.openAiCompatible))
                    TextField(
                      controller: _providerName,
                      decoration: const InputDecoration(labelText: 'Provider 标识'),
                    ),
                ],
                if (_error.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  Text(
                    _error,
                    style: DesktopType.caption.copyWith(
                      color: tokens.semantic(DesktopTone.danger).foreground,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
        actions: [
          DesktopButton(
            onPressed: _submitting ? null : _requestClose,
            child: const Text('取消'),
          ),
          DesktopButton(
            kind: DesktopButtonKind.primary,
            onPressed: _submitting ? null : _submit,
            child: Text(
              _phase == 'creating'
                  ? '正在创建…'
                  : _phase == 'fetching'
                  ? '正在拉取模型…'
                  : '启用并接入',
            ),
          ),
        ],
      ),
    );
  }
}
