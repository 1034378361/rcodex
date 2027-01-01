import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/remote_session.dart';
import '../utils/app_haptics.dart';

import '../theme/app_layout_tokens.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import 'session_console_pixel_status.dart';

/// 单击进入会话，长按显示操作；常态仅保留标题与必要的状态图标。
class SessionDrawerSessionTile extends StatelessWidget {
  const SessionDrawerSessionTile({
    super.key,
    required this.session,
    required this.selected,
    required this.onOpen,
    this.onShowActions,
  });

  final RemoteSessionModel session;
  final bool selected;
  final VoidCallback onOpen;
  final ValueChanged<BuildContext>? onShowActions;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;

    final pixelKind = sessionConsolePixelKind(session.status);
    return Padding(
      padding: const EdgeInsets.only(bottom: 3),
      child: Semantics(
        selected: selected,
        value: session.statusLabel,
        child: AnimatedContainer(
          duration: AppMotion.resolve(context, AppMotion.standard),
          curve: AppMotion.stateCurve,
          decoration: tokens.drawerTile(selected, Colors.transparent),
          child: Material(
            color: Colors.transparent,
            borderRadius: AppLayoutTokens.panelRadius,
            child: InkWell(
              borderRadius: AppLayoutTokens.panelRadius,
              enableFeedback: false,
              onTap: onOpen,
              // 忙碌时仍消费长按，避免松手后退化为点击并意外打开会话。
              onLongPress: () {
                AppHaptics.action();
                onShowActions?.call(context);
              },
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 48),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 10,
                    vertical: 8.5,
                  ),
                  child: Row(
                    children: [
                      SizedBox.square(
                        dimension: 20,
                        child: Center(
                          child: pixelKind == SessionConsolePixelKind.completed
                              ? null
                              : SessionConsolePixelStatusIndicator(
                                  status: session.status,
                                  seed: session.id,
                                  size: 18,
                                ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          session.displayTitle,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.bodyMedium
                              ?.copyWith(
                                color: tokens.textPrimary,
                                fontWeight: selected
                                    ? FontWeight.w600
                                    : FontWeight.w500,
                              ),
                        ),
                      ),
                      if (session.isPinned) ...[
                        const SizedBox(width: 4),
                        Icon(
                          Icons.push_pin_rounded,
                          size: 13,
                          color: tokens.textMuted,
                        ),
                      ],
                      if (session.isBranch) ...[
                        const SizedBox(width: 4),
                        Semantics(
                          label: context.tr('分支聊天'),
                          child: Icon(
                            Icons.call_split_rounded,
                            size: 13,
                            color: tokens.textMuted,
                          ),
                        ),
                      ],
                    ],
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
