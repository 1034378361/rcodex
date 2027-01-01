import 'package:flutter/material.dart';

import 'app_theme_tokens.dart';

/// 先按实际底色合成半透明前景，避免把透明文字当成实色校验。
double contrast(Color foreground, Color background) {
  final ink = foreground.a == 1
      ? foreground
      : Color.alphaBlend(foreground, background);
  final x = ink.computeLuminance() + .05;
  final y = background.computeLuminance() + .05;
  return x > y ? x / y : y / x;
}

Color readable(Color candidate, Color fallback, Color surface) => [
  candidate,
  fallback,
  Colors.white,
  Colors.black,
].firstWhere((c) => contrast(c, surface) >= 4.5);

/// 选中块与轨道至少 3:1，两组文字在各自底色上至少 4.5:1。
class SegmentColors {
  SegmentColors(AppThemeTokens t) : track = t.surfaceWell {
    final brand = Color.alphaBlend(t.primary, track);
    selected = contrast(brand, track) >= 3
        ? brand
        : readable(t.textPrimary, brand, track);
    selectedInk = readable(t.onDarkAction, t.textPrimary, selected);
    idleInk = readable(t.textSecondary, t.textPrimary, track);
  }
  final Color track;
  late final Color selected, selectedInk, idleInk;
}
