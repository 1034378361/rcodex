/// 批量换源弹窗辅助组件（下拉字段 + 影响面预览槽）。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'taskbot_model_group_controller.dart';

final class BatchSwitchLabeledDropdown extends StatelessWidget {
  const BatchSwitchLabeledDropdown({
    super.key,
    required this.label,
    required this.value,
    required this.items,
    required this.onChanged,
  });

  final String label;
  final String? value;
  final List<DropdownMenuItem<String>> items;
  final ValueChanged<String?>? onChanged;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: DesktopType.micro.copyWith(color: tokens.textMuted),
        ),
        const SizedBox(height: 4),
        DesktopSurface(
          elevation: DesktopElevation.input,
          radius: DesktopRadius.md,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          child: DropdownButtonHideUnderline(
            child: DropdownButton<String>(
              isExpanded: true,
              value: value,
              items: items,
              onChanged: onChanged,
              style: DesktopType.caption.copyWith(color: tokens.textPrimary),
              dropdownColor: tokens.surfaceL4,
            ),
          ),
        ),
      ],
    );
  }
}

final class BatchSwitchPreviewWell extends StatelessWidget {
  const BatchSwitchPreviewWell({super.key, required this.plan});

  final List<BatchSwitchPreviewRow> plan;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    return DesktopSurface(
      elevation: DesktopElevation.well,
      radius: DesktopRadius.lg,
      padding: const EdgeInsets.all(12),
      child: plan.isEmpty
          ? Text(
              '当前来源与目标条件下没有可迁移的模型组。',
              style: DesktopType.caption.copyWith(color: tokens.textMuted),
            )
          : Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  '影响面预览（${plan.length} 组）',
                  style: DesktopType.micro.copyWith(
                    color: tokens.textMuted,
                    fontFeatures: DesktopType.figures,
                  ),
                ),
                const SizedBox(height: 8),
                for (final row in plan)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 3),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            '${row.group.name} · ${row.sourceModel} → ${row.targetModel}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: DesktopType.caption.copyWith(
                              color: tokens.textPrimary,
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Text(
                          row.runningMemberCount > 0
                              ? '${row.memberCount} 人（${row.runningMemberCount} 运行中延迟生效）'
                              : '${row.memberCount} 人',
                          style: DesktopType.micro.copyWith(
                            fontFeatures: DesktopType.figures,
                            color: row.runningMemberCount > 0
                                ? warning.foreground
                                : tokens.textMuted,
                          ),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
    );
  }
}
