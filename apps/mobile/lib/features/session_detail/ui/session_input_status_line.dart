import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import '../../../theme/app_floating_style.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../l10n/app_text.dart';
import '../../../di/app_scope.dart';
import '../../../widgets/running_mascot_indicator.dart';

class SessionInputStatusLine extends StatelessWidget {
  const SessionInputStatusLine({
    super.key,
    required this.statusText,
    required this.metricText,
    required this.mascotState,
    required this.compact,
    this.trailing,
    this.turnElapsed,
    this.elapsedClock,
    this.elapsedTextAt,
  });

  final String? statusText;
  final String metricText;
  final ValueListenable<Duration?>? turnElapsed;
  final ValueListenable<DateTime>? elapsedClock;
  final String? Function(DateTime now)? elapsedTextAt;
  final SessionMascotState mascotState;
  final bool compact;
  final Widget? trailing;

  Color? _resolveStatusTint(AppThemeTokens tokens) => switch (mascotState) {
    SessionMascotState.working => tokens.primary,
    SessionMascotState.waiting => tokens.warning,
    SessionMascotState.blocked => tokens.danger,
    SessionMascotState.idle => null,
  };

  bool _shouldShowLeftPill(BuildContext context, String activeMetric) {
    if (mascotState != SessionMascotState.idle) return true;
    if (activeMetric.isNotEmpty) return true;
    final clean = statusText?.trim() ?? '';
    if (clean.isEmpty) return false;
    return clean != '空闲中' && clean != context.tr('空闲中');
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return ListenableBuilder(
      listenable: AppScope.of(context).chatBackgroundSettings,
      builder: (context, _) {
        final clock = elapsedClock;
        final textAt = elapsedTextAt;
        if (turnElapsed != null && clock != null && textAt != null) {
          return ValueListenableBuilder<Duration?>(
            valueListenable: turnElapsed!,
            builder: (context, _, _) => _buildLine(
              context,
              tokens,
              textAt(clock.value)?.trim() ?? '',
            ),
          );
        }
        if (clock == null || textAt == null) {
          return _buildLine(context, tokens, metricText);
        }
        return ValueListenableBuilder<DateTime>(
          valueListenable: clock,
          builder: (context, now, _) =>
              _buildLine(context, tokens, textAt(now)?.trim() ?? ''),
        );
      },
    );
  }

  Widget _buildLine(
    BuildContext context,
    AppThemeTokens tokens,
    String activeMetric,
  ) {
    final showLeft = _shouldShowLeftPill(context, activeMetric);
    final leftPill = showLeft
        ? DecoratedBox(
            key: const ValueKey('session-status-active-pill'),
            decoration: AppFloatingStyle.subtleMetaStrip(
              tokens,
              tintAccent: _resolveStatusTint(tokens),
            ),
            child: SizedBox(
              height: 28,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    SessionMascotIndicator(
                      state: mascotState,
                      size: 16,
                      compact: true,
                    ),
                    const SizedBox(width: 5),
                    Flexible(
                      flex: 0,
                      child: ConstrainedBox(
                        constraints: BoxConstraints(
                          maxWidth: compact ? 76 : 92,
                        ),
                        child: Text(
                          statusText ?? context.tr('空闲中'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            // 亮壁纸下纯 warning/danger 字对比度不足，文字统一用 textPrimary。
                            color: tokens.textPrimary,
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          )
        : const SizedBox.shrink(key: ValueKey('session-status-idle-hidden'));

    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 32),
      child: Row(
        children: [
          AnimatedSwitcher(
            duration: AppMotion.resolve(
              context,
              const Duration(milliseconds: 180),
            ),
            transitionBuilder: (child, animation) => FadeTransition(
              opacity: animation,
              child: ScaleTransition(
                scale: Tween<double>(begin: 0.94, end: 1.0).animate(animation),
                child: child,
              ),
            ),
            child: leftPill,
          ),
          if (showLeft) const SizedBox(width: 8),
          Expanded(
            child: Align(
              alignment: Alignment.centerRight,
              child: _metricRow(context, tokens, activeMetric),
            ),
          ),
        ],
      ),
    );
  }

  Widget _metricRow(
    BuildContext context,
    AppThemeTokens tokens,
    String metricText,
  ) {
    if (metricText.isEmpty && trailing == null) {
      return const SizedBox.shrink();
    }
    final content = Row(
      mainAxisSize: MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.end,
      children: [
        if (metricText.isNotEmpty)
          Text(
            metricText,
            maxLines: 1,
            softWrap: false,
            overflow: TextOverflow.ellipsis,
            textAlign: TextAlign.right,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: tokens.textSecondary,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        if (metricText.isNotEmpty && trailing != null)
          SizedBox(width: compact ? 3 : 4),
        if (trailing != null) Flexible(fit: FlexFit.loose, child: trailing!),
      ],
    );

    // 仅约束视觉壳最小高 28dp，不硬卡 maxHeight 避免裁切内部模型/权限按钮 40~44dp 逻辑热区。
    return DecoratedBox(
      key: const ValueKey('session-status-meta-strip'),
      decoration: AppFloatingStyle.subtleMetaStrip(tokens),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 28),
        child: Padding(
          padding: EdgeInsets.fromLTRB(
            metricText.isNotEmpty ? 10 : 6,
            0,
            trailing == null ? 10 : 0,
            0,
          ),
          child: content,
        ),
      ),
    );
  }
}
