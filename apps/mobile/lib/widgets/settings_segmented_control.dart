import 'package:flutter/material.dart';
import '../theme/app_contrast.dart';

import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';

/// 有限选项的胶囊选择。空间不足时纵排，保留完整标签与触控面积。
class SettingsSegmentedControl<T> extends StatelessWidget {
  const SettingsSegmentedControl({
    super.key,
    required this.segments,
    required this.selected,
    required this.onSelectionChanged,
    this.compact = false,
  });

  final List<ButtonSegment<T>> segments;
  final Set<T> selected;
  final ValueChanged<Set<T>>? onSelectionChanged;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark =
        ThemeData.estimateBrightnessForColor(tokens.pageBackground) ==
        Brightness.dark;
    // 明暗双主题轨道统一接入凹槽令牌 surfaceWell，与画布和浮块形成清晰景深。
    final colors = SegmentColors(tokens);
    final trackColor = colors.track;
    final thumbColor = colors.selected;
    final thumbShadow = BoxShadow(
      color: tokens.shadow.withValues(alpha: isDark ? 0.24 : 0.06),
      blurRadius: 4,
      offset: const Offset(0, 1),
    );
    final outerRadius = compact
        ? BorderRadius.circular(12)
        : AppSettingsStyle.panelRadius;
    final innerRadius = compact
        ? BorderRadius.circular(9)
        : BorderRadius.circular(999);
    final innerShape = compact
        ? RoundedRectangleBorder(borderRadius: innerRadius)
        : const StadiumBorder();
    final minItemSize = compact ? const Size(44, 44) : const Size(48, 48);
    final itemPadding = compact
        ? const EdgeInsets.symmetric(horizontal: 10, vertical: 8)
        : const EdgeInsets.symmetric(horizontal: 12, vertical: 12);
    return Material(
      color: trackColor,
      borderRadius: outerRadius,
      child: Padding(
        padding: EdgeInsets.all(compact ? 3 : 4),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final scale = MediaQuery.textScalerOf(context).scale(1);
            final count = constraints.maxWidth / segments.length >= 80 * scale
                ? segments.length
                : 1;
            final width = (constraints.maxWidth - (count - 1) * 4) / count;
            return Wrap(
              spacing: 4,
              runSpacing: 4,
              children: [
                for (final segment in segments)
                  Builder(
                    builder: (context) {
                      final isSelected = selected.contains(segment.value);
                      final button = TextButton(
                        onPressed: segment.enabled && onSelectionChanged != null
                            ? () => onSelectionChanged!({segment.value})
                            : null,
                        style: TextButton.styleFrom(
                          backgroundColor: Colors.transparent,
                          foregroundColor: isSelected
                              ? colors.selectedInk
                              : colors.idleInk,
                          disabledForegroundColor: isSelected
                              ? colors.selectedInk
                              : colors.idleInk,
                          shape: innerShape,
                          minimumSize: minItemSize,
                          padding: itemPadding,
                          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                          textStyle: compact
                              ? Theme.of(
                                  context,
                                ).textTheme.labelMedium?.copyWith(
                                  fontSize: 13,
                                  fontWeight: isSelected
                                      ? FontWeight.w600
                                      : FontWeight.w500,
                                )
                              : Theme.of(
                                  context,
                                ).textTheme.labelLarge?.copyWith(
                                  fontWeight: isSelected
                                      ? FontWeight.w600
                                      : FontWeight.w500,
                                ),
                        ),
                        child: DefaultTextStyle.merge(
                          textAlign: TextAlign.center,
                          child:
                              segment.label ??
                              segment.icon ??
                              const SizedBox.shrink(),
                        ),
                      );
                      return SizedBox(
                        width: width,
                        child: Semantics(
                          selected: isSelected,
                          child: isSelected
                              ? DecoratedBox(
                                  decoration: BoxDecoration(
                                    color: thumbColor,
                                    borderRadius: innerRadius,
                                    boxShadow: <BoxShadow>[thumbShadow],
                                  ),
                                  child: button,
                                )
                              : button,
                        ),
                      );
                    },
                  ),
              ],
            );
          },
        ),
      ),
    );
  }
}
