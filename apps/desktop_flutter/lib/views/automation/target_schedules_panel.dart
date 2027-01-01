/// 可复用目标实体定时状态条与快捷面板（对齐 Wave 3 UI 3.5 / UX 3.5）。
/// - 32px 无框软底状态条，支持「立即巡检 / 管理调度」；
/// - 面板统一使用 `DesktopSegmentedControl`（单次 / 间隔 / Cron）。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

enum TargetScheduleTriggerMode {
  once('单次'),
  interval('间隔'),
  cron('Cron');

  const TargetScheduleTriggerMode(this.label);
  final String label;
}

final class TargetScheduleStatusStrip extends StatelessWidget {
  const TargetScheduleStatusStrip({
    super.key,
    required this.activeCount,
    this.autoPaused = false,
    this.summaryText = '',
    this.onRunNow,
    this.onManage,
  });

  final int activeCount;
  final bool autoPaused;
  final String summaryText;
  final VoidCallback? onRunNow;
  final VoidCallback? onManage;

  @override
  Widget build(BuildContext context) {
    if (activeCount <= 0 && !autoPaused) return const SizedBox.shrink();
    final tokens = RcodexDesktopTokens.of(context);
    final success = tokens.semantic(DesktopTone.success);
    final warning = tokens.semantic(DesktopTone.warning);
    final label = summaryText.isNotEmpty
        ? summaryText
        : (autoPaused ? '主动巡检已自动暂停' : '已配置 $activeCount 个定时任务');

    return Container(
      height: 32,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      decoration: BoxDecoration(
        color: tokens.surfaceWell.withValues(alpha: 0.60),
        borderRadius: BorderRadius.circular(DesktopRadius.md),
      ),
      child: Row(
        children: [
          Container(
            width: 6,
            height: 6,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: autoPaused ? warning.foreground : success.base,
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: DesktopType.caption.copyWith(
                fontFeatures: DesktopType.figures,
                color: autoPaused ? warning.foreground : tokens.textSecondary,
              ),
            ),
          ),
          if (onRunNow != null)
            DesktopButton(
              height: 22,
              kind: DesktopButtonKind.ghost,
              onPressed: onRunNow,
              child: const Text('立即巡检'),
            ),
          if (onManage != null) ...[
            const SizedBox(width: 4),
            DesktopButton(
              height: 22,
              kind: DesktopButtonKind.ghost,
              onPressed: onManage,
              child: const Text('管理调度'),
            ),
          ],
        ],
      ),
    );
  }
}

final class TargetSchedulesPanel extends StatefulWidget {
  const TargetSchedulesPanel({
    super.key,
    required this.targetLabel,
    required this.initialMode,
    this.onCreate,
  });

  final String targetLabel;
  final TargetScheduleTriggerMode initialMode;
  final void Function(TargetScheduleTriggerMode mode, String expression)?
  onCreate;

  @override
  State<TargetSchedulesPanel> createState() => _TargetSchedulesPanelState();
}

final class _TargetSchedulesPanelState extends State<TargetSchedulesPanel> {
  late TargetScheduleTriggerMode _mode = widget.initialMode;
  final _exprCtrl = TextEditingController();

  @override
  void dispose() {
    _exprCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final hint = switch (_mode) {
      TargetScheduleTriggerMode.once => '延迟分钟数（如 30）',
      TargetScheduleTriggerMode.interval => '间隔秒数（≥ 300）',
      TargetScheduleTriggerMode.cron => '5 位 Cron（如 0 9 * * *）',
    };
    return DesktopSurface(
      elevation: DesktopElevation.l2,
      radius: DesktopRadius.xl,
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  '${widget.targetLabel} · 定时调度',
                  style: DesktopType.ui.copyWith(fontWeight: FontWeight.w600),
                ),
              ),
              DesktopSegmentedControl<TargetScheduleTriggerMode>(
                value: _mode,
                onChanged: (next) => setState(() => _mode = next),
                options: [
                  for (final m in TargetScheduleTriggerMode.values)
                    (value: m, label: m.label, icon: null),
                ],
              ),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _exprCtrl,
                  style: DesktopType.code.copyWith(fontSize: 12),
                  decoration: InputDecoration(hintText: hint),
                ),
              ),
              const SizedBox(width: 8),
              DesktopButton(
                height: 30,
                kind: DesktopButtonKind.primary,
                onPressed: widget.onCreate == null
                    ? null
                    : () => widget.onCreate!(_mode, _exprCtrl.text.trim()),
                child: const Text('添加调度'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
