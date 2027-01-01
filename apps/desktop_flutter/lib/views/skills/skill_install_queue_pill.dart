/// 技能安装队列右下角浮动胶囊与展开面板（对齐 Wave 3 UI 3.3）。
/// - 最大宽 `320px`，位于 `28px` 底部额度条正上方；
/// - 含失败项切 `danger.soft` 常驻警示；展开列表最大高 `224px` + `DesktopScrollEdgeFade`。
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'skill_install_queue_store.dart';

final class SkillInstallQueuePill extends StatefulWidget {
  const SkillInstallQueuePill({super.key, required this.store});

  final SkillInstallQueueStore store;

  @override
  State<SkillInstallQueuePill> createState() => _SkillInstallQueuePillState();
}

final class _SkillInstallQueuePillState extends State<SkillInstallQueuePill> {
  bool _expanded = false;

  @override
  void initState() {
    super.initState();
    widget.store.addListener(_onChanged);
    HardwareKeyboard.instance.addHandler(_onKey);
  }

  @override
  void didUpdateWidget(covariant SkillInstallQueuePill oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.store, widget.store)) {
      oldWidget.store.removeListener(_onChanged);
      widget.store.addListener(_onChanged);
    }
  }

  @override
  void dispose() {
    HardwareKeyboard.instance.removeHandler(_onKey);
    widget.store.removeListener(_onChanged);
    super.dispose();
  }

  bool _onKey(KeyEvent event) {
    if (!mounted || !_expanded || event is! KeyDownEvent) return false;
    if (event.logicalKey == LogicalKeyboardKey.escape) {
      setState(() => _expanded = false);
      return true;
    }
    return false;
  }

  void _onChanged() {
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final store = widget.store;
    if (!store.visible || store.tasks.isEmpty) return const SizedBox.shrink();
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final success = tokens.semantic(DesktopTone.success);
    final hasFailure = store.hasFailure;

    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 320),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          if (_expanded) ...[
            DesktopSurface(
              elevation: DesktopElevation.l4,
              radius: DesktopRadius.xl,
              padding: const EdgeInsets.all(10),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          '技能队列（${store.completedCount}/${store.totalCount}）',
                          style: DesktopType.caption.copyWith(
                            fontFeatures: DesktopType.figures,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      if (store.pendingCount == 0)
                        DesktopButton(
                          height: 22,
                          kind: DesktopButtonKind.ghost,
                          onPressed: store.clearFinished,
                          child: const Text('清空'),
                        ),
                      DesktopButton.icon(
                        tooltip: '收起',
                        onPressed: () => setState(() => _expanded = false),
                        child: const DesktopIcon(
                          DesktopGlyph.chevronDown,
                          size: 14,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxHeight: 224),
                    child: DesktopScrollEdgeFade(
                      child: ListView.separated(
                        shrinkWrap: true,
                        itemCount: store.tasks.length,
                        separatorBuilder: (_, _) => const SizedBox(height: 4),
                        itemBuilder: (context, idx) {
                          final task = store.tasks[idx];
                          final isFailed =
                              task.status == SkillInstallTaskStatus.failed;
                          final isDone =
                              task.status == SkillInstallTaskStatus.completed;
                          return DesktopSurface(
                            elevation: DesktopElevation.l2,
                            radius: DesktopRadius.md,
                            padding: const EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 6,
                            ),
                            child: Row(
                              children: [
                                if (task.status ==
                                    SkillInstallTaskStatus.installing)
                                  const DesktopSpinner(size: 12)
                                else
                                  DesktopIcon(
                                    isDone
                                        ? DesktopGlyph.checkCircle2
                                        : isFailed
                                        ? DesktopGlyph.alertCircle
                                        : DesktopGlyph.clock,
                                    size: 13,
                                    color: isDone
                                        ? success.base
                                        : isFailed
                                        ? danger.foreground
                                        : tokens.textMuted,
                                  ),
                                const SizedBox(width: 6),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        task.skillName,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: DesktopType.caption,
                                      ),
                                      if (isFailed && task.error != null)
                                        Text(
                                          task.error!,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: DesktopType.micro.copyWith(
                                            color: danger.foreground,
                                          ),
                                        ),
                                    ],
                                  ),
                                ),
                                if (isFailed)
                                  DesktopButton(
                                    height: 22,
                                    kind: DesktopButtonKind.secondary,
                                    onPressed: () => store.retry(task.id),
                                    child: const Text('重试'),
                                  )
                                else if (task.status ==
                                    SkillInstallTaskStatus.queued)
                                  DesktopButton.icon(
                                    tooltip: '取消排队',
                                    onPressed: () => store.cancel(task.id),
                                    child: const DesktopIcon(
                                      DesktopGlyph.close,
                                      size: 12,
                                    ),
                                  ),
                              ],
                            ),
                          );
                        },
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 8),
          ],
          InkWell(
            borderRadius: BorderRadius.circular(999),
            onTap: () => setState(() => _expanded = !_expanded),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: hasFailure ? danger.soft : tokens.surfaceL4,
                borderRadius: BorderRadius.circular(999),
                border: Border.all(
                  color: hasFailure ? danger.border : tokens.border,
                ),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (store.pendingCount > 0)
                    const DesktopSpinner(size: 12)
                  else
                    DesktopIcon(
                      hasFailure
                          ? DesktopGlyph.alertTriangle
                          : DesktopGlyph.checkCircle2,
                      size: 13,
                      color: hasFailure ? danger.foreground : success.base,
                    ),
                  const SizedBox(width: 6),
                  Text(
                    hasFailure
                        ? '技能队列 ${store.failedCount} 项失败'
                        : '技能队列 ${store.completedCount}/${store.totalCount}',
                    style: DesktopType.caption.copyWith(
                      fontFeatures: DesktopType.figures,
                      color: hasFailure
                          ? danger.foreground
                          : tokens.textPrimary,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
