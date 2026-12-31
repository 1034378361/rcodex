import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'desktop_controls.dart';
import 'desktop_icon.dart';
import 'desktop_motion.dart';
import 'desktop_primitives.dart';
import 'desktop_theme.dart';
import 'desktop_tokens.dart';

class DesktopSheetOverlay extends StatefulWidget {
  const DesktopSheetOverlay({
    super.key,
    required this.child,
    required this.onClose,
    this.dismissible = true,
  });
  final Widget child;
  final VoidCallback onClose;
  final bool dismissible;

  @override
  State<DesktopSheetOverlay> createState() => _DesktopSheetOverlayState();
}

class _DesktopSheetOverlayState extends State<DesktopSheetOverlay> {
  final portal = OverlayPortalController()..show();

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final duration = DesktopMotion.resolve(context, DesktopMotion.spatial);
    return OverlayPortal(
      controller: portal,
      overlayLocation: OverlayChildLocation.rootOverlay,
      overlayChildBuilder: (overlayContext) => Positioned.fill(
        child: DesktopDrawerFocus(
          onClose: widget.dismissible ? widget.onClose : null,
          child: Stack(
            fit: StackFit.expand,
            children: [
              // 纯色柔和暗幕（彻底禁用 BackdropFilter 毛玻璃，对齐 Trail UI）
              duration == Duration.zero
                  ? ModalBarrier(
                      color: tokens.drawerScrim,
                      dismissible: widget.dismissible,
                      onDismiss: widget.dismissible ? widget.onClose : null,
                      semanticsLabel: '关闭',
                    )
                  : TweenAnimationBuilder<double>(
                      tween: Tween(begin: 0, end: 1),
                      duration: duration,
                      curve: DesktopMotion.easeOut,
                      builder: (context, value, _) => ModalBarrier(
                        color: tokens.drawerScrim.withValues(
                          alpha: tokens.drawerScrim.a * value,
                        ),
                        dismissible: widget.dismissible,
                        onDismiss: widget.dismissible ? widget.onClose : null,
                        semanticsLabel: '关闭',
                      ),
                    ),
              Align(
                alignment: Alignment.centerRight,
                child: duration == Duration.zero
                    ? widget.child
                    : TweenAnimationBuilder<double>(
                        tween: Tween(begin: 0, end: 1),
                        duration: duration,
                        curve: DesktopMotion.easeOut,
                        builder: (context, value, child) => Transform.translate(
                          offset: Offset(
                            DesktopMotion.drawerShift * (1 - value),
                            0,
                          ),
                          child: Opacity(opacity: value, child: child),
                        ),
                        child: widget.child,
                      ),
              ),
            ],
          ),
        ),
      ),
      child: const SizedBox.shrink(),
    );
  }
}

class DesktopSheetShell extends StatelessWidget {
  const DesktopSheetShell({
    super.key,
    required this.width,
    required this.header,
    required this.body,
    required this.onClose,
    this.footer,
    this.headerPadding = const EdgeInsets.fromLTRB(20, 10, 56, 10),
    this.showHeaderDivider = false,
    this.showFooterDivider = false,
  });

  final double width;
  final Widget header;
  final Widget body;
  final Widget? footer;
  final VoidCallback? onClose;
  final EdgeInsets headerPadding;
  final bool showHeaderDivider;
  final bool showFooterDivider;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final viewport = MediaQuery.sizeOf(context).width;
    final floatingDesktop = viewport >= 768;
    final shellWidth = viewport < 640 ? viewport : width;
    final radius = floatingDesktop ? DesktopRadius.xxl : 0.0;

