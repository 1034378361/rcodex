/// 顶栏空间切换器配套弹窗：新增远程空间（480px）与多空间管理弹窗（720px）。
library;

import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/services/gateway_endpoint.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../gateway/desktop_gateway.dart';
import '../views/desktop_view_parts.dart';

/// 打开「新增空间」弹窗；成功连接并保存后返回 `true`。
Future<bool> showCreateSpaceDialog(
  BuildContext context, {
  required DesktopGateway gateway,
}) async {
  final ok = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (ctx) => _CreateSpaceDialog(gateway: gateway),
  );
  return ok == true;
}

/// 打开「管理空间…」弹窗（本机工作区重命名 + 远程 Gateway 空间编辑/测试/切换/内联二次确认删除）。
Future<void> showManageSpacesDialog(
  BuildContext context, {
  required DesktopGateway gateway,
}) => showDialog<void>(
  context: context,
  builder: (ctx) => _ManageSpacesDialog(gateway: gateway),
);

final class _CreateSpaceDialog extends StatefulWidget {
  const _CreateSpaceDialog({required this.gateway});

  final DesktopGateway gateway;

  @override
  State<_CreateSpaceDialog> createState() => _CreateSpaceDialogState();
}

final class _CreateSpaceDialogState extends State<_CreateSpaceDialog> {
  final _nameCtrl = TextEditingController();
  final _urlCtrl = TextEditingController();
  final _userCtrl = TextEditingController();
  final _tokenCtrl = TextEditingController();

  bool _authOpen = false;
  bool _showToken = false;
  bool _testing = false;
  bool _saving = false;
  String? _statusMsg;
  bool _statusIsError = false;

  @override
  void dispose() {
    _nameCtrl.dispose();
    _urlCtrl.dispose();
    _userCtrl.dispose();
    _tokenCtrl.dispose();
    super.dispose();
  }

  String? _validatedUrl() {
    final raw = _urlCtrl.text.trim();
    if (raw.isEmpty) return null;
    try {
      return GatewayEndpoint.normalizeUserInput(raw);
    } catch (_) {
      return null;
    }
  }

  Future<void> _testConnection() async {
    final normalized = _validatedUrl();
    if (normalized == null) {
      setState(() {
        _statusIsError = true;
        _statusMsg = '请输入有效的 http:// 或 https:// Gateway 地址';
      });
      return;
    }
    setState(() {
      _testing = true;
      _statusMsg = null;
    });
    final ok = await widget.gateway.testRemoteConnection(normalized);
    if (!mounted) return;
    setState(() {
      _testing = false;
      _statusIsError = !ok;
      _statusMsg = ok ? '连通性测试通过' : '无法连接到目标 Gateway，请检查地址与端口';
    });
  }

