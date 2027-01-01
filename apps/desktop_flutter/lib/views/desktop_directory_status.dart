import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

/// 只在首次请求成功并确认列表为空后展示新建引导。
final class DesktopDirectoryStatus extends StatelessWidget {
  const DesktopDirectoryStatus({
    super.key,
    required this.loading,
    required this.failed,
    required this.empty,
    required this.action,
    required this.onAction,
    required this.onRetry,
  });
  final bool loading, failed;
  final String empty, action;
  final VoidCallback onAction, onRetry;
  @override
  Widget build(BuildContext context) {
    if (loading) return const Center(child: DesktopSpinner(size: 24));
    final content = Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(failed ? '列表加载失败，请检查连接后重试' : empty, textAlign: TextAlign.center),
        const SizedBox(height: 12),
        DesktopButton(
          kind: DesktopButtonKind.primary,
          onPressed: failed ? onRetry : onAction,
          child: Text(failed ? '重新加载' : action),
        ),
      ],
    );
    return failed
        ? Center(child: content)
        : DesktopTrailEmptyStage(child: content);
  }
}

/// 收起时保留鼠标入口，避免只能靠快捷键恢复目录。
final class DesktopCollapsedRail extends StatelessWidget {
  const DesktopCollapsedRail(this.onToggle, {super.key});
  final VoidCallback onToggle;
  @override
  Widget build(BuildContext context) => DesktopTrailDirectory(
    width: 64,
    header: Center(
      child: DesktopTrailDirectoryToggle(collapsed: true, onToggle: onToggle),
    ),
    child: const SizedBox.shrink(),
  );
}
