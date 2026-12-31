import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import 'desktop_icon.dart';
import 'desktop_motion.dart';
import 'desktop_primitives.dart';
import 'desktop_theme.dart';
import 'desktop_tokens.dart';
import 'desktop_zoes_widgets.dart';

/// 统一中栏目录容器（1:1 对齐 Console `trail-directory.tsx`）：
/// - `surfaceL1Rail` 光学底面 + 亮色左缘 1px 细光泽 + 右侧发丝线；
/// - 顶栏严格锁定 52px 与右侧主画布齐平；
/// - 260ms 空间收折，减弱动效时 0ms 瞬切；
/// - 内置可选 `DesktopScrollEdgeFade` 与 285ms 垂直选行 L2 背景滑移作用域。
final class DesktopTrailDirectory extends StatelessWidget {
  const DesktopTrailDirectory({
    super.key,
    required this.child,
    this.width = 268.0,
    this.collapsed = false,
    this.header,
    this.backdrop,
    this.useScrollEdgeFade = false,
  });

  final double width;
  final bool collapsed;
  final Widget? header;
  final Widget? backdrop;
  final bool useScrollEdgeFade;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final duration = DesktopMotion.resolve(context, DesktopMotion.spatial);
    final targetWidth = collapsed ? 0.0 : width;

    final body = useScrollEdgeFade
        ? DesktopScrollEdgeFade(child: child)
        : child;

    return AnimatedContainer(
      duration: duration,
      curve: DesktopMotion.easeOut,
      width: targetWidth,
      clipBehavior: Clip.hardEdge,
      decoration: BoxDecoration(
        color: tokens.surfaceL1Rail,
        border: Border(
          left: tokens.dark
              ? BorderSide.none
              : BorderSide(color: Colors.white.withValues(alpha: 0.45)),
          right: collapsed
              ? BorderSide.none
              : BorderSide(color: tokens.drawerHairline),
        ),
      ),
      child: collapsed
          ? const SizedBox.shrink()
          : OverflowBox(
              alignment: Alignment.topLeft,
              minWidth: width,
              maxWidth: width,
              child: Stack(
                fit: StackFit.expand,
                children: [
                  if (backdrop != null)
                    Positioned(top: 0, left: 0, right: 0, child: backdrop!),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (header != null)
                        SizedBox(
                          height: DesktopMetrics.header,
                          child: Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 14),
                            child: header!,
                          ),
                        ),
                      Expanded(child: body),
                    ],
                  ),
                ],
              ),
            ),
    );
  }
}

/// 统一中栏目录收折切换按钮（32×32 热区，按压 0.975 反馈，自动显示 ⌘\ / Ctrl+\ 提示）。
final class DesktopTrailDirectoryToggle extends StatefulWidget {
  const DesktopTrailDirectoryToggle({
    super.key,
    required this.collapsed,
    required this.onToggle,
    this.tooltipCollapsed,
    this.tooltipExpanded,
  });

  final bool collapsed;
  final VoidCallback onToggle;
  final String? tooltipCollapsed;
  final String? tooltipExpanded;

  @override
  State<DesktopTrailDirectoryToggle> createState() =>
      _DesktopTrailDirectoryToggleState();
}

