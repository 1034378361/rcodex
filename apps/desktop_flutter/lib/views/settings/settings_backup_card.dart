/// 团队配置包备份卡片（对齐 Wave 3 UI 2.2 / UX 2.2）。
/// - 导出双场景对比单选卡（分享给同事不含密钥 vs 换机完整备份 ≥6 位口令加密）；
/// - 导入向导：输入/粘贴 Base64 配置包 → 校验预览覆盖明细 → 长按确认写入。
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/settings_pack_backup.dart';
import 'package:rcodex_protocol/models/system_storage.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';

final class SettingsBackupCard extends StatefulWidget {
  const SettingsBackupCard({super.key, required this.data});

  final DesktopData? data;

  @override
  State<SettingsBackupCard> createState() => _SettingsBackupCardState();
}

final class _SettingsBackupCardState extends State<SettingsBackupCard> {
  String _mode = 'assets_only';
  final _passCtrl = TextEditingController();
  bool _showPass = false;
  bool _exporting = false;
  OfficePackExportResultModel? _lastExport;
  String? _error;

  @override
  void dispose() {
    _passCtrl.clear();
    _passCtrl.dispose();
    super.dispose();
  }

  Future<void> _exportPack() async {
    final data = widget.data;
    if (data == null || _exporting) return;
    final err = validateSettingsPackExportPassphrase(
      mode: _mode,
      passphrase: _passCtrl.text,
    );
    if (err != null) {
      setState(() => _error = err);
      return;
    }
    setState(() {
      _exporting = true;
      _error = null;
    });
    final passSnapshot = _mode == 'full' ? _passCtrl.text : null;
    try {
      final result = await data.api.exportSettingsPack(
        data.endpoint,
        mode: _mode,
        passphrase: passSnapshot,
      );
      _passCtrl.clear();
      if (!mounted) return;
      setState(() {
        _lastExport = result;
        _exporting = false;
      });
      desktopToast(
        context,
        '已生成配置包 ${result.fileName}（${formatDiskSpaceLabel(result.sizeBytes)}）',
        tone: DesktopTone.success,
      );
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _exporting = false;
        _error = '$e';
      });
    }
  }

  Future<void> _openImportDialog() async {
    final data = widget.data;
    if (data == null) return;
    await showDialog<void>(
      context: context,
      barrierDismissible: true,
      builder: (_) => Dialog(
        backgroundColor: Colors.transparent,
        insetPadding: const EdgeInsets.all(24),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 500, maxHeight: 580),
          child: _SettingsPackImportDialog(data: data),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (widget.data == null) return const SizedBox.shrink();
    final danger = tokens.semantic(DesktopTone.danger);
    final passErr = validateSettingsPackExportPassphrase(
      mode: _mode,
      passphrase: _passCtrl.text,
    );

    return DesktopSurface(
      elevation: DesktopElevation.l2,
      radius: DesktopRadius.xxl,
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Text('团队配置包备份', style: DesktopType.title),
              const Spacer(),
              DesktopButton(
                height: 28,
                kind: DesktopButtonKind.secondary,
                onPressed: _openImportDialog,
                child: const Text('导入配置包'),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: _buildModeCard(
                  tokens,
                  value: 'assets_only',
                  title: '分享给同事',
                  badge: '不含密钥',
                  tone: DesktopTone.success,
                  desc: '导出人设、群编排、模板与热词，不包含密码与 API Key。',
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: _buildModeCard(
                  tokens,
                  value: 'full',
                  title: '换机完整备份',
                  badge: '口令加密',
                  tone: DesktopTone.warning,
                  desc: '含全部资产与语音/凭据配置，导出时强制口令加密。',
                ),
              ),
            ],
          ),
          if (_mode == 'full') ...[
            const SizedBox(height: 10),
            TextField(
              controller: _passCtrl,
              obscureText: !_showPass,
              onChanged: (_) => setState(() => _error = null),
              decoration: InputDecoration(
                labelText: '加密口令（至少 $kSettingsPackMinPassphraseLength 位）',
                helperText: passErr ?? '请妥善保管口令，丢失无法解密恢复。',
                suffixIcon: IconButton(
                  onPressed: () => setState(() => _showPass = !_showPass),
                  icon: DesktopIcon(
                    _showPass ? DesktopGlyph.eyeOff : DesktopGlyph.key,
                    size: 14,
                  ),
                ),
              ),
            ),
          ],
          if (_error != null) ...[
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              decoration: BoxDecoration(
                color: danger.soft,
                borderRadius: BorderRadius.circular(DesktopRadius.md),
              ),
              child: Text(
                _error!,
                style: DesktopType.caption.copyWith(color: danger.foreground),
              ),
            ),
          ],
          const SizedBox(height: 12),
          Row(
            children: [
              DesktopButton(
                height: 30,
                kind: DesktopButtonKind.primary,
                onPressed: _exporting || passErr != null ? null : _exportPack,
                child: Text(_exporting ? '导出中…' : '生成并导出配置包'),
              ),
              if (_lastExport != null) ...[
                const SizedBox(width: 10),
                DesktopButton(
                  height: 30,
                  kind: DesktopButtonKind.secondary,
                  onPressed: () async {
                    await Clipboard.setData(
                      ClipboardData(text: _lastExport!.packData),
                    );
                    if (context.mounted) {
                      desktopToast(context, '已复制配置包内容到剪贴板', tone: DesktopTone.success);
                    }
                  },
                  child: const Text('复制包内容'),
                ),
              ],
            ],
          ),
          if (_lastExport != null) ...[
            const SizedBox(height: 8),
            Text(
              '${_lastExport!.fileName} · ${formatDiskSpaceLabel(_lastExport!.sizeBytes)} · SHA256 ${_lastExport!.sha256.length > 12 ? _lastExport!.sha256.substring(0, 12) : _lastExport!.sha256}…',
              style: DesktopType.micro.copyWith(
                fontFeatures: DesktopType.figures,
                color: tokens.textMuted,
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildModeCard(
    RcodexDesktopTokens tokens, {
    required String value,
    required String title,
    required String badge,
    required DesktopTone tone,
    required String desc,
  }) {
    final active = _mode == value;
    return InkWell(
      borderRadius: BorderRadius.circular(DesktopRadius.lg),
      onTap: () => setState(() {
        _mode = value;
        _error = null;
      }),
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: active ? tokens.surfaceWell : tokens.surfaceWell.withValues(alpha: 0.45),
          borderRadius: BorderRadius.circular(DesktopRadius.lg),
          border: Border.all(
            color: active ? tokens.primary.withValues(alpha: tokens.dark ? 0.55 : 0.40) : Colors.transparent,
            width: 1.5,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Text(
                  title,
                  style: DesktopType.ui.copyWith(fontWeight: FontWeight.w600),
                ),
                const Spacer(),
                DesktopBadge(badge, tone: tone),
              ],
            ),
            const SizedBox(height: 6),
            Text(
              desc,
              style: DesktopType.micro.copyWith(color: tokens.textMuted),
            ),
          ],
        ),
      ),
    );
  }
}

