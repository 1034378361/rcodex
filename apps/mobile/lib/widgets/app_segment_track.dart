import '../theme/app_elevation_tokens.dart';
import '../theme/app_radius_tokens.dart';
import 'package:flutter/material.dart';
import '../theme/app_contrast.dart';
import '../theme/app_theme_tokens.dart';

/// 两段轨道只绘制 38dp，手势和读屏节点覆盖整行。
class AppSegmentTrack extends StatelessWidget {
  const AppSegmentTrack({
    super.key,
    required this.second,
    required this.labels,
    required this.onChanged,
    this.secondEnabled = true,
    this.icons,
  });
  final bool second, secondEnabled;
  final (String, String) labels;
  final (IconData, IconData)? icons;
  final ValueChanged<bool>? onChanged;
  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final r = context.appRadiusTokens;
    final colors = SegmentColors(t);
    Widget segment(bool right) {
      final selected = second == right;
      final enabled = onChanged != null && (!right || secondEnabled);
      final ink = selected ? colors.selectedInk : colors.idleInk;
      final icon = right ? icons?.$2 : icons?.$1;
      return Expanded(
        child: Semantics(
          button: true,
          selected: selected,
          enabled: enabled,
          child: InkWell(
            borderRadius: r.smRadius,
            onTap: enabled ? () => onChanged!(right) : null,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  if (icon != null) ...[
                    Icon(icon, size: 16, color: ink),
                    const SizedBox(width: 5),
                  ],
                  Flexible(
                    child: Text(
                      right ? labels.$2 : labels.$1,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: selected
                            ? FontWeight.w600
                            : FontWeight.w500,
                        color: ink,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    return SizedBox(
      height: 44,
      child: Material(
        type: MaterialType.transparency,
        child: Stack(
          alignment: Alignment.center,
          children: [
            Container(
              height: 38,
              padding: const EdgeInsets.all(3),
              decoration: AppElevationTokens.decoration(
                t,
                AppElevationLevel.well,
                radii: r,
              ),
              child: AnimatedAlign(
                duration: MediaQuery.disableAnimationsOf(context)
                    ? Duration.zero
                    : const Duration(milliseconds: 180),
                curve: Curves.easeOutCubic,
                alignment: second
                    ? AlignmentDirectional.centerEnd
                    : AlignmentDirectional.centerStart,
                child: FractionallySizedBox(
                  widthFactor: .5,
                  heightFactor: 1,
                  child: DecoratedBox(
                    decoration: AppElevationTokens.decoration(
                      t,
                      AppElevationLevel.l3,
                      color: colors.selected,
                      radius: r.smRadius,
                    ),
                  ),
                ),
              ),
            ),
            Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [segment(false), segment(true)],
            ),
          ],
        ),
      ),
    );
  }
}
