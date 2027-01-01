import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/automation.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

/// 1:1 复刻 Console `执行记录详情` 右侧 672px 抽屉。
final class AutomationRunDetailDrawer extends StatelessWidget {
  const AutomationRunDetailDrawer({
    super.key,
    required this.loading,
    required this.run,
    required this.output,
    required this.error,
    required this.onClose,
  });

  final bool loading;
  final ScheduleRunItemModel? run;
  final String output;
  final String error;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final subtitle = run == null
        ? ''
        : '${formatScheduleDateTime(run!.displayTimestampIso)} · ${run!.statusLabelZh}';

    return DesktopSheetShell(
      width: 672,
      onClose: onClose,
      showHeaderDivider: true,
      header: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('执行记录详情', style: DesktopType.title.copyWith(fontSize: 16)),
          if (subtitle.isNotEmpty) ...[
            const SizedBox(height: 3),
            Text(
              subtitle,
              style: DesktopType.caption.copyWith(
                fontSize: 12,
                color: tokens.textMuted,
                fontFeatures: DesktopType.figures,
              ),
            ),
          ],
        ],
      ),
      body: loading
          ? const Center(child: DesktopSpinner(size: 20))
          : SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 16, 20, 24),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (error.trim().isNotEmpty) ...[
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: danger.soft,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: SelectableText(
                        error.trim(),
                        style: DesktopType.caption.copyWith(
                          fontSize: 12,
                          color: danger.foreground,
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                  ],
                  Container(
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: tokens.muted.withValues(alpha: 0.40),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: SelectableText(
                      output.trim().isNotEmpty ? output : '暂无输出内容',
                      style: DesktopType.code.copyWith(
                        fontSize: 12,
                        height: 1.6,
                        color: tokens.textPrimary,
                      ),
                    ),
                  ),
                ],
              ),
            ),
    );
  }
}
