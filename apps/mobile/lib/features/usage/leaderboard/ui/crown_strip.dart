import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/leaderboard_board.dart';

import '../../../../l10n/app_text.dart';
import '../../../../l10n/domains/leaderboard_translations.dart';
import '../../../../theme/app_theme_tokens.dart';
import 'badge_sculpture.dart';

/// 全服流动王冠带（全出血横向滚动，单卡 134dp，无框浮面）。
class LeaderboardCrownStrip extends StatelessWidget {
  const LeaderboardCrownStrip({
    super.key,
    required this.crowns,
    required this.onTapCrown,
    this.catalog,
  });

  final List<LeaderboardCrownItemModel> crowns;
  final ValueChanged<LeaderboardCrownItemModel> onTapCrown;
  final LeaderboardBadgeCatalog? catalog;

  @override
  Widget build(BuildContext context) {
    if (crowns.isEmpty) return const SizedBox.shrink();
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final brandDot = isDark ? const Color(0xFFF06440) : const Color(0xFFD94E2A);
    final textScale = MediaQuery.textScalerOf(context).scale(14) / 14;
    final stripHeight = math.max(156.0, 108.0 + 52.0 * textScale);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        Padding(
          padding: const EdgeInsetsDirectional.only(top: 4, bottom: 8),
          child: Text(
            context.tr('全服流动王冠'),
            style: Theme.of(context).textTheme.labelMedium?.copyWith(
              color: tokens.textMuted,
              fontWeight: FontWeight.w600,
            ),
          ),
        ),
        SizedBox(
          height: stripHeight,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            padding: EdgeInsets.zero,
            itemCount: crowns.length,
            separatorBuilder: (_, _) => const SizedBox(width: 10),
            itemBuilder: (context, index) {
              final crown = crowns[index];
              LeaderboardCrownHolderModel? topHolder;
              for (final holder in crown.holders) {
                if (holder.isMe) {
                  topHolder = holder;
                  break;
                }
              }
              topHolder ??= crown.holders.isNotEmpty
                  ? crown.holders.first
                  : null;
              final holding = crown.myHistory?.holding == true;
              final title = LeaderboardText.crownName(
                crown.id,
                fallback: crown.name,
              );
              return RepaintBoundary(
                child: Material(
                  color: tokens.surface,
                  borderRadius: BorderRadius.circular(16),
                  child: InkWell(
                    key: ValueKey('leaderboard-crown-${crown.id}'),
                    borderRadius: BorderRadius.circular(16),
                    onTap: () => onTapCrown(crown),
                    child: SizedBox(
                      width: 134,
                      child: Padding(
                        padding: const EdgeInsets.all(8),
                        child: Column(
                          children: <Widget>[
                            SizedBox(
                              height: 76,
                              child: Center(
                                child: LeaderboardBadgeSculpture(
                                  id: crown.id,
                                  name: title,
                                  size: 68,
                                  catalog: catalog,
                                ),
                              ),
                            ),
                            const Spacer(),
                            Text(
                              title,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w700,
                                color: tokens.textPrimary,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              topHolder == null
                                  ? '--'
                                  : '${topHolder.identity.displayName} · ${topHolder.metricLabel}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 11.5,
                                color: tokens.textSecondary,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                            ),
                            Text(
                              holding
                                  ? context.tr('持有中')
                                  : crown.myHistory?.gapToSeatLabel ?? '--',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 11,
                                color: holding ? brandDot : tokens.textMuted,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              );
            },
          ),
        ),
      ],
    );
  }
}
