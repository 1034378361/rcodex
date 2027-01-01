import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../features/botgroups/ui/botgroup_hit_targets.dart';
import '../l10n/app_text.dart';
import '../theme/app_modal_style.dart';
import '../theme/app_theme_tokens.dart';
import 'app_modal_bottom_sheet.dart';

enum DeliveryChipKind { steered, fallback, queued }

class DeliveryChipItem {
  const DeliveryChipItem({
    this.icon,
    this.foreground,
    this.background,
    required this.kind,
    required this.shortText,
    required this.fullText,
    required this.explanation,
  });

  final IconData? icon;
  final Color? foreground, background;
  final DeliveryChipKind kind;
  final String shortText;
  final String fullText;
  final String explanation;
}

/// 群聊与智能体共用的消息投递状态，点击查看投递时的说明。
class MessageDeliveryBadges extends StatelessWidget {
  const MessageDeliveryBadges({
    super.key,
    this.compact = false,
    required this.keyPrefix,
    this.details,
    required this.chips,
  });

  final VoidCallback? details;
  final bool compact;
  final String keyPrefix;
  final List<DeliveryChipItem> chips;

  @override
  Widget build(BuildContext context) {
    if (chips.isEmpty) return const SizedBox.shrink();

    final tokens = context.appThemeTokens;
    final singleMode = chips.length == 1;
    final visibleChips = chips.take(2).toList(growable: false);
    final hiddenCount = chips.length - visibleChips.length;

    Color fgColor(DeliveryChipKind kind) => switch (kind) {
      DeliveryChipKind.steered => tokens.primary,
      DeliveryChipKind.fallback => tokens.warningText,
      DeliveryChipKind.queued => tokens.textSecondary,
    };

    Color bgColor(DeliveryChipKind kind) => switch (kind) {
      DeliveryChipKind.steered => tokens.primarySoft,
      DeliveryChipKind.fallback => tokens.warningSoft,
      DeliveryChipKind.queued => tokens.surfaceSoft,
    };

    final textStyle = Theme.of(context).textTheme.labelSmall?.copyWith(
      fontSize: 11,
      height: compact ? 1.15 : null,
      fontWeight: FontWeight.w600,
    );

    final content = Wrap(
      alignment: WrapAlignment.end,
      spacing: 6,
      runSpacing: 4,
      children: [
        for (final chip in visibleChips)
          Container(
            padding: EdgeInsets.symmetric(
              horizontal: 8,
              vertical: compact ? 2 : 3,
            ),
            decoration: BoxDecoration(
              color: chip.background ?? bgColor(chip.kind),
              borderRadius: BorderRadius.circular(999),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  chip.icon ??
                      (chip.kind == DeliveryChipKind.steered
                          ? Icons.bolt_rounded
                          : Icons.hourglass_top_rounded),
                  size: 12,
                  color: chip.foreground ?? fgColor(chip.kind),
                ),
                const SizedBox(width: 4),
                Text(
                  singleMode ? chip.fullText : chip.shortText,
                  style: textStyle?.copyWith(
                    color: chip.foreground ?? fgColor(chip.kind),
                  ),
                ),
              ],
            ),
          ),
        if (hiddenCount > 0)
          Container(
            padding: EdgeInsets.symmetric(
              horizontal: 8,
              vertical: compact ? 2 : 3,
            ),
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: BorderRadius.circular(999),
            ),
            child: Text(
              '+$hiddenCount',
              style: textStyle?.copyWith(
                color: tokens.textSecondary,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
      ],
    );

    if (compact) {
      // 限制紧凑芯片最大放大至 1.15×：1.0× 严格 <= 22dp，1.15× 放宽至 24dp 防止裁字。
      final clampedScale = MediaQuery.textScalerOf(
        context,
      ).scale(1).clamp(1.0, 1.15);
      final double compactHeight = clampedScale <= 1.0
          ? 22
          : (22 + ((clampedScale - 1.0) / 0.15) * 2).clamp(22.0, 24.0);
      final double hitHeight = math.max(44.0, compactHeight);
      return MediaQuery.withClampedTextScaling(
        maxScaleFactor: 1.15,
        child: Padding(
          key: ValueKey('$keyPrefix-delivery-badges'),
          padding: EdgeInsets.zero,
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              IgnorePointer(
                child: ConstrainedBox(
                  constraints: BoxConstraints(
                    minWidth: 44,
                    maxHeight: compactHeight,
                  ),
                  child: Align(
                    alignment: Alignment.centerRight,
                    widthFactor: 1,
                    heightFactor: 1,
                    child: content,
                  ),
                ),
              ),
              // 与操作按钮保持一致，热区仅向下借用行间留白，不向上探入正文区。
              Positioned(
                left: 0,
                right: 0,
                top: 0,
                height: hitHeight,
                child: MessageHitTarget(
                  visibleHeight: compactHeight,
                  child: Semantics(
                    button: true,
                    label: context.tr('消息投递状态说明'),
                    child: GestureDetector(
                      key: ValueKey('$keyPrefix-delivery-badges-hit'),
                      behavior: HitTestBehavior.opaque,
                      onTap:
                          details ??
                          () => _showDeliveryDetailsSheet(context, chips),
                      child: const SizedBox.expand(),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      );
    }

    return Padding(
      key: ValueKey('$keyPrefix-delivery-badges'),
      padding: const EdgeInsets.only(top: 5),
      child: Semantics(
        button: true,
        label: context.tr('消息投递状态说明'),
        child: InkWell(
          key: ValueKey('$keyPrefix-delivery-badges-hit'),
          borderRadius: BorderRadius.circular(999),
          onTap: details ?? () => _showDeliveryDetailsSheet(context, chips),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            child: Align(
              alignment: Alignment.centerRight,
              widthFactor: 1,
              heightFactor: 1,
              child: content,
            ),
          ),
        ),
      ),
    );
  }

  Future<void> _showDeliveryDetailsSheet(
    BuildContext context,
    List<DeliveryChipItem> chips,
  ) {
    final tokens = context.appThemeTokens;
    return showAppModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      maxHeightRatio: AppModalStyle.lightMenuSheetMaxHeightRatio,
      builder: (sheetCtx) => SingleChildScrollView(
        key: ValueKey('$keyPrefix-delivery-details-sheet'),
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              context.tr('消息投递状态说明'),
              style: Theme.of(
                context,
              ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 12),
            for (var i = 0; i < chips.length; i += 1) ...[
              if (i > 0) const SizedBox(height: 10),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(
                    chips[i].kind == DeliveryChipKind.steered
                        ? Icons.bolt_rounded
                        : Icons.hourglass_top_rounded,
                    size: 16,
                    color: chips[i].kind == DeliveryChipKind.steered
                        ? tokens.primary
                        : chips[i].kind == DeliveryChipKind.fallback
                        ? tokens.warningText
                        : tokens.textSecondary,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          chips[i].fullText,
                          style: Theme.of(context).textTheme.bodyMedium
                              ?.copyWith(fontWeight: FontWeight.w600),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          chips[i].explanation,
                          style: Theme.of(context).textTheme.bodySmall
                              ?.copyWith(color: tokens.textSecondary),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}
