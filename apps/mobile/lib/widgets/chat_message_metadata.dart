part of 'chat_message_bubble.dart';

class _TurnSpeedMeta extends StatelessWidget {
  const _TurnSpeedMeta({required this.speed, required this.color});

  final SessionTurnSpeedModel speed;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final secs = (speed.generationMs / 1000)
        .clamp(0.1, 86400.0)
        .toStringAsFixed(1);
    final label =
        '${speed.tokensPerSecond.toStringAsFixed(1)} tok/s · ${secs}s · ${speed.outputTokens} tok';
    final tipParts = <String>[
      if (speed.totalMs != null && speed.totalMs! > 0)
        '${context.tr('总耗时')} ${(speed.totalMs! / 1000).toStringAsFixed(1)}s',
      if (speed.nonLlmMs != null && speed.nonLlmMs! > 0)
        '${context.tr('工具与等待')} ${(speed.nonLlmMs! / 1000).toStringAsFixed(1)}s',
      if (speed.ttftMs != null && speed.ttftMs! >= 0)
        'TTFT ${(speed.ttftMs! / 1000).toStringAsFixed(2)}s',
    ];
    final text = Text(
      label,
      key: const ValueKey('chat-message-turn-speed'),
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: TextStyle(
        color: color,
        fontSize: 11.5,
        fontWeight: FontWeight.w500,
        fontFeatures: const [FontFeature.tabularFigures()],
      ),
    );
    if (tipParts.isEmpty) {
      return text;
    }
    return Tooltip(
      message: tipParts.join(' · '),
      triggerMode: TooltipTriggerMode.tap,
      child: text,
    );
  }
}

class _MemoryCitationView extends StatelessWidget {
  const _MemoryCitationView({required this.citation});

  final MemoryCitationModel citation;

  @override
  Widget build(BuildContext context) {
    final title = BotMemoryText.memoryCitationSourceLabel(
      citation.sourceThreadCount,
    );
    return TextButton.icon(
      key: const ValueKey('memory-citation-expansion'),
      style: TextButton.styleFrom(minimumSize: const Size(44, 44)),
      onPressed: () => showAppModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        showDragHandle: true,
        maxHeightRatio: .85,
        builder: (_) => MessageActionSheet(
          metadata: title,
          actions: [
            for (final entry in citation.entries)
              Padding(
                padding: const EdgeInsets.all(12),
                child: SelectableText(entry.note),
              ),
          ],
        ),
      ),
      icon: const Icon(Icons.psychology_alt_outlined, size: 18),
      label: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis),
    );
  }
}
