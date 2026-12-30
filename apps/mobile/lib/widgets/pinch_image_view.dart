import 'package:flutter/material.dart';

/// PageView 拖动期间会忽略新触点，必须在外层收齐同一轮手势。
class ImagePagerGestures extends StatefulWidget {
  const ImagePagerGestures({
    super.key,
    required this.child,
    required this.controller,
    this.onHoldPage,
  });
  final PageController controller;
  final ValueChanged<int?>? onHoldPage;
  final Widget child;

  @override
  State<ImagePagerGestures> createState() => _ImagePagerGesturesState();
}

class _ImagePagerGesturesState extends State<ImagePagerGestures> {
  _PinchImageViewState? target;
  int? _origin;
  final _active = <int>{};

  void _finish(PointerEvent e) {
    if (!_active.remove(e.pointer)) return;
    if (target?.mounted == true) target!._end(e);
    if (_active.isEmpty) {
      target = null;
      if (_origin != null) widget.onHoldPage?.call(null);
      _origin = null;
    }
  }

  @override
  Widget build(BuildContext context) => Listener(
    behavior: HitTestBehavior.opaque,
    onPointerDown: (event) {
      if (!_active.add(event.pointer)) return;
      // 横拖过半时 onPageChanged 已指向相邻页，双指接管仍以首指命中的图片为准。
      if (_active.length == 1 &&
          target != null &&
          widget.controller.hasClients) {
        _origin = widget.controller.page?.round();
        widget.onHoldPage?.call(_origin);
      } else if (_active.length == 2 &&
          _origin != null &&
          target?.mounted == true &&
          widget.controller.hasClients) {
        widget.controller.jumpToPage(_origin!);
      }
      if (target?.mounted == true) target!._down(event);
    },
    onPointerMove: (event) {
      if (target?.mounted == true) target!._move(event);
    },
    onPointerUp: _finish,
    onPointerCancel: _finish,
    child: widget.child,
  );
}

/// 翻页可能已赢得首指的手势竞争。直接跟踪触点，让第二指仍能接管缩放。
class PinchImageView extends StatefulWidget {
  const PinchImageView({
    super.key,
    required this.child,
    required this.onLock,
    this.controller,
    this.onStart,
    this.onDismiss,
    this.maxScale = 6,
  });

  final Widget child;
  final TransformationController? controller;
  final ValueChanged<bool> onLock;
  final VoidCallback? onStart, onDismiss;
  final double maxScale;

  @override
  State<PinchImageView> createState() => _PinchImageViewState();
}

class _PinchImageViewState extends State<PinchImageView> {
  late final _matrix = widget.controller ?? TransformationController();
  final _points = <int, Offset>{};
  bool _multi = false, _locked = false;
  double _span = 0, _initialScale = 1, _drag = 0;
  Offset _anchor = Offset.zero;
  Offset? _start;

  @override
  void initState() {
    super.initState();
    _matrix.addListener(_syncLock);
  }

  @override
  void dispose() {
    _matrix.removeListener(_syncLock);
    if (widget.controller == null) _matrix.dispose();
    super.dispose();
  }

  void _syncLock() {
    final next = _multi || _matrix.value.getMaxScaleOnAxis() > 1.01;
    if (next == _locked) return;
    setState(() => _locked = next);
    widget.onLock(next);
  }

  Offset get _center => (_points.values.first + _points.values.last) / 2;
  double get _distance => (_points.values.first - _points.values.last).distance;

  void _begin() {
    _span = _distance;
    _initialScale = _matrix.value.getMaxScaleOnAxis();
    _anchor = _matrix.toScene(_center);
  }

  void _down(PointerDownEvent event) {
    _points[event.pointer] = event.localPosition;
    if (_points.length == 1 && !_locked && widget.onDismiss != null) {
      _start = event.position;
    }
    if (_points.length != 2) return;
    widget.onStart?.call();
    _start = null;
    setState(() {
      _multi = true;
      _drag = 0;
    });
    _syncLock();
    _begin();
  }

  void _move(PointerMoveEvent event) {
    if (!_points.containsKey(event.pointer)) return;
    _points[event.pointer] = event.localPosition;
    if (_points.length == 2) {
      if (_span < 2) {
        _begin();
        return;
      }
      final size = context.size!;
      final scale = (_initialScale * _distance / _span).clamp(
        1.0,
        widget.maxScale,
      );
      final offset = _center - _anchor * scale;
      _matrix.value = Matrix4.diagonal3Values(scale, scale, 1)
        ..setTranslationRaw(
          offset.dx.clamp(size.width * (1 - scale), 0.0),
          offset.dy.clamp(size.height * (1 - scale), 0.0),
          0,
        );
    } else if (_start != null && !_locked) {
      final delta = event.position - _start!;
      if (delta.dx.abs() > 18 && delta.dx.abs() > delta.dy.abs()) _start = null;
      final dy = delta.dy > 12 && delta.dy > 2 * delta.dx.abs()
          ? delta.dy
          : 0.0;
      if (_drag != dy) setState(() => _drag = dy);
    }
  }

  void _end(PointerEvent event) {
    _points.remove(event.pointer);
    if (_points.length == 2) _begin();
    if (_points.isNotEmpty) return;
    final dismiss =
        event is PointerUpEvent &&
        !_locked &&
        _drag > context.size!.height * .4;
    _start = null;
    if (_multi || _drag != 0) {
      setState(() {
        _multi = false;
        _drag = 0;
      });
      _syncLock();
    }
    if (dismiss) widget.onDismiss?.call();
  }

  @override
  Widget build(BuildContext context) => Listener(
    onPointerDown: (_) {
      final pager = context.findAncestorStateOfType<_ImagePagerGesturesState>();
      if (pager != null && pager._active.isEmpty) pager.target = this;
    },
    child: Transform.translate(
      offset: Offset(0, _drag),
      child: InteractiveViewer(
        transformationController: _matrix,
        minScale: 1,
        maxScale: widget.maxScale,
        scaleEnabled: !_multi,
        panEnabled: _locked && !_multi,
        onInteractionStart: (_) => widget.onStart?.call(),
        child: widget.child,
      ),
    ),
  );
}
