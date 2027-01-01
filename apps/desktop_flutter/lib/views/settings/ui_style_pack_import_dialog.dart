/// UI 风格包导入校验弹窗（`500px` `L4` 弹窗，对齐 Wave 3 UI 1.2）。
/// - 实时展示 Schema / 体积 ≤16KB / 安全特征 / WCAG AA 对比度校验结果；
/// - 存在错误时红软底列出具体原因并禁用「确认导入」。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/ui_style_pack.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'ui_style_pack_validator.dart';

final class UiStylePackImportDialog extends StatefulWidget {
  const UiStylePackImportDialog({
    super.key,
    required this.onImport,
  });

  final Future<void> Function(UiStylePackModel pack) onImport;

  static Future<void> show(
    BuildContext context, {
    required Future<void> Function(UiStylePackModel pack) onImport,
  }) => showDialog<void>(
    context: context,
    builder: (_) => UiStylePackImportDialog(onImport: onImport),
  );

  @override
  State<UiStylePackImportDialog> createState() =>
      _UiStylePackImportDialogState();
}

final class _UiStylePackImportDialogState
    extends State<UiStylePackImportDialog> {
  final _ctrl = TextEditingController();
  UiStylePackValidationResult? _validation;
  bool _submitting = false;
  String? _submitError;

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  void _revalidate(String raw) {
    final trimmed = raw.trim();
    if (trimmed.isEmpty) {
      setState(() {
        _validation = null;
        _submitError = null;
      });
      return;
    }
    setState(() {
      _validation = validateUiStylePackJson(trimmed);
      _submitError = null;
    });
  }

  Future<void> _confirm() async {
    final pack = _validation?.pack;
    if (_submitting || pack == null || !(_validation?.isValid ?? false)) return;
    setState(() {
      _submitting = true;
      _submitError = null;
    });
    try {
      await widget.onImport(pack);
      if (mounted) Navigator.of(context).pop();
    } catch (error) {
      if (mounted) {
        setState(
          () => _submitError =
              '导入失败：${error.toString().replaceFirst(RegExp(r'^Exception:\s*'), '')}',
        );
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final success = tokens.semantic(DesktopTone.success);
    final v = _validation;

    return PopScope(
      canPop: !_submitting,
      child: Dialog(
        backgroundColor: Colors.transparent,
        insetPadding: const EdgeInsets.all(24),
        child: DesktopSurface(
          elevation: DesktopElevation.l4,
          radius: DesktopRadius.xxl,
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 500),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 16, 12, 12),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          '导入 UI 风格包',
                          style: DesktopType.title.copyWith(
                            color: tokens.textPrimary,
                          ),
                        ),
                      ),
                      DesktopButton.icon(
                        tooltip: '关闭',
                        onPressed: _submitting
                            ? null
                            : () => Navigator.of(context).pop(),
                        child: const DesktopIcon(DesktopGlyph.close, size: 15),
                      ),
                    ],
                  ),
                ),
                Divider(height: 1, color: tokens.borderSubtle),
                Padding(
                  padding: const EdgeInsets.all(20),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        '粘贴符合 schemaVersion: 1 的风格包 JSON（≤16 KB，自动执行安全注入与亮/暗 AA 4.5:1 对比度校验）。',
                        style: DesktopType.caption.copyWith(
                          color: tokens.textMuted,
                        ),
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        controller: _ctrl,
                        enabled: !_submitting,
                        minLines: 6,
                        maxLines: 10,
                        onChanged: _revalidate,
                        style: DesktopType.code.copyWith(
                          fontSize: 11.5,
                          color: tokens.textPrimary,
                        ),
                        decoration: const InputDecoration(
                          hintText: '{"schemaVersion": 1, "id": "my-theme", ...}',
                        ),
                      ),
                      if (v != null) ...[
                        const SizedBox(height: 12),
                        Container(
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: v.isValid ? success.soft : danger.soft,
                            borderRadius: BorderRadius.circular(
                              DesktopRadius.md,
                            ),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                v.isValid
                                    ? '校验通过 · ${(v.byteSize / 1024).toStringAsFixed(1)} KB · 浅色 ${v.lightContrast.toStringAsFixed(1)}:1 · 深色 ${v.darkContrast.toStringAsFixed(1)}:1'
                                    : '校验未通过（${v.errors.length} 项）',
                                style: DesktopType.micro.copyWith(
                                  color: v.isValid
                                      ? success.foreground
                                      : danger.foreground,
                                  fontFeatures: DesktopType.figures,
                                ),
                              ),
                              for (final err in v.errors) ...[
                                const SizedBox(height: 4),
                                Text(
                                  '· $err',
                                  style: DesktopType.caption.copyWith(
                                    color: danger.foreground,
                                  ),
                                ),
                              ],
                            ],
                          ),
                        ),
                      ],
                      if (_submitError != null) ...[
                        const SizedBox(height: 8),
                        Text(
                          _submitError!,
                          style: DesktopType.caption.copyWith(
                            color: danger.foreground,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                Divider(height: 1, color: tokens.borderSubtle),
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 12, 20, 16),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      DesktopButton(
                        height: 32,
                        kind: DesktopButtonKind.secondary,
                        onPressed: _submitting
                            ? null
                            : () => Navigator.of(context).pop(),
                        child: const Text('取消'),
                      ),
                      const SizedBox(width: 8),
                      DesktopButton(
                        height: 32,
                        kind: DesktopButtonKind.primary,
                        onPressed: _submitting || !(v?.isValid ?? false)
                            ? null
                            : () => unawaited(_confirm()),
                        child: Text(_submitting ? '正在导入…' : '确认导入'),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
