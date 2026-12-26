import 'dart:math' as math;
import 'package:flutter/material.dart';

import '../features/sessions/state/session_split_preference.dart';
import '../theme/app_motion.dart';
import '../theme/app_window_layout.dart';
import '../utils/app_haptics.dart';
import 'session_split_divider.dart';

class SessionSplitPane extends StatefulWidget {
  const SessionSplitPane({
    super.key,
    required this.window,
    required this.visible,
    required this.collapse,
    required this.sidebar,
    required this.child,
  });
  final AppWindowLayout window;
  final bool visible;
  final VoidCallback collapse;
  final Widget sidebar;
  final Widget child;

  @override
  State<SessionSplitPane> createState() => _SessionSplitPaneState();
}

class _SessionSplitPaneState extends State<SessionSplitPane>
    with SingleTickerProviderStateMixin {
  final preference = SessionSplitPreference();
  late final position = AnimationController.unbounded(
    vsync: this,
    value: target,
  );
  static const double minPaneWidth = 240;
  static const double maxPaneWidth = 440;
  static const double defaultPaneWidth = 300;
  static const double minMainPaneWidth = 360;

  double? raw;
  bool get armed => raw != null && raw! < 160;
  double get maximum => math.max(
    minPaneWidth,
    math.min(maxPaneWidth, widget.window.size.width - minMainPaneWidth),
  );
  double get target => widget.visible
      ? (preference.width ?? defaultPaneWidth).clamp(minPaneWidth, maximum)
      : 0;

  @override
  void initState() {
    super.initState();
    preference.load().then((_) {
      if (mounted && raw == null && !position.isAnimating) {
        position.value = target;
      }
    });
  }

  @override
  void didUpdateWidget(SessionSplitPane oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.window.size.width != widget.window.size.width) {
      raw = null;
      position.value = target;
    } else if (oldWidget.visible != widget.visible) {
      raw = null;
      settle();
    }
  }

  void settle() {
    position.animateTo(
      target,
      duration: AppMotion.resolve(context, AppMotion.snappyDuration),
      curve: AppMotion.isReduced(context)
          ? Curves.easeOut
          : AppMotion.snappyCurve,
    );
  }

  void start() {
    position.stop();
    raw = position.value;
    AppHaptics.tick();
    setState(() {});
  }

  void move(double delta) {
    final previous = raw;
    if (previous == null) return;
    final wasArmed = armed;
    final next = (previous + delta).clamp(0.0, maximum);
    raw = next;
    if (armed != wasArmed) {
      armed ? AppHaptics.confirm() : AppHaptics.tick();
    } else if (next == maximum && previous < maximum) {
      AppHaptics.tick();
    }
    // 收起按手指位移判定，阻尼仅作用于视觉宽度，反向拖动沿原路径返回。
    position.value = next >= minPaneWidth
        ? next
        : minPaneWidth - (minPaneWidth - next) * .45;
  }

  void finish(double? velocity) {
    if (raw == null) return;
    final width = raw!;
    setState(() => raw = null);
    if (velocity != null &&
        (width < 160 || (velocity < -650 && width < minPaneWidth))) {
      widget.collapse();
      return;
    }
    if (velocity != null) {
      preference.save(width.clamp(minPaneWidth, maximum));
    }
    settle();
  }

  void change(double? step) {
    if (raw != null || !widget.visible) return;
    AppHaptics.tick();
    preference.save(
      step == null ? null : (target + step).clamp(minPaneWidth, maximum),
    );
    settle();
  }

  @override
  void dispose() {
    position.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final rail = RepaintBoundary(child: widget.sidebar);
    final detail = RepaintBoundary(child: widget.child);
    return AnimatedBuilder(
      animation: position,
      builder: (context, _) {
        final width = position.value;
        final fade = ((minPaneWidth - (raw ?? width)) / 60).clamp(0.0, 1.0);
        final preview = armed;
        final dragging = raw != null;
        return Stack(
          fit: StackFit.expand,
          children: [
            IgnorePointer(
              ignoring: dragging,
              child: Row(
                textDirection: TextDirection.ltr,
                children: [
                  SizedBox(
                    width: width,
                    child: width <= 0
                        ? null
                        : ClipRect(
                            child: OverflowBox(
                              alignment: Alignment.centerRight,
                              minWidth: math.max(minPaneWidth, width),
                              maxWidth: math.max(minPaneWidth, width),
                              child: AnimatedOpacity(
                                duration:
                                    preview && !AppMotion.isReduced(context)
                                    ? AppMotion.fast
                                    : Duration.zero,
                                curve: Curves.easeOutCubic,
                                opacity: preview ? .55 : 1 - .22 * fade,
                                child: SizedBox.expand(
                                  key: const ValueKey('session-side-rail'),
                                  child: rail,
                                ),
                              ),
                            ),
                          ),
                  ),
                  Expanded(child: detail),
                ],
              ),
            ),
            if (widget.visible)
              Positioned(
                left: width - 12,
                top: 0,
                bottom: 0,
                width: 24,
                child: SessionSplitDivider(
                  maximum: maximum,
                  width: width,
                  armed: preview,
                  dragging: dragging,
                  onStart: start,
                  onMove: move,
                  onEnd: finish,
                  onChange: change,
                ),
              ),
          ],
        );
      },
    );
  }
}
