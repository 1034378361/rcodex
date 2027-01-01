import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/provider_voucher.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'package:url_launcher/url_launcher.dart';

import '../desktop_view_parts.dart';
import 'provider_presets_catalog.dart';

/// 1:1 复刻 Console `VoucherRedeemCard` + `VoucherKeyDialog` + `VoucherKeyForm`。
final class VoucherRedeemBar extends StatefulWidget {
  const VoucherRedeemBar({
    super.key,
    required this.api,
    required this.endpoint,
    required this.onProviderChanged,
    this.onLoadStatusOverride,
    this.onUpgradeOverride,
  });

  final GatewayApi api;
  final AuthConfig endpoint;
  final ValueChanged<String> onProviderChanged;
  final Future<VoucherStatusModel> Function()? onLoadStatusOverride;
  final Future<VoucherUpgradeResultModel> Function(String apiKey)?
  onUpgradeOverride;

  @override
  State<VoucherRedeemBar> createState() => _VoucherRedeemBarState();
}

class _VoucherRedeemBarState extends State<VoucherRedeemBar> {
  static final _portalUri = Uri.parse('https://tokenz.vip/sign-up?aff=bGo4');

  VoucherStatusModel? _status;
  bool _loading = true;
  bool _loadFailed = false;
  bool _saving = false;
  String _inlineError = '';
  bool _revealed = false;
  final _keyController = TextEditingController();

  @override
  void initState() {
    super.initState();
    unawaited(_loadStatus());
  }

