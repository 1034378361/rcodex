/// 智能体 / 协作群「另存为模板」弹窗（540px L4 · 隐私脱敏扫描 + 阻断风险二次确认）。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/template_library.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';

enum SaveTemplateTargetKind { roleFromBot, blueprintFromGroup }

Future<bool?> showSaveTemplateDialog(
  BuildContext context, {
  required DesktopData data,
  required SaveTemplateTargetKind kind,
  required String targetId,
  required String targetLabel,
}) {
  return showDialog<bool>(
    context: context,
    barrierDismissible: true,
    builder: (_) => Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.all(24),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 540, maxHeight: 560),
        child: _SaveTemplateBody(
          data: data,
          kind: kind,
          targetId: targetId,
          targetLabel: targetLabel,
        ),
      ),
    ),
  );
}

final class _SaveTemplateBody extends StatefulWidget {
  const _SaveTemplateBody({
    required this.data,
    required this.kind,
    required this.targetId,
    required this.targetLabel,
  });

  final DesktopData data;
  final SaveTemplateTargetKind kind;
  final String targetId;
  final String targetLabel;

  @override
  State<_SaveTemplateBody> createState() => _SaveTemplateBodyState();
}

final class _SaveTemplateBodyState extends State<_SaveTemplateBody> {
  bool _scanning = true;
  bool _saving = false;
  bool _autoRedact = false;
  bool _prevAutoRedact = false;
  bool _blocked = false;
  List<SanitizationFindingModel> _findings = const [];
  String? _error;

  @override
  void initState() {
    super.initState();
    unawaited(_scan(autoRedact: false));
  }

  Future<void> _scan({required bool autoRedact}) async {
    setState(() {
      _scanning = true;
      _error = null;
    });
    try {
      if (widget.kind == SaveTemplateTargetKind.roleFromBot) {
        final res = await widget.data.api.saveTemplateRoleFromBot(
          widget.data.endpoint,
          botId: widget.targetId,
          dryRun: true,
          autoRedact: autoRedact,
        );
        if (!mounted) return;
        setState(() {
          _prevAutoRedact = _autoRedact;
          _autoRedact = autoRedact;
          _findings = res.findings;
          _blocked = res.blocked;
          _scanning = false;
        });
      } else {
        final res = await widget.data.api.saveTemplateBlueprintFromGroup(
          widget.data.endpoint,
          groupId: widget.targetId,
          dryRun: true,
          autoRedact: autoRedact,
        );
        if (!mounted) return;
        setState(() {
          _prevAutoRedact = _autoRedact;
          _autoRedact = autoRedact;
          _findings = res.findings;
          _blocked = res.blocked;
          _scanning = false;
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _scanning = false;
        _error = '$e';
      });
    }
  }

  Future<void> _commitSave() async {
    if (_saving) return;
    if (_blocked && _findings.isNotEmpty) {
      final ok = await desktopConfirm(
        context,
        '仍存在隐私风险项',
        '预检发现 ${_findings.length} 项敏感提示，是否确认知晓风险并继续保存模板？',
        '确认继续保存',
      );
      if (!ok || !mounted) return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      if (widget.kind == SaveTemplateTargetKind.roleFromBot) {
        await widget.data.api.saveTemplateRoleFromBot(
          widget.data.endpoint,
          botId: widget.targetId,
          dryRun: false,
          autoRedact: _autoRedact,
          acknowledgeWarnings: true,
        );
      } else {
        await widget.data.api.saveTemplateBlueprintFromGroup(
          widget.data.endpoint,
          groupId: widget.targetId,
          dryRun: false,
          autoRedact: _autoRedact,
          acknowledgeWarnings: true,
        );
      }
      if (!mounted) return;
      desktopToast(context, '已另存为模板', tone: DesktopTone.success);
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = '$e';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    final danger = tokens.semantic(DesktopTone.danger);
    final isRole = widget.kind == SaveTemplateTargetKind.roleFromBot;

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
              Expanded(
                child: Text(
                  isRole
                      ? '另存为角色模板 · ${widget.targetLabel}'
                      : '另存为协作蓝图 · ${widget.targetLabel}',
                  style: DesktopType.title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              DesktopButton.icon(
                tooltip: '关闭',
                onPressed: _saving ? null : () => Navigator.of(context).pop(),
                child: const DesktopIcon(DesktopGlyph.close, size: 16),
              ),
            ],
          ),
          const SizedBox(height: 10),
          if (_scanning)
            const DesktopLoading(rows: 2)
          else if (_findings.isNotEmpty) ...[
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: warning.soft,
                borderRadius: BorderRadius.circular(DesktopRadius.lg),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          '隐私预检发现 ${_findings.length} 项敏感内容',
                          style: DesktopType.caption.copyWith(
                            fontWeight: FontWeight.w600,
                            color: warning.foreground,
                          ),
                        ),
                      ),
                      DesktopButton(
                        height: 24,
                        kind: DesktopButtonKind.secondary,
                        onPressed: _saving
                            ? null
                            : () => _scan(autoRedact: !_autoRedact),
                        child: Text(_autoRedact ? '撤销脱敏' : '一键脱敏'),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  for (final f in _findings.take(5))
                    Text(
                      '• ${f.field}：${f.suggestion}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: DesktopType.micro.copyWith(
                        color: warning.foreground,
                      ),
                    ),
                ],
              ),
            ),
          ] else
            Text(
              '隐私脱敏预检通过，未发现敏感密钥或私密路径。',
              style: DesktopType.caption.copyWith(color: tokens.textSecondary),
            ),
          if (_autoRedact != _prevAutoRedact && _findings.isEmpty) ...[
            const SizedBox(height: 6),
            Align(
              alignment: Alignment.centerLeft,
              child: DesktopButton(
                height: 24,
                kind: DesktopButtonKind.ghost,
                onPressed: () => _scan(autoRedact: _prevAutoRedact),
                child: const Text('撤销脱敏'),
              ),
            ),
          ],
          if (_error != null) ...[
            const SizedBox(height: 8),
            Text(
              _error!,
              style: DesktopType.caption.copyWith(color: danger.foreground),
            ),
          ],
          const SizedBox(height: 16),
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              DesktopButton(
                height: 30,
                kind: DesktopButtonKind.secondary,
                onPressed: _saving ? null : () => Navigator.of(context).pop(),
                child: const Text('取消'),
              ),
              const SizedBox(width: 8),
              DesktopButton(
                height: 30,
                kind: DesktopButtonKind.primary,
                onPressed: _scanning || _saving ? null : _commitSave,
                child: Text(_saving ? '保存中…' : '保存模板'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
