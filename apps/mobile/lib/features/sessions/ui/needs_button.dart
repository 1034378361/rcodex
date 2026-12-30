import 'dart:async';
import 'package:flutter/material.dart';

import '../../../di/platform_binding.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_floating_style.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../theme/app_window_layout.dart';
import '../state/needs_input.dart';

class NeedsButton extends StatelessWidget {
  const NeedsButton({
    super.key,
    required this.state,
    required this.onOpen,
    this.floating = false,
    this.page,
    this.idle = const Duration(seconds: 5),
  });

  final NeedsInput state;
  final ValueChanged<NeedsInput> onOpen;
  final bool floating;
  final Object? page;
  final Duration idle;

  @override
  Widget build(BuildContext context) {
    if (floating) return _Notice(key: ObjectKey(state), button: this);
    return ListenableBuilder(
      listenable: state,
      builder: (context, _) => state.total <= 0
          ? const SizedBox.shrink()
          : Padding(
              padding: const EdgeInsetsDirectional.only(start: 4),
              child: face(context, state.total),
            ),
    );
  }

  Widget face(BuildContext context, int count) {
    final tokens = context.appThemeTokens;
    final surface = Color.alphaBlend(tokens.warningSoft, tokens.surface);
    final badge = Container(
      constraints: BoxConstraints(
        minWidth: floating ? 20 : 18,
        maxWidth: floating ? 44 : 32,
      ),
      height: floating ? 20 : 18,
      padding: EdgeInsets.symmetric(horizontal: floating ? 7 : 4.5),
      decoration: BoxDecoration(
        color: surface,
        borderRadius: BorderRadius.circular(20),
        boxShadow: floating
            ? null
            : [
                BoxShadow(
                  color: tokens.drawerGlass.withAlpha(255),
                  spreadRadius: 1.5,
                ),
              ],
      ),
      child: FittedBox(
        fit: BoxFit.scaleDown,
        child: Text(
          count > 99 ? '99+' : '$count',
          style: TextStyle(
            fontSize: 11.5,
            fontWeight: FontWeight.w700,
            color: tokens.warning,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ),
    );
    void open() {
      if (state.total > 0 && !state.closed) onOpen(state);
    }

    return Semantics(
      button: true,
      label: '${context.tr('待我处理')} $count',
      excludeSemantics: true,
      onTap: open,
      child: Material(
        type: MaterialType.transparency,
        child: InkWell(
          onTap: open,
          customBorder: const StadiumBorder(),
          child: floating
              ? Ink(
                  height: 44,
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  decoration: AppFloatingStyle.surface(tokens),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        Icons.inbox_rounded,
                        size: 19,
                        color: tokens.textPrimary,
                      ),
                      const SizedBox(width: 6),
                      badge,
                    ],
                  ),
                )
              : SizedBox.square(
                  dimension: 44,
                  child: Stack(
                    alignment: Alignment.center,
                    children: [
                      Icon(
                        Icons.inbox_outlined,
                        size: 22,
                        color: tokens.textPrimary,
                      ),
                      PositionedDirectional(top: 3, end: 1, child: badge),
                    ],
                  ),
                ),
        ),
      ),
    );
  }
}

class _Notice extends StatefulWidget {
  const _Notice({super.key, required this.button});
  final NeedsButton button;
  @override
  State<_Notice> createState() => _NoticeState();
}

class _NoticeState extends State<_Notice> with SingleTickerProviderStateMixin {
  NeedsInput get input => widget.button.state;
  late final _animation = AnimationController(vsync: this);
  Timer? _timer;
  bool _focused = false, _avoid = false, _reduced = false;
  double? _down;
  double _drag = 0;
  int _count = 0, _seen = -1;
  bool get _visible => input.floating && !_avoid && input.total > 0;