  @override
  void didUpdateWidget(covariant VoucherRedeemBar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.endpoint.baseUrl != widget.endpoint.baseUrl) {
      unawaited(_loadStatus());
    }
  }

  @override
  void dispose() {
    _keyController.dispose();
    super.dispose();
  }

  Future<void> _loadStatus() async {
    setState(() {
      _loading = true;
      _loadFailed = false;
    });
    try {
      final status = widget.onLoadStatusOverride != null
          ? await widget.onLoadStatusOverride!()
          : await widget.api.fetchVoucherStatus(widget.endpoint);
      if (!mounted) return;
      setState(() {
        _status = status;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _loadFailed = true;
        _loading = false;
      });
    }
  }

  Future<String?> _submitKey(String rawKey) async {
    final status = _status;
    if (_saving || status == null) return null;
    final normalized = normalizeVoucherKey(rawKey);
    if (normalized.isEmpty) return null;
    if (normalized.length > maxVoucherKeyLength) {
      return '体验码或 Key 最多 4096 个字符';
    }
    if (!isVoucherKeyValid(normalized)) {
      return '请输入有效的体验码或个人 Key';
    }

    setState(() {
      _saving = true;
      _inlineError = '';
    });
    try {
      final result = widget.onUpgradeOverride != null
          ? await widget.onUpgradeOverride!(normalized)
          : await widget.api.upgradeVoucherKey(
              widget.endpoint,
              apiKey: normalized,
              refreshModels: true,
            );
      if (!mounted) return null;
      final firstSetup = resolveVoucherMode(status) == 'unactivated';
      final nextMode = resolveVoucherMode(result.status);
      setState(() {
        _status = result.status;
        _saving = false;
        _revealed = false;
        _keyController.clear();
      });
      desktopToast(
        context,
        nextMode == 'trial_encrypted'
            ? '体验已启用'
            : firstSetup
            ? 'rCodex 算力已启用'
            : 'Key 已替换',
        tone: DesktopTone.success,
      );
      if (result.status.providerId?.isNotEmpty == true) {
        widget.onProviderChanged(result.status.providerId!);
      }
      return null;
    } catch (error) {
      final message = mapVoucherErrorMessage(error);
      if (mounted) {
        setState(() {
          _saving = false;
          _inlineError = message;
        });
      }
      return message;
    }
  }

  Future<void> _openReplaceKeyDialog() async {
    final result = await showDialog<bool>(
      context: context,
      barrierDismissible: !_saving,
      builder: (ctx) => _VoucherKeyDialog(
        onSubmit: _submitKey,
      ),
    );
    if (result == true && mounted) {
      setState(() => _inlineError = '');
    }
  }

  Future<void> _openPortal() async {
    try {
      await launchUrl(_portalUri, mode: LaunchMode.externalApplication);
    } catch (_) {
      if (mounted) desktopToast(context, '无法打开外部浏览器。');
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final status = _status;

    if (_loading && status == null) {
      return const DesktopCard(
        padding: EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        child: Row(
          children: [
            DesktopSkeleton(width: 96, height: 14),
            Spacer(),
            DesktopSkeleton(width: 180, height: 28),
          ],
        ),
      );
    }

    if (status == null && _loadFailed) {
      return DesktopCard(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
        child: Row(
          children: [
            Text(
              '算力状态加载失败',
              style: DesktopType.caption.copyWith(
                color: tokens.semantic(DesktopTone.danger).foreground,
              ),
            ),
            const Spacer(),
            DesktopButton(
              height: 28,
              kind: DesktopButtonKind.secondary,
              onPressed: _loadStatus,
              child: const Text('重试'),
            ),
          ],
        ),
      );
    }

    if (status == null) return const SizedBox.shrink();

    final mode = resolveVoucherMode(status);
    if (mode != 'unactivated') {
      final trial = mode == 'trial_encrypted' ? status.trial : null;
      final expired = trial?.expired == true;
      final title = expired
          ? '体验已到期'
          : trial != null
          ? '体验中'
          : 'rCodex 算力已启用';
      final trialLabel = trial?.label?.trim() ?? '';
      final expiresAt = trial?.expiresAt?.trim() ?? '';
      return DesktopCard(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
        child: Wrap(
          spacing: 12,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          alignment: WrapAlignment.spaceBetween,
          children: [
            Wrap(
              spacing: 10,
              runSpacing: 6,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                DesktopIcon(
                  expired ? DesktopGlyph.alertCircle : DesktopGlyph.checkCircle2,
                  size: 16,
                  color: tokens
                      .semantic(
                        expired ? DesktopTone.warning : DesktopTone.success,
                      )
                      .foreground,
                ),
                Text(
                  title,
                  style: DesktopType.ui.copyWith(fontWeight: FontWeight.w600),
                ),
                if (trialLabel.isNotEmpty)
                  Text(
                    trialLabel,
                    style: DesktopType.caption.copyWith(
                      color: tokens.textMuted,
                    ),
                  ),
                if (expiresAt.isNotEmpty)
                  Text(
                    '有效期至 ${_formatExpiry(expiresAt)}',
                    style: DesktopType.caption.copyWith(
                      color: tokens.textMuted,
                    ),
                  ),
                if (status.modelCount != null)
                  Text(
                    '${status.modelCount} 个模型',
                    style: DesktopType.caption.copyWith(
                      color: tokens.textMuted,
                      fontFeatures: DesktopType.figures,
                    ),
                  ),
              ],
            ),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                DesktopButton(
                  height: 28,
                  kind: DesktopButtonKind.secondary,
                  onPressed: _saving ? null : _openReplaceKeyDialog,
                  child: const Text('替换 Key'),
                ),
                DesktopButton(
                  height: 28,
                  onPressed: _openPortal,
                  child: const Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text('前往中转站'),
                      SizedBox(width: 4),
                      DesktopIcon(DesktopGlyph.open, size: 12),
                    ],
                  ),
                ),
              ],
            ),
          ],
        ),
      );
    }

    return DesktopCard(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 12,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(
                'rCodex 算力',
                style: DesktopType.ui.copyWith(fontWeight: FontWeight.w600),
              ),
              SizedBox(
                width: 240,
                height: 32,
                child: TextField(
                  controller: _keyController,
                  obscureText: !_revealed,
                  readOnly: _saving,
                  autocorrect: false,
                  enableSuggestions: false,
                  maxLength: maxVoucherKeyLength,
                  maxLengthEnforcement: MaxLengthEnforcement.none,
                  style: DesktopType.code.copyWith(fontSize: 12),
                  onChanged: (_) {
                    if (_inlineError.isNotEmpty) {
                      setState(() => _inlineError = '');
                    }
                  },
                  onSubmitted: (value) async {
                    final err = await _submitKey(value);
                    if (err != null && mounted) {
                      setState(() => _inlineError = err);
                    }
                  },
                  decoration: InputDecoration(
                    counterText: '',
                    hintText: '粘贴体验码或个人 Key',
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 6,
                    ),
                    suffixIcon: IconButton(
                      tooltip: _revealed ? '隐藏输入内容' : '显示输入内容',
                      onPressed: _saving
                          ? null
                          : () => setState(() => _revealed = !_revealed),
                      icon: DesktopIcon(
                        _revealed ? DesktopGlyph.eyeOff : DesktopGlyph.key,
                        size: 13,
                        color: tokens.textMuted,
                      ),
                    ),
                  ),
                ),
              ),
              DesktopButton(
                height: 30,
                kind: DesktopButtonKind.primary,
                onPressed: _saving
                    ? null
                    : () async {
                        final err = await _submitKey(_keyController.text);
                        if (err != null && mounted) {
                          setState(() => _inlineError = err);
                        }
                      },
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (_saving) ...[
                      const DesktopSpinner(size: 12),
                      const SizedBox(width: 6),
                    ],
                    Text(_saving ? '验证中…' : '一键启用'),
                  ],
                ),
              ),
              DesktopButton(
                height: 30,
                onPressed: _openPortal,
                child: const Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text('前往中转站'),
                    SizedBox(width: 4),
                    DesktopIcon(DesktopGlyph.open, size: 12),
                  ],
                ),
              ),
            ],
          ),
          if (_inlineError.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                _inlineError,
                style: DesktopType.caption.copyWith(
                  color: tokens.semantic(DesktopTone.danger).foreground,
                ),
              ),
            ),
        ],
      ),
    );
  }

  static String _formatExpiry(String iso) {
    final dt = DateTime.tryParse(iso)?.toLocal();
    if (dt == null) return iso;
    String two(int n) => n.toString().padLeft(2, '0');
    return '${dt.year}-${two(dt.month)}-${two(dt.day)} ${two(dt.hour)}:${two(dt.minute)}';
  }
}

