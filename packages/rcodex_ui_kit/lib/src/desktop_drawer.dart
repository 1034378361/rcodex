import 'package:flutter/material.dart';

import 'desktop_sheet_shell.dart';

import 'desktop_theme.dart';
import 'desktop_tokens.dart';

/// 桌面端统一的侧向表单容器（对齐 Console Trail UI L4 无框抽屉规范）。
///
/// 内容区独立滚动，操作区固定在底部，避免长表单把提交按钮推出窗口。
final class DesktopFormDrawer extends StatelessWidget {
  const DesktopFormDrawer({
    super.key,
    required this.title,
    required this.child,
    this.subtitle,
    this.onClose,
    this.actions = const [],
    this.width = 440,
    this.headerActions = const [],
    this.padding = const EdgeInsets.fromLTRB(20, 4, 20, 20),
  });

  final String title;
  final String? subtitle;
  final Widget child;
  final VoidCallback? onClose;
  final List<Widget> actions;
  final double width;
  final List<Widget> headerActions;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return DesktopSheetShell(
      width: width,
      onClose: onClose,
      header: Row(
        children: [
          Expanded(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.title.copyWith(fontSize: 15),
                ),
                if (subtitle?.trim().isNotEmpty ?? false)
                  Text(
                    subtitle!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: DesktopType.caption.copyWith(
                      color: tokens.textMuted,
                    ),
                  ),
              ],
            ),
          ),
          ...headerActions,
        ],
      ),
      body: SingleChildScrollView(padding: padding, child: child),
      footer: actions.isEmpty
          ? null
          : Row(
              mainAxisAlignment: MainAxisAlignment.end,
              spacing: 8,
              children: actions,
            ),
    );
  }
}

final class DesktopFormSection extends StatelessWidget {
  const DesktopFormSection({
    super.key,
    required this.title,
    required this.child,
    this.detail,
  });

  final String title;
  final String? detail;
  final Widget child;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 16),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(title, style: DesktopType.ui),
        if (detail?.trim().isNotEmpty ?? false) ...[
          const SizedBox(height: 4),
          Text(
            detail!,
            style: DesktopType.caption.copyWith(
              color: RcodexDesktopTokens.of(context).textMuted,
            ),
          ),
        ],
        const SizedBox(height: 10),
        child,
      ],
    ),
  );
}
