import 'package:flutter/material.dart';

import 'package:flutter/physics.dart';

import 'desktop_motion.dart';
import 'desktop_primitives.dart';
import 'desktop_tokens.dart';

/// 侧栏双层共享滑移胶囊作用域（1:1 复刻 Console `nav-motion-pills.tsx`）：
/// - 底层 Hover 水银胶囊（`mass: 0.7, stiffness: 500, damping: 38`）
/// - 底层 Active L2 激活滑块（`DesktopMotion.spring`）
/// - 仅滑移背景层，文字与图标 0px 抖动；减弱动效时瞬切归零。
final class DesktopNavMotionPill extends StatefulWidget {
  const DesktopNavMotionPill({
    super.key,
    required this.activeKey,
    required this.child,
    this.scrollController,
    this.compact = false,
    this.elevation = DesktopElevation.l2,
    this.segmentInset,
  });

  final String? activeKey;
  final Widget child;
  final ScrollController? scrollController;
  final bool compact;
  final DesktopElevation elevation;
  final double? segmentInset;

  static _DesktopNavMotionPillState? _maybeOf(BuildContext context) =>
      context.findAncestorStateOfType<_DesktopNavMotionPillState>();

  @override
  State<DesktopNavMotionPill> createState() => _DesktopNavMotionPillState();
}

final class _DesktopNavMotionPillState extends State<DesktopNavMotionPill> {
  final GlobalKey _stackKey = GlobalKey();
  final Map<String, BuildContext> _itemContexts = {};

  Rect? _activeRect;
  Rect? _hoverRect;
  String? _hoverKey;
  bool _hoverVisible = false;
  bool _measureScheduled = false;

  @override
  void initState() {
    super.initState();
    widget.scrollController?.addListener(_onScroll);
    _scheduleMeasure();
  }

