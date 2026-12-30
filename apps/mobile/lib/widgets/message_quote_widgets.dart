import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/message_quote_ref.dart';

import '../l10n/app_text.dart';
import '../theme/app_theme_tokens.dart';
import '../utils/app_haptics.dart';

/// 向下传递引用触发与回跳回调的轻量 Scope（零 prop drilling，普通会话/智能体/协作群通用）。
class MessageQuoteScope extends InheritedWidget {
  const MessageQuoteScope({
    super.key,
    required this.onQuote,
    required this.onJumpToQuote,
    required super.child,
  });

  final ValueChanged<MessageQuoteRef> onQuote;
  final ValueChanged<MessageQuoteRef> onJumpToQuote;

  static MessageQuoteScope? of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<MessageQuoteScope>();

  @override
  bool updateShouldNotify(MessageQuoteScope oldWidget) =>
      onQuote != oldWidget.onQuote || onJumpToQuote != oldWidget.onJumpToQuote;
}

/// 按 `(targetKind, targetId)` 严格隔离的引用草稿存储（普通会话 / 智能体 / 协作群互不串扰）。
class MessageQuoteDraftStore extends ChangeNotifier {
  final Map<String, MessageQuoteRef> _drafts = <String, MessageQuoteRef>{};

  static String _key(String targetKind, String targetId) =>
      '${targetKind.trim()}:${targetId.trim()}';

  MessageQuoteRef? get(String targetKind, String targetId) =>
      _drafts[_key(targetKind, targetId)];

  void set(String targetKind, String targetId, MessageQuoteRef quote) {
    final k = _key(targetKind, targetId);
    _drafts[k] = quote;
    notifyListeners();
  }

  void clear(String targetKind, String targetId) {
    final k = _key(targetKind, targetId);
    if (_drafts.remove(k) != null) {
      notifyListeners();
    }
  }
}

/// 输入区顶部内嵌无框软底引用预览条（PATROL-60，与 PATROL-78 排队条分层共存）。
class MessageQuoteDraftBar extends StatelessWidget {
  const MessageQuoteDraftBar({
    super.key,
    required this.quote,
    required this.onCancel,
  });

  final MessageQuoteRef quote;
  final VoidCallback onCancel;

  String _senderDisplay(BuildContext context) {
    final explicit = quote.senderName?.trim();
    if (explicit != null && explicit.isNotEmpty) return explicit;
    return switch (quote.senderRole) {
      'user' => context.tr('我'),
      _ => context.tr('助手'),
    };
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final dark = Theme.of(context).brightness == Brightness.dark;
    final bgColor = dark
        ? Color.lerp(tokens.surface, tokens.pageBackground, 0.35)!
        : tokens.surfaceSoft;
    final sender = _senderDisplay(context);
    final header = AppText.isCurrentEnglish ? 'Replying to $sender' : '回复 $sender';

    return Padding(
      padding: const EdgeInsets.fromLTRB(14, 0, 14, 6),
      child: Material(
        key: const ValueKey('message-quote-draft-bar'),
        color: bgColor,
        borderRadius: BorderRadius.circular(12),
        clipBehavior: Clip.antiAlias,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(10, 6, 4, 6),
          child: Row(
            children: [
              Container(
                width: 2.5,
                height: 30,
                decoration: BoxDecoration(
                  color: tokens.primary,
                  borderRadius: BorderRadius.circular(999),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      header,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w600,
                        color: tokens.textPrimary,
                      ),
                    ),
                    const SizedBox(height: 1),
                    Text(
                      quote.excerpt,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 12.5,
                        color: tokens.textSecondary,
                      ),
                    ),
                  ],
                ),
              ),
              IconButton(
                key: const ValueKey('message-quote-draft-cancel'),
                tooltip: context.tr('取消引用'),
                constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
                iconSize: 18,
                color: tokens.textMuted,
                onPressed: () {
                  AppHaptics.tick();
                  onCancel();
                },
                icon: const Icon(Icons.close_rounded),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 消息气泡顶部轻量引用块（点击平滑滚动定位原消息；用户实底气泡采用同色系半透明软底）。
class MessageQuoteBubbleBlock extends StatelessWidget {
  const MessageQuoteBubbleBlock({
    super.key,
    required this.quote,
    required this.onSolidBubble,
    this.onBubbleColor,
    this.bubbleBackground,
    this.loading = false,
    this.deleted = false,
    this.onTap,
  });

  final MessageQuoteRef quote;
  final bool onSolidBubble;
  final Color? onBubbleColor;
  final Color? bubbleBackground;
  final bool loading;
  final bool deleted;
  final VoidCallback? onTap;

  String _senderDisplay(BuildContext context) {
    final explicit = quote.senderName?.trim();
    if (explicit != null && explicit.isNotEmpty) return explicit;
    return switch (quote.senderRole) {
      'user' => context.tr('我'),
      _ => context.tr('助手'),
    };
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final dark = Theme.of(context).brightness == Brightness.dark;
    final baseBubble = bubbleBackground ?? tokens.surface;

    final Color bgColor;
    final Color barColor;
    final Color nameColor;
    final Color bodyColor;

    // 仅当调用方显式指定主色实底前景色时沿用同色系透明叠层；
    // 未传入时（三端用户气泡均为软底 + textPrimary）回退到正文语义色，避免暗色黑字贴黑底。
    if (onSolidBubble && onBubbleColor != null) {
      final onBubble = onBubbleColor!;
      bgColor = onBubble.withValues(alpha: 0.12);
      barColor = onBubble.withValues(alpha: 0.55);
      nameColor = onBubble.withValues(alpha: 0.92);
      bodyColor = onBubble.withValues(alpha: 0.85);
    } else if (onSolidBubble) {
      bgColor = tokens.textPrimary.withValues(alpha: dark ? 0.08 : 0.06);
      barColor = tokens.primary.withValues(alpha: 0.55);
      nameColor = tokens.textPrimary;
      bodyColor = tokens.textSecondary;
    } else {
      bgColor = dark
          ? Color.lerp(baseBubble, tokens.primary, 0.07)!
          : tokens.surfaceSoft;
      barColor = tokens.primary.withValues(alpha: 0.55);
      nameColor = tokens.textPrimary;
      bodyColor = tokens.textSecondary;
    }

    final sender = _senderDisplay(context);
    final displayBody = deleted ? context.tr('原消息已删除') : quote.excerpt;

    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Material(
        key: ValueKey('message-quote-block-${quote.messageId}'),
        color: bgColor,
        borderRadius: BorderRadius.circular(10),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: loading ? null : onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              child: Row(
                children: [
                  Container(
                    width: 2,
                    height: 28,
                    decoration: BoxDecoration(
                      color: barColor,
                      borderRadius: BorderRadius.circular(999),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                quote.seq != null ? '$sender #${quote.seq}' : sender,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w600,
                                  color: nameColor,
                                  fontFeatures: const [
                                    FontFeature.tabularFigures(),
                                  ],
                                ),
                              ),
                            ),
                            if (loading)
                              Padding(
                                padding: const EdgeInsets.only(left: 6),
                                child: SizedBox.square(
                                  dimension: 11,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 1.5,
                                    color: nameColor,
                                  ),
                                ),
                              ),
                          ],
                        ),
                        const SizedBox(height: 1),
                        Text(
                          displayBody,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 12,
                            color: bodyColor,
                            fontStyle: deleted ? FontStyle.italic : null,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
