/// 独立网络代理面板（对齐 Wave 3 UI 1.3、UX 1.3 与 `gateway_api_proxy.dart`）。
/// - 严格校验地址合法性，禁止 URL 内嵌 `user:pass@`；
/// - 密码留空不覆盖旧密码，清除认证须显式开启 `clearAuth`；
/// - 连通测试回显 `协议 · 状态码 · XXms`，保存后若有常驻进程显示软黄重启提示条。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/network_proxy_settings.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';

final RegExp _allowedProxyScheme = RegExp(
  r'^(?:http|https|socks5|socks5h)://',
  caseSensitive: false,
);

/// 校验代理地址与认证字段（供面板实时提示与单测复用）。
List<String> validateNetworkProxyDraft({
  required bool enabled,
  required String httpProxy,
  required String httpsProxy,
  required String allProxy,
  required String username,
  required String password,
  required bool clearAuth,
}) {
  if (!enabled) return const [];
  final errors = <String>[];
  final entries = <String, String>{
    'HTTP_PROXY': httpProxy.trim(),
    'HTTPS_PROXY': httpsProxy.trim(),
    'ALL_PROXY': allProxy.trim(),
  };
  var hasAny = false;
  for (final e in entries.entries) {
    final val = e.value;
    if (val.isEmpty) continue;
    hasAny = true;
    if (!_allowedProxyScheme.hasMatch(val)) {
      errors.add('${e.key} 需以 http://、https:// 或 socks5:// 开头');
      continue;
    }
    final uri = Uri.tryParse(val);
    if (uri == null || uri.host.trim().isEmpty) {
      errors.add('${e.key} 地址格式无效');
      continue;
    }
    if (uri.userInfo.isNotEmpty || val.contains('@')) {
      errors.add('${e.key} 禁止在 URL 中内嵌 user:pass@，请改填下方独立认证区');
    }
  }
  if (!hasAny) {
    errors.add('启用代理后至少填写一个代理地址');
  }
  if (!clearAuth && password.isNotEmpty && username.trim().isEmpty) {
    errors.add('填写代理密码时必须同时填写用户名');
  }
  return List.unmodifiable(errors);
}

final class NetworkProxyPanel extends StatefulWidget {
  const NetworkProxyPanel({
    super.key,
    required this.data,
    this.isRemoteConnection = false,
  });

  final DesktopData? data;
  final bool isRemoteConnection;

  @override
  State<NetworkProxyPanel> createState() => _NetworkProxyPanelState();
}

final class _NetworkProxyPanelState extends State<NetworkProxyPanel> {
  final _httpCtrl = TextEditingController();
  final _httpsCtrl = TextEditingController();
  final _allCtrl = TextEditingController();
  final _noProxyCtrl = TextEditingController();
  final _userCtrl = TextEditingController();
  final _passCtrl = TextEditingController();
  final _testUrlCtrl = TextEditingController(text: 'https://example.com');

  NetworkProxySettingsModel? _settings;
  bool _enabled = false;
  bool _proxyRelayWs = false;
  bool _clearAuth = false;
  bool _obscurePass = true;
  bool _loading = false;
  bool _saving = false;
  bool _testing = false;
  bool _showRestartNotice = false;
  String? _loadError;
  NetworkProxyTestResultModel? _testResult;

  @override
  void initState() {
    super.initState();
    if (widget.data != null) unawaited(_load());
  }

