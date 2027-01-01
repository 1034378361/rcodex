/// UI 风格包严格校验与安全投影器（1:1 对齐 Gateway `ui-style-packs-store.ts`）。
/// - 校验 `schemaVersion == 1`、`<= 16KB`、ID 正则、递归拒绝原型键、拦截注入特征；
/// - 强制 WCAG AA 对比度守卫（正文与主按钮 ≥ 4.5:1），异常时安全回退官方 `default` 主题。
library;

import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/ui_style_pack.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

final RegExp _stylePackIdRe = RegExp(r'^[a-z0-9][a-z0-9._-]{1,47}$');
final RegExp _hexColorRe = RegExp(r'^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$');
final RegExp _forbiddenPattern = RegExp(
  r'(?:url\s*\(|expression\s*\(|image-set\s*\(|<\s*script|javascript:|backdrop-filter|@import)',
  caseSensitive: false,
);
const Set<String> _forbiddenKeys = {'__proto__', 'constructor', 'prototype'};
const double kMinWcagAaContrast = 4.5;

/// 4 套官方内置预设风格包（与 Gateway `OFFICIAL_UI_STYLE_PACK_IDS` 一一对应）。
const List<UiStylePackModel> kOfficialUiStylePacks = <UiStylePackModel>[
  UiStylePackModel(
    schemaVersion: 1,
    id: 'default',
    name: '晨光 / 暮色山径（默认）',
    description: 'rCodex 官方暖纸浅色与暖炭深色双主题',
    builtin: true,
    light: UiStylePackPalette(
      background: '#F5F4F0',
      surface: '#FFFFFF',
      surfaceMuted: '#E8E6DF',
      foreground: '#141413',
      foregroundMuted: '#514C45',
      primary: '#1B1A18',
      primaryForeground: '#FAFAFA',
      border: '#D4D2CC',
    ),
    dark: UiStylePackPalette(
      background: '#111113',
      surface: '#212126',
      surfaceMuted: '#141417',
      foreground: '#F4F4F2',
      foregroundMuted: '#B2B0B9',
      primary: '#ECEEF1',
      primaryForeground: '#0B0D0F',
      border: '#34343C',
    ),
  ),
  UiStylePackModel(
    schemaVersion: 1,
    id: 'warm-paper',
    name: '暖纸阅读',
    description: '柔和米白纸感底色与墨绿主色',
    builtin: true,
    light: UiStylePackPalette(
      background: '#F6F1E7',
      surface: '#FFFDF8',
      surfaceMuted: '#EAE2D3',
      foreground: '#1F1B16',
      foregroundMuted: '#5B5246',
      primary: '#1E5F4E',
      primaryForeground: '#FFFFFF',
      border: '#D7CCBA',
    ),
    dark: UiStylePackPalette(
      background: '#171512',
      surface: '#24201B',
      surfaceMuted: '#1D1915',
      foreground: '#F5EFE6',
      foregroundMuted: '#BFB5A6',
      primary: '#7AD9B8',
      primaryForeground: '#0D211A',
      border: '#3B342B',
    ),
  ),
  UiStylePackModel(
    schemaVersion: 1,
    id: 'geek-deep-space',
    name: '极客深空',
    description: '高清晰冷灰工作台与钴蓝强调色',
    builtin: true,
    light: UiStylePackPalette(
      background: '#F1F5F9',
      surface: '#FFFFFF',
      surfaceMuted: '#E2E8F0',
      foreground: '#0F172A',
      foregroundMuted: '#475569',
      primary: '#1D4ED8',
      primaryForeground: '#FFFFFF',
      border: '#CBD5E1',
    ),
    dark: UiStylePackPalette(
      background: '#0B1120',
      surface: '#151E32',
      surfaceMuted: '#0E1628',
      foreground: '#F1F5F9',
      foregroundMuted: '#A8B5C9',
      primary: '#60A5FA',
      primaryForeground: '#0A1628',
      border: '#263450',
    ),
  ),
  UiStylePackModel(
    schemaVersion: 1,
    id: 'high-contrast',
    name: '高对比无障碍',
    description: '强化文字与控件边界对比度',
    builtin: true,
    light: UiStylePackPalette(
      background: '#FFFFFF',
      surface: '#FFFFFF',
      surfaceMuted: '#E5E7EB',
      foreground: '#000000',
      foregroundMuted: '#262626',
      primary: '#000000',
      primaryForeground: '#FFFFFF',
      border: '#525252',
    ),
    dark: UiStylePackPalette(
      background: '#000000',
      surface: '#111111',
      surfaceMuted: '#1A1A1A',
      foreground: '#FFFFFF',
      foregroundMuted: '#E5E5E5',
      primary: '#FFFFFF',
      primaryForeground: '#000000',
      border: '#737373',
    ),
  ),
];

