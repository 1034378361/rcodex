/// 外观设置面板卡片原语（三联微缩主题卡与双色调风格包卡，从 `settings_appearance_panel.dart` 拆出保 ≤500 行）。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/ui_style_pack.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'ui_style_pack_validator.dart';

final class SettingsThemeMiniCard extends StatelessWidget {
  const SettingsThemeMiniCard({
    super.key,
    required this.label,
    required this.mode,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final ThemeMode mode;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final lightBg = tokens.dark ? tokens.textPrimary : tokens.surfaceL2;
    final darkBg = tokens.dark ? tokens.surfaceL0 : tokens.textPrimary;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: Container(
        constraints: const BoxConstraints(minHeight: 88),
        padding: const EdgeInsets.all(8),
        decoration: BoxDecoration(
          color: selected
              ? tokens.surfaceWell
              : tokens.surfaceWell.withValues(alpha: 0.50),
          borderRadius: BorderRadius.circular(12),
          border: selected
              ? Border.all(
                  color: tokens.primary.withValues(alpha: 0.75),
                  width: 1.5,
                )
              : null,
        ),
        child: Column(
          children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(6),
              child: SizedBox(
                height: 46,
                child: Row(
                  children: [
                    if (mode == ThemeMode.system) ...[
                      Expanded(child: ColoredBox(color: lightBg)),
                      Expanded(child: ColoredBox(color: darkBg)),
                    ] else
                      Expanded(
                        child: ColoredBox(
                          color: mode == ThemeMode.dark ? darkBg : lightBg,
                        ),
                      ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 6),
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(
                  label,
                  style: DesktopType.caption.copyWith(
                    fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
                    color: tokens.textPrimary,
                  ),
                ),
                if (selected) ...[
                  const SizedBox(width: 4),
                  DesktopIcon(
                    DesktopGlyph.check,
                    size: 12,
                    color: tokens.brandDot,
                  ),
                ],
              ],
            ),
          ],
        ),
      ),
    );
  }
}

final class SettingsStylePackCard extends StatelessWidget {
  const SettingsStylePackCard({
    super.key,
    required this.pack,
    required this.selected,
    required this.onTap,
    this.onDelete,
  });

  final UiStylePackModel pack;
  final bool selected;
  final VoidCallback onTap;
  final VoidCallback? onDelete;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    Color c(String hex, Color fallback) =>
        parseStylePackHexColor(hex) ?? fallback;
    return DesktopSurface(
      elevation: DesktopElevation.l2,
      radius: DesktopRadius.xl,
      padding: const EdgeInsets.all(12),
      onTap: onTap,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(6),
            child: SizedBox(
              height: 24,
              child: Row(
                children: [
                  Expanded(
                    child: ColoredBox(
                      color: c(pack.light.background, tokens.surfaceL0),
                    ),
                  ),
                  Expanded(
                    child: ColoredBox(
                      color: c(pack.light.surface, tokens.surfaceL2),
                    ),
                  ),
                  Expanded(
                    child: ColoredBox(
                      color: c(pack.light.primary, tokens.primary),
                    ),
                  ),
                  Expanded(
                    child: ColoredBox(
                      color: c(pack.dark.background, tokens.surfaceL0),
                    ),
                  ),
                  Expanded(
                    child: ColoredBox(
                      color: c(pack.dark.surface, tokens.surfaceL2),
                    ),
                  ),
                  Expanded(
                    child: ColoredBox(
                      color: c(pack.dark.primary, tokens.primary),
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: Text(
                  pack.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.caption.copyWith(
                    fontWeight: FontWeight.w600,
                    color: tokens.textPrimary,
                  ),
                ),
              ),
              if (selected)
                DesktopIcon(
                  DesktopGlyph.check,
                  size: 13,
                  color: tokens.brandDot,
                ),
              if (onDelete != null)
                DesktopButton.icon(
                  tooltip: '删除风格包',
                  size: 22,
                  onPressed: onDelete,
                  child: DesktopIcon(
                    DesktopGlyph.close,
                    size: 11,
                    color: tokens.textMuted,
                  ),
                ),
            ],
          ),
          const SizedBox(height: 2),
          Text(
            pack.builtin ? '官方' : '自定义',
            style: DesktopType.micro.copyWith(color: tokens.textMuted),
          ),
        ],
      ),
    );
  }
}