    final innerContent = Material(
      color: tokens.surfaceL4,
      child: Stack(
        children: [
          Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(
                constraints: const BoxConstraints(
                  minHeight: DesktopMetrics.header,
                ),
                padding: headerPadding,
                alignment: Alignment.centerLeft,
                decoration: showHeaderDivider
                    ? BoxDecoration(
                        border: Border(
                          bottom: BorderSide(color: tokens.drawerHairline),
                        ),
                      )
                    : null,
                child: header,
              ),
              Expanded(child: body),
              if (footer != null)
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 20,
                    vertical: 12,
                  ),
                  decoration: BoxDecoration(
                    color: tokens.surfaceL4,
                    border: showFooterDivider
                        ? Border(top: BorderSide(color: tokens.drawerHairline))
                        : null,
                  ),
                  child: footer,
                ),
            ],
          ),
          if (onClose != null)
            Positioned(
              top: 10,
              right: 12,
              child: DesktopButton.icon(
                tooltip: '关闭',
                size: 32,
                onPressed: onClose,
                child: DesktopIcon(
                  DesktopGlyph.close,
                  size: 16,
                  color: tokens.textSecondary,
                ),
              ),
            ),
        ],
      ),
    );

    final shell = SizedBox(
      width: shellWidth,
      height: double.infinity,
      child: DesktopSurface(
        elevation: DesktopElevation.l4,
        radius: radius,
        clipBehavior: floatingDesktop ? Clip.antiAlias : Clip.none,
        child: innerContent,
      ),
    );

    final panel = floatingDesktop
        ? Padding(padding: const EdgeInsets.all(12), child: shell)
        : shell;
    if (context.findAncestorWidgetOfExactType<DesktopDrawerFocus>() != null)
      return panel;
    return DesktopDrawerFocus(onClose: onClose, child: panel);
  }
}

/// 独立抽屉或停靠检视区。内层弹窗先处理 Escape，退出后恢复触发控件。
final class DesktopDrawerFocus extends StatefulWidget {
  const DesktopDrawerFocus({
    super.key,
    required this.child,
    required this.onClose,
  });
  final Widget child;
  final VoidCallback? onClose;
  @override
  State<DesktopDrawerFocus> createState() => _DrawerFocusState();
}

class _DrawerFocusState extends State<DesktopDrawerFocus> {
  late final FocusNode? opener;
  @override
  void initState() {
    super.initState();
    opener = FocusManager.instance.primaryFocus;
  }

  @override
  void dispose() {
    final node = opener;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final current = FocusManager.instance.primaryFocus;
      if (node?.context?.mounted == true &&
          node!.canRequestFocus &&
          (current == null || current is FocusScopeNode))
        node.requestFocus();
    });
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => CallbackShortcuts(
    bindings: {
      if (widget.onClose != null)
        const SingleActivator(LogicalKeyboardKey.escape): widget.onClose!,
    },
    child: FocusScope(autofocus: true, child: widget.child),
  );
}

/// 同一抽屉内的列表和详情。窄窗保留原列表的滚动与编辑状态。
class DesktopSheetPanes extends StatelessWidget {
  const DesktopSheetPanes({
    super.key,
    required this.list,
    this.detail,
    this.splitAt = 720,
    this.listWidth = 264,
  });
  final Widget list;
  final Widget? detail;
  final double splitAt, listWidth;
  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, c) {
      final split =
          detail != null && c.maxWidth >= splitAt && c.maxWidth > listWidth;
      final pushed = detail != null && !split;
      return Stack(
        fit: StackFit.expand,
        children: [
          Positioned(
            left: 0,
            top: 0,
            bottom: 0,
            width: split ? listWidth : c.maxWidth,
            child: Offstage(
              offstage: pushed,
              child: TickerMode(
                enabled: !pushed,
                child: ExcludeFocus(excluding: pushed, child: list),
              ),
            ),
          ),
          if (detail != null)
            Positioned.fill(
              left: split ? listWidth : 0,
              child: TweenAnimationBuilder<double>(
                duration: DesktopMotion.resolve(context, DesktopMotion.spatial),
                curve: DesktopMotion.easeOut,
                tween: Tween(begin: 1, end: 0),
                builder: (_, v, child) => Transform.translate(
                  offset: Offset(v * DesktopMotion.drawerShift, 0),
                  child: child,
                ),
                child: detail,
              ),
            ),
        ],
      );
    },
  );
}