final class _DesktopTrailDirectoryToggleState
    extends State<DesktopTrailDirectoryToggle> {
  bool _hovered = false;
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final isMac = defaultTargetPlatform == TargetPlatform.macOS;
    final shortcut = isMac ? r'⌘\' : r'Ctrl+\';
    final tip = widget.collapsed
        ? (widget.tooltipCollapsed ?? '展开左侧列表 ($shortcut)')
        : (widget.tooltipExpanded ?? '收起左侧列表 ($shortcut)');
    final scaleDuration = DesktopMotion.resolve(context, DesktopMotion.micro);

    return Tooltip(
      message: tip,
      child: Semantics(
        button: true,
        label: tip,
        child: MouseRegion(
          cursor: SystemMouseCursors.click,
          onEnter: (_) => setState(() => _hovered = true),
          onExit: (_) => setState(() {
            _hovered = false;
            _pressed = false;
          }),
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTapDown: (_) => setState(() => _pressed = true),
            onTapUp: (_) => setState(() => _pressed = false),
            onTapCancel: () => setState(() => _pressed = false),
            onTap: widget.onToggle,
            child: AnimatedScale(
              duration: scaleDuration,
              curve: DesktopMotion.easeOut,
              scale: _pressed ? DesktopMotion.pressScale : 1.0,
              child: Container(
                width: 32,
                height: 32,
                decoration: BoxDecoration(
                  color: _hovered ? tokens.surfaceWell : Colors.transparent,
                  borderRadius: BorderRadius.circular(DesktopRadius.lg),
                ),
                child: Center(
                  child: DesktopIcon(
                    DesktopGlyph.sidebar,
                    size: 15,
                    color: _hovered ? tokens.textPrimary : tokens.textMuted,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// 中栏目录垂直选行底色滑移作用域（285ms `easeOut`，跳距超视口高度自动瞬切）。
final class DesktopTrailDirectorySelectionScope extends StatefulWidget {
  const DesktopTrailDirectorySelectionScope({
    super.key,
    required this.selectionKey,
    required this.child,
  });

  final String? selectionKey;
  final Widget child;

  static _DesktopTrailDirectorySelectionScopeState? _maybeOf(
    BuildContext context,
  ) => context
      .findAncestorStateOfType<_DesktopTrailDirectorySelectionScopeState>();

  @override
  State<DesktopTrailDirectorySelectionScope> createState() =>
      _DesktopTrailDirectorySelectionScopeState();
}

final class _DesktopTrailDirectorySelectionScopeState
    extends State<DesktopTrailDirectorySelectionScope> {
  final GlobalKey _stackKey = GlobalKey();
  final Map<String, BuildContext> _items = {};
  Rect? _activeRect;
  bool _instantJump = false;
  bool _measureScheduled = false;

  @override
  void didUpdateWidget(
    covariant DesktopTrailDirectorySelectionScope oldWidget,
  ) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.selectionKey != widget.selectionKey) {
      _scheduleMeasure();
    }
  }

  void _register(String key, BuildContext ctx) {
    _items[key] = ctx;
    if (key == widget.selectionKey) _scheduleMeasure();
  }

  void _unregister(String key, BuildContext ctx) {
    if (identical(_items[key], ctx)) _items.remove(key);
  }

  void _scheduleMeasure() {
    if (_measureScheduled) return;
    _measureScheduled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _measureScheduled = false;
      if (!mounted) return;
      final key = widget.selectionKey;
      final stackBox =
          _stackKey.currentContext?.findRenderObject() as RenderBox?;
      final itemBox = key == null
          ? null
          : _items[key]?.findRenderObject() as RenderBox?;
      if (stackBox == null ||
          itemBox == null ||
          !stackBox.hasSize ||
          !itemBox.hasSize ||
          !stackBox.attached ||
          !itemBox.attached) {
        if (_activeRect != null) setState(() => _activeRect = null);
        return;
      }
      final rect =
          itemBox.localToGlobal(Offset.zero, ancestor: stackBox) & itemBox.size;
      final prev = _activeRect;
      final jumpTooFar =
          prev != null && (rect.top - prev.top).abs() > stackBox.size.height;
      if (rect != prev) {
        setState(() {
          _instantJump = jumpTooFar;
          _activeRect = rect;
        });
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final duration = _instantJump
        ? Duration.zero
        : DesktopMotion.resolve(context, const Duration(milliseconds: 285));
    return Stack(
      key: _stackKey,
      children: [
        if (_activeRect != null)
          AnimatedPositioned(
            duration: duration,
            curve: DesktopMotion.easeOut,
            left: _activeRect!.left,
            top: _activeRect!.top,
            width: _activeRect!.width,
            height: _activeRect!.height,
            child: const IgnorePointer(
              child: DesktopSurface(
                elevation: DesktopElevation.l2,
                radius: DesktopRadius.xl,
                child: SizedBox.expand(),
              ),
            ),
          ),
        widget.child,
      ],
    );
  }
}

/// 配合 [DesktopTrailDirectorySelectionScope] 使用的目录行槽位。
final class DesktopTrailDirectoryItem extends StatefulWidget {
  const DesktopTrailDirectoryItem({
    super.key,
    required this.itemKey,
    required this.child,
  });

  final String itemKey;
  final Widget child;

  @override
  State<DesktopTrailDirectoryItem> createState() =>
      _DesktopTrailDirectoryItemState();
}

final class _DesktopTrailDirectoryItemState
    extends State<DesktopTrailDirectoryItem> {
  _DesktopTrailDirectorySelectionScopeState? _scope;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final next = DesktopTrailDirectorySelectionScope._maybeOf(context);
    if (_scope != next) {
      _scope?._unregister(widget.itemKey, context);
      _scope = next;
    }
    _scope?._register(widget.itemKey, context);
  }

  @override
  void didUpdateWidget(covariant DesktopTrailDirectoryItem oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.itemKey != widget.itemKey) {
      _scope?._unregister(oldWidget.itemKey, context);
    }
    _scope?._register(widget.itemKey, context);
  }

  @override
  void dispose() {
    _scope?._unregister(widget.itemKey, context);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
