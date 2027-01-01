part of 'taskbot_message_tile.dart';

class TaskBotReplyQuickActions extends StatelessWidget {
  const TaskBotReplyQuickActions({
    super.key,
    required this.messageId,
    required this.showCopy,
    required this.onCopy,
    required this.onForward,
    this.leftInset = 30,
  });

  final String messageId;
  final bool showCopy;
  final VoidCallback onCopy;
  final VoidCallback onForward;
  final double leftInset;

  static void copyText(
    BuildContext context,
    String text, {
    required VoidCallback tick,
  }) {
    Clipboard.setData(ClipboardData(text: text));
    tick();
    AppToast.showSuccess(context, context.tr('已复制'));
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final iconColor = tokens.textMuted;
    final tapTint = tokens.textPrimary.withValues(alpha: isDark ? 0.08 : 0.05);
    // 44dp 热区内 16dp 图标居中时左偏移为 14dp，补偿后使首个图标与正文左缘对齐
    final resolvedLeftInset = (leftInset - 14).clamp(0.0, double.infinity);

    Widget buildIconAction({
      required Key buttonKey,
      required IconData icon,
      required String label,
      required VoidCallback onTap,
    }) {
      return Semantics(
        button: true,
        label: label,
        child: Tooltip(
          message: label,
          excludeFromSemantics: true,
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              key: buttonKey,
              borderRadius: BorderRadius.circular(999),
              splashColor: tapTint,
              highlightColor: tapTint,
              onTap: onTap,
              child: SizedBox(
                width: 44,
                height: 44,
                child: Center(child: Icon(icon, size: 16, color: iconColor)),
              ),
            ),
          ),
        ),
      );
    }

    return Padding(
      padding: EdgeInsets.only(left: resolvedLeftInset, top: 2),
      child: Wrap(
        spacing: 0,
        runSpacing: 0,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          if (showCopy)
            buildIconAction(
              buttonKey: ValueKey('taskbot-msg-copy-$messageId'),
              icon: Icons.copy_rounded,
              label: context.tr('复制'),
              onTap: onCopy,
            ),
          buildIconAction(
            buttonKey: ValueKey('taskbot-msg-forward-$messageId'),
            icon: Icons.send_outlined,
            label: context.tr('转发到协作群'),
            onTap: onForward,
          ),
        ],
      ),
    );
  }
}