/// 解析 3/6 位 Hex 颜色（失败返回 `null`）。
Color? parseStylePackHexColor(String? raw) {
  final s = raw?.trim() ?? '';
  if (!_hexColorRe.hasMatch(s)) return null;
  final hex = s.substring(1);
  final full = hex.length == 3
      ? hex.split('').map((c) => '$c$c').join()
      : hex;
  final value = int.tryParse(full, radix: 16);
  if (value == null) return null;
  return Color(0xFF000000 | value);
}

/// 计算 WCAG 2.1 相对对比度（1.0 ~ 21.0）。
double computeWcagContrastRatio(Color a, Color b) {
  final la = a.computeLuminance();
  final lb = b.computeLuminance();
  final lighter = math.max(la, lb);
  final darker = math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

final class UiStylePackValidationResult {
  const UiStylePackValidationResult({
    this.pack,
    this.errors = const [],
    this.lightContrast = 0,
    this.darkContrast = 0,
    this.byteSize = 0,
  });

  final UiStylePackModel? pack;
  final List<String> errors;
  final double lightContrast;
  final double darkContrast;
  final int byteSize;

  bool get isValid => pack != null && errors.isEmpty;
}

void _scanUnsafe(Object? node, List<String> errors, String path) {
  if (node is String) {
    if (_forbiddenPattern.hasMatch(node)) {
      errors.add('字段 $path 包含被禁止的注入特征');
    }
    return;
  }
  if (node is Map) {
    for (final entry in node.entries) {
      final k = entry.key.toString();
      if (_forbiddenKeys.contains(k)) {
        errors.add('检测到禁止的原型键：$k');
        continue;
      }
      _scanUnsafe(entry.value, errors, '$path.$k');
    }
    return;
  }
  if (node is List) {
    for (var i = 0; i < node.length; i++) {
      _scanUnsafe(node[i], errors, '$path[$i]');
    }
  }
}

double _checkPalette(
  UiStylePackPalette p,
  String modeLabel,
  List<String> errors,
) {
  final fields = <String, String>{
    'background': p.background,
    'surface': p.surface,
    'surfaceMuted': p.surfaceMuted,
    'foreground': p.foreground,
    'foregroundMuted': p.foregroundMuted,
    'primary': p.primary,
    'primaryForeground': p.primaryForeground,
    'border': p.border,
  };
  final colors = <String, Color>{};
  for (final e in fields.entries) {
    final c = parseStylePackHexColor(e.value);
    if (c == null) {
      errors.add('$modeLabel.${e.key} 不是有效的 Hex 颜色（${e.value}）');
    } else {
      colors[e.key] = c;
    }
  }
  var minContrast = 21.0;
  if (colors['foreground'] != null && colors['surface'] != null) {
    final ratio = computeWcagContrastRatio(
      colors['foreground']!,
      colors['surface']!,
    );
    minContrast = math.min(minContrast, ratio);
    if (ratio < kMinWcagAaContrast) {
      errors.add(
        '$modeLabel 正文与卡片对比度 ${ratio.toStringAsFixed(2)}:1 低于 AA 4.5:1',
      );
    }
  }
  if (colors['primaryForeground'] != null && colors['primary'] != null) {
    final ratio = computeWcagContrastRatio(
      colors['primaryForeground']!,
      colors['primary']!,
    );
    minContrast = math.min(minContrast, ratio);
    if (ratio < kMinWcagAaContrast) {
      errors.add(
        '$modeLabel 主按钮对比度 ${ratio.toStringAsFixed(2)}:1 低于 AA 4.5:1',
      );
    }
  }
  return colors.isEmpty ? 0 : minContrast;
}

/// 完整校验待导入 UI 风格包 JSON 文本。
UiStylePackValidationResult validateUiStylePackJson(String rawJson) {
  final byteSize = utf8.encode(rawJson).length;
  final errors = <String>[];
  if (byteSize > kUiStylePackMaxBytes) {
    return UiStylePackValidationResult(
      errors: ['风格包体积 ${(byteSize / 1024).toStringAsFixed(1)} KB 超过 16 KB 上限'],
      byteSize: byteSize,
    );
  }
  Object? decoded;
  try {
    decoded = jsonDecode(rawJson);
  } catch (_) {
    return UiStylePackValidationResult(
      errors: const ['JSON 解析失败，请检查语法格式'],
      byteSize: byteSize,
    );
  }
  if (decoded is! Map) {
    return UiStylePackValidationResult(
      errors: const ['风格包根节点必须为 JSON 对象'],
      byteSize: byteSize,
    );
  }
  _scanUnsafe(decoded, errors, 'root');
  final map = decoded.cast<String, dynamic>();
  if (map['schemaVersion'] != 1) {
    errors.add('schemaVersion 必须为 1');
  }
  final id = map['id']?.toString().trim() ?? '';
  if (!_stylePackIdRe.hasMatch(id)) {
    errors.add('id 格式无效（需匹配 ^[a-z0-9][a-z0-9._-]{1,47}\$）');
  } else if (kOfficialUiStylePackIds.contains(id)) {
    errors.add('不可覆盖官方内置风格包 ID：$id');
  }
  final name = map['name']?.toString().trim() ?? '';
  if (name.isEmpty) {
    errors.add('name 不能为空');
  }
  final tokens = map['tokens'];
  if (tokens is! Map || tokens['light'] is! Map || tokens['dark'] is! Map) {
    errors.add('tokens.light 与 tokens.dark 均为必填对象');
    return UiStylePackValidationResult(errors: errors, byteSize: byteSize);
  }
  final UiStylePackModel pack;
  try {
    pack = UiStylePackModel.fromJson(map);
  } on FormatException catch (e) {
    errors.add(e.message);
    return UiStylePackValidationResult(errors: List.unmodifiable(errors), byteSize: byteSize);
  }
  final lightRatio = _checkPalette(pack.light, 'light', errors);
  final darkRatio = _checkPalette(pack.dark, 'dark', errors);
  return UiStylePackValidationResult(
    pack: errors.isEmpty ? pack : null,
    errors: List.unmodifiable(errors),
    lightContrast: lightRatio,
    darkContrast: darkRatio,
    byteSize: byteSize,
  );
}

/// 将已通过校验的风格包安全投影为 `RcodexDesktopTokens`（异常回退默认主题）。
RcodexDesktopTokens projectStylePackToDesktopTokens(
  UiStylePackModel? pack,
  Brightness brightness,
) {
  if (pack == null || pack.isDefault) {
    return RcodexDesktopTokens(brightness: brightness);
  }
  final palette = brightness == Brightness.dark ? pack.dark : pack.light;
  final primary = parseStylePackHexColor(palette.primary);
  if (primary == null) {
    return RcodexDesktopTokens(brightness: brightness);
  }
  return RcodexDesktopTokens(
    brightness: brightness,
    accent: DesktopAccent.custom,
    customColor: primary,
  );
}
