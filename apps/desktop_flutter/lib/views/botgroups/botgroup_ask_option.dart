part of 'botgroup_ask_user_card.dart';

class _AskDots extends CustomPainter {
  const _AskDots(this.color);
  final Color color;
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint();
    for (var x = 4.0; x < size.width; x += 5) {
      for (var y = 3.0; y < size.height; y += 5) {
        paint.color = color.withValues(
          alpha: .32 * (x / size.width) * (1 - y / size.height),
        );
        canvas.drawCircle(Offset(x, y), .65, paint);
      }
    }
  }

  @override
  bool shouldRepaint(_AskDots old) => old.color != color;
}

final class _AskOptionRow extends StatefulWidget {
  const _AskOptionRow({
    required this.option,
    required this.label,
    required this.interactive,
    required this.archived,
    required this.isSelected,
    required this.recommended,
    required this.sending,
    required this.sendingThis,
    required this.supplemented,
    required this.onTap,
    required this.onEdit,
  });

  final ParsedAskUserOption option;
  final String label;
  final bool interactive;
  final bool archived;
  final bool isSelected;
  final bool recommended;
  final bool sending;
  final bool sendingThis;
  final bool supplemented;
  final VoidCallback? onTap;
  final VoidCallback? onEdit;

  @override
  State<_AskOptionRow> createState() => _AskOptionRowState();
}

final class _AskOptionRowState extends State<_AskOptionRow> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final bgColor = widget.isSelected
        ? tokens.surfaceL2
        : _hovered && widget.interactive
        ? Color.alphaBlend(tokens.hover, tokens.surfaceL2)
        : tokens.textPrimary.withValues(alpha: 0.05);
    final inner = Container(
      constraints: const BoxConstraints(minHeight: 40),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: bgColor,
        borderRadius: BorderRadius.circular(DesktopRadius.lg),
        boxShadow: widget.isSelected
            ? [
                BoxShadow(
                  color: tokens.brandDot.withValues(alpha: 0.45),
                  spreadRadius: 1,
                ),
              ]
            : null,
      ),
      child: Row(
        children: [
          Container(
            width: 20,
            height: 20,
            decoration: BoxDecoration(
              color: widget.isSelected ? tokens.primary : tokens.surfaceL2,
              borderRadius: BorderRadius.circular(6),
            ),
            alignment: Alignment.center,
            child: widget.sendingThis
                ? const DesktopSpinner(size: 11)
                : Text(
                    widget.option.key,
                    style: DesktopType.code.copyWith(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                      fontFeatures: DesktopType.figures,
                      color: widget.isSelected
                          ? tokens.onPrimary
                          : tokens.textPrimary,
                    ),
                  ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              widget.label,
              style: DesktopType.body.copyWith(
                fontSize: 13,
                color: tokens.textPrimary,
              ),
            ),
          ),
          if (widget.recommended) ...[
            const SizedBox(width: 6),
            const DesktopBadge('推荐'),
          ],
          if (widget.isSelected) ...[
            const SizedBox(width: 6),
            DesktopBadge(
              widget.supplemented ? '已选（含补充）' : '已选',
              tone: DesktopTone.success,
            ),
          ] else if (widget.interactive) ...[
            if (_hovered) ...[
              const SizedBox(width: 8),
              Text(
                '发送 ↗',
                style: DesktopType.caption.copyWith(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w500,
                  color: tokens.brandDot,
                ),
              ),
            ],
            const SizedBox(width: 4),
            IconButton(
              tooltip: '编辑',
              onPressed: widget.onEdit,
              style: IconButton.styleFrom(
                minimumSize: Size.zero,
                fixedSize: const Size.square(28),
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(6),
                ),
              ),
              padding: EdgeInsets.zero,
              icon: const DesktopIcon(DesktopGlyph.pencil, size: 14),
            ),
          ],
        ],
      ),
    );

    return Opacity(
      opacity: (widget.archived && !widget.isSelected) ? 0.65 : 1.0,
      child: MouseRegion(
        cursor: widget.interactive
            ? SystemMouseCursors.click
            : SystemMouseCursors.basic,
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: InkWell(
          borderRadius: BorderRadius.circular(DesktopRadius.lg),
          onTap: widget.onTap,
          child: inner,
        ),
      ),
    );
  }
}
