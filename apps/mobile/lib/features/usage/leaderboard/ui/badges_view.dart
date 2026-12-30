import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/leaderboard_honors.dart';

import '../../../../l10n/app_text.dart';
import '../../../../l10n/domains/leaderboard_translations.dart';
import '../../../../theme/app_motion.dart';
import '../../../../theme/app_theme_tokens.dart';
import '../../../../widgets/settings_segmented_control.dart';
import '../../../../widgets/settings_surface.dart';
import '../state/badges_controller.dart';
import '../state/board_controller.dart';
import 'badge_sculpture.dart';
import 'honor_showcase.dart';

part 'badge_grid_card.dart';

/// 成就馆视图：响应式 2/3/4 列网格、右上独立 44×44 图钉热区、筛选与全状态兜底。
class LeaderboardBadgesView extends StatelessWidget {
  const LeaderboardBadgesView({
    super.key,
    required this.controller,
    required this.onTapMasteryBadge,
    required this.onTapChallengeBadge,
    required this.onTogglePin,
    required this.onTapEnableJoin,
    required this.onBackToPersonal,
    this.catalog,
  });

  final LeaderboardBadgesController controller;
  final ValueChanged<LeaderboardMasteryBadgeModel> onTapMasteryBadge;
  final ValueChanged<LeaderboardChallengeBadgeModel> onTapChallengeBadge;
  final ValueChanged<String> onTogglePin;
  final VoidCallback onTapEnableJoin;
  final VoidCallback onBackToPersonal;
  final LeaderboardBadgeCatalog? catalog;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final status = controller.status;
    final showcase = controller.showcase;

