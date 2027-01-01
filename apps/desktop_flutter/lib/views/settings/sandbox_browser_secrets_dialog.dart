/// 隔离浏览器网站登录凭据弹窗（500px L4 · 单弹窗平级切换 · 严格脱敏零明文）。
/// - 安全红线：列表绝不提供查看/复制明文密码入口；提交成功或关闭瞬间清空内存密码字段。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/computer_use_sandbox.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';

Future<int?> showSandboxBrowserSecretsDialog(
  BuildContext context, {
  required DesktopData data,
}) {
  return showDialog<int>(
    context: context,
    barrierDismissible: true,
    builder: (ctx) => Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.all(24),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 500, maxHeight: 560),
        child: _SandboxBrowserSecretsBody(data: data),
      ),
    ),
  );
}

final class _SandboxBrowserSecretsBody extends StatefulWidget {
  const _SandboxBrowserSecretsBody({required this.data});

  final DesktopData data;

  @override
  State<_SandboxBrowserSecretsBody> createState() =>
      _SandboxBrowserSecretsBodyState();
}

final class _SandboxBrowserSecretsBodyState
    extends State<_SandboxBrowserSecretsBody> {
  final _labelCtrl = TextEditingController();
  final _originCtrl = TextEditingController();
  final _userCtrl = TextEditingController();
  final _passCtrl = TextEditingController();
  final _labelFocus = FocusNode();
  final _originFocus = FocusNode();
  final _passFocus = FocusNode();

  List<BrowserSecretPublicItemModel> _items = const [];
  bool _loading = true;
  bool _addingView = false;
  bool _submitting = false;
  bool _showPassword = false;
  String? _error;

  bool get _dirty =>
      _labelCtrl.text.trim().isNotEmpty ||
      _originCtrl.text.trim().isNotEmpty ||
      _userCtrl.text.trim().isNotEmpty ||
      _passCtrl.text.isNotEmpty;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void dispose() {
    _clearSensitiveFields();
    _labelCtrl.dispose();
    _originCtrl.dispose();
    _userCtrl.dispose();
    _passCtrl.dispose();
    _labelFocus.dispose();
    _originFocus.dispose();
    _passFocus.dispose();
    super.dispose();
  }

  void _clearSensitiveFields() {
    _passCtrl.clear();
    _userCtrl.clear();
    _labelCtrl.clear();
    _originCtrl.clear();
    _showPassword = false;
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final list = await widget.data.api.fetchBrowserSecrets(
        widget.data.endpoint,
      );
      if (!mounted) return;
      setState(() {
        _items = list;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = '$e';
      });
    }
  }

  Future<bool> _confirmDiscardIfDirty() async {
    if (!_addingView || !_dirty) return true;
    final ok = await desktopConfirm(
      context,
      '放弃未保存内容？',
      '当前填写的新凭据尚未保存，返回后将立即清空敏感字段。',
      '放弃',
    );
    if (ok) _clearSensitiveFields();
    return ok;
  }

  Future<void> _backToList() async {
    if (_submitting) return;
    if (!await _confirmDiscardIfDirty()) return;
    if (!mounted) return;
    setState(() {
      _addingView = false;
      _error = null;
    });
  }

  Future<void> _closeDialog() async {
    if (_submitting) return;
    if (!await _confirmDiscardIfDirty()) return;
    _clearSensitiveFields();
    if (mounted) Navigator.of(context).pop(_items.length);
  }

  Future<void> _submit() async {
    if (_submitting) return;
    final validation = validateBrowserSecretDraft(
      label: _labelCtrl.text,
      origin: _originCtrl.text,
      password: _passCtrl.text,
    );
    if (validation != null) {
      setState(() => _error = validation);
      if (_labelCtrl.text.trim().isEmpty) {
        _labelFocus.requestFocus();
      } else if (_originCtrl.text.trim().isEmpty ||
          !_originCtrl.text.trim().startsWith('https://')) {
        _originFocus.requestFocus();
      } else {
        _passFocus.requestFocus();
      }
      return;
    }

    setState(() {
      _submitting = true;
      _error = null;
    });
    final passwordSnapshot = _passCtrl.text;
    final labelSnapshot = _labelCtrl.text.trim();
    final originSnapshot = _originCtrl.text.trim();
    final userSnapshot = _userCtrl.text.trim();
    try {
      await widget.data.api.createBrowserSecret(
        widget.data.endpoint,
        label: labelSnapshot,
        allowedOrigins: [originSnapshot],
        username: userSnapshot.isEmpty ? null : userSnapshot,
        password: passwordSnapshot,
      );
      _clearSensitiveFields();
      if (!mounted) return;
      await _load();
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _addingView = false;
      });
      desktopToast(context, '已安全保存网站凭据（已脱敏）', tone: DesktopTone.success);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _error = '$e';
      });
    }
  }

  Future<void> _deleteSecret(BrowserSecretPublicItemModel item) async {
    if (_submitting) return;
    final ok = await desktopConfirm(
      context,
      '删除网站凭据',
      '确定删除「${item.label}」（${item.primaryOrigin}）？删除后沙箱浏览器将无法自动填充该站点凭据。',
      '长按删除凭据',
      holdToConfirm: true,
    );
    if (!ok || !mounted) return;
    setState(() => _submitting = true);
    try {
      await widget.data.api.deleteBrowserSecret(widget.data.endpoint, item.id);
      if (!mounted) return;
      setState(() {
        _items = _items.where((e) => e.id != item.id).toList(growable: false);
        _submitting = false;
      });
      desktopToast(context, '已删除凭据', tone: DesktopTone.success);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _error = '$e';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final switchDur = DesktopMotion.resolve(
      context,
      const Duration(milliseconds: 180),
    );

    return DesktopSurface(
      elevation: DesktopElevation.l4,
      radius: DesktopRadius.xxl,
      padding: const EdgeInsets.all(20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              if (_addingView) ...[
                DesktopButton.icon(
                  tooltip: '返回列表',
                  onPressed: _submitting ? null : _backToList,
                  child: const DesktopIcon(DesktopGlyph.chevronLeft, size: 16),
                ),
                const SizedBox(width: 6),
              ],
              Expanded(
                child: Text(
                  _addingView ? '添加网站登录凭据' : '网站登录凭据（${_items.length}）',
                  style: DesktopType.title,
                ),
              ),
              if (!_addingView)
                DesktopButton(
                  height: 28,
                  kind: DesktopButtonKind.primary,
                  onPressed: _submitting
                      ? null
                      : () => setState(() {
                          _addingView = true;
                          _error = null;
                        }),
                  child: const Text('+ 添加凭据'),
                ),
              const SizedBox(width: 6),
              DesktopButton.icon(
                tooltip: '关闭',
                onPressed: _submitting ? null : _closeDialog,
                child: const DesktopIcon(DesktopGlyph.close, size: 16),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            '所有凭据均加密落盘并严格脱敏，界面绝不支持查看或复制明文密码。',
            style: DesktopType.caption.copyWith(color: tokens.textMuted),
          ),
          const SizedBox(height: 12),
          if (_error != null) ...[
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: danger.soft,
                borderRadius: BorderRadius.circular(DesktopRadius.md),
              ),
              child: Text(
                _error!,
                style: DesktopType.caption.copyWith(color: danger.foreground),
              ),
            ),
            const SizedBox(height: 10),
          ],
          Flexible(
            child: AnimatedSwitcher(
              duration: switchDur,
              child: _addingView
                  ? _buildAddForm(tokens)
                  : _buildListView(tokens),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildListView(RcodexDesktopTokens tokens) {
    if (_loading) {
      return const Padding(
        key: ValueKey('secrets-loading'),
        padding: EdgeInsets.symmetric(vertical: 20),
        child: DesktopLoading(rows: 2),
      );
    }
    if (_items.isEmpty) {
      return const Padding(
        key: ValueKey('secrets-empty'),
        padding: EdgeInsets.symmetric(vertical: 20),
        child: DesktopEmpty('暂未保存网站登录凭据'),
      );
    }
    return DesktopScrollEdgeFade(
      key: const ValueKey('secrets-list'),
      child: ListView.separated(
        shrinkWrap: true,
        itemCount: _items.length,
        separatorBuilder: (_, _) => const SizedBox(height: 8),
        itemBuilder: (context, index) {
          final item = _items[index];
          return DesktopSurface(
            elevation: DesktopElevation.l2,
            radius: DesktopRadius.lg,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            child: Row(
              children: [
                DesktopIcon(DesktopGlyph.key, size: 15, color: tokens.textMuted),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Flexible(
                            child: Text(
                              item.label,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: DesktopType.ui.copyWith(
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                          const SizedBox(width: 6),
                          DesktopBadge(item.scopeLabel),
                        ],
                      ),
                      const SizedBox(height: 2),
                      Text(
                        item.primaryOrigin +
                            (item.usernameMasked.isNotEmpty
                                ? ' · ${item.usernameMasked}'
                                : ''),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.code.copyWith(
                          fontSize: 11.5,
                          color: tokens.textMuted,
                        ),
                      ),
                    ],
                  ),
                ),
                DesktopIconAction(
                  DesktopGlyph.trash2,
                  '删除凭据',
                  _submitting ? null : () => _deleteSecret(item),
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  Widget _buildAddForm(RcodexDesktopTokens tokens) {
    return SingleChildScrollView(
      key: const ValueKey('secrets-add'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          TextField(
            controller: _labelCtrl,
            focusNode: _labelFocus,
            decoration: const InputDecoration(
              labelText: '凭据名称 *',
              hintText: '例如：企业后台测试账号',
            ),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _originCtrl,
            focusNode: _originFocus,
            style: DesktopType.code.copyWith(fontSize: 12),
            decoration: const InputDecoration(
              labelText: '适用网站域名（仅支持 https://）*',
              hintText: 'https://admin.example.com',
            ),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _userCtrl,
            decoration: const InputDecoration(
              labelText: '登录用户名（可选）',
              hintText: '仅用于脱敏识别',
            ),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _passCtrl,
            focusNode: _passFocus,
            obscureText: !_showPassword,
            decoration: InputDecoration(
              labelText: '登录密码 / 令牌 *',
              suffixIcon: IconButton(
                onPressed: () =>
                    setState(() => _showPassword = !_showPassword),
                icon: DesktopIcon(
                  _showPassword ? DesktopGlyph.eyeOff : DesktopGlyph.key,
                  size: 14,
                ),
              ),
            ),
          ),
          const SizedBox(height: 16),
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              DesktopButton(
                height: 32,
                kind: DesktopButtonKind.secondary,
                onPressed: _submitting ? null : _backToList,
                child: const Text('取消'),
              ),
              const SizedBox(width: 8),
              DesktopButton(
                height: 32,
                kind: DesktopButtonKind.primary,
                onPressed: _submitting ? null : _submit,
                child: Text(_submitting ? '保存中…' : '加密保存'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
