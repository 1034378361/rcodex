/// 语音模型提供商配置抽屉（720px DesktopSheetShell · 仅「连接凭据 | 语音测试」2 Tab）。
/// - 安全红线：API Key 只写不回显明文，留空保留旧密钥，保存/关闭清空内存字段；
/// - 严禁触发任何 Antigravity `/quota` 或同步 CLI 探测。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/agent_provider_config.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';

enum _VoiceDrawerTab { credentials, test }

final class VoiceProviderConfigDrawer extends StatefulWidget {
  const VoiceProviderConfigDrawer({
    super.key,
    required this.data,
    required this.provider,
    required this.onClose,
    required this.onSaved,
  });

  final DesktopData data;
  final AgentProviderConfigModel provider;
  final VoidCallback onClose;
  final VoidCallback onSaved;

  @override
  State<VoiceProviderConfigDrawer> createState() =>
      _VoiceProviderConfigDrawerState();
}

final class _VoiceProviderConfigDrawerState
    extends State<VoiceProviderConfigDrawer> {
  _VoiceDrawerTab _tab = _VoiceDrawerTab.credentials;
  late final _nameCtrl = TextEditingController(text: widget.provider.displayName);
  late final _urlCtrl = TextEditingController(text: widget.provider.baseUrl ?? '');
  final _keyCtrl = TextEditingController();
  bool _saving = false;
  bool _testing = false;
  bool _showKey = false;
  String? _testMessage;
  bool _testOk = false;

  @override
  void dispose() {
    _keyCtrl.clear();
    _keyCtrl.dispose();
    _nameCtrl.dispose();
    _urlCtrl.dispose();
    super.dispose();
  }

  AgentProviderConfigDraft _buildDraft() {
    final trimmedKey = _keyCtrl.text.trim();
    return AgentProviderConfigDraft(
      type: widget.provider.type,
      displayName: _nameCtrl.text.trim().isNotEmpty
          ? _nameCtrl.text.trim()
          : widget.provider.displayName,
      enabled: widget.provider.enabled,
      baseUrl: _urlCtrl.text.trim(),
      apiKey: trimmedKey,
      models: widget.provider.models,
    );
  }

  Future<void> _save() async {
    if (_saving) return;
    setState(() => _saving = true);
    try {
      await widget.data.api.updateProvider(
        widget.data.endpoint,
        widget.provider.id,
        _buildDraft(),
      );
      _keyCtrl.clear();
      if (!mounted) return;
      desktopToast(context, '已保存语音提供商配置', tone: DesktopTone.success);
      widget.onSaved();
      widget.onClose();
    } catch (e) {
      if (!mounted) return;
      setState(() => _saving = false);
      desktopToast(context, '$e');
    }
  }

  Future<void> _test() async {
    if (_testing) return;
    setState(() {
      _testing = true;
      _testMessage = null;
    });
    try {
      final res = await widget.data.api.testProvider(
        widget.data.endpoint,
        widget.provider.id,
        _buildDraft(),
      );
      if (!mounted) return;
      setState(() {
        _testing = false;
        _testOk = res.ok;
        _testMessage = res.ok ? '语音服务连接测试通过' : (res.message ?? '语音服务连接测试未通过');
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _testing = false;
        _testOk = false;
        _testMessage = '$e';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final success = tokens.semantic(DesktopTone.success);
    final danger = tokens.semantic(DesktopTone.danger);

    return DesktopSheetOverlay(
      dismissible: !_saving,
      onClose: _saving ? () {} : widget.onClose,
      child: DesktopSheetShell(
        width: 720,
        onClose: _saving ? () {} : widget.onClose,
        header: Row(
          children: [
            Expanded(
              child: Text(
                '配置语音提供商 · ${widget.provider.displayName}',
                style: DesktopType.title,
              ),
            ),
            DesktopSegmentedControl<_VoiceDrawerTab>(
              value: _tab,
              onChanged: (next) => setState(() => _tab = next),
              options: const [
                (value: _VoiceDrawerTab.credentials, label: '连接凭据', icon: null),
                (value: _VoiceDrawerTab.test, label: '语音测试', icon: null),
              ],
            ),
          ],
        ),
        body: Padding(
          padding: const EdgeInsets.all(20),
          child: _tab == _VoiceDrawerTab.credentials
              ? Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    TextField(
                      controller: _nameCtrl,
                      onChanged: (_) => setState(() => _testMessage = null),
                      decoration: const InputDecoration(labelText: '显示名称'),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: _urlCtrl,
                      onChanged: (_) => setState(() => _testMessage = null),
                      style: DesktopType.code.copyWith(fontSize: 12),
                      decoration: const InputDecoration(
                        labelText: '服务地址 (Base URL)',
                        hintText: 'https://api.example.com/v1',
                      ),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: _keyCtrl,
                      obscureText: !_showKey,
                      onChanged: (_) => setState(() => _testMessage = null),
                      decoration: InputDecoration(
                        labelText: widget.provider.hasApiKey
                            ? 'API Key（已保存 ••••••••，留空不修改）'
                            : 'API Key',
                        suffixIcon: IconButton(
                          onPressed: () => setState(() => _showKey = !_showKey),
                          icon: DesktopIcon(
                            _showKey ? DesktopGlyph.eyeOff : DesktopGlyph.key,
                            size: 14,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 18),
                    Align(
                      alignment: Alignment.centerRight,
                      child: DesktopButton(
                        height: 32,
                        kind: DesktopButtonKind.primary,
                        onPressed: _saving ? null : _save,
                        child: Text(_saving ? '保存中…' : '保存配置'),
                      ),
                    ),
                  ],
                )
              : Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      '仅探测当前语音服务端点连通性，不会触发 Antigravity 配额 CLI 探测。',
                      style: DesktopType.caption.copyWith(
                        color: tokens.textMuted,
                      ),
                    ),
                    const SizedBox(height: 12),
                    if (_testMessage != null) ...[
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 8,
                        ),
                        decoration: BoxDecoration(
                          color: _testOk ? success.soft : danger.soft,
                          borderRadius: BorderRadius.circular(DesktopRadius.md),
                        ),
                        child: Text(
                          _testMessage!,
                          style: DesktopType.caption.copyWith(
                            color: _testOk
                                ? success.foreground
                                : danger.foreground,
                          ),
                        ),
                      ),
                      const SizedBox(height: 12),
                    ],
                    Align(
                      alignment: Alignment.centerLeft,
                      child: DesktopButton(
                        height: 30,
                        kind: DesktopButtonKind.secondary,
                        onPressed: _testing ? null : _test,
                        child: Text(_testing ? '测试中…' : '测试连接'),
                      ),
                    ),
                  ],
                ),
        ),
      ),
    );
  }
}
