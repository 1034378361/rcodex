import 'package:flutter/material.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../gateway/desktop_data.dart';

/// 统一获取视图层复用的 GatewayApi 实例。
GatewayApi desktopSharedApi(DesktopData data) => data.api;

final class DesktopIconAction extends StatelessWidget {
  const DesktopIconAction(
    this.icon,
    this.label,
    this.onPressed, {
    super.key,
    this.selected = false,
  });

  final DesktopGlyph icon;
  final String label;
  final VoidCallback? onPressed;
  final bool selected;

  @override
  Widget build(BuildContext context) => DesktopButton(
    onPressed: onPressed,
    tooltip: label,
    selected: selected,
    height: DesktopMetrics.controlCompact,
    padding: const EdgeInsets.symmetric(horizontal: 6),
    child: DesktopIcon(icon),
  );
}

final class DesktopEmpty extends StatelessWidget {
  const DesktopEmpty(this.title, {super.key, this.detail, this.action});

  final String title;
  final String? detail;
  final Widget? action;

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(title, style: DesktopType.display, textAlign: TextAlign.center),
          if (detail != null) ...[
            const SizedBox(height: 8),
            Text(
              detail!,
              style: DesktopType.body.copyWith(
                color: RcodexDesktopTokens.of(context).textMuted,
              ),
              textAlign: TextAlign.center,
            ),
          ],
          if (action != null) ...[const SizedBox(height: 16), action!],
        ],
      ),
    ),
  );
}

final class DesktopLoading extends StatelessWidget {
  const DesktopLoading({super.key, this.rows = 4});

  final int rows;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.all(20),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const DesktopSkeleton(width: 180, height: 18),
        const SizedBox(height: 16),
        for (var i = 0; i < rows; i++) ...[
          const DesktopCard(
            padding: EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                DesktopSkeleton(width: 220, height: 14),
                SizedBox(height: 8),
                DesktopSkeleton(width: double.infinity, height: 11),
              ],
            ),
          ),
          const SizedBox(height: 10),
        ],
      ],
    ),
  );
}

final class DesktopViewHeader extends StatelessWidget {
  const DesktopViewHeader(
    this.title, {
    super.key,
    this.subtitle,
    this.actions = const [],
  });

  final String title;
  final String? subtitle;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return DesktopPageHeader(
      actions: actions,
      title: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: DesktopType.title,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
          if (subtitle?.isNotEmpty ?? false)
            Text(
              subtitle!,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: DesktopType.caption.copyWith(color: tokens.textMuted),
            ),
        ],
      ),
    );
  }
}

void desktopToast(
  BuildContext context,
  String message, {
  DesktopTone tone = DesktopTone.neutral,
  bool atTop = false,
}) {
  DesktopToastHost.show(context, message, tone: tone, atTop: atTop);
}

Future<bool> desktopConfirm(
  BuildContext context,
  String title,
  String detail,
  String action, {
  bool holdToConfirm = false,
}) async =>
    await showDialog<bool>(
      context: context,
      builder: (context) {
        final tokens = RcodexDesktopTokens.of(context);
        return AlertDialog(
          backgroundColor: tokens.surfaceL4,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(DesktopRadius.xxl),
          ),
          title: Text(title),
          content: Text(detail),
          actions: [
            DesktopButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('取消'),
            ),
            if (holdToConfirm)
              DesktopHoldConfirmButton(
                label: action,
                height: 32,
                onConfirmed: () => Navigator.pop(context, true),
              )
            else
              DesktopButton(
                kind: DesktopButtonKind.danger,
                onPressed: () => Navigator.pop(context, true),
                child: Text(action),
              ),
          ],
        );
      },
    ) ??
    false;
