import 'package:flutter/material.dart';

/// 固定完整点击范围，保留 IconButton 原生按钮语义和长按提示。
class AppIconAction extends StatelessWidget {
  const AppIconAction({
    super.key,
    required this.tooltip,
    required this.icon,
    required this.onPressed,
    this.active = false,
  });
  final String tooltip;
  final IconData icon;
  final VoidCallback? onPressed;
  final bool active;

  @override
  Widget build(BuildContext context) => SizedBox.square(
    dimension: 44,
    child: IconButton(
      tooltip: tooltip,
      onPressed: onPressed,
      padding: EdgeInsets.zero,
      icon: Badge(
        isLabelVisible: active,
        backgroundColor: Theme.of(context).colorScheme.primary,
        child: Icon(icon, size: 20),
      ),
    ),
  );
}
