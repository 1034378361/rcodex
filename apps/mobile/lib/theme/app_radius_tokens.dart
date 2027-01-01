import 'dart:math' as math;
import 'dart:ui' show lerpDouble;

import 'package:flutter/material.dart';

@immutable
class AppRadiusTokens extends ThemeExtension<AppRadiusTokens> {
  const AppRadiusTokens._(
    this.xs,
    this.sm,
    this.md,
    this.lg,
    this.xl,
    this.sheet,
  );
  static const standard = AppRadiusTokens._(6, 8, 12, 16, 20, 24);
  factory AppRadiusTokens.fromPack(String? radius) => switch (radius) {
    'sharp' => const AppRadiusTokens._(4, 6, 8, 12, 16, 20),
    'soft' => const AppRadiusTokens._(8, 10, 14, 18, 22, 26),
    'pill' => const AppRadiusTokens._(10, 12, 16, 20, 24, 28),
    _ => standard,
  };
  final double xs, sm, md, lg, xl, sheet;
  double get pill => 999;
  BorderRadius get xsRadius => BorderRadius.circular(xs);
  BorderRadius get smRadius => BorderRadius.circular(sm);
  BorderRadius get mdRadius => BorderRadius.circular(md);
  BorderRadius get lgRadius => BorderRadius.circular(lg);
  BorderRadius get xlRadius => BorderRadius.circular(xl);
  BorderRadius get sheetRadius => BorderRadius.circular(sheet);
  BorderRadius get pillRadius => BorderRadius.circular(pill);
  double concentric(double outer, double inset) => math.max(xs, outer - inset);
  @override
  AppRadiusTokens copyWith({
    double? xs,
    double? sm,
    double? md,
    double? lg,
    double? xl,
    double? sheet,
  }) => AppRadiusTokens._(
    xs ?? this.xs,
    sm ?? this.sm,
    md ?? this.md,
    lg ?? this.lg,
    xl ?? this.xl,
    math.max(20, sheet ?? this.sheet),
  );
  @override
  AppRadiusTokens lerp(AppRadiusTokens? other, double t) {
    if (other == null || identical(this, other)) return this;
    double mix(double a, double b) => lerpDouble(a, b, t)!;
    return copyWith(
      xs: mix(xs, other.xs),
      sm: mix(sm, other.sm),
      md: mix(md, other.md),
      lg: mix(lg, other.lg),
      xl: mix(xl, other.xl),
      sheet: mix(sheet, other.sheet),
    );
  }
}

extension RadiusContext on BuildContext {
  AppRadiusTokens get appRadiusTokens =>
      Theme.of(this).extension<AppRadiusTokens>() ?? AppRadiusTokens.standard;
}
