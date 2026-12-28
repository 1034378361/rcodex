part of 'unified_chat_composer_view.dart';

class _MorphingComposerActionButton extends StatefulWidget {
  const _MorphingComposerActionButton({
    this.buttonKey,
    required this.tooltip,
    required this.actionSize,
    required this.compact,
    required this.canSubmit,
    required this.busy,
    required this.showInterrupt,
    required this.backgroundColor,
    required this.disabledBackgroundColor,
    required this.foregroundColor,
    required this.disabledForegroundColor,
    required this.iconKeyPrefix,
    required this.errorCount,
    required this.onPressed,
    this.voicePhase,
    this.arcColor,
  });

  final Key? buttonKey;
  final String tooltip;
  final double actionSize;
  final bool compact;
  final bool canSubmit;
  final bool busy;
  final bool showInterrupt;
  final Color backgroundColor;
  final Color disabledBackgroundColor;
  final Color foregroundColor;
  final Color disabledForegroundColor;
  final String iconKeyPrefix;
  final int errorCount;
  final VoidCallback? onPressed;
  final ComposerVoicePhase? voicePhase;
  final Color? arcColor;

  @override
  State<_MorphingComposerActionButton> createState() =>
      _MorphingComposerActionButtonState();
}

class _MorphingComposerActionButtonState
    extends State<_MorphingComposerActionButton>
    with TickerProviderStateMixin {
  late final AnimationController _readyPopController = AnimationController(
    vsync: this,
    duration: AppMotion.bouncyDuration,
  );
  late final AnimationController _arcController = AnimationController(
    vsync: this,
    duration: AppMotion.sendingArcDuration,
  );
  late final AnimationController _errorShakeController = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 260),
  );
  late final AnimationController _errorRingController = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 450),
  );

  @override
  void initState() {
    super.initState();
  }

  @override
  void didUpdateWidget(covariant _MorphingComposerActionButton oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!oldWidget.canSubmit &&
        widget.canSubmit &&
        !widget.busy &&
        !AppMotion.isReduced(context)) {
      _readyPopController.forward(from: 0);
    }
    if (oldWidget.errorCount != widget.errorCount && widget.errorCount > 0) {
      AppHaptics.warning();
      if (!AppMotion.isReduced(context)) {
        _errorShakeController.forward(from: 0);
        _errorRingController.forward(from: 0);
      }
    }
    _syncArc();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncArc();
  }

  void _syncArc() {
    final voiceHolding =
        widget.voicePhase == ComposerVoicePhase.arming ||
        widget.voicePhase == ComposerVoicePhase.holding ||
        widget.voicePhase == ComposerVoicePhase.lockHover;
    final voiceTranscribing =
        widget.voicePhase == ComposerVoicePhase.transcribing ||
        widget.voicePhase == ComposerVoicePhase.polishing;
    final spin =
        (widget.busy ||
            widget.showInterrupt ||
            voiceTranscribing ||
            voiceHolding) &&
        AppMotion.shouldRunAmbientLoop(context);
    if (spin) {
      if (!_arcController.isAnimating) {
        _arcController.repeat();
      }
    } else {
      _arcController.stop();
    }
  }

  @override
  void dispose() {
    _readyPopController.dispose();
    _arcController.dispose();
    _errorShakeController.dispose();
    _errorRingController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final reduced = AppMotion.isReduced(context);
    final voicePhase = widget.voicePhase;
    final voiceTranscribing =
        voicePhase == ComposerVoicePhase.transcribing ||
        voicePhase == ComposerVoicePhase.polishing;
    final voiceHolding =
        voicePhase == ComposerVoicePhase.arming ||
        voicePhase == ComposerVoicePhase.holding ||
        voicePhase == ComposerVoicePhase.lockHover;
    final showArc = widget.busy || widget.showInterrupt || voiceTranscribing;
    final tokens = context.appThemeTokens;
    final motion = tokens.motion;

    final IconData iconData;
    final double iconSize;
    final String iconKeySuffix;
    if (widget.busy) {
      iconData = Icons.more_horiz;
      iconSize = widget.compact ? 22 : 24;
      iconKeySuffix = 'busy';
    } else if (widget.showInterrupt) {
      iconData = Icons.stop_rounded;
      iconSize = 18;
      iconKeySuffix = 'stop';
    } else if (voicePhase == ComposerVoicePhase.cancelPreview) {
      iconData = Icons.delete_outline_rounded;
      iconSize = 22;
      iconKeySuffix = 'voice-cancel';
    } else if (voicePhase == ComposerVoicePhase.locked) {
      iconData = Icons.check_rounded;
      iconSize = 22;
      iconKeySuffix = 'voice-done';
    } else if (voiceTranscribing) {
      iconData = Icons.close_rounded;
      iconSize = 18;
      iconKeySuffix = 'voice-abort';
    } else if (voicePhase != null) {
      iconData = Icons.mic_rounded;
      iconSize = widget.compact ? 21 : 22;
      iconKeySuffix = 'voice';
    } else {
      iconData = Icons.arrow_upward_rounded;
      iconSize = widget.compact ? 22 : 24;
      iconKeySuffix = 'send';
    }

    return Tooltip(
      message: widget.tooltip,
      child: RcodexPressable(
        enabled: widget.onPressed != null,
        pressedScale: 0.88,
        child: AnimatedBuilder(
          animation: Listenable.merge([
            _readyPopController,
            _errorShakeController,
            _errorRingController,
          ]),
          builder: (context, child) {
            final pop = _readyPopController.isAnimating
                ? 0.92 +
                      0.08 *
                          AppMotion.bouncyCurve.transform(
                            _readyPopController.value,
                          )
                : 1.0;
            final dx = _errorShakeController.isAnimating
                ? math.sin(_errorShakeController.value * math.pi * 4) *
                      4.0 *
                      (1.0 - _errorShakeController.value)
                : 0.0;
            return Transform.translate(
              offset: Offset(dx, 0),
              child: Transform.scale(scale: pop, child: child),
            );
          },
          child: SizedBox(
            width: widget.actionSize,
            height: widget.actionSize,
            child: Stack(
              alignment: Alignment.center,
              clipBehavior: Clip.none,
              children: [
                if (voiceHolding && AppMotion.shouldRunAmbientLoop(context))
                  Positioned.fill(
                    child: IgnorePointer(
                      child: OverflowBox(
                        maxWidth: widget.actionSize + 20,
                        maxHeight: widget.actionSize + 20,
                        child: AnimatedBuilder(
                          animation: _arcController,
                          builder: (context, _) {
                            final t = _arcController.value;
                            final diameter = widget.actionSize + t * 18.0;
                            final alpha = (1.0 - t) * 0.28;
                            return Container(
                              width: diameter,
                              height: diameter,
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                color: tokens.primary.withValues(alpha: alpha),
                              ),
                            );
                          },
                        ),
                      ),
                    ),
                  ),
                AnimatedBuilder(
                  animation: _errorRingController,
                  builder: (context, _) {
                    final ringAlpha = _errorRingController.isAnimating
                        ? (1.0 - _errorRingController.value)
                        : 0.0;
                    return SizedBox(
                      width: widget.actionSize,
                      height: widget.actionSize,
                      child: FilledButton(
                        key: widget.buttonKey,
                        onPressed: widget.onPressed,
                        style: FilledButton.styleFrom(
                          backgroundColor: widget.backgroundColor,
                          foregroundColor: widget.foregroundColor,
                          disabledBackgroundColor:
                              widget.disabledBackgroundColor,
                          disabledForegroundColor:
                              widget.disabledForegroundColor,
                          padding: EdgeInsets.zero,
                          // 输入栏圆钮与动态行高同步，独立于普通胶囊的高度上限。
                          minimumSize: Size.square(widget.actionSize),
                          maximumSize: Size.square(widget.actionSize),
                          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                          shape: ringAlpha > 0.02
                              ? CircleBorder(
                                  side: BorderSide(
                                    color: motion.ringDanger.withValues(
                                      alpha: ringAlpha,
                                    ),
                                    width: 1.5,
                                  ),
                                )
                              : const CircleBorder(),
                          elevation: 0,
                          shadowColor: Colors.transparent,
                        ),
                        child: AnimatedSwitcher(
                          duration: AppMotion.resolveCrossFade(
                            context,
                            normal: AppMotion.snappyDuration,
                          ),
                          switchInCurve: reduced
                              ? Curves.easeOut
                              : AppMotion.bouncyCurve,
                          switchOutCurve: AppMotion.exitCurve,
                          transitionBuilder: (child, animation) {
                            if (reduced) {
                              return FadeTransition(
                                opacity: animation,
                                child: child,
                              );
                            }
                            return SlideTransition(
                              position: Tween<Offset>(
                                begin: const Offset(0, 0.18),
                                end: Offset.zero,
                              ).animate(animation),
                              child: ScaleTransition(
                                scale: Tween<double>(
                                  begin: 0.65,
                                  end: 1.0,
                                ).animate(animation),
                                child: FadeTransition(
                                  opacity: animation,
                                  child: child,
                                ),
                              ),
                            );
                          },
                          child: Transform.rotate(
                            key: ValueKey(
                              '${widget.iconKeyPrefix}-$iconKeySuffix',
                            ),
                            angle:
                                (!widget.busy &&
                                    !widget.showInterrupt &&
                                    voicePhase == null &&
                                    widget.canSubmit &&
                                    !reduced)
                                ? -0.05
                                : 0.0,
                            child: Icon(iconData, size: iconSize),
                          ),
                        ),
                      ),
                    );
                  },
                ),
                if (showArc && AppMotion.shouldRunAmbientLoop(context))
                  Positioned.fill(
                    child: IgnorePointer(
                      child: RepaintBoundary(
                        child: AnimatedBuilder(
                          animation: _arcController,
                          builder: (context, _) => CustomPaint(
                            size: Size.square(widget.actionSize),
                            painter: _SendingArcPainter(
                              progress: _arcController.value,
                              color: widget.arcColor ?? motion.stopActionFg,
                            ),
                          ),
                        ),
                      ),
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

class _SendingArcPainter extends CustomPainter {
  const _SendingArcPainter({required this.progress, required this.color});

  final double progress;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final center = (Offset.zero & size).center;
    final radius = (size.shortestSide - 7.0) / 2;
    final rect = Rect.fromCircle(center: center, radius: radius);
    final startAngle = -math.pi / 2 + progress * math.pi * 2;
    final sweepAngle = math.pi * (115 / 180);
    final sweep = SweepGradient(
      startAngle: 0,
      endAngle: sweepAngle,
      colors: <Color>[
        color.withValues(alpha: 0.0),
        color.withValues(alpha: 0.80),
      ],
      transform: GradientRotation(startAngle),
    );
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.75
      ..strokeCap = StrokeCap.round
      ..shader = sweep.createShader(rect);
    canvas.drawArc(rect, startAngle, sweepAngle, false, paint);
  }

  @override
  bool shouldRepaint(covariant _SendingArcPainter oldDelegate) {
    return oldDelegate.progress != progress || oldDelegate.color != color;
  }
}
