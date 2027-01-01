import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/session_type.dart';
import 'app_segment_track.dart';

class SessionTypeSelector extends StatelessWidget {
  const SessionTypeSelector({
    super.key,
    required this.selected,
    required this.assistantSupported,
    required this.enabled,
    required this.onChanged,
    this.assistantUnavailableReason,
    this.compact = false,
  });

  final SessionType selected;
  final bool assistantSupported;
  final bool enabled;
  final ValueChanged<SessionType> onChanged;
  final String? assistantUnavailableReason;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final selector = AppSegmentTrack(
      key: const ValueKey('session-type-selector'),
      second: selected == SessionType.assistant,
      labels: (context.tr('研发会话'), context.tr('日常助手')),
      icons: (Icons.terminal_rounded, Icons.chat_bubble_outline_rounded),
      secondEnabled: assistantSupported,
      onChanged: enabled
          ? (v) =>
                onChanged(v ? SessionType.assistant : SessionType.development)
          : null,
    );
    final unavailableReason = assistantUnavailableReason?.trim();
    if (assistantSupported ||
        unavailableReason == null ||
        unavailableReason.isEmpty) {
      return selector;
    }
    return Tooltip(message: unavailableReason, child: selector);
  }
}