final class _SettingsPackImportDialog extends StatefulWidget {
  const _SettingsPackImportDialog({required this.data});

  final DesktopData data;

  @override
  State<_SettingsPackImportDialog> createState() =>
      _SettingsPackImportDialogState();
}

final class _SettingsPackImportDialogState
    extends State<_SettingsPackImportDialog> {
  final _packCtrl = TextEditingController();
  final _passCtrl = TextEditingController();
  OfficePackInspectResultModel? _inspected;
  bool _overwriteCredentials = false;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _passCtrl.clear();
    _passCtrl.dispose();
    _packCtrl.dispose();
    super.dispose();
  }

  Future<void> _inspect() async {
    if (_busy || _packCtrl.text.trim().isEmpty) return;
    setState(() {
      _busy = true;
      _error = null;
      _inspected = null;
    });
    try {
      final res = await widget.data.api.inspectSettingsPack(
        widget.data.endpoint,
        packData: _packCtrl.text.trim(),
        passphrase: _passCtrl.text.isEmpty ? null : _passCtrl.text,
      );
      _passCtrl.clear();
      if (!mounted) return;
      setState(() {
        _inspected = res;
        _busy = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = '$e';
      });
    }
  }

  Future<void> _apply() async {
    final insp = _inspected;
    if (_busy || insp == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.data.api.applySettingsPack(
        widget.data.endpoint,
        previewToken: insp.previewToken,
        overwriteCredentials: _overwriteCredentials,
      );
      if (!mounted) return;
      desktopToast(context, '配置包已成功导入并应用', tone: DesktopTone.success);
      Navigator.of(context).pop();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = '$e';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final insp = _inspected;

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
              const Expanded(child: Text('导入配置包', style: DesktopType.title)),
              DesktopButton.icon(
                tooltip: '关闭',
                onPressed: _busy ? null : () => Navigator.of(context).pop(),
                child: const DesktopIcon(DesktopGlyph.close, size: 16),
              ),
            ],
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _packCtrl,
            maxLines: 3,
            onChanged: (_) {
              if (_inspected != null || _error != null) {
                setState(() {
                  _inspected = null;
                  _error = null;
                });
              }
            },
            style: DesktopType.code.copyWith(fontSize: 11.5),
            decoration: const InputDecoration(
              labelText: '配置包内容（Base64）',
              hintText: '粘贴 .rcodex-pack 文件编码内容',
            ),
          ),
          const SizedBox(height: 8),
          TextField(
            controller: _passCtrl,
            obscureText: true,
            onChanged: (_) {
              if (_inspected != null || _error != null) {
                setState(() {
                  _inspected = null;
                  _error = null;
                });
              }
            },
            decoration: const InputDecoration(
              labelText: '解密口令（若为完整加密包必填）',
            ),
          ),
          if (_error != null) ...[
            const SizedBox(height: 8),
            Text(
              _error!,
              style: DesktopType.caption.copyWith(color: danger.foreground),
            ),
          ],
          const SizedBox(height: 10),
          if (insp != null) ...[
            DesktopSurface(
              elevation: DesktopElevation.well,
              radius: DesktopRadius.md,
              padding: const EdgeInsets.all(10),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '预览差异：新增模板 ${insp.diff.templatesAdded.length} · 更新模板 ${insp.diff.templatesUpdated.length} · 涉及助手 ${insp.diff.botsAffected.length}',
                    style: DesktopType.caption.copyWith(
                      fontFeatures: DesktopType.figures,
                    ),
                  ),
                  if (insp.credentialImpact.included) ...[
                    const SizedBox(height: 6),
                    Row(
                      children: [
                        Checkbox(
                          value: _overwriteCredentials,
                          onChanged: (v) =>
                              setState(() => _overwriteCredentials = v == true),
                        ),
                        const Expanded(
                          child: Text(
                            '确认覆盖本地已有密钥与语音凭据',
                            style: DesktopType.caption,
                          ),
                        ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 10),
          ],
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              DesktopButton(
                height: 30,
                kind: DesktopButtonKind.secondary,
                onPressed: _busy ? null : _inspect,
                child: Text(_busy ? '校验中…' : '解析并预览'),
              ),
              const SizedBox(width: 8),
              if (insp != null)
                DesktopHoldConfirmButton(
                  label: '长按确认写入',
                  height: 30,
                  enabled: !_busy,
                  onConfirmed: _apply,
                ),
            ],
          ),
        ],
      ),
    );
  }
}
