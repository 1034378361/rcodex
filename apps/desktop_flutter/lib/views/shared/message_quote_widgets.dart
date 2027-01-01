/// 三域共用可视化引用与重编辑状态条（对齐 Wave 2 UI 规范 1.3）。
/// - `MessageQuoteDraftBar`：输入框上方无框软底引用草稿条，160ms/120ms 缩放动效；
/// - `MessageReeditBar`：输入框上方重编辑状态条（失败切换 `danger.soft`）；
/// - `MessageQuoteBubbleBlock`：气泡内引用块，支持 `solid` / `userBubble` / `surface` 三变体与已删降级。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/message_quote_ref.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

/// 气泡内引用块表面变体（确保亮/暗主题双对比度达标）。
enum MessageQuoteBubbleVariant {
  /// 主色实底气泡（如用户主色气泡）。
  solid,

  /// 用户软底气泡（`tokens.secondary`）。
  userBubble,

  /// 助手或协作群 L2 气泡。
  surface,
}

/// 输入框上方可视化引用草稿条（无引用时零高度占位）。
final class MessageQuoteDraftBar extends StatelessWidget {
  const MessageQuoteDraftBar({
    super.key,
    required this.quote,
    required this.onCancel,
  });

  final MessageQuoteRef? quote;
  final VoidCallback onCancel;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final enterDuration = DesktopMotion.resolve(context, DesktopMotion.fast);
    final exitDuration = DesktopMotion.resolve(context, DesktopMotion.exit);

    return AnimatedSwitcher(
      duration: enterDuration,
      reverseDuration: exitDuration,
      switchInCurve: DesktopMotion.easeOut,
      switchOutCurve: DesktopMotion.easeExit,
      transitionBuilder: (child, animation) {
        if (enterDuration == Duration.zero) return child;
        final slide = Tween<Offset>(
          begin: const Offset(0, 0.08),
          end: Offset.zero,
        ).animate(animation);
        final scale = Tween<double>(
          begin: DesktopMotion.popoverScale,
          end: 1.0,
        ).animate(animation);
        return FadeTransition(
          opacity: animation,
          child: SlideTransition(
            position: slide,
            child: ScaleTransition(scale: scale, child: child),
          ),
        );
      },
      child: quote == null
          ? const SizedBox.shrink(key: ValueKey('quote-draft-empty'))
          : _QuoteDraftCard(
              key: ValueKey('quote-draft-${quote!.messageId}-${quote!.seq}'),
              quote: quote!,
              tokens: tokens,
              onCancel: onCancel,
            ),
    );
  }
}

final class _QuoteDraftCard extends StatelessWidget {
  const _QuoteDraftCard({
    super.key,
    required this.quote,
    required this.tokens,
    required this.onCancel,
  });

  final MessageQuoteRef quote;
  final RcodexDesktopTokens tokens;
  final VoidCallback onCancel;