    if (status == LeaderboardLoadStatus.unsupported) {
      return SettingsSurface(
        borderRadius: BorderRadius.circular(20),
        padding: const EdgeInsets.all(24),
        child: Column(
          children: <Widget>[
            Icon(
              Icons.workspace_premium_outlined,
              size: 34,
              color: tokens.textMuted,
            ),
            const SizedBox(height: 10),
            Text(
              context.tr('当前服务端暂未启用排行榜功能'),
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.titleSmall?.copyWith(
                color: tokens.textPrimary,
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 14),
            FilledButton.tonal(
              onPressed: onBackToPersonal,
              style: FilledButton.styleFrom(minimumSize: const Size(140, 44)),
              child: Text(context.tr('返回个人统计')),
            ),
          ],
        ),
      );
    }

    if (controller.telemetryDisabled) {
      return SettingsSurface(
        borderRadius: BorderRadius.circular(20),
        padding: const EdgeInsets.all(24),
        child: Column(
          children: <Widget>[
            Icon(
              Icons.workspace_premium_outlined,
              size: 34,
              color: tokens.textMuted,
            ),
            const SizedBox(height: 10),
            Text(
              context.tr('开启匿名统计后自动结算成就'),
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.titleSmall?.copyWith(
                color: tokens.textPrimary,
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 14),
            FilledButton(
              key: const ValueKey('badges-enable-join-btn'),
              onPressed: onTapEnableJoin,
              style: FilledButton.styleFrom(minimumSize: const Size(160, 44)),
              child: Text(context.tr('开启并加入公开榜')),
            ),
          ],
        ),
      );
    }

    if ((status == LeaderboardLoadStatus.loading ||
            status == LeaderboardLoadStatus.idle) &&
        showcase == null) {
      return const _BadgesSkeleton();
    }

    if (status == LeaderboardLoadStatus.error && showcase == null) {
      return SettingsSurface(
        borderRadius: BorderRadius.circular(20),
        padding: const EdgeInsets.all(24),
        child: Column(
          children: <Widget>[
            Icon(Icons.cloud_off_rounded, size: 34, color: tokens.danger),
            const SizedBox(height: 10),
            Text(
              controller.errorMessage ?? context.tr('暂时无法连接榜单服务'),
              textAlign: TextAlign.center,
              style: Theme.of(
                context,
              ).textTheme.bodyMedium?.copyWith(color: tokens.textSecondary),
            ),
            const SizedBox(height: 14),
            FilledButton(
              onPressed: () => controller.load(forceRefresh: true),
              style: FilledButton.styleFrom(minimumSize: const Size(120, 44)),
              child: Text(context.tr('重试')),
            ),
          ],
        ),
      );
    }

    final data = showcase!;
    final masteryList = controller.filteredMasteryBadges;
    final challengeList = controller.filteredChallengeBadges;
    final emptyFiltered = masteryList.isEmpty && challengeList.isEmpty;

    return LayoutBuilder(
      builder: (context, constraints) {
        late BuildContext filterContext;
        final columns = constraints.maxWidth >= 840
            ? 4
            : constraints.maxWidth >= 600
            ? 3
            : 2;
        final textScale = MediaQuery.textScalerOf(context).scale(14) / 14;
        final tileHeight = math.max(192.0, 144.0 + 52.0 * textScale);

        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            HonorShowcase(
              data: data,
              catalog: catalog,
              open: (id) {
                for (final b in data.masteryBadges) {
                  if (b.id == id) return onTapMasteryBadge(b);
                }
                for (final b in data.challengeBadges) {
                  if (b.id == id) return onTapChallengeBadge(b);
                }
              },
              onEmpty: () {
                controller.setFilter(LeaderboardBadgeFilter.unlocked);
                Scrollable.ensureVisible(
                  filterContext,
                  duration: AppMotion.resolve(context, AppMotion.standard),
                );
              },
            ),
            Text(
              LeaderboardText.badgesOverview(
                masteryUnlocked: data.masteryUnlockedStages,
                masteryTotal: data.masteryTotalStages,
                challengeUnlocked: data.challengeUnlocked,
                challengeTotal: data.challengeTotal,
                equippedCount: data.equippedIds.length,
              ),
              style: Theme.of(context).textTheme.labelMedium?.copyWith(
                color: tokens.textSecondary,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
            const SizedBox(height: 10),
            Builder(
              builder: (anchor) {
                filterContext = anchor;
                return SettingsSegmentedControl<LeaderboardBadgeFilter>(
                  key: const ValueKey('badges-filter-segmented'),
                  compact: true,
                  segments: <ButtonSegment<LeaderboardBadgeFilter>>[
                    ButtonSegment<LeaderboardBadgeFilter>(
                      value: LeaderboardBadgeFilter.all,
                      label: Text(context.tr('全部')),
                    ),
                    ButtonSegment<LeaderboardBadgeFilter>(
                      value: LeaderboardBadgeFilter.unlocked,
                      label: Text(context.tr('已解锁')),
                    ),
                    ButtonSegment<LeaderboardBadgeFilter>(
                      value: LeaderboardBadgeFilter.locked,
                      label: Text(context.tr('未解锁')),
                    ),
                  ],
                  selected: <LeaderboardBadgeFilter>{controller.filter},
                  onSelectionChanged: (set) {
                    if (set.isNotEmpty) controller.setFilter(set.first);
                  },
                );
              },
            ),
            const SizedBox(height: 14),

            if (emptyFiltered)
              SettingsSurface(
                borderRadius: BorderRadius.circular(20),
                padding: const EdgeInsets.all(24),
                child: Column(
                  children: <Widget>[
                    Text(
                      context.tr('暂无符合条件的徽章'),
                      style: Theme.of(context).textTheme.titleSmall?.copyWith(
                        color: tokens.textPrimary,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 12),
                    FilledButton.tonal(
                      onPressed: () =>
                          controller.setFilter(LeaderboardBadgeFilter.all),
                      style: FilledButton.styleFrom(
                        minimumSize: const Size(120, 44),
                      ),
                      child: Text(context.tr('查看全部')),
                    ),
                  ],
                ),
              )
            else ...[
              if (masteryList.isNotEmpty) ...[
                Text(
                  context.tr('进化主章'),
                  style: Theme.of(context).textTheme.labelMedium?.copyWith(
                    color: tokens.textMuted,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 8),
                _buildGrid(
                  columns: columns,
                  tileHeight: tileHeight,
                  children: <Widget>[
                    for (final badge in masteryList)
                      _BadgeGridCard(
                        key: ValueKey('badge-card-${badge.id}'),
                        id: badge.id,
                        title: badge.stage > 0
                            ? '${LeaderboardText.badgeName(badge.id, fallback: badge.name)} ${_numeral(badge.stage)}'
                            : LeaderboardText.badgeName(
                                badge.id,
                                fallback: badge.name,
                              ),
                        subtitle: badge.progressLabel,
                        progressRatio: badge.progressRatio,
                        stage: badge.stage,
                        unlocked: badge.unlocked,
                        equipped: badge.equipped,
                        updatingPins: controller.updatingPins,
                        onTap: () => onTapMasteryBadge(badge),
                        onTogglePin: () => onTogglePin(badge.id),
                        catalog: catalog,
                      ),
                  ],
                ),
              ],
              if (challengeList.isNotEmpty) ...[
                const SizedBox(height: 14),
                Text(
                  context.tr('复合挑战'),
                  style: Theme.of(context).textTheme.labelMedium?.copyWith(
                    color: tokens.textMuted,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 8),
                _buildGrid(
                  columns: columns,
                  tileHeight: tileHeight,
                  children: <Widget>[
                    for (final badge in challengeList)
                      _BadgeGridCard(
                        key: ValueKey('badge-card-${badge.id}'),
                        id: badge.id,
                        title: LeaderboardText.badgeName(
                          badge.id,
                          fallback: badge.name,
                        ),
                        subtitle: badge.progress.label,
                        progressRatio: badge.unlocked
                            ? 1.0
                            : badge.progress.ratio,
                        stage: badge.unlocked ? 1 : 0,
                        unlocked: badge.unlocked,
                        equipped: badge.equipped,
                        updatingPins: controller.updatingPins,
                        onTap: () => onTapChallengeBadge(badge),
                        onTogglePin: () => onTogglePin(badge.id),
                        catalog: catalog,
                      ),
                  ],
                ),
              ],
            ],
          ],
        );
      },
    );
  }

  Widget _buildGrid({
    required int columns,
    required double tileHeight,
    required List<Widget> children,
  }) {
    return GridView(
      gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
        crossAxisCount: columns,
        mainAxisSpacing: 10,
        crossAxisSpacing: 10,
        mainAxisExtent: tileHeight,
      ),
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      children: children,
    );
  }
}

class _BadgesSkeleton extends StatefulWidget {
  const _BadgesSkeleton();

  @override
  State<_BadgesSkeleton> createState() => _BadgesSkeletonState();
}

class _BadgesSkeletonState extends State<_BadgesSkeleton>
    with SingleTickerProviderStateMixin {
  late final AnimationController _pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
    value: 0.6,
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (AppMotion.shouldRunAmbientLoop(context)) {
      if (!_pulse.isAnimating) _pulse.repeat(reverse: true);
    } else {
      _pulse.stop();
      _pulse.value = 0.6;
    }
  }

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return AnimatedBuilder(
      animation: _pulse,
      builder: (context, child) =>
          Opacity(opacity: 0.45 + _pulse.value * 0.3, child: child),
      child: GridView.count(
        crossAxisCount: 2,
        mainAxisSpacing: 10,
        crossAxisSpacing: 10,
        childAspectRatio: 0.92,
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        children: List<Widget>.generate(
          6,
          (_) => Container(
            decoration: BoxDecoration(
              color: tokens.surface,
              borderRadius: BorderRadius.circular(18),
            ),
          ),
        ),
      ),
    );
  }
}

String _numeral(int stage) {
  const list = <String>['', 'I', 'II', 'III', 'IV', 'V'];
  return stage >= 1 && stage <= 5 ? list[stage] : '$stage';
}