  Future<void> _saveAndConnect() async {
    final normalized = _validatedUrl();
    if (normalized == null) {
      setState(() {
        _statusIsError = true;
        _statusMsg = '请输入有效的 http:// 或 https:// Gateway 地址';
      });
      return;
    }
    setState(() {
      _saving = true;
      _statusMsg = null;
    });
    try {
      final profile = await widget.gateway.saveRemoteProfile(
        name: _nameCtrl.text.trim().isEmpty ? normalized : _nameCtrl.text.trim(),
        baseUrl: normalized,
        username: _userCtrl.text.trim(),
        token: _tokenCtrl.text.trim(),
      );
      final ok = await widget.gateway.connectRemoteProfile(profile.id);
      if (!mounted) return;
      if (!ok) {
        setState(() {
          _saving = false;
          _statusIsError = true;
          _statusMsg =
              widget.gateway.lastConnectionError ??
              '连接远程空间失败，已自动回滚至原空间';
        });
        return;
      }
      desktopToast(context, '已切换至空间「${profile.name}」', tone: DesktopTone.success);
      Navigator.of(context).pop(true);
    } catch (err) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _statusIsError = true;
        _statusMsg = '$err';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final busy = _testing || _saving;
    final dialogWidth = math.min(480.0, MediaQuery.sizeOf(context).width - 48);

    return Dialog(
      backgroundColor: tokens.popover,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(DesktopRadius.xl),
      ),
      child: SizedBox(
        width: dialogWidth,
        child: ClipRRect(
          borderRadius: BorderRadius.circular(DesktopRadius.xl),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 20,
                  vertical: 14,
                ),
                decoration: BoxDecoration(
                  border: Border(
                    bottom: BorderSide(color: tokens.borderSubtle),
                  ),
                ),
                child: Row(
                  children: [
                    Container(
                      width: 30,
                      height: 30,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        color: tokens.primary.withValues(alpha: 0.10),
                        borderRadius: BorderRadius.circular(DesktopRadius.md),
                      ),
                      child: DesktopIcon(
                        DesktopGlyph.globe,
                        size: 15,
                        color: tokens.primary,
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        '新增远程空间',
                        style: DesktopType.title.copyWith(fontSize: 15),
                      ),
                    ),
                    DesktopIconAction(
                      DesktopGlyph.close,
                      '关闭',
                      busy ? null : () => Navigator.of(context).pop(false),
                    ),
                  ],
                ),
              ),
              Flexible(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(20),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      DesktopFormField(
                        label: '空间名称',
                        child: DesktopTextInput(
                          controller: _nameCtrl,
                          enabled: !busy,
                          hintText: '例如：公司 Mac mini 或 阿里云主机',
                        ),
                      ),
                      const SizedBox(height: 12),
                      DesktopFormField(
                        label: 'Gateway 地址',
                        required: true,
                        child: DesktopTextInput(
                          controller: _urlCtrl,
                          enabled: !busy,
                          hintText: 'http://192.168.1.10:8787 或 https://domain',
                          onChanged: (_) {
                            if (_statusMsg != null) {
                              setState(() => _statusMsg = null);
                            }
                          },
                        ),
                      ),
                      const SizedBox(height: 12),
                      InkWell(
                        onTap: busy
                            ? null
                            : () => setState(() => _authOpen = !_authOpen),
                        borderRadius: BorderRadius.circular(DesktopRadius.md),
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 8,
                          ),
                          decoration: BoxDecoration(
                            color: tokens.muted.withValues(alpha: 0.25),
                            borderRadius: BorderRadius.circular(
                              DesktopRadius.md,
                            ),
                            border: Border.all(color: tokens.borderSubtle),
                          ),
                          child: Row(
                            children: [
                              Expanded(
                                child: Text(
                                  '身份认证（可选）',
                                  style: DesktopType.caption.copyWith(
                                    fontWeight: FontWeight.w500,
                                    color: tokens.textPrimary,
                                  ),
                                ),
                              ),
                              DesktopIcon(
                                _authOpen
                                    ? DesktopGlyph.chevronUp
                                    : DesktopGlyph.chevronDown,
                                size: 13,
                                color: tokens.textMuted,
                              ),
                            ],
                          ),
                        ),
                      ),
                      if (_authOpen) ...[
                        const SizedBox(height: 10),
                        DesktopFormField(
                          label: '用户名（可选）',
                          child: DesktopTextInput(
                            controller: _userCtrl,
                            enabled: !busy,
                            hintText: '留空使用令牌鉴权',
                          ),
                        ),
                        const SizedBox(height: 10),
                        DesktopFormField(
                          label: '访问令牌 Token（可选）',
                          child: Row(
                            children: [
                              Expanded(
                                child: DesktopTextInput(
                                  controller: _tokenCtrl,
                                  enabled: !busy,
                                  obscureText: !_showToken,
                                  hintText: 'Bearer Token',
                                ),
                              ),
                              const SizedBox(width: 6),
                              DesktopButton(
                                height: 32,
                                kind: DesktopButtonKind.secondary,
                                onPressed: () =>
                                    setState(() => _showToken = !_showToken),
                                child: DesktopIcon(
                                  _showToken
                                      ? DesktopGlyph.eyeOff
                                      : DesktopGlyph.key,
                                  size: 13,
                                  color: tokens.textMuted,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                      if (_statusMsg != null) ...[
                        const SizedBox(height: 12),
                        _StatusBanner(
                          message: _statusMsg!,
                          isError: _statusIsError,
                        ),
                      ],
                    ],
                  ),
                ),
              ),
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 20,
                  vertical: 12,
                ),
                decoration: BoxDecoration(
                  color: tokens.card,
                  border: Border(top: BorderSide(color: tokens.borderSubtle)),
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    DesktopButton(
                      kind: DesktopButtonKind.secondary,
                      height: 30,
                      onPressed: busy
                          ? null
                          : () => Navigator.of(context).pop(false),
                      child: const Text('取消'),
                    ),
                    const SizedBox(width: 8),
                    DesktopButton(
                      kind: DesktopButtonKind.secondary,
                      height: 30,
                      onPressed: busy ? null : _testConnection,
                      child: Text(_testing ? '测试中…' : '测试连接'),
                    ),
                    const SizedBox(width: 8),
                    DesktopButton(
                      kind: DesktopButtonKind.primary,
                      height: 30,
                      onPressed: busy ? null : _saveAndConnect,
                      child: Text(_saving ? '连接中…' : '保存并连接'),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

final class _ManageSpacesDialog extends StatefulWidget {
  const _ManageSpacesDialog({required this.gateway});

  final DesktopGateway gateway;

  @override
  State<_ManageSpacesDialog> createState() => _ManageSpacesDialogState();
}

final class _ManageSpacesDialogState extends State<_ManageSpacesDialog> {
  static const _localId = '__local__';

  late String _selectedId;
  final _nameCtrl = TextEditingController();
  final _urlCtrl = TextEditingController();
  final _userCtrl = TextEditingController();
  final _tokenCtrl = TextEditingController();

  bool _showToken = false;
  bool _busy = false;
  bool _confirmingDelete = false;
  String? _statusMsg;
  bool _statusIsError = false;

  @override
  void initState() {
    super.initState();
    _selectedId = widget.gateway.state.isRemote
        ? (widget.gateway.activeRemoteProfileId ?? _localId)
        : _localId;
    _loadSelection(_selectedId);
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _urlCtrl.dispose();
    _userCtrl.dispose();
    _tokenCtrl.dispose();
    super.dispose();
  }

  DesktopRemoteGatewayProfile? _selectedProfile() {
    if (_selectedId == _localId) return null;
    for (final p in widget.gateway.remoteProfiles) {
      if (p.id == _selectedId) return p;
    }
    return null;
  }

  void _loadSelection(String id) {
    _selectedId = id;
    _confirmingDelete = false;
    _statusMsg = null;
    if (id == _localId) {
      _nameCtrl.text = widget.gateway.localSpaceDisplayName;
      _urlCtrl.clear();
      _userCtrl.clear();
      _tokenCtrl.clear();
      return;
    }
    final profile = _selectedProfile();
    if (profile != null) {
      _nameCtrl.text = profile.name;
      _urlCtrl.text = profile.baseUrl;
      _userCtrl.text = profile.username;
      _tokenCtrl.text = profile.token;
    } else {
      _nameCtrl.clear();
      _urlCtrl.clear();
      _userCtrl.clear();
      _tokenCtrl.clear();
    }
  }

  Future<void> _saveLocalName() async {
    setState(() {
      _busy = true;
      _statusMsg = null;
    });
    await widget.gateway.setLocalSpaceName(_nameCtrl.text);
    if (!mounted) return;
    setState(() {
      _busy = false;
      _statusIsError = false;
      _statusMsg = '已更新本机工作区名称';
    });
  }

  Future<void> _testRemote() async {
    final raw = _urlCtrl.text.trim();
    String normalized;
    try {
      normalized = GatewayEndpoint.normalizeUserInput(raw);
    } catch (_) {
      setState(() {
        _statusIsError = true;
        _statusMsg = '请输入有效的 http:// 或 https:// Gateway 地址';
      });
      return;
    }
    setState(() {
      _busy = true;
      _statusMsg = null;
    });
    final ok = await widget.gateway.testRemoteConnection(normalized);
    if (!mounted) return;
    setState(() {
      _busy = false;
      _statusIsError = !ok;
      _statusMsg = ok ? '连通性测试通过' : '无法连接到目标远程空间，请检查地址与端口';
    });
  }

  Future<void> _saveRemote({required bool andConnect}) async {
    final raw = _urlCtrl.text.trim();
    String normalized;
    try {
      normalized = GatewayEndpoint.normalizeUserInput(raw);
    } catch (_) {
      setState(() {
        _statusIsError = true;
        _statusMsg = '请输入有效的 http:// 或 https:// Gateway 地址';
      });
      return;
    }
    setState(() {
      _busy = true;
      _statusMsg = null;
    });
    try {
      final profile = await widget.gateway.saveRemoteProfile(
        id: _selectedId == _localId ? null : _selectedId,
        name: _nameCtrl.text.trim().isEmpty ? normalized : _nameCtrl.text.trim(),
        baseUrl: normalized,
        username: _userCtrl.text.trim(),
        token: _tokenCtrl.text.trim(),
      );
      if (!mounted) return;
      _selectedId = profile.id;
      if (andConnect) {
        final ok = await widget.gateway.connectRemoteProfile(profile.id);
        if (!mounted) return;
        setState(() {
          _busy = false;
          _statusIsError = !ok;
          _statusMsg = ok
              ? '已连接至「${profile.name}」'
              : (widget.gateway.lastConnectionError ?? '连接失败，已回滚至原空间');
        });
      } else {
        setState(() {
          _busy = false;
          _statusIsError = false;
          _statusMsg = '已保存空间设置';
        });
      }
    } catch (err) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _statusIsError = true;
        _statusMsg = '$err';
      });
    }
  }

  Future<void> _confirmRemoveRemote() async {
    final target = _selectedProfile();
    if (target == null) return;
    setState(() {
      _busy = true;
      _statusMsg = null;
    });
    final wasActive =
        widget.gateway.state.isRemote &&
        widget.gateway.activeRemoteProfileId == target.id;
    await widget.gateway.removeRemoteProfile(target.id);
    if (wasActive) {
      await widget.gateway.switchToLocalWorker();
    }
    if (!mounted) return;
    setState(() {
      _busy = false;
      _confirmingDelete = false;
      _loadSelection(_localId);
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final dialogWidth = math.min(720.0, MediaQuery.sizeOf(context).width - 48);

    return ListenableBuilder(
      listenable: widget.gateway,
      builder: (context, _) {
        final gw = widget.gateway;
        final profiles = gw.remoteProfiles;
        final isLocal = _selectedId == _localId;
        final isNewRemote = !isLocal && _selectedProfile() == null;

        return Dialog(
          backgroundColor: tokens.popover,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(DesktopRadius.xl),
          ),
          child: SizedBox(
            width: dialogWidth,
            height: 540,
            child: ClipRRect(
              borderRadius: BorderRadius.circular(DesktopRadius.xl),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  // Header
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 20,
                      vertical: 12,
                    ),
                    decoration: BoxDecoration(
                      border: Border(
                        bottom: BorderSide(color: tokens.borderSubtle),
                      ),
                    ),
                    child: Row(
                      children: [
                        Text(
                          '管理空间',
                          style: DesktopType.title.copyWith(fontSize: 15),
                        ),
                        const SizedBox(width: 8),
                        DesktopBadge(
                          '${profiles.length} / ${DesktopGateway.maxRemoteProfiles}',
                        ),
                        const Spacer(),
                        DesktopButton(
                          kind: DesktopButtonKind.secondary,
                          height: 28,
                          onPressed: _busy || profiles.length >= DesktopGateway.maxRemoteProfiles
                              ? null
                              : () async {
                                  final created = await showCreateSpaceDialog(
                                    context,
                                    gateway: gw,
                                  );
                                  if (created && mounted) {
                                    final activeId = gw.activeRemoteProfileId;
                                    if (activeId != null) {
                                      setState(() => _loadSelection(activeId));
                                    }
                                  }
                                },
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              DesktopIcon(
                                DesktopGlyph.plus,
                                size: 12,
                                color: tokens.textPrimary,
                              ),
                              const SizedBox(width: 4),
                              const Text('新增空间'),
                            ],
                          ),
                        ),
                        const SizedBox(width: 8),
                        DesktopIconAction(
                          DesktopGlyph.close,
                          '关闭',
                          _busy ? null : () => Navigator.of(context).pop(),
                        ),
                      ],
                    ),
                  ),

                  // Body split
                  Expanded(
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        // 左侧列表
                        SizedBox(
                          width: 244,
                          child: Container(
                            decoration: BoxDecoration(
                              color: tokens.listRail,
                              border: Border(
                                right: BorderSide(color: tokens.borderSubtle),
                              ),
                            ),
                            child: ListView(
                              padding: const EdgeInsets.all(10),
                              children: [
                                _SpaceListRow(
                                  title: gw.localSpaceDisplayName,
                                  subtitle: gw.state.lanShareEnabled
                                      ? '内置工作区 · 局域网共享'
                                      : '内置工作区 · 仅本机',
                                  selected: _selectedId == _localId,
                                  active: !gw.state.isRemote,
                                  isLocal: true,
                                  onTap: _busy
                                      ? null
                                      : () => setState(
                                          () => _loadSelection(_localId),
                                        ),
                                ),
                                if (profiles.isNotEmpty) ...[
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      8,
                                      10,
                                      8,
                                      4,
                                    ),
                                    child: Text(
                                      '远程空间',
                                      style: DesktopType.micro.copyWith(
                                        color: tokens.textMuted,
                                      ),
                                    ),
                                  ),
                                  for (final p in profiles)
                                    Padding(
                                      padding: const EdgeInsets.only(bottom: 4),
                                      child: _SpaceListRow(
                                        title: p.name,
                                        subtitle: p.baseUrl,
                                        selected: _selectedId == p.id,
                                        active:
                                            gw.state.isRemote &&
                                            gw.activeRemoteProfileId == p.id,
                                        isLocal: false,
                                        onTap: _busy
                                            ? null
                                            : () => setState(
                                                () => _loadSelection(p.id),
                                              ),
                                      ),
                                    ),
                                ],
                              ],
                            ),
                          ),
                        ),

                        // 右侧详情表单
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Expanded(
                                child: SingleChildScrollView(
                                  padding: const EdgeInsets.all(20),
                                  child: isLocal
                                      ? _buildLocalEditor(tokens, gw)
                                      : _buildRemoteEditor(
                                          tokens,
                                          gw,
                                          isNew: isNewRemote,
                                        ),
                                ),
                              ),
                              if (!isLocal && _confirmingDelete)
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 20,
                                    vertical: 10,
                                  ),
                                  decoration: BoxDecoration(
                                    color: danger.soft,
                                    border: Border(
                                      top: BorderSide(color: danger.border),
                                    ),
                                  ),
                                  child: Row(
                                    children: [
                                      Expanded(
                                        child: Text(
                                          '确认删除空间？移除本地配置与令牌，不影响远端服务。',
                                          style: DesktopType.caption.copyWith(
                                            color: danger.foreground,
                                          ),
                                        ),
                                      ),
                                      DesktopButton(
                                        kind: DesktopButtonKind.secondary,
                                        height: 28,
                                        onPressed: _busy
                                            ? null
                                            : () => setState(
                                                () => _confirmingDelete = false,
                                              ),
                                        child: const Text('取消'),
                                      ),
                                      const SizedBox(width: 8),
                                      DesktopHoldConfirmButton(
                                        label: '长按确认删除',
                                        height: 28,
                                        enabled: !_busy,
                                        onConfirmed: _confirmRemoveRemote,
                                      ),
                                    ],
                                  ),
                                ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _buildLocalEditor(RcodexDesktopTokens tokens, DesktopGateway gw) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Flexible(
              child: Text(
                gw.localSpaceDisplayName,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.title.copyWith(fontSize: 15),
              ),
            ),
            const SizedBox(width: 8),
            const DesktopBadge('内置', outlined: true),
          ],
        ),
        const SizedBox(height: 6),
        Text(
          '本机内置工作区使用独立隔离数据目录与系统自动分配端口，不可删除。',
          style: DesktopType.caption.copyWith(color: tokens.textMuted),
        ),
        const SizedBox(height: 16),
        DesktopFormField(
          label: '显示名称',
          child: DesktopTextInput(
            controller: _nameCtrl,
            enabled: !_busy,
            hintText: '本机工作区',
          ),
        ),
        if (_statusMsg != null) ...[
          const SizedBox(height: 12),
          _StatusBanner(message: _statusMsg!, isError: _statusIsError),
        ],
        const SizedBox(height: 16),
        Row(
          children: [
            DesktopButton(
              kind: DesktopButtonKind.primary,
              height: 30,
              onPressed: _busy ? null : _saveLocalName,
              child: const Text('保存名称'),
            ),
            if (gw.state.isRemote) ...[
              const SizedBox(width: 8),
              DesktopButton(
                kind: DesktopButtonKind.secondary,
                height: 30,
                onPressed: _busy
                    ? null
                    : () async {
                        setState(() => _busy = true);
                        final ok = await gw.switchToLocalWorker();
                        if (!mounted) return;
                        setState(() {
                          _busy = false;
                          _statusIsError = !ok;
                          _statusMsg = ok ? '已切换至本机工作区' : '切换失败';
                        });
                      },
                child: const Text('切换至此空间'),
              ),
            ],
          ],
        ),
      ],
    );
  }

  Widget _buildRemoteEditor(
    RcodexDesktopTokens tokens,
    DesktopGateway gw, {
    required bool isNew,
  }) {
    final profile = _selectedProfile();
    final isActive =
        profile != null &&
        gw.state.isRemote &&
        gw.activeRemoteProfileId == profile.id;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        DesktopFormField(
          label: '空间名称',
          child: DesktopTextInput(
            controller: _nameCtrl,
            enabled: !_busy,
            hintText: '例如：Mac mini 开发机',
          ),
        ),
        const SizedBox(height: 12),
        DesktopFormField(
          label: 'Gateway 地址',
          required: true,
          child: DesktopTextInput(
            controller: _urlCtrl,
            enabled: !_busy,
            hintText: 'https://mac-mini.example.com:8787',
          ),
        ),
        const SizedBox(height: 12),
        DesktopFormField(
          label: '用户名（可选）',
          child: DesktopTextInput(
            controller: _userCtrl,
            enabled: !_busy,
            hintText: '留空使用令牌鉴权',
          ),
        ),
        const SizedBox(height: 12),
        DesktopFormField(
          label: '访问令牌 Token',
          child: Row(
            children: [
              Expanded(
                child: DesktopTextInput(
                  controller: _tokenCtrl,
                  enabled: !_busy,
                  obscureText: !_showToken,
                  hintText: 'Bearer Token',
                ),
              ),
              const SizedBox(width: 6),
              DesktopButton(
                height: 32,
                kind: DesktopButtonKind.secondary,
                onPressed: () => setState(() => _showToken = !_showToken),
                child: DesktopIcon(
                  _showToken ? DesktopGlyph.eyeOff : DesktopGlyph.key,
                  size: 13,
                  color: tokens.textMuted,
                ),
              ),
            ],
          ),
        ),
        if (_statusMsg != null) ...[
          const SizedBox(height: 12),
          _StatusBanner(message: _statusMsg!, isError: _statusIsError),
        ],
        const SizedBox(height: 18),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            DesktopButton(
              kind: DesktopButtonKind.primary,
              height: 30,
              onPressed: _busy ? null : () => _saveRemote(andConnect: true),
              child: Text(isActive ? '保存并重连' : '保存并连接'),
            ),
            DesktopButton(
              kind: DesktopButtonKind.secondary,
              height: 30,
              onPressed: _busy ? null : () => _saveRemote(andConnect: false),
              child: const Text('仅保存'),
            ),
            DesktopButton(
              kind: DesktopButtonKind.secondary,
              height: 30,
              onPressed: _busy ? null : _testRemote,
              child: const Text('测试连通'),
            ),
            if (!isNew && profile != null)
              DesktopButton(
                kind: DesktopButtonKind.danger,
                height: 30,
                onPressed: _busy
                    ? null
                    : () => setState(() => _confirmingDelete = true),
                child: const Text('删除空间'),
              ),
          ],
        ),
      ],
    );
  }
}

