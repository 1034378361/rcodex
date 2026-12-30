part of 'botgroup_message_card.dart';

/// 操作热区独立于正文选区，避免抢占长按划词和投递详情点击。
class _MessageFooter extends StatelessWidget {
  const _MessageFooter({
    required this.message,
    required this.members,
    required this.onOpen,
    required this.onQuote,
    required this.metadata,
    required this.rightInset,
  });

  final BotGroupMessageModel message;
  final List<BotGroupMemberModel> members;
  final VoidCallback? onOpen;
  final String metadata;
  final double rightInset;
  final ValueChanged<MessageQuoteRef>? onQuote;

  void _quote() {
    final excerpt = MessageQuoteRef.normalizeExcerpt(
      message.content,
      hasImageAttachment: message.attachments.any((a) => a.isImage),
      firstAttachmentName: message.attachments
          .where((a) => !a.isImage)
          .firstOrNull
          ?.originalName,
    );
    if (excerpt.isEmpty) return;
    onQuote!(
      MessageQuoteRef(
        messageId: message.id.isNotEmpty ? message.id : 'seq-${message.seq}',
        seq: message.seq > 0 ? message.seq : null,
        senderRole: message.senderType == 'user' ? 'user' : 'bot',
        senderName: message.senderName,
        excerpt: excerpt,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final user = message.senderType == 'user';
    final delivery =
        user &&
        (message.steeredBotIds.isNotEmpty ||
            message.steerFallbackBotIds.isNotEmpty ||
            message.busyDeferredBotIds.isNotEmpty);
    final hasText = message.content.trim().isNotEmpty;
    final canQuote =
        onQuote != null && (hasText || message.attachments.isNotEmpty);
    final count =
        (hasText ? 1 : 0) + (canQuote ? 1 : 0) + (onOpen != null ? 1 : 0);
    // 44dp 热区内对称收拢图标，每跨一槽回移 14dp，图标中心距保持 30dp。
    final inset = count == 0 ? 0.0 : 15.5 + (count - 1) * 7.0;
    final actions = [
      if (hasText)
        _CopyAction(key: ValueKey(message.id), message: message, offset: inset),
      if (canQuote)
        _action(
          context,
          message,
          'quote',
          context.tr('引用'),
          Icons.format_quote_rounded,
          _quote,
          offset: inset - (hasText ? 14 : 0),
        ),
      if (onOpen != null)
        _action(
          context,
          message,
          'actions',
          context.tr('更多操作'),
          Icons.more_horiz_rounded,
          onOpen!,
          offset: 31 - inset,
        ),
    ];
    if (actions.isEmpty && !delivery && metadata.isEmpty) {
      return const SizedBox.shrink();
    }
    final row = Row(
      mainAxisAlignment: user ? MainAxisAlignment.end : MainAxisAlignment.start,
      children: [
        if (!user) ...actions,
        if (metadata.isNotEmpty) Flexible(child: _clock(context, metadata)),
        // 长昵称或多项投递只横向滚动状态区，操作按钮始终留在右侧。
        if (delivery)
          Flexible(
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              reverse: true,
              child: BotGroupMessageDeliveryBadges(
                compact: true,
                message: message,
                members: members,
              ),
            ),
          ),
        if (user) ...actions,
      ],
    );
    // 热区借用头像列下方的空白，首末图标仍与正文边缘对齐。
    if (!user) {
      return Padding(
        padding: EdgeInsets.only(top: 2, left: 44.5 - inset, right: rightInset),
        child: row,
      );
    }
    return LayoutBuilder(
      builder: (_, bounds) {
        final available = bounds.maxWidth - 41;
        return Padding(
          padding: EdgeInsets.only(
            top: 2,
            left: available - _userBodyWidth(available),
            right: 41 - inset,
          ),
          child: row,
        );
      },
    );
  }
}

Widget _action(
  BuildContext context,
  BotGroupMessageModel message,
  String id,
  String label,
  IconData icon,
  VoidCallback tap, {
  required double offset,
  bool active = false,
}) {
  final tokens = context.appThemeTokens;
  return SizedBox(
    width: 44,
    height: 22,
    child: Stack(
      clipBehavior: Clip.none,
      children: [
        Positioned(
          left: 0,
          top: 0,
          width: 44,
          height: 44,
          child: MessageHitTarget(
            visible: const Rect.fromLTWH(0, 0, 44, 22),
            child: Semantics(
              button: true,
              label: label,
              child: GestureDetector(
                key: ValueKey('botgroup-msg-$id-${message.seq}'),
                behavior: HitTestBehavior.opaque,
                onTap: tap,
                child: Padding(
                  padding: EdgeInsets.only(left: offset, bottom: 22),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: Icon(
                      icon,
                      size: 13,
                      color: active
                          ? tokens.primary
                          : (hasActiveAppWallpaper(Theme.of(context).brightness)
                                ? tokens.textSecondary
                                : tokens.textMuted),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ],
    ),
  );
}

class _CopyAction extends StatefulWidget {
  const _CopyAction({super.key, required this.message, required this.offset});
  final double offset;
  final BotGroupMessageModel message;

  @override
  State<_CopyAction> createState() => _CopyActionState();
}

class _CopyActionState extends State<_CopyAction> {
  Timer? _reset;

  Future<void> _copy() async {
    final content = widget.message.content;
    try {
      await Clipboard.setData(ClipboardData(text: content));
    } on Exception {
      if (mounted) AppToast.showError(context, context.tr('复制失败，请重试'));
      return;
    }
    if (!mounted || widget.message.content != content) return;
    AppHaptics.tick();
    AppToast.showSuccess(context, context.tr('已复制'));
    _reset?.cancel();
    setState(() {
      _reset = Timer(const Duration(milliseconds: 1300), () {
        setState(() => _reset = null);
      });
    });
  }

  @override
  void dispose() {
    _reset?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => _action(
    context,
    widget.message,
    'copy',
    context.tr('复制全文'),
    _reset == null ? Icons.copy_rounded : Icons.check_rounded,
    _copy,
    offset: widget.offset,
    active: _reset != null,
  );
}