final class _VoucherKeyDialog extends StatefulWidget {
  const _VoucherKeyDialog({required this.onSubmit});

  final Future<String?> Function(String rawKey) onSubmit;

  @override
  State<_VoucherKeyDialog> createState() => _VoucherKeyDialogState();
}

class _VoucherKeyDialogState extends State<_VoucherKeyDialog> {
  final _controller = TextEditingController();
  bool _revealed = false;
  bool _busy = false;
  String _error = '';

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _confirm() async {
    if (_busy) return;
    final normalized = normalizeVoucherKey(_controller.text);
    if (normalized.isEmpty) {
      setState(() => _error = '请输入体验码或个人 Key');
      return;
    }
    if (normalized.length > maxVoucherKeyLength) {
      setState(() => _error = '体验码或 Key 最多 4096 个字符');
      return;
    }
    if (!isVoucherKeyValid(normalized)) {
      setState(() => _error = '请输入有效的体验码或个人 Key');
      return;
    }
    setState(() {
      _busy = true;
      _error = '';
    });
    final err = await widget.onSubmit(normalized);
    if (!mounted) return;
    if (err == null) {
      Navigator.pop(context, true);
    } else {
      setState(() {
        _busy = false;
        _error = err;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return PopScope(
      canPop: !_busy,
      child: AlertDialog(
        title: const Text('替换 Key'),
        content: SizedBox(
          width: 440,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              TextField(
                controller: _controller,
                obscureText: !_revealed,
                readOnly: _busy,
                autocorrect: false,
                enableSuggestions: false,
                style: DesktopType.code.copyWith(fontSize: 12.5),
                onChanged: (_) {
                  if (_error.isNotEmpty) setState(() => _error = '');
                },
                onSubmitted: (_) => _confirm(),
                decoration: InputDecoration(
                  hintText: '粘贴体验码或个人 Key',
                  suffixIcon: IconButton(
                    tooltip: _revealed ? '隐藏输入内容' : '显示输入内容',
                    onPressed: _busy
                        ? null
                        : () => setState(() => _revealed = !_revealed),
                    icon: DesktopIcon(
                      _revealed ? DesktopGlyph.eyeOff : DesktopGlyph.key,
                      size: 14,
                      color: tokens.textMuted,
                    ),
                  ),
                ),
              ),
              if (_error.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    _error,
                    style: DesktopType.caption.copyWith(
                      color: tokens.semantic(DesktopTone.danger).foreground,
                    ),
                  ),
                ),
            ],
          ),
        ),
        actions: [
          DesktopButton(
            onPressed: _busy ? null : () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          DesktopButton(
            kind: DesktopButtonKind.primary,
            onPressed: _busy ? null : _confirm,
            child: Text(_busy ? '验证中…' : '确认'),
          ),
        ],
      ),
    );
  }
}