  @override
  void didUpdateWidget(covariant DesktopNavMotionPill oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.scrollController != widget.scrollController) {
      oldWidget.scrollController?.removeListener(_onScroll);
      widget.scrollController?.addListener(_onScroll);
    }
    if (oldWidget.child != widget.child ||
        oldWidget.activeKey != widget.activeKey ||
        oldWidget.compact != widget.compact) {
      _scheduleMeasure();
    }
  }

  @override
  void dispose() {
    widget.scrollController?.removeListener(_onScroll);
    _itemContexts.clear();
    super.dispose();
  }

  void _onScroll() => _scheduleMeasure();

  void _register(String key, BuildContext itemContext) {
    _itemContexts[key] = itemContext;
    if (key == widget.activeKey || key == _hoverKey) {
      _scheduleMeasure();
    }
  }

  void _unregister(String key, BuildContext itemContext) {
    if (identical(_itemContexts[key], itemContext)) {
      _itemContexts.remove(key);
    }
  }

  void _setHover(String key, bool hovered) {
    if (hovered) {
      _hoverKey = key;
      _hoverVisible = true;
      _measureNow();
    } else if (_hoverKey == key) {
      _hoverVisible = false;
      if (mounted) setState(() {});
    }
  }

  void _scheduleMeasure() {
    if (_measureScheduled) return;
    _measureScheduled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _measureScheduled = false;
      if (mounted) _measureNow();
    });
  }

  Rect? _rectForKey(String? key) {
    if (key == null) return null;
    final stackBox = _stackKey.currentContext?.findRenderObject() as RenderBox?;
    final itemBox = _itemContexts[key]?.findRenderObject() as RenderBox?;
    if (stackBox == null ||
        itemBox == null ||
        !stackBox.hasSize ||
        !itemBox.hasSize ||
        !stackBox.attached ||
        !itemBox.attached) {
      return null;
    }
    final topLeft = itemBox.localToGlobal(Offset.zero, ancestor: stackBox);
    return topLeft & itemBox.size;
  }

  void _measureNow() {
    final nextActive = _rectForKey(widget.activeKey);
    final nextHover = _hoverVisible ? _rectForKey(_hoverKey) : _hoverRect;
    if (nextActive != _activeRect ||
        (nextHover != _hoverRect && _hoverVisible)) {
      if (mounted) {
        setState(() {
          _activeRect = nextActive;
          if (_hoverVisible) _hoverRect = nextHover;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final disableAnim = MediaQuery.disableAnimationsOf(context);
    final inset = widget.segmentInset;
    final activeDuration = DesktopMotion.resolve(
      context,
      inset == null ? DesktopMotion.standard : DesktopMotion.flipFast,
    );
    final hoverDuration = DesktopMotion.resolve(context, DesktopMotion.fast);
    final fadeDuration = DesktopMotion.resolve(context, DesktopMotion.exit);
    final hoverColor = tokens.dark
        ? Colors.white.withValues(alpha: 0.06)
        : tokens.textPrimary.withValues(alpha: 0.05);

    return MouseRegion(
      onExit: (_) {
        if (_hoverVisible && mounted) {
          setState(() => _hoverVisible = false);
        }
      },
      child: Stack(
        key: _stackKey,
        clipBehavior: Clip.none,
        children: [
          if (_hoverRect != null)
            AnimatedPositioned(
              duration: disableAnim ? Duration.zero : hoverDuration,
              curve: DesktopMotion.easeOut,
              left: _hoverRect!.left,
              top: _hoverRect!.top,
              width: _hoverRect!.width,
              height: _hoverRect!.height,
              child: IgnorePointer(
                child: AnimatedOpacity(
                  duration: fadeDuration,
                  opacity: _hoverVisible ? 1.0 : 0.0,
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: hoverColor,
                      borderRadius: BorderRadius.circular(DesktopRadius.lg),
                    ),
                  ),
                ),
              ),
            ),
          if (_activeRect != null)
            AnimatedPositioned(
              key: const ValueKey('active-pill'),
              duration: disableAnim ? Duration.zero : activeDuration,
              curve: inset == null
                  ? DesktopMotion.easeOut
                  : const _SegmentSpring(),
              left: _activeRect!.left,
              top: _activeRect!.top,
              width: _activeRect!.width,
              height: _activeRect!.height,
              child: IgnorePointer(
                child: DesktopSurface(
                  elevation: widget.elevation,
                  radius: inset == null
                      ? DesktopRadius.lg
                      : (inset == 2 ? DesktopRadius.lg : DesktopRadius.xl) -
                            inset,
                  child: const SizedBox.expand(),
                ),
              ),
            ),
          widget.child,
        ],
      ),
    );
  }
}

/// 注册进 [DesktopNavMotionPill] 的导航项槽位包装器。
final class DesktopNavMotionSlot extends StatefulWidget {
  const DesktopNavMotionSlot({
    super.key,
    required this.itemKey,
    required this.child,
  });

  final String itemKey;
  final Widget child;

  @override
  State<DesktopNavMotionSlot> createState() => _DesktopNavMotionSlotState();
}

final class _DesktopNavMotionSlotState extends State<DesktopNavMotionSlot> {
  _DesktopNavMotionPillState? _host;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final nextHost = DesktopNavMotionPill._maybeOf(context);
    if (_host != nextHost) {
      _host?._unregister(widget.itemKey, context);
      _host = nextHost;
    }
    _host?._register(widget.itemKey, context);
  }

  @override
  void didUpdateWidget(covariant DesktopNavMotionSlot oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.itemKey != widget.itemKey) {
      _host?._unregister(oldWidget.itemKey, context);
    }
    _host?._register(widget.itemKey, context);
  }

  @override
  void dispose() {
    _host?._unregister(widget.itemKey, context);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => MouseRegion(
    onEnter: (_) => _host?._setHover(widget.itemKey, true),
    onExit: (_) => _host?._setHover(widget.itemKey, false),
    child: widget.child,
  );
}

/// Console TrailSegmented 的弹簧参数，按实际时长采样后归一化至终点。
class _SegmentSpring extends Curve {
  const _SegmentSpring();
  static final _simulation = SpringSimulation(DesktopMotion.spring, 0, 1, 0);
  static final _seconds = DesktopMotion.flipFast.inMilliseconds / 1000;
  @override
  double transformInternal(double t) =>
      _simulation.x(t * _seconds) / _simulation.x(_seconds);
}
