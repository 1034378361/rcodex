part of 'sheet.dart';

class _Turn extends StatefulWidget {
  const _Turn({super.key, required this.turn, required this.carry, this.retry});
  final Data turn;
  final ValueChanged<String> carry;
  final VoidCallback? retry;
  @override
  State<_Turn> createState() => _TurnState();
}

class _TurnState extends State<_Turn> {
  bool? expanded;
  bool wasThinking = false;
  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final m = widget.turn;
    final text = m['text'] as String? ?? '';
    final reasoning = m['reasoningText'] as String? ?? '';
    final running = m['status'] == 'starting' || m['status'] == 'running';
    final thinking = running && text.isEmpty;
    if (wasThinking && !thinking) expanded = null;
    wasThinking = thinking;
    final show = expanded ?? thinking;
    final stopped = m['status'] == 'aborted';
    final failed = m['status'] == 'error' || m['status'] == 'failed';
    final quote = m['quote'] as Data?;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Align(
          alignment: Alignment.centerRight,
          child: Container(
            margin: const EdgeInsets.symmetric(vertical: 12),
            constraints: BoxConstraints(
              maxWidth: MediaQuery.sizeOf(context).width * .82,
            ),
            padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 9),
            decoration: BoxDecoration(
              color: t.userBubble ?? t.primary,
              borderRadius: BorderRadius.circular(
                16,
              ).copyWith(bottomRight: const Radius.circular(5)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (quote != null)
                  Text(
                    '${quote['excerpt']}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: t.userBubble == null
                          ? t.onDarkAction
                          : t.textSecondary,
                    ),
                  ),
                Text(
                  '${m['prompt']}',
                  style: TextStyle(
                    color: t.userBubble == null
                        ? t.onDarkAction
                        : t.textPrimary,
                    fontSize: 14.5,
                    height: 1.45,
                  ),
                ),
              ],
            ),
          ),
        ),
        if (reasoning.isNotEmpty || thinking) ...[
          softBox(
            t.surface,
            ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 44),
              child: Row(
                spacing: 7,
                children: [
                  _Pulse(active: thinking),
                  Flexible(
                    child: Text(
                      context.tr(
                        thinking
                            ? '正在思考'
                            : stopped
                            ? '已停止思考'
                            : failed
                            ? '思考阶段连接中断'
                            : '已思考',
                      ),
                      style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w500,
                        color: t.textMuted,
                      ),
                    ),
                  ),
                  _Duration(m, thinking),
                  if (reasoning.isNotEmpty)
                    Icon(
                      show
                          ? Icons.keyboard_arrow_up_rounded
                          : Icons.keyboard_arrow_down_rounded,
                      size: 16,
                      color: t.textMuted,
                    ),
                ],
              ),
            ),
            radius: 10,
            padding: const EdgeInsets.symmetric(horizontal: 8),
            tap: reasoning.isEmpty
                ? null
                : () => setState(() => expanded = !show),
          ),
          if (show && reasoning.isNotEmpty)
            Container(
              constraints: const BoxConstraints(maxHeight: 132),
              decoration: BoxDecoration(
                border: Border(
                  left: BorderSide(
                    width: 2,
                    color: t.border.withValues(alpha: .7),
                  ),
                ),
              ),
              child: SingleChildScrollView(
                primary: false,
                padding: const EdgeInsets.fromLTRB(10, 4, 8, 6),
                child: Text(
                  reasoning,
                  style: TextStyle(
                    fontSize: 13,
                    height: 1.48,
                    color: t.textSecondary,
                  ),
                ),
              ),
            ),
        ],
        if (text.isNotEmpty)
          MarkdownMessageContent(
            text: text,
            foregroundColor: t.textPrimary,
            codeBackgroundColor: t.surfaceWell,
            quoteAccentColor: t.primary,
          ),
        for (final file in rows(m['draftFiles']))
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: softBox(
              t.surfaceSoft,
              Row(
                spacing: 8,
                children: [
                  Icon(Icons.description_outlined, size: 18, color: t.primary),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${file['name']}',
                          style: const TextStyle(
                            fontWeight: FontWeight.w600,
                            fontSize: 13,
                          ),
                        ),
                        Text(
                          "${file['path']}${file['sizeBytes'] == null ? '' : ' · ${file['sizeBytes']} B'}",
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 11.5,
                            color: t.textMuted,
                            fontFeatures: figures,
                          ),
                        ),
                      ],
                    ),
                  ),
                  SoftPill(
                    color: t.surface,
                    onPressed: () {
                      Navigator.pop(context);
                      widget.carry('${file['path']}');
                    },
                    child: Text(context.tr('带入路径')),
                  ),
                ],
              ),
              radius: 12,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            ),
          ),
        if (stopped || failed)
          SoftPill(
            onPressed: widget.retry,
            child: Text(context.tr(stopped ? '已停止 · 重试' : '生成中断 · 重试')),
          ),
        if (text.isNotEmpty && !running) ...[
          const SizedBox(height: 6),
          Row(
            children: [
              IconButton(
                tooltip: context.tr('复制'),
                onPressed: () => Clipboard.setData(ClipboardData(text: text)),
                icon: Icon(Icons.copy_outlined, size: 16, color: t.textMuted),
              ),
              Flexible(
                child: SoftPill(
                  onPressed: () {
                    Navigator.pop(context);
                    widget.carry(text);
                  },
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    spacing: 5,
                    children: [
                      Icon(
                        Icons.reply_rounded,
                        size: 14,
                        color: t.textSecondary,
                      ),
                      Flexible(child: Text(context.tr('带入主输入框'))),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ],
      ],
    );
  }
}

class _Duration extends StatelessWidget {
  const _Duration(this.turn, this.running);
  final Data turn;
  final bool running;
  @override
  Widget build(BuildContext context) {
    final at = DateTime.tryParse("${turn['startedAt'] ?? turn['createdAt']}");
    Widget value() {
      final ms =
          turn['reasoningDurationMs'] ??
          (running && at != null
              ? DateTime.now().difference(at).inMilliseconds
              : null);
      return ms is num && ms >= 0
          ? Text(
              '${(ms / 1000).toStringAsFixed(1)}s',
              style: TextStyle(
                fontFeatures: figures,
                color: context.appThemeTokens.textMuted,
                fontSize: 12,
              ),
            )
          : const SizedBox.shrink();
    }

    return running
        ? StreamBuilder<int>(
            stream: Stream.periodic(const Duration(seconds: 1), (i) => i),
            builder: (_, _) => value(),
          )
        : value();
  }
}

class _Pulse extends StatefulWidget {
  const _Pulse({required this.active});
  final bool active;
  @override
  State<_Pulse> createState() => _PulseState();
}

class _PulseState extends State<_Pulse> with SingleTickerProviderStateMixin {
  late final controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 850),
    lowerBound: .4,
    upperBound: 1,
  );
  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    if (!widget.active || MediaQuery.disableAnimationsOf(context)) {
      controller.stop();
      return dot(widget.active ? t.primary : t.textMuted);
    }
    if (!controller.isAnimating) {
      controller.repeat(reverse: true);
    }
    return FadeTransition(opacity: controller, child: dot(t.primary));
  }
}
