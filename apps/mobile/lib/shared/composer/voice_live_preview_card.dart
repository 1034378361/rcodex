import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../theme/app_floating_style.dart';
import '../../theme/app_motion.dart';
import '../../theme/app_system_ui.dart';
import '../../theme/app_theme_tokens.dart';
import 'unified_composer_voice_controller.dart';
import 'unified_composer_voice_widgets.dart';

/// 保留胶囊的原槽位，锁扣和预览共同贴底，不参与输入栏高度测量。
class VoicePreviewOverlay extends StatelessWidget {
  const VoicePreviewOverlay({super.key, required this.controller});
  final UnifiedComposerVoiceController controller;

  @override
  Widget build(BuildContext context) {
    final phase = controller.phase;
    final holding =
        phase == ComposerVoicePhase.holding ||
        phase == ComposerVoicePhase.lockHover ||
        phase == ComposerVoicePhase.cancelPreview;
    final visible =
        controller.livePreviewText.isNotEmpty || controller.showListening;
    final lock = controller.showLockPill;
    if (!visible && !lock && !controller.previewCompleted) {
      return const SizedBox.shrink();
    }
    final reduced = AppMotion.isReduced(context);
    return Row(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        Expanded(
          child: IgnorePointer(
            ignoring: holding || !visible,
            child: AnimatedSwitcher(
              duration: AppMotion.resolve(
                context,
                const Duration(milliseconds: 180),
              ),
              reverseDuration: AppMotion.resolve(
                context,
                const Duration(milliseconds: 150),
              ),
              switchInCurve: AppMotion.enterCurve,
              transitionBuilder: (child, animation) => FadeTransition(
                opacity: animation,
                child: SlideTransition(
                  position: Tween<Offset>(
                    begin: reduced ? Offset.zero : const Offset(0, 0.06),
                    end: Offset.zero,
                  ).animate(animation),
                  child: child,
                ),
              ),
              child: visible
                  ? Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: VoiceLivePreviewCard(
                        text: controller.livePreviewText,
                        cancelling: phase == ComposerVoicePhase.cancelPreview,
                        finalizing: controller.isTranscribingUi,
                      ),
                    )
                  : null,
            ),
          ),
        ),
        if (lock) ...[
          const SizedBox(width: 10),
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: VoiceLockOverlayPill(
              lockedHover: phase == ComposerVoicePhase.lockHover,
            ),
          ),
        ],
      ],
    );
  }
}

class VoiceLivePreviewCard extends StatefulWidget {
  const VoiceLivePreviewCard({
    super.key,
    required this.text,
    this.cancelling = false,
    this.finalizing = false,
  });
  final String text;
  final bool cancelling;
  final bool finalizing;

  @override
  State<VoiceLivePreviewCard> createState() => _VoiceLivePreviewCardState();
}

class _VoiceLivePreviewCardState extends State<VoiceLivePreviewCard> {
  bool _overflow = false;
  final _scroll = ScrollController();

  @override
  void didUpdateWidget(VoiceLivePreviewCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.text != oldWidget.text &&
        _scroll.hasClients &&
        _scroll.offset > 0 &&
        !_scroll.position.isScrollingNotifier.value) {
      if (AppMotion.disabled(context)) {
        _scroll.jumpTo(0);
        return;
      }
      _scroll.animateTo(
        0,
        duration: const Duration(milliseconds: 150),
        curve: AppMotion.enterCurve,
      );
    }
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final height = AppViewportHeight.of(context) < 420 ? 42.0 : 62.0;
    final placeholder = widget.text.isEmpty;
    final dark = Theme.of(context).brightness == Brightness.dark;
    final body = SingleChildScrollView(
      controller: _scroll,
      reverse: true,
      primary: false,
      child: Text.rich(
        TextSpan(
          children: [
            TextSpan(text: placeholder ? context.tr('正在聆听…') : widget.text),
            if (!widget.cancelling && !widget.finalizing)
              const WidgetSpan(
                alignment: PlaceholderAlignment.middle,
                child: Padding(
                  padding: EdgeInsets.only(left: 5),
                  child: RepaintBoundary(child: _PulseDot()),
                ),
              ),
          ],
        ),
        style: TextStyle(
          fontSize: placeholder ? 13.5 : 14,
          height: 1.45,
          fontWeight: FontWeight.w400,
          color: placeholder
              ? tokens.textMuted
              : widget.finalizing
              ? tokens.textPrimary.withValues(alpha: 0.72)
              : tokens.textPrimary,
        ),
      ),
    );
    return Semantics(
      label: context.tr('实时识别中'),
      child: AnimatedOpacity(
        opacity: widget.cancelling ? 0.45 : 1,
        duration: AppMotion.resolve(context, AppMotion.fast),
        child: DecoratedBox(
          decoration: AppFloatingStyle.floatingStrip(
            tokens,
            radius: BorderRadius.circular(16),
            tintAccent: widget.cancelling ? tokens.danger : null,
            tintAlpha: widget.cancelling ? (dark ? 0.14 : 0.10) : null,
          ),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: ConstrainedBox(
              constraints: BoxConstraints(
                minWidth: double.infinity,
                maxHeight: height,
              ),
              child: NotificationListener<ScrollMetricsNotification>(
                onNotification: (event) {
                  final overflow = event.metrics.maxScrollExtent > 1;
                  if (mounted && overflow != _overflow) {
                    setState(() => _overflow = overflow);
                  }
                  return false;
                },
                child: !_overflow
                    ? body
                    : ShaderMask(
                        blendMode: BlendMode.dstIn,
                        shaderCallback: (bounds) => LinearGradient(
                          begin: Alignment.topCenter,
                          end: Alignment.bottomCenter,
                          colors: [
                            tokens.textPrimary.withValues(alpha: 0),
                            tokens.textPrimary.withValues(alpha: 1),
                          ],
                          stops: [0, 12 / height],
                        ).createShader(bounds),
                        child: body,
                      ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _PulseDot extends StatefulWidget {
  const _PulseDot();
  @override
  State<_PulseDot> createState() => _PulseDotState();
}

class _PulseDotState extends State<_PulseDot>
    with SingleTickerProviderStateMixin {
  late final _pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 550),
  );
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (AppMotion.shouldRunAmbientLoop(context)) {
      if (!_pulse.isAnimating) _pulse.repeat(reverse: true);
    } else {
      _pulse.stop();
    }
  }

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final color = context.appThemeTokens.primary;
    final dot = Container(
      width: 5.5,
      height: 5.5,
      decoration: BoxDecoration(
        color: _pulse.isAnimating ? color : color.withValues(alpha: 0.55),
        shape: BoxShape.circle,
      ),
    );
    if (!_pulse.isAnimating) return dot;
    final curve = _pulse.drive(CurveTween(curve: AppMotion.ambientCurve));
    return FadeTransition(
      opacity: curve.drive(Tween(begin: 0.35, end: 1.0)),
      child: ScaleTransition(
        scale: curve.drive(Tween(begin: 0.85, end: 1.05)),
        child: dot,
      ),
    );
  }
}
