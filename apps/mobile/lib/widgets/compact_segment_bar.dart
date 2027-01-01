import 'package:flutter/material.dart';

import '../theme/app_contrast.dart';
import '../theme/app_radius_tokens.dart';
import '../theme/app_theme_tokens.dart';

/// 异步保存时只锁定交互，保留当前选项和其它标签的可读性。
class CompactSegmentBar<T> extends StatelessWidget {
  const CompactSegmentBar({
    super.key,
    required this.options,
    required this.value,
    required this.onChanged,
    this.title,
  });
  final List<(T, String, String)> options;
  final T value;
  final ValueChanged<T>? onChanged;
  final String? title;
  @override
  Widget build(BuildContext context) {
    final colors = SegmentColors(context.appThemeTokens);
    final radius = context.appRadiusTokens.pillRadius;
    return Material(
      color: colors.track,
      borderRadius: radius,
      child: Row(
        children: [
          for (final (id, label, keyName) in options)
            Expanded(
              child: Semantics(
                button: true,
                selected: value == id,
                enabled: onChanged != null,
                label: title,
                child: InkWell(
                  key: ValueKey(keyName),
                  borderRadius: radius,
                  onTap: onChanged == null ? null : () => onChanged!(id),
                  child: Padding(
                    padding: const EdgeInsets.all(3),
                    child: Ink(
                      decoration: BoxDecoration(
                        color: value == id
                            ? colors.selected
                            : Colors.transparent,
                        borderRadius: radius,
                      ),
                      child: Container(
                        constraints: const BoxConstraints(minHeight: 38),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 8,
                        ),
                        alignment: Alignment.center,
                        child: Text(
                          label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.labelMedium
                              ?.copyWith(
                                fontSize: 12.5,
                                fontWeight: value == id
                                    ? FontWeight.w600
                                    : FontWeight.w500,
                                color: value == id
                                    ? colors.selectedInk
                                    : colors.idleInk,
                              ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
