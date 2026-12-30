part of 'badges_view.dart';

class _BadgeGridCard extends StatelessWidget {
  const _BadgeGridCard({
    super.key,
    required this.id,
    required this.title,
    required this.subtitle,
    required this.progressRatio,
    required this.stage,
    required this.unlocked,
    required this.equipped,
    required this.updatingPins,
    required this.onTap,
    required this.onTogglePin,
    this.catalog,
  });

  final String id;
  final String title;
  final String subtitle;
  final double progressRatio;
  final int stage;
  final bool unlocked;
  final bool equipped;
  final bool updatingPins;
  final VoidCallback onTap;
  final VoidCallback onTogglePin;
  final LeaderboardBadgeCatalog? catalog;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final brandDot = tokens.primary;

    return RepaintBoundary(
      child: Material(
        color: tokens.surface,
        borderRadius: BorderRadius.circular(18),
        child: Stack(
          children: <Widget>[
            Positioned.fill(
              child: InkWell(
                borderRadius: BorderRadius.circular(18),
                onTap: onTap,
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: <Widget>[
                      LeaderboardBadgeSculpture(
                        id: id,
                        name: title,
                        size: 84,
                        stage: unlocked ? (stage > 0 ? stage : 1) : 0,
                        locked: !unlocked,
                        catalog: catalog,
                      ),
                      const SizedBox(height: 10),
                      Text(
                        title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 13.5,
                          fontWeight: FontWeight.w700,
                          color: unlocked
                              ? tokens.textPrimary
                              : tokens.textMuted,
                        ),
                      ),
                      if (subtitle.isNotEmpty) ...[
                        const SizedBox(height: 3),
                        Text(
                          subtitle,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 11,
                            color: tokens.textSecondary,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                      ],
                      const SizedBox(height: 8),
                      ClipRRect(
                        borderRadius: BorderRadius.circular(2),
                        child: LinearProgressIndicator(
                          value: progressRatio.clamp(0.0, 1.0),
                          minHeight: 2.5,
                          backgroundColor: tokens.surfaceSoft,
                          valueColor: AlwaysStoppedAnimation<Color>(
                            unlocked
                                ? brandDot
                                : tokens.textMuted.withValues(alpha: 0.45),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
            // 右上角独立 44×44dp 图钉热区，与卡片详情热区完全分离
            if (unlocked)
              PositionedDirectional(
                top: 2,
                end: 2,
                child: Semantics(
                  button: true,
                  selected: equipped,
                  label: context.tr('在榜单展示'),
                  child: Material(
                    color: Colors.transparent,
                    child: InkWell(
                      key: ValueKey('badge-pin-$id'),
                      borderRadius: BorderRadius.circular(22),
                      onTap: updatingPins ? null : onTogglePin,
                      child: SizedBox(
                        width: 44,
                        height: 44,
                        child: Icon(
                          equipped
                              ? Icons.push_pin_rounded
                              : Icons.push_pin_outlined,
                          size: 16,
                          color: equipped ? brandDot : tokens.textMuted,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
