import 'dart:async';

import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../theme/app_theme_tokens.dart';

/// AI 创建生成耗时达到阈值（默认 8 秒）后展示的温和等待提示，缓解深度推理期间的等待焦虑。
class AiDraftWaitNotice extends StatefulWidget {
  const AiDraftWaitNotice({
    super.key,
    required this.active,
    this.threshold = const Duration(seconds: 8),
  });

  final bool active;
  final Duration threshold;

  @override
  State<AiDraftWaitNotice> createState() => _AiDraftWaitNoticeState();
}

class _AiDraftWaitNoticeState extends State<AiDraftWaitNotice> {
  Timer? _timer;
  int _elapsedSeconds = 0;

  @override
  void initState() {
    super.initState();
    if (widget.active) {
      _startTimer();
    }
  }

  @override
  void didUpdateWidget(covariant AiDraftWaitNotice oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.active && !oldWidget.active) {
      _startTimer();
    } else if (!widget.active && oldWidget.active) {
      _stopTimer();
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  void _startTimer() {
    _timer?.cancel();
    _elapsedSeconds = 0;
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      setState(() {
        _elapsedSeconds++;
      });
    });
  }

  void _stopTimer() {
    _timer?.cancel();
    _timer = null;
    if (_elapsedSeconds != 0) {
      setState(() {
        _elapsedSeconds = 0;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!widget.active || _elapsedSeconds < widget.threshold.inSeconds) {
      return const SizedBox.shrink();
    }
    final tokens = context.appThemeTokens;
    final textStyle = Theme.of(context).textTheme.bodySmall?.copyWith(
      fontSize: 12,
      height: 1.4,
      color: tokens.textSecondary,
    );
    return Semantics(
      liveRegion: true,
      child: Container(
        key: const ValueKey('ai-draft-wait-notice'),
        margin: const EdgeInsets.only(top: 10),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(
          color: tokens.surfaceSoft,
          borderRadius: BorderRadius.circular(10),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Icon(
                Icons.schedule_rounded,
                size: 14,
                color: tokens.textMuted,
              ),
            ),
            const SizedBox(width: 6),
            Expanded(
              child: Text.rich(
                TextSpan(
                  style: textStyle,
                  children: [
                    TextSpan(text: '${context.tr('已等待')} '),
                    TextSpan(
                      text: '${_elapsedSeconds}s',
                      style: textStyle?.copyWith(
                        color: tokens.textPrimary,
                        fontWeight: FontWeight.w600,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                    TextSpan(
                      text: ' · ${context.tr('深度思考可能需要 30~90 秒，可随时取消')}',
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