  @override
  void initState() {
    super.initState();
    input.addListener(_changed);
    _animation.addStatusListener((s) {
      if (s == AnimationStatus.completed) _arm();
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final keyboard = MediaQuery.viewInsetsOf(context).bottom;
    _avoid =
        keyboard > 0 &&
        (AppWindowLayout.of(context, AppWindowAspect.shortViewport).isShort ||
            MediaQuery.sizeOf(context).height - keyboard < 560);
    _reduced = AppMotion.isReduced(context);
    _animation.duration = _reduced
        ? Duration.zero
        : AppMotion.resolve(context, const Duration(milliseconds: 220));
    _animation.reverseDuration = _reduced
        ? Duration.zero
        : AppMotion.resolve(context, const Duration(milliseconds: 260));
    _sync();
  }

  @override
  void didUpdateWidget(_Notice old) {
    super.didUpdateWidget(old);
    if (old.button.page != widget.button.page) {
      PlatformBinding.addPostFrameCallback((_) {
        if (mounted) input.pageChanged();
      });
    }
  }

  void _changed() {
    if (mounted) setState(_sync);
  }

  void _sync() {
    if (input.total > 0) _count = input.total;
    if (_seen != input.notice) {
      _seen = input.notice;
      _timer?.cancel();
      _timer = null;
    }
    if (_visible) {
      if (!_animation.isCompleted && !_animation.isAnimating ||
          _animation.status == AnimationStatus.reverse) {
        _animation.forward();
      }
    } else {
      if (_avoid && input.floating) {
        PlatformBinding.addPostFrameCallback((_) {
          if (mounted && _avoid && input.floating) input.dock();
        });
      }
      _down = null;
      _focused = false;
      _drag = 0;
      if (input.total == 0) {
        _animation.reset();
      } else if (_animation.status == AnimationStatus.forward ||
          _animation.isCompleted) {
        _animation.reverse();
      }
    }
    _arm();
  }

  // 只在入场结束后计时。普通 rebuild 和同一批数据更新保留原截止时间。
  void _arm() {
    if (!_visible ||
        !_animation.isCompleted ||
        !input.foreground ||
        input.opened ||
        _focused ||
        _down != null) {
      _timer?.cancel();
      _timer = null;
      return;
    }
    _timer ??= Timer(widget.button.idle, input.dock);
  }

  void _release() {
    _down = null;
    if (_drag != 0) setState(() => _drag = 0);
    _arm();
  }

  @override
  void dispose() {
    _timer?.cancel();
    input.removeListener(_changed);
    _animation.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (input.total == 0) return const SizedBox.shrink();
    return IgnorePointer(
      ignoring: !_visible,
      child: AnimatedBuilder(
        animation: _animation,
        builder: (context, child) {
          if (_animation.isDismissed) return const SizedBox.shrink();
          final exiting = _animation.status == AnimationStatus.reverse;
          final t = (exiting ? AppMotion.stateCurve : AppMotion.enterCurve)
              .transform(_animation.value);
          return Opacity(
            opacity: t,
            child: Transform.translate(
              offset: Offset(
                0,
                _reduced ? 0 : (exiting ? -10 : -8) * (1 - t) + _drag,
              ),
              child: Transform.scale(
                scale: exiting && !_reduced ? .96 + .04 * t : 1,
                child: child,
              ),
            ),
          );
        },
        child: Semantics(
          onDidGainAccessibilityFocus: () {
            _focused = true;
            _arm();
          },
          onDidLoseAccessibilityFocus: () {
            _focused = false;
            _arm();
          },
          child: Listener(
            onPointerDown: (e) {
              _down = e.position.dy;
              _arm();
            },
            onPointerMove: (e) {
              if (_down == null) return;
              final dy = e.position.dy - _down!;
              if (dy < -18) {
                input.dock();
              } else if (!_reduced) {
                setState(() => _drag = dy.clamp(-18.0, 0.0) * .5);
              }
            },
            onPointerCancel: (_) => _release(),
            onPointerUp: (_) => _release(),
            child: widget.button.face(context, _count),
          ),
        ),
      ),
    );
  }
}