  @override
  Widget build(BuildContext context) {
    final sender = quote.senderName?.trim().isNotEmpty == true
        ? quote.senderName!.trim()
        : (quote.senderRole == 'user' ? '你' : '助手');
    final excerpt = MessageQuoteRef.normalizeExcerpt(quote.excerpt);

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: tokens.surfaceWell.withValues(alpha: 0.60),
        borderRadius: BorderRadius.circular(DesktopRadius.lg),
      ),
      child: Row(
        children: [
          Container(
            width: 2.5,
            height: 28,
            decoration: BoxDecoration(
              color: tokens.primary.withValues(alpha: 0.68),
              borderRadius: BorderRadius.circular(DesktopRadius.pill),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Flexible(
                      child: Text(
                        '回复 $sender',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.caption.copyWith(
                          fontWeight: FontWeight.w600,
                          color: tokens.textPrimary,
                        ),
                      ),
                    ),
                    if (quote.seq != null && quote.seq! > 0) ...[
                      const SizedBox(width: 5),
                      Text(
                        '#${quote.seq}',
                        style: DesktopType.caption.copyWith(
                          color: tokens.textMuted,
                          fontFeatures: DesktopType.figures,
                        ),
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 1),
                Text(
                  excerpt,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.caption.copyWith(
                    fontSize: 12.5,
                    color: tokens.textMuted,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          Tooltip(
            message: '取消引用 (Esc)',
            child: DesktopButton.icon(
              tooltip: '取消引用 (Esc)',
              size: 24,
              onPressed: onCancel,
              child: DesktopIcon(
                DesktopGlyph.close,
                size: 13,
                color: tokens.textMuted,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// 输入框上方重编辑状态条（无活跃态且无错误时零占位）。
final class MessageReeditBar extends StatelessWidget {
  const MessageReeditBar({
    super.key,
    required this.active,
    this.errorMessage,
    this.busy = false,
    required this.onCancel,
  });

  final bool active;
  final String? errorMessage;
  final bool busy;
  final VoidCallback onCancel;

  @override
  Widget build(BuildContext context) {
    if (!active && (errorMessage == null || errorMessage!.isEmpty)) {
      return const SizedBox.shrink();
    }
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final hasError = errorMessage != null && errorMessage!.isNotEmpty;

    return Container(
      height: 32,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      decoration: BoxDecoration(
        color: hasError
            ? danger.soft
            : tokens.surfaceWell.withValues(alpha: 0.60),
        borderRadius: BorderRadius.circular(DesktopRadius.lg),
      ),
      child: Row(
        children: [
          DesktopIcon(
            hasError ? DesktopGlyph.alertTriangle : DesktopGlyph.pencilLine,
            size: 14,
            color: hasError ? danger.foreground : tokens.primary,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              hasError ? errorMessage! : (busy ? '正在中止当前运行…' : '正在重新编辑'),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: DesktopType.caption.copyWith(
                fontWeight: FontWeight.w500,
                color: hasError ? danger.foreground : tokens.textPrimary,
              ),
            ),
          ),
          const SizedBox(width: 6),
          DesktopButton(
            height: 24,
            kind: DesktopButtonKind.ghost,
            padding: const EdgeInsets.symmetric(horizontal: 6),
            onPressed: busy ? null : onCancel,
            child: Text(
              '× 取消',
              style: DesktopType.micro.copyWith(
                color: hasError ? danger.foreground : tokens.textMuted,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// 气泡内引用块（支持点击回跳定位原消息及已删除降级）。
final class MessageQuoteBubbleBlock extends StatefulWidget {
  const MessageQuoteBubbleBlock({
    super.key,
    required this.quote,
    this.variant = MessageQuoteBubbleVariant.surface,
    this.deleted = false,
    this.onTap,
  });

  final MessageQuoteRef quote;
  final MessageQuoteBubbleVariant variant;
  final bool deleted;
  final VoidCallback? onTap;

  @override
  State<MessageQuoteBubbleBlock> createState() =>
      _MessageQuoteBubbleBlockState();
}

final class _MessageQuoteBubbleBlockState
    extends State<MessageQuoteBubbleBlock> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final interactive = !widget.deleted && widget.onTap != null;

    final Color bg;
    final Color barColor;
    final Color textColor;
    final Color metaColor;
    switch (widget.variant) {
      case MessageQuoteBubbleVariant.solid:
        bg = tokens.onPrimary.withValues(
          alpha: _hovered && interactive ? 0.18 : 0.12,
        );
        barColor = tokens.onPrimary.withValues(alpha: 0.55);
        textColor = tokens.onPrimary.withValues(alpha: 0.90);
        metaColor = tokens.onPrimary.withValues(alpha: 0.72);
      case MessageQuoteBubbleVariant.userBubble:
        bg = tokens.textPrimary.withValues(
          alpha: _hovered && interactive ? 0.10 : 0.06,
        );
        barColor = tokens.primary.withValues(alpha: 0.55);
        textColor = tokens.textSecondary;
        metaColor = tokens.textMuted;
      case MessageQuoteBubbleVariant.surface:
        bg = tokens.surfaceWell.withValues(
          alpha: _hovered && interactive ? 0.85 : 0.65,
        );
        barColor = tokens.primary.withValues(alpha: 0.55);
        textColor = tokens.textSecondary;
        metaColor = tokens.textMuted;
    }

    final sender = widget.quote.senderName?.trim().isNotEmpty == true
        ? widget.quote.senderName!.trim()
        : (widget.quote.senderRole == 'user' ? '你' : '助手');
    final displayExcerpt = widget.deleted
        ? '原消息已删除'
        : MessageQuoteRef.normalizeExcerpt(widget.quote.excerpt);

    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: MouseRegion(
        cursor: interactive ? SystemMouseCursors.click : SystemMouseCursors.basic,
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: interactive ? widget.onTap : null,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.circular(DesktopRadius.md),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 2,
                  height: 24,
                  margin: const EdgeInsets.only(top: 1),
                  decoration: BoxDecoration(
                    color: barColor,
                    borderRadius: BorderRadius.circular(DesktopRadius.pill),
                  ),
                ),
                const SizedBox(width: 8),
                Flexible(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (!widget.deleted)
                        Text(
                          widget.quote.seq != null && widget.quote.seq! > 0
                              ? '$sender #${widget.quote.seq}'
                              : sender,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: DesktopType.micro.copyWith(
                            color: metaColor,
                            fontFeatures: DesktopType.figures,
                          ),
                        ),
                      Text(
                        displayExcerpt,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.caption.copyWith(
                          fontStyle: widget.deleted
                              ? FontStyle.italic
                              : FontStyle.normal,
                          color: widget.deleted ? metaColor : textColor,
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
    );
  }
}