final class _SpaceListRow extends StatelessWidget {
  const _SpaceListRow({
    required this.title,
    required this.subtitle,
    required this.selected,
    required this.active,
    required this.isLocal,
    required this.onTap,
  });

  final String title;
  final String subtitle;
  final bool selected;
  final bool active;
  final bool isLocal;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final success = tokens.semantic(DesktopTone.success);
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(DesktopRadius.md),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(
          color: selected ? tokens.sidebarActive : Colors.transparent,
          borderRadius: BorderRadius.circular(DesktopRadius.md),
          border: Border.all(
            color: selected ? tokens.border : Colors.transparent,
          ),
        ),
        child: Row(
          children: [
            DesktopIcon(
              isLocal ? DesktopGlyph.monitor : DesktopGlyph.globe,
              size: 14,
              color: selected ? tokens.textPrimary : tokens.textMuted,
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: DesktopType.caption.copyWith(
                      fontWeight: FontWeight.w500,
                      color: tokens.textPrimary,
                    ),
                  ),
                  Text(
                    subtitle,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: (isLocal ? DesktopType.caption : DesktopType.code).copyWith(
                      fontSize: 10.5,
                      color: tokens.textMuted,
                    ),
                  ),
                ],
              ),
            ),
            if (active)
              Container(
                width: 7,
                height: 7,
                decoration: BoxDecoration(
                  color: success.base,
                  shape: BoxShape.circle,
                ),
              ),
          ],
        ),
      ),
    );
  }
}

final class _StatusBanner extends StatelessWidget {
  const _StatusBanner({required this.message, required this.isError});

  final String message;
  final bool isError;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final sem = tokens.semantic(
      isError ? DesktopTone.danger : DesktopTone.success,
    );
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: sem.soft,
        borderRadius: BorderRadius.circular(DesktopRadius.md),
        border: Border.all(color: sem.border),
      ),
      child: Text(
        message,
        style: DesktopType.caption.copyWith(color: sem.foreground),
      ),
    );
  }
}
