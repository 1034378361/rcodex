import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/approval_rule.dart';
import 'package:rcodex_protocol/models/memory_center.dart';
import 'package:rcodex_protocol/models/workspace_roots.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';
import 'system_gateway_extras.dart';

/// 1:1 复刻 Console `系统管理 -> 安全与权限`（工作区授权根目录 + 已保存的自动放行规则）。
final class SystemSecuritySection extends StatefulWidget {
  const SystemSecuritySection({super.key, required this.data});

  final DesktopData? data;

  @override
  State<SystemSecuritySection> createState() => _SystemSecuritySectionState();
}

class _SystemSecuritySectionState extends State<SystemSecuritySection> {
  WorkspaceRootsModel? _roots;
  List<ApprovalRuleModel> _rules = const [];
  final _newRootController = TextEditingController();
  final _searchController = TextEditingController();
  final Set<String> _collapsedProjects = {};

  bool _loading = false;
  bool _addingRoot = false;
  bool _highRiskOnly = false;
  String _search = '';

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void didUpdateWidget(covariant SystemSecuritySection oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) unawaited(_load());
  }

  @override
  void dispose() {
    _newRootController.dispose();
    _searchController.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final data = widget.data;
    if (data == null) return;
    setState(() => _loading = true);
    try {
      final results = await Future.wait([
        data.api.fetchWorkspaceRoots(data.endpoint),
        data.api.fetchApprovalRules(data.endpoint),
      ]);
      if (!mounted) return;
      setState(() {
        _roots = results[0] as WorkspaceRootsModel;
        _rules = results[1] as List<ApprovalRuleModel>;
        _loading = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _addRoot() async {
    final data = widget.data;
    final path = _newRootController.text.trim();
    if (data == null || path.isEmpty || _addingRoot) return;
    setState(() => _addingRoot = true);
    try {
      final updated = await data.api.addWorkspaceRoot(data.endpoint, path);
      if (!mounted) return;
      _newRootController.clear();
      setState(() {
        _roots = updated.roots;
        _addingRoot = false;
      });
      desktopToast(context, '已添加工作区授权根目录', tone: DesktopTone.success);
    } catch (error) {
      if (mounted) {
        setState(() => _addingRoot = false);
        desktopToast(context, '$error');
      }
    }
  }

  bool _isHighRiskRule(ApprovalRuleModel r) =>
      r.requestMethod.contains('commandExecution') ||
      r.requestMethod.contains('network');

  Future<void> _deleteRule(ApprovalRuleModel rule) async {
    final data = widget.data;
    if (data == null) return;
    try {
      await data.api.deleteApprovalRule(data.endpoint, rule.id);
      if (!mounted) return;
      setState(() => _rules = _rules.where((r) => r.id != rule.id).toList());
      desktopToast(context, '已移除自动放行规则', tone: DesktopTone.success);
    } catch (error) {
      if (mounted) desktopToast(context, '$error');
    }
  }

  Future<void> _clearProjectRules(
    String workspacePath,
    List<ApprovalRuleModel> rules,
  ) async {
    final data = widget.data;
    if (data == null || rules.isEmpty) return;
    final ok = await desktopConfirm(
      context,
      '清空项目自动放行规则',
      '将清除「$workspacePath」下全部 ${rules.length} 条自动放行规则，后续同类型请求将重新弹窗审批。',
      '确认清除',
    );
    if (!ok || !mounted) return;
    const concurrency = 4;
    for (var i = 0; i < rules.length; i += concurrency) {
      final chunk = rules.skip(i).take(concurrency);
      await Future.wait([
        for (final r in chunk)
          data.api
              .deleteApprovalRule(data.endpoint, r.id)
              .catchError((Object _) {}),
      ]);
    }
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (widget.data == null) {
      return const DesktopEmpty('激活工作区或连接节点后管理目录权限与自动放行规则');
    }
    final roots = _roots?.roots ?? const <String>[];
    final filteredRules = _rules
        .where((r) {
          if (_highRiskOnly && !_isHighRiskRule(r)) return false;
          if (_search.isEmpty) return true;
          return '${r.workspacePath} ${r.requestMethodLabel} ${r.sourceCommand}'
              .toLowerCase()
              .contains(_search);
        })
        .toList(growable: false);

    final grouped = <String, List<ApprovalRuleModel>>{};
    for (final rule in filteredRules) {
      final key = rule.workspacePath.isEmpty ? '默认工作区' : rule.workspacePath;
      grouped.putIfAbsent(key, () => []).add(rule);
    }
    final highRiskCount = _rules.where(_isHighRiskRule).length;
    final allCollapsed =
        grouped.isNotEmpty &&
        grouped.keys.every(_collapsedProjects.contains);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        DesktopCard(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Text('工作区授权根目录（${roots.length}）', style: DesktopType.title),
                  const Spacer(),
                  DesktopIconAction(
                    DesktopGlyph.refresh,
                    '刷新权限配置',
                    _loading ? null : _load,
                  ),
                ],
              ),
              const SizedBox(height: 10),
              if (roots.isEmpty)
                Text(
                  '暂无额外授权根目录。',
                  style: DesktopType.caption.copyWith(color: tokens.textMuted),
                )
              else
                for (final root in roots)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 8,
                      ),
                      decoration: BoxDecoration(
                        color: tokens.muted.withValues(alpha: 0.45),
                        borderRadius: BorderRadius.circular(DesktopRadius.md),
                      ),
                      child: Row(
                        children: [
                          DesktopIcon(
                            DesktopGlyph.folder,
                            size: 14,
                            color: tokens.textMuted,
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: SelectableText(
                              root,
                              style: DesktopType.code.copyWith(fontSize: 12),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _newRootController,
                      style: DesktopType.code.copyWith(fontSize: 12),
                      decoration: const InputDecoration(
                        hintText: '输入新的绝对目录路径（例如 /data/projects）',
                      ),
                      onSubmitted: (_) => _addRoot(),
                    ),
                  ),
                  const SizedBox(width: 8),
                  DesktopButton(
                    height: 32,
                    kind: DesktopButtonKind.primary,
                    onPressed: _addingRoot ? null : _addRoot,
                    child: Text(_addingRoot ? '添加中…' : '添加目录'),
                  ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        DesktopCard(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        const Text('已保存的自动放行规则', style: DesktopType.title),
                        DesktopBadge('总规则 ${_rules.length}'),
                        DesktopBadge('涉及项目 ${grouped.length}'),
                        DesktopBadge(
                          '高风险 $highRiskCount',
                          tone: highRiskCount > 0
                              ? DesktopTone.warning
                              : DesktopTone.neutral,
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 12),
                  DesktopButton(
                    height: 26,
                    onPressed: grouped.isEmpty
                        ? null
                        : () => setState(() {
                            if (allCollapsed) {
                              _collapsedProjects.clear();
                            } else {
                              _collapsedProjects.addAll(grouped.keys);
                            }
                          }),
                    child: Text(allCollapsed ? '全部展开' : '全部折叠'),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  DesktopSearchInput(
                    controller: _searchController,
                    width: 280,
                    hintText: '搜索项目名、路径、权限类型或命令示例…',
                    onChanged: (v) =>
                        setState(() => _search = v.trim().toLowerCase()),
                  ),
                  DesktopSegmentedControl<bool>(
                    value: _highRiskOnly,
                    height: 28,
                    onChanged: (v) => setState(() => _highRiskOnly = v),
                    options: const [
                      (value: false, label: '全部', icon: null),
                      (value: true, label: '仅看高风险', icon: null),
                    ],
                  ),
                ],
              ),
              const SizedBox(height: 12),
              if (grouped.isEmpty)
                const DesktopEmpty('暂无自动放行规则')
              else
                for (final entry in grouped.entries) ...[
                  _buildProjectRulesGroup(tokens, entry.key, entry.value),
                  const SizedBox(height: 10),
                ],
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildProjectRulesGroup(
    RcodexDesktopTokens tokens,
    String projectPath,
    List<ApprovalRuleModel> rules,
  ) {
    final collapsed = _collapsedProjects.contains(projectPath);
    final highCount = rules.where(_isHighRiskRule).length;
    final shortName = projectPath.split('/').where((s) => s.isNotEmpty).lastOrNull ??
        projectPath;

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: tokens.muted.withValues(alpha: 0.3),
        borderRadius: BorderRadius.circular(DesktopRadius.lg),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              Expanded(
                child: Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    InkWell(
                      onTap: () => setState(() {
                        if (collapsed) {
                          _collapsedProjects.remove(projectPath);
                        } else {
                          _collapsedProjects.add(projectPath);
                        }
                      }),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          DesktopIcon(
                            collapsed
                                ? DesktopGlyph.chevronRight
                                : DesktopGlyph.chevron,
                            size: 13,
                            color: tokens.textMuted,
                          ),
                          const SizedBox(width: 4),
                          Flexible(
                            child: Text(
                              shortName,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: DesktopType.ui.copyWith(
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    DesktopBadge('${rules.length} 条'),
                    if (highCount > 0)
                      DesktopBadge('$highCount 条高风险', tone: DesktopTone.warning),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              DesktopButton(
                height: 24,
                kind: DesktopButtonKind.danger,
                onPressed: () => _clearProjectRules(projectPath, rules),
                child: const Text('清空本项目'),
              ),
            ],
          ),
          Tooltip(
            message: projectPath,
            child: Text(
              projectPath,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: DesktopType.code.copyWith(
                fontSize: 11,
                color: tokens.textMuted,
              ),
            ),
          ),
          if (!collapsed) ...[
            const SizedBox(height: 8),
            for (final rule in rules.take(50)) ...[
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
                              DesktopBadge(
                                rule.requestMethodLabel,
                                tone: _isHighRiskRule(rule)
                                    ? DesktopTone.warning
                                    : DesktopTone.neutral,
                              ),
                              const DesktopBadge('本项目同类自动放行'),
                            ],
                          ),
                          const SizedBox(height: 4),
                          Text(
                            rule.sourceCommand,
                            style: DesktopType.code.copyWith(fontSize: 11.5),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                      ),
                    ),
                    DesktopIconAction(
                      DesktopGlyph.trash2,
                      '删除规则',
                      () => _deleteRule(rule),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 6),
            ],
          ],
        ],
      ),
    );
  }
}

/// 1:1 复刻 Console `系统管理 -> 系统组件`（OpenViking 记忆引擎全参管理 + 连接测试）。
final class SystemComponentsSection extends StatefulWidget {
  const SystemComponentsSection({
    super.key,
    required this.data,
    required this.extras,
  });

  final DesktopData? data;
  final SystemGatewayExtras extras;

  @override
  State<SystemComponentsSection> createState() =>
      _SystemComponentsSectionState();
}

class _SystemComponentsSectionState extends State<SystemComponentsSection> {
  OpenVikingComponentSnapshotModel? _snapshot;
  bool _loading = false;
  bool _testing = false;
  bool _saving = false;
  bool _enabled = false;
  bool _showKey = false;
  bool _clearKey = false;
  bool _advancedOpen = false;
  String? _testMessage;
  bool _testOk = true;

  final _baseUrl = TextEditingController();
  final _apiKey = TextEditingController();
  final _timeoutMs = TextEditingController(text: '1500');
  final _threshold = TextEditingController(text: '3');
  final _cooldown = TextEditingController(text: '30');

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void didUpdateWidget(covariant SystemComponentsSection oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) unawaited(_load());
  }

  @override
  void dispose() {
    _baseUrl.dispose();
    _apiKey.dispose();
    _timeoutMs.dispose();
    _threshold.dispose();
    _cooldown.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final data = widget.data;
    if (data == null) return;
    setState(() => _loading = true);
    try {
      final ov = await data.api.fetchOpenVikingComponent(
        data.endpoint,
        probe: true,
      );
      if (!mounted) return;
      setState(() {
        _snapshot = ov;
        _enabled = ov.enabled;
        _baseUrl.text = ov.baseUrl;
        _clearKey = false;
        _loading = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  String? _validateUrl(String raw) {
    final trimmed = raw.trim();
    if (_enabled && trimmed.isEmpty) {
      return '启用时必须填写服务地址';
    }
    if (trimmed.isEmpty) return null;
    final uri = Uri.tryParse(trimmed);
    if (uri == null ||
        !const {'http', 'https'}.contains(uri.scheme) ||
        !uri.hasAuthority ||
        uri.userInfo.isNotEmpty ||
        uri.hasQuery ||
        uri.hasFragment) {
      return '服务地址仅支持 http:// 或 https://，且禁止嵌入凭据、查询参数或锚点';
    }
    return null;
  }

  Map<String, dynamic> _buildPayload({required bool forTest}) {
    final timeout = (int.tryParse(_timeoutMs.text.trim()) ?? 1500).clamp(
      200,
      3000,
    );
    final threshold = (int.tryParse(_threshold.text.trim()) ?? 3).clamp(1, 20);
    final cooldownSec = (int.tryParse(_cooldown.text.trim()) ?? 30).clamp(
      1,
      300,
    );
    return {
      if (!forTest) 'enabled': _enabled,
      'baseUrl': _baseUrl.text.trim(),
      if (_apiKey.text.trim().isNotEmpty) 'apiKey': _apiKey.text.trim(),
      if (_clearKey) 'clearApiKey': true,
      'requestTimeoutMs': timeout,
      if (!forTest) 'circuitFailureThreshold': threshold,
      if (!forTest) 'circuitCooldownMs': cooldownSec * 1000,
    };
  }

  Future<void> _testConnection() async {
    final data = widget.data;
    if (data == null || _testing) return;
    final urlErr = _validateUrl(_baseUrl.text);
    if (urlErr != null) {
      desktopToast(context, urlErr);
      return;
    }
    setState(() {
      _testing = true;
      _testMessage = null;
    });
    try {
      final res = await widget.extras.testOpenVikingDraft(
        data.endpoint,
        _buildPayload(forTest: true),
      );
      if (!mounted) return;
      setState(() {
        _testing = false;
        _testOk = res.ok;
        _testMessage = res.ok
            ? '连接测试通过${res.version != null ? '（v${res.version}）' : ''}'
            : (res.message.isNotEmpty ? res.message : '连接测试未通过');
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

  Future<void> _saveSettings() async {
    final data = widget.data;
    if (data == null || _saving) return;
    final urlErr = _validateUrl(_baseUrl.text);
    if (urlErr != null) {
      desktopToast(context, urlErr);
      return;
    }
    setState(() => _saving = true);
    try {
      await widget.extras.updateOpenViking(
        data.endpoint,
        _buildPayload(forTest: false),
      );
      _apiKey.clear();
      await _load();
      if (mounted) {
        setState(() => _saving = false);
        desktopToast(context, '已保存 OpenViking 设置', tone: DesktopTone.success);
      }
    } catch (error) {
      if (mounted) {
        setState(() => _saving = false);
        desktopToast(context, '$error');
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (widget.data == null) {
      return const DesktopEmpty('激活工作区或连接节点后可配置记忆引擎组件');
    }
    if (_loading && _snapshot == null) {
      return const DesktopLoading(rows: 2);
    }
    final ov = _snapshot;
    final isCircuitOpen = ov?.circuitState == 'open';
    final statusLabel = ov == null || !ov.enabled
        ? '未启用'
        : isCircuitOpen
        ? '熔断降级中'
        : ov.isHealthy
        ? '已连接${ov.version != null ? ' · v${ov.version}' : ''}'
        : ov.status;

    return DesktopCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Text('OpenViking 记忆引擎', style: DesktopType.title),
              const SizedBox(width: 8),
              DesktopBadge(
                statusLabel,
                tone: ov?.isHealthy == true
                    ? DesktopTone.success
                    : isCircuitOpen
                    ? DesktopTone.warning
                    : DesktopTone.neutral,
              ),
              const Spacer(),
              if (ov != null && ov.baseUrl.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: DesktopButton(
                    height: 26,
                    onPressed: () {
                      final uri = Uri.tryParse(ov.baseUrl);
                      if (uri != null) {
                        launchUrl(uri, mode: LaunchMode.externalApplication);
                      }
                    },
                    child: const Text('打开 Studio'),
                  ),
                ),
              DesktopSwitch(
                value: _enabled,
                onChanged: (v) => setState(() => _enabled = v),
              ),
            ],
          ),
          if (isCircuitOpen) ...[
            const SizedBox(height: 10),
            DesktopCard(
              padding: const EdgeInsets.all(10),
              child: Text(
                '当前处于本地 Markdown 兜底模式，远端检索恢复后将自动切回。',
                style: DesktopType.caption.copyWith(
                  color: tokens.semantic(DesktopTone.warning).foreground,
                ),
              ),
            ),
          ],
          const SizedBox(height: 12),
          TextField(
            controller: _baseUrl,
            style: DesktopType.code.copyWith(fontSize: 12),
            decoration: const InputDecoration(
              labelText: '服务地址',
              hintText: 'http://127.0.0.1:1933',
            ),
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _apiKey,
                  obscureText: !_showKey,
                  decoration: InputDecoration(
                    labelText: ov?.hasApiKey == true
                        ? '访问密钥（已保存，留空保持不变）'
                        : '访问密钥（可选）',
                    suffixIcon: IconButton(
                      onPressed: () => setState(() => _showKey = !_showKey),
                      icon: DesktopIcon(
                        _showKey ? DesktopGlyph.eyeOff : DesktopGlyph.key,
                        size: 14,
                      ),
                    ),
                  ),
                ),
              ),
              if (ov?.hasApiKey == true) ...[
                const SizedBox(width: 8),
                DesktopButton(
                  height: 30,
                  onPressed: () => setState(() => _clearKey = !_clearKey),
                  child: Text(_clearKey ? '撤销清空' : '清空密钥'),
                ),
              ],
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
                  const Text('高级参数（请求超时与熔断策略）', style: DesktopType.caption),
                ],
              ),
            ),
          ),
          if (_advancedOpen) ...[
            const SizedBox(height: 8),
            Wrap(
              spacing: 10,
              runSpacing: 8,
              crossAxisAlignment: WrapCrossAlignment.end,
              children: [
                SizedBox(
                  width: 160,
                  child: TextField(
                    controller: _timeoutMs,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(labelText: '请求超时 (ms)'),
                  ),
                ),
                SizedBox(
                  width: 150,
                  child: TextField(
                    controller: _threshold,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(labelText: '熔断阈值 (次)'),
                  ),
                ),
                SizedBox(
                  width: 150,
                  child: TextField(
                    controller: _cooldown,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(labelText: '冷却时长 (秒)'),
                  ),
                ),
                DesktopButton(
                  height: 28,
                  onPressed: () => setState(() {
                    _timeoutMs.text = '1500';
                    _threshold.text = '3';
                    _cooldown.text = '30';
                  }),
                  child: const Text('恢复默认'),
                ),
              ],
            ),
          ],
          if (_testMessage != null) ...[
            const SizedBox(height: 10),
            Text(
              _testMessage!,
              style: DesktopType.caption.copyWith(
                color: tokens
                    .semantic(_testOk ? DesktopTone.success : DesktopTone.danger)
                    .foreground,
              ),
            ),
          ],
          const SizedBox(height: 12),
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              DesktopButton(
                kind: DesktopButtonKind.secondary,
                onPressed: _testing ? null : _testConnection,
                child: Text(_testing ? '测试中…' : '测试连接'),
              ),
              const SizedBox(width: 8),
              DesktopButton(
                kind: DesktopButtonKind.primary,
                onPressed: _saving ? null : _saveSettings,
                child: Text(_saving ? '保存中…' : '保存设置'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
