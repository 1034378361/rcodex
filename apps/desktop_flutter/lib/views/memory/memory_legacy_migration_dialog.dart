/// 历史记忆迁移预览与一键导入弹窗（1:1 对齐 Console legacy-migration）。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'memory_v2_models.dart';

Future<bool> showMemoryLegacyMigrationDialog(
  BuildContext context, {
  required MemoryV2Client client,
  LegacyMigrationPreviewModel? initialPreview,
}) async {
  final imported = await showDialog<bool>(
    context: context,
    builder: (_) => _MemoryLegacyMigrationDialog(
      client: client,
      initialPreview: initialPreview,
    ),
  );
  return imported == true;
}

final class _MemoryLegacyMigrationDialog extends StatefulWidget {
  const _MemoryLegacyMigrationDialog({
    required this.client,
    this.initialPreview,
  });

  final MemoryV2Client client;
  final LegacyMigrationPreviewModel? initialPreview;

  @override
  State<_MemoryLegacyMigrationDialog> createState() =>
      _MemoryLegacyMigrationDialogState();
}

class _MemoryLegacyMigrationDialogState
    extends State<_MemoryLegacyMigrationDialog> {
  LegacyMigrationPreviewModel? _preview;
  LegacyMigrationResultModel? _result;
  bool _loading = false;
  bool _running = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _preview = widget.initialPreview;
    if (_preview == null) {
      _loadPreview();
    }
  }

  Future<void> _loadPreview() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.client.previewLegacyMigration();
      if (!mounted) return;
      setState(() {
        _preview = res;
        _loading = false;
      });
    } catch (err) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = '$err';
      });
    }
  }

  Future<void> _runMigration() async {
    setState(() {
      _running = true;
      _error = null;
    });
    try {
      final res = await widget.client.runLegacyMigration();
      if (!mounted) return;
      setState(() {
        _result = res;
        _running = false;
      });
    } catch (err) {
      if (!mounted) return;
      setState(() {
        _running = false;
        _error = '$err';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final success = tokens.semantic(DesktopTone.success);
    final danger = tokens.semantic(DesktopTone.danger);
    final preview = _preview;
    final result = _result;

    return Dialog(
      backgroundColor: tokens.surfaceL4,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(DesktopRadius.xl),
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 480),
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      '导入历史记忆',
                      style: DesktopType.title.copyWith(
                        fontSize: 15,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  IconButton(
                    padding: EdgeInsets.zero,
                    constraints: const BoxConstraints(
                      minWidth: 28,
                      minHeight: 28,
                    ),
                    onPressed: _running
                        ? null
                        : () => Navigator.of(context).pop(result != null),
                    icon: DesktopIcon(
                      DesktopGlyph.close,
                      size: 14,
                      color: tokens.textMuted,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Text(
                '将旧版记忆条目与 Bot 经验文件安全导入共治索引，自动去重并脱敏敏感信息。',
                style: DesktopType.caption.copyWith(
                  color: tokens.textMuted,
                  height: 1.5,
                ),
              ),
              const SizedBox(height: 14),
              if (_loading)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 16),
                  child: Center(child: DesktopSpinner()),
                )
              else if (result != null)
                Container(
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: success.soft.withValues(alpha: 0.6),
                    borderRadius: BorderRadius.circular(DesktopRadius.lg),
                    border: Border.all(color: success.border),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '导入完成',
                        style: DesktopType.body.copyWith(
                          fontWeight: FontWeight.w600,
                          color: success.foreground,
                        ),
                      ),
                      const SizedBox(height: 6),
                      Text(
                        '已导入 ${result.importedCount} 条 · 跳过重复 ${result.skippedDuplicateCount} 条 · 自动脱敏 ${result.redactedSecretCount} 处'
                        '${result.failedCount > 0 ? ' · 失败 ${result.failedCount} 条' : ''}',
                        style: DesktopType.caption.copyWith(
                          color: success.foreground,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ],
                  ),
                )
              else if (preview != null)
                Container(
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: tokens.muted.withValues(alpha: 0.25),
                    borderRadius: BorderRadius.circular(DesktopRadius.lg),
                  ),
                  child: Column(
                    children: [
                      _MetricRow('旧版记录条目', '${preview.sqliteEntryCount} 条'),
                      const SizedBox(height: 6),
                      _MetricRow('Bot 经验文件', '${preview.botMemoryFilesCount} 个'),
                      const SizedBox(height: 6),
                      _MetricRow('已导入共治索引', '${preview.alreadyMigratedCount} 条'),
                      const SizedBox(height: 8),
                      Divider(height: 1, color: tokens.drawerHairline),
                      const SizedBox(height: 8),
                      _MetricRow(
                        '本次待导入',
                        '${preview.pendingCount} 条',
                        highlight: preview.pendingCount > 0,
                      ),
                    ],
                  ),
                ),
              if (_error != null) ...[
                const SizedBox(height: 10),
                Text(
                  _error!,
                  style: DesktopType.caption.copyWith(color: danger.foreground),
                ),
              ],
              const SizedBox(height: 18),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  if (result == null) ...[
                    DesktopButton(
                      kind: DesktopButtonKind.secondary,
                      height: 30,
                      onPressed: _running ? null : _loadPreview,
                      child: const Text('重新检查'),
                    ),
                    const SizedBox(width: 8),
                    DesktopButton(
                      kind: DesktopButtonKind.primary,
                      height: 30,
                      onPressed: (_running ||
                              _loading ||
                              (preview?.pendingCount ?? 0) <= 0)
                          ? null
                          : _runMigration,
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          if (_running) ...[
                            const DesktopSpinner(size: 13),
                            const SizedBox(width: 6),
                          ],
                          Text(_running ? '正在导入…' : '一键导入历史记忆'),
                        ],
                      ),
                    ),
                  ] else
                    DesktopButton(
                      kind: DesktopButtonKind.primary,
                      height: 30,
                      onPressed: () => Navigator.of(context).pop(true),
                      child: const Text('完成并刷新'),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

final class _MetricRow extends StatelessWidget {
  const _MetricRow(this.label, this.value, {this.highlight = false});

  final String label;
  final String value;
  final bool highlight;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Row(
      children: [
        Expanded(
          child: Text(
            label,
            style: DesktopType.caption.copyWith(
              color: highlight ? tokens.textPrimary : tokens.textMuted,
              fontWeight: highlight ? FontWeight.w600 : FontWeight.w400,
            ),
          ),
        ),
        Text(
          value,
          style: DesktopType.caption.copyWith(
            color: highlight ? tokens.primary : tokens.textPrimary,
            fontWeight: highlight ? FontWeight.w600 : FontWeight.w500,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
  }
}
