import 'dart:math' as math;

import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';

/// Stack 的越界部分默认无法命中。在列表层补测已挂载的按钮，
/// 只为越界部分补入点击手势，保留原生路径以便划词和滚动。
class MessageHitScope extends SingleChildRenderObjectWidget {
  const MessageHitScope({super.key, required super.child});
  @override
  RenderObject createRenderObject(BuildContext context) => _Scope();
}

class MessageHitTarget extends SingleChildRenderObjectWidget {
  const MessageHitTarget({
    super.key,
    required super.child,
    this.visible,
    this.visibleHeight,
  }) : assert(
         visible != null || visibleHeight != null,
         'MessageHitTarget 必须指定 visible 或 visibleHeight',
       );

  /// 静态可见区域矩形；若宽度随内容变化，优先传 [visibleHeight]。
  final Rect? visible;

  /// 动态宽度场景下的可见区域高度，实际矩形为 `0..size.width x 0..visibleHeight`。
  final double? visibleHeight;

  @override
  RenderObject createRenderObject(BuildContext context) => _Target(
    visible: visible,
    visibleHeight: visibleHeight,
    viewportAxes: _collectViewportAxes(context),
  );

  @override
  void updateRenderObject(BuildContext context, RenderObject renderObject) {
    final target = renderObject as _Target;
    target
      ..visible = visible
      ..visibleHeight = visibleHeight
      ..viewportAxes = _collectViewportAxes(context);
  }
}

/// 沿 Element 树向上收集 MessageHitScope 内的视口与其对应的 Scrollable 滚动轴，
/// 避免仅依赖 RenderViewportBase 而漏判 SingleChildScrollView 的私有横向视口。
Map<RenderAbstractViewport, Axis> _collectViewportAxes(BuildContext context) {
  final axes = <RenderAbstractViewport, Axis>{};
  final pending = <RenderAbstractViewport>[];
  context.visitAncestorElements((element) {
    if (element.widget is MessageHitScope) return false;
    final ro = element.renderObject;
    if (ro is RenderAbstractViewport &&
        !axes.containsKey(ro) &&
        !pending.contains(ro)) {
      pending.add(ro);
    }
    final widget = element.widget;
    if (widget is Scrollable && pending.isNotEmpty) {
      for (final vp in pending) {
        axes[vp] = widget.axis;
      }
      pending.clear();
    }
    return true;
  });
  return axes;
}

class _Scope extends RenderProxyBox {
  final targets = <_Target>{};

  Rect? _computeViewportClip(_Target target) {
    var clip = Offset.zero & size;
    var hasViewport = false;
    for (RenderObject? node = target.parent;
        node != null && node != this;
        node = node.parent) {
      if (node is! RenderAbstractViewport) continue;
      hasViewport = true;
      final vpRect = MatrixUtils.transformRect(
        node.getTransformTo(this),
        node.paintBounds,
      );
      final axis = target.viewportAxes[node] ??
          (node is RenderViewportBase
              ? axisDirectionToAxis(node.axisDirection)
              : null);
      if (axis == Axis.horizontal) {
        // 横向滚动视口仅裁 X 轴，放行向下借用行间留白的 22~44dp 热区。
        clip = Rect.fromLTRB(
          math.max(clip.left, vpRect.left),
          clip.top,
          math.min(clip.right, vpRect.right),
          clip.bottom,
        );
      } else {
        clip = clip.intersect(vpRect);
      }
      if (clip.isEmpty) return null;
    }
    return hasViewport ? clip : null;
  }

  @override
  bool hitTestChildren(BoxHitTestResult result, {required Offset position}) {
    // 先走原生命中。列表项内的正文、引用、链接等不与上一条菜单竞争。
    final hit = super.hitTestChildren(result, position: position);
    if (result.path.any(
      (entry) => entry.target is RenderSliverMultiBoxAdaptor,
    )) {
      return hit;
    }

    for (final target in targets) {
      if (!target.hasSize) continue;
      final transform = target.getTransformTo(this);
      if (result.addWithPaintTransform(
        transform: transform,
        position: position,
        hitTest: (result, local) {
          final visibleRect = target.effectiveVisibleRect;
          if (visibleRect.contains(local) || !target.size.contains(local)) {
            return false;
          }
          // 列表缓存项仍挂在树上，按当前滚动位置判断，不能沿用上次 paint 状态。
          final clip = _computeViewportClip(target);
          if (clip == null) return false;
          final visible = MatrixUtils.transformRect(transform, visibleRect);
          final visibleInClip = clip.intersect(visible);
          if (visible.isEmpty ||
              visibleInClip.isEmpty ||
              !clip.contains(position) ||
              visibleInClip.top > visible.top + 0.01 ||
              visibleInClip.bottom < visible.bottom - 0.01) {
            return false;
          }
          return target.hitTest(result, position: local);
        },
      )) {
        return true;
      }
    }
    return hit;
  }
}

class _Target extends RenderProxyBox {
  _Target({
    this.visible,
    this.visibleHeight,
    required this.viewportAxes,
  });

  Rect? visible;
  double? visibleHeight;
  Map<RenderAbstractViewport, Axis> viewportAxes;
  _Scope? scope;

  Rect get effectiveVisibleRect {
    if (visible != null) return visible!;
    final h = math.min(visibleHeight ?? size.height, size.height);
    return Rect.fromLTWH(0, 0, size.width, h);
  }

  @override
  void attach(PipelineOwner owner) {
    super.attach(owner);
    for (var node = parent; node != null; node = node.parent) {
      if (node is _Scope) {
        scope = node;
        node.targets.add(this);
        break;
      }
    }
  }

  @override
  void detach() {
    scope?.targets.remove(this);
    scope = null;
    super.detach();
  }
}