  @override
  void didUpdateWidget(covariant NetworkProxyPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data) && widget.data != null) {
      unawaited(_load());
    }
  }

  @override
  void dispose() {
    _httpCtrl.dispose();
    _httpsCtrl.dispose();
    _allCtrl.dispose();
    _noProxyCtrl.dispose();
    _userCtrl.dispose();
    _passCtrl.dispose();
    _testUrlCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final data = widget.data;
    if (data == null) return;
    setState(() {
      _loading = true;
      _loadError = null;
    });
    try {
      final res = await desktopSharedApi(data)
          .fetchSystemProxySettings(data.endpoint);
      if (!mounted || !identical(widget.data, data)) return;
      setState(() {
        _settings = res;
        _enabled = res.mode == NetworkProxyMode.manual;
        _httpCtrl.text = res.httpProxy;
        _httpsCtrl.text = res.httpsProxy;
        _allCtrl.text = res.allProxy;
        _noProxyCtrl.text = res.noProxy.join('\n');
        _userCtrl.text = res.auth.username;
        _passCtrl.clear();
        _clearAuth = false;
        _proxyRelayWs = res.proxyRelayWs;
      });
    } catch (err) {
      if (mounted) setState(() => _loadError = '加载代理设置失败：$err');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  NetworkProxyUpdateInput _buildInput() => NetworkProxyUpdateInput(
    mode: _enabled ? NetworkProxyMode.manual : NetworkProxyMode.off,
    httpProxy: _httpCtrl.text.trim(),
    httpsProxy: _httpsCtrl.text.trim(),
    allProxy: _allCtrl.text.trim(),
    noProxy: _noProxyCtrl.text
        .split(RegExp(r'[\n,]'))
        .map((s) => s.trim())
        .where((s) => s.isNotEmpty)
        .toList(growable: false),
    bypassPrivateNetworks: true,
    proxyRelayWs: _proxyRelayWs,
    username: _clearAuth ? '' : _userCtrl.text.trim(),
    password: _clearAuth ? '' : _passCtrl.text,
    clearAuth: _clearAuth,
  );

  List<String> get _validationErrors => validateNetworkProxyDraft(
    enabled: _enabled,
    httpProxy: _httpCtrl.text,
    httpsProxy: _httpsCtrl.text,
    allProxy: _allCtrl.text,
    username: _userCtrl.text,
    password: _passCtrl.text,
    clearAuth: _clearAuth,
  );

  Future<void> _test() async {
    final data = widget.data;
    if (data == null || _testing || _validationErrors.isNotEmpty) return;
    setState(() {
      _testing = true;
      _testResult = null;
    });
    try {
      final result = await desktopSharedApi(data).testSystemProxySettings(
        data.endpoint,
        draft: _buildInput(),
        targetUrl: _testUrlCtrl.text.trim(),
      );
      if (mounted) setState(() => _testResult = result);
    } catch (err) {
      if (mounted) desktopToast(context, '测试失败：$err');
    } finally {
      if (mounted) setState(() => _testing = false);
    }
  }

  Future<void> _save() async {
    final data = widget.data;
    if (data == null || _saving || _validationErrors.isNotEmpty) return;
    if (widget.isRemoteConnection && _enabled) {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('确认保存远程代理设置？'),
          content: const Text('代理异常可能导致当前远程连接中断，请确认地址已通过测试。'),
          actions: [
            DesktopButton(
              kind: DesktopButtonKind.secondary,
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('取消'),
            ),
            DesktopButton(
              kind: DesktopButtonKind.primary,
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('仍要保存'),
            ),
          ],
        ),
      );
      if (confirmed != true || !mounted) return;
    }
    setState(() => _saving = true);
    try {
      final updated = await desktopSharedApi(data)
          .updateSystemProxySettings(data.endpoint, _buildInput());
      if (!mounted) return;
      setState(() {
        _settings = updated;
        _passCtrl.clear();
        _clearAuth = false;
        _showRestartNotice = updated.activeLongLivedRuntimes.isNotEmpty;
      });
      desktopToast(context, '代理设置已保存');
    } catch (err) {
      if (mounted) desktopToast(context, '保存失败：$err');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    final danger = tokens.semantic(DesktopTone.danger);
    final success = tokens.semantic(DesktopTone.success);
    final errors = _validationErrors;
    final env = _settings?.envPreview;

    if (widget.data == null) {
      return const DesktopEmpty('连接 Gateway 后配置网络代理');
    }
    if (_loading && _settings == null) return const DesktopLoading(rows: 4);
    if (_loadError != null) {
      return DesktopEmpty(
        _loadError!,
        action: DesktopButton(
          onPressed: () => unawaited(_load()),
          child: const Text('重试'),
        ),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_showRestartNotice) ...[
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(
              color: warning.soft,
              borderRadius: BorderRadius.circular(DesktopRadius.lg),
              border: Border.all(color: warning.border),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    '新请求已生效，常驻进程将在下一回合或重启网关后使用新代理。',
                    style: DesktopType.caption.copyWith(
                      color: warning.foreground,
                    ),
                  ),
                ),
                DesktopButton.icon(
                  tooltip: '关闭提示',
                  size: 24,
                  onPressed: () => setState(() => _showRestartNotice = false),
                  child: const DesktopIcon(DesktopGlyph.close, size: 12),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
        ],
        if (_settings?.effectiveSource == 'env' && env?.hasEnvProxy == true) ...[
          DesktopSurface(
            elevation: DesktopElevation.well,
            radius: DesktopRadius.lg,
            padding: const EdgeInsets.all(12),
            child: Text(
              '宿主机环境变量已覆盖代理：HTTP=${env!.httpProxyMasked ?? '-'} · HTTPS=${env.httpsProxyMasked ?? '-'} · ALL=${env.allProxyMasked ?? '-'}',
              style: DesktopType.code.copyWith(
                fontSize: 11.5,
                color: tokens.textSecondary,
              ),
            ),
          ),
          const SizedBox(height: 12),
        ],
        DesktopSurface(
          elevation: DesktopElevation.l2,
          radius: DesktopRadius.xxl,
          padding: const EdgeInsets.all(18),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      '启用网络代理',
                      style: DesktopType.ui.copyWith(
                        fontWeight: FontWeight.w600,
                        color: tokens.textPrimary,
                      ),
                    ),
                  ),
                  Switch(
                    value: _enabled,
                    onChanged: _settings?.effectiveSource == 'env'
                        ? null
                        : (v) => setState(() => _enabled = v),
                  ),
                ],
              ),
              if (_enabled) ...[
                const SizedBox(height: 10),
                TextField(controller: _httpCtrl, enabled: _settings?.effectiveSource != 'env', onChanged: (_) => setState(() {}), decoration: const InputDecoration(labelText: 'HTTP_PROXY')),
                const SizedBox(height: 8),
                TextField(controller: _httpsCtrl, enabled: _settings?.effectiveSource != 'env', onChanged: (_) => setState(() {}), decoration: const InputDecoration(labelText: 'HTTPS_PROXY')),
                const SizedBox(height: 8),
                TextField(controller: _allCtrl, enabled: _settings?.effectiveSource != 'env', onChanged: (_) => setState(() {}), decoration: const InputDecoration(labelText: 'ALL_PROXY（可选，支持 socks5://）')),
                const SizedBox(height: 8),
                TextField(controller: _noProxyCtrl, enabled: _settings?.effectiveSource != 'env', maxLines: 2, decoration: const InputDecoration(labelText: 'NO_PROXY（每行或逗号分隔）')),
                const SizedBox(height: 12),
                Text('独立认证（留空不覆盖旧密码）', style: DesktopType.micro.copyWith(color: tokens.textMuted)),
                const SizedBox(height: 6),
                Row(
                  children: [
                    Expanded(child: TextField(controller: _userCtrl, enabled: !_clearAuth && _settings?.effectiveSource != 'env', onChanged: (_) => setState(() {}), decoration: const InputDecoration(labelText: '用户名'))),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextField(
                        controller: _passCtrl,
                        enabled: !_clearAuth && _settings?.effectiveSource != 'env',
                        obscureText: _obscurePass,
                        onChanged: (_) => setState(() {}),
                        decoration: InputDecoration(
                          labelText: _settings?.auth.hasPassword == true ? '密码（已保存，留空保持）' : '密码',
                          suffixIcon: IconButton(
                            icon: DesktopIcon(_obscurePass ? DesktopGlyph.eyeOff : DesktopGlyph.check, size: 13),
                            onPressed: () => setState(() => _obscurePass = !_obscurePass),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
                CheckboxListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  title: const Text('清除已保存的代理认证'),
                  value: _clearAuth,
                  onChanged: _settings?.effectiveSource == 'env'
                      ? null
                      : (v) => setState(() => _clearAuth = v == true),
                ),
                SwitchListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  title: const Text('代理 Relay WebSocket'),
                  value: _proxyRelayWs,
                  onChanged: _settings?.effectiveSource == 'env'
                      ? null
                      : (v) => setState(() => _proxyRelayWs = v),
                ),
              ],
              if (errors.isNotEmpty) ...[
                const SizedBox(height: 8),
                for (final e in errors)
                  Text('· $e', style: DesktopType.caption.copyWith(color: danger.foreground)),
              ],
              const SizedBox(height: 14),
              DesktopSurface(
                elevation: DesktopElevation.well,
                radius: DesktopRadius.lg,
                padding: const EdgeInsets.all(10),
                child: Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _testUrlCtrl,
                        style: DesktopType.caption,
                        decoration: const InputDecoration(hintText: '测试目标 URL', isDense: true),
                      ),
                    ),
                    const SizedBox(width: 8),
                    DesktopButton(
                      height: 28,
                      kind: DesktopButtonKind.secondary,
                      onPressed: _testing || errors.isNotEmpty ? null : () => unawaited(_test()),
                      child: Text(_testing ? '测试中…' : '测试代理'),
                    ),
                  ],
                ),
              ),
              if (_testResult != null) ...[
                const SizedBox(height: 8),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  decoration: BoxDecoration(
                    color: _testResult!.ok ? success.soft : danger.soft,
                    borderRadius: BorderRadius.circular(DesktopRadius.md),
                  ),
                  child: Text(
                    _testResult!.ok
                        ? '${_testResult!.proxyProtocol ?? 'direct'} · HTTP ${_testResult!.statusCode ?? '-'} · ${_testResult!.latencyMs}ms'
                        : '${_testResult!.message} (${_testResult!.latencyMs}ms)',
                    style: DesktopType.micro.copyWith(
                      color: _testResult!.ok ? success.foreground : danger.foreground,
                      fontFeatures: DesktopType.figures,
                    ),
                  ),
                ),
              ],
              const SizedBox(height: 14),
              Align(
                alignment: Alignment.centerRight,
                child: DesktopButton(
                  height: 32,
                  kind: DesktopButtonKind.primary,
                  onPressed: _saving ||
                          errors.isNotEmpty ||
                          _settings?.effectiveSource == 'env'
                      ? null
                      : () => unawaited(_save()),
                  child: Text(_saving ? '保存中…' : '保存代理设置'),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
