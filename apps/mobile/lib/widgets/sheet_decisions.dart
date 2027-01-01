import 'dart:async';
import 'package:flutter/material.dart';
import '../l10n/app_text.dart';
import '../theme/app_theme_tokens.dart';
import 'mobile_sheet_controls.dart';
import 'app_modal_bottom_sheet.dart';

class SheetDecisionButtons extends StatelessWidget {
  const SheetDecisionButtons({
    super.key,
    required this.label,
    required this.confirm,
  });
  final String label;
  final VoidCallback confirm;
  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    Widget pill(bool primary) => Expanded(
      flex: primary ? 3 : 2,
      child: softBox(
        primary ? t.primary : t.surfaceSoft,
        SizedBox(
          height: 44,
          child: Center(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8),
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  primary ? label : context.tr('取消'),
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                    color: primary ? t.onDarkAction : t.textPrimary,
                  ),
                ),
              ),
            ),
          ),
        ),
        radius: 999,
        tap: primary ? confirm : () => Navigator.pop(context),
      ),
    );
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Row(spacing: 10, children: [pill(false), pill(true)]),
      ),
    );
  }
}

Widget sheetHeading(BuildContext context, String title) => SizedBox(
  height: 48,
  child: Row(
    children: [
      Expanded(
        child: Text(
          title,
          style: sheetTitle,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
      ),
      roundKey(
        context.tr('关闭'),
        Icons.close_rounded,
        Colors.transparent,
        context.appThemeTokens.textSecondary,
        () => Navigator.pop(context),
      ),
    ],
  ),
);

Future<bool?> confirmSheet(
  BuildContext context, {
  required String title,
  required String detail,
  required String confirm,
}) => showAppModalBottomSheet<bool>(
  context: context,
  showDragHandle: true,
  isScrollControlled: true,
  maxHeightRatio: .85,
  builder: (ctx) {
    final t = ctx.appThemeTokens;
    return SingleChildScrollView(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          sheetHeading(ctx, title),
          const SizedBox(height: 4),
          softBox(
            Color.alphaBlend(t.warningSoft, t.surface),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(
                  Icons.verified_user_outlined,
                  size: 16,
                  color: t.warningText,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    detail,
                    style: TextStyle(
                      fontSize: 12.5,
                      height: 1.45,
                      color: t.warningText,
                    ),
                  ),
                ),
              ],
            ),
            radius: 12,
            padding: const EdgeInsets.all(12),
          ),
          SheetDecisionButtons(
            label: confirm,
            confirm: () => Navigator.pop(ctx, true),
          ),
        ],
      ),
    );
  },
);

/// 同一份草稿只等待一个退出意图，防止重复返回或切群触发多个回调。
mixin DraftDiscard<T extends StatefulWidget> on State<T> {
  Completer<bool>? _decision;
  bool get deciding => _decision != null;
  Future<bool> askDiscard() {
    if (deciding) return Future.value(false);
    FocusScope.of(context).unfocus();
    final pending = Completer<bool>();
    setState(() => _decision = pending);
    return pending.future;
  }

  void _answer(bool discard) {
    final pending = _decision;
    if (pending == null) return;
    setState(() => _decision = null);
    pending.complete(discard);
  }

  @override
  void dispose() {
    _decision?.complete(false);
    super.dispose();
  }

  Widget discardNotice(String title) {
    final t = context.appThemeTokens;
    final content = !deciding
        ? const SizedBox.shrink()
        : Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            child: Semantics(
              liveRegion: true,
              child: softBox(
                Color.alphaBlend(t.warningSoft, t.surface),
                Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Row(
                      children: [
                        Icon(
                          Icons.warning_amber_rounded,
                          size: 16,
                          color: t.warningText,
                        ),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            title,
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w600,
                              color: t.warningText,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Align(
                      alignment: Alignment.centerRight,
                      child: Wrap(
                        spacing: 8,
                        children: [
                          SoftPill(
                            color: t.surface,
                            onPressed: () => _answer(false),
                            child: Text(
                              context.tr('继续编辑'),
                              style: TextStyle(color: t.textPrimary),
                            ),
                          ),
                          SoftPill(
                            color: t.danger,
                            onPressed: () => _answer(true),
                            child: Text(
                              context.tr('放弃'),
                              style: TextStyle(
                                color: Theme.of(context).colorScheme.onError,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                radius: 14,
                padding: const EdgeInsets.fromLTRB(12, 10, 12, 8),
              ),
            ),
          );
    return MediaQuery.disableAnimationsOf(context)
        ? content
        : AnimatedSize(
            duration: const Duration(milliseconds: 180),
            curve: Curves.easeOutCubic,
            alignment: Alignment.topCenter,
            child: content,
          );
  }
}
