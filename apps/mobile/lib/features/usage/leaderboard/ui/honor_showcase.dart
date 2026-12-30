import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/leaderboard_honors.dart';
import '../../../../l10n/app_text.dart';
import '../../../../l10n/domains/leaderboard_translations.dart';
import '../../../../theme/app_theme_tokens.dart';
import '../../../../widgets/app_modal_bottom_sheet.dart';
import 'badge_sculpture.dart';

typedef _Entry = ({
  String id,
  String title,
  int stage,
  double progress,
  String target,
  bool pending,
});

Map<String, _Entry> _entries(LeaderboardBadgeShowcaseModel data) {
  const levels = ['', ' I', ' II', ' III', ' IV', ' V'];
  return {
    for (final b in data.masteryBadges)
      b.id: (
        id: b.id,
        title:
            LeaderboardText.badgeName(b.id, fallback: b.name) +
            levels[b.stage.clamp(0, 5)],
        stage: b.stage,
        progress: b.progressRatio,
        target: b.progressLabel,
        pending: b.stage < 5,
      ),
    for (final b in data.challengeBadges)
      b.id: (
        id: b.id,
        title: LeaderboardText.badgeName(b.id, fallback: b.name),
        stage: b.unlocked ? 1 : 0,
        progress: b.progress.ratio,
        target: b.progress.label,
        pending: !b.unlocked,
      ),
  };
}

class HonorShowcase extends StatelessWidget {
  const HonorShowcase({
    super.key,
    required this.data,
    required this.open,
    required this.onEmpty,
    this.catalog,
  });
  final LeaderboardBadgeShowcaseModel data;
  final ValueChanged<String> open;
  final VoidCallback onEmpty;
  final LeaderboardBadgeCatalog? catalog;

  @override
  Widget build(BuildContext context) {
    final entries = _entries(data);
    _Entry? next;
    for (final item in entries.values) {
      if (item.pending &&
          item.progress >= .7 &&
          (next == null || item.progress > next.progress)) {
        next = item;
      }
    }
    final tokens = context.appThemeTokens;
    final ids = data.equippedIds;
    return Column(
      children: [
        Material(
          color: tokens.surface,
          borderRadius: BorderRadius.circular(20),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 16, horizontal: 6),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final slot in [1, 0, 2])
                  Expanded(
                    child: Builder(
                      builder: (context) {
                        final id = ids.elementAtOrNull(slot);
                        return _Slot(
                          key: ValueKey('showcase-$slot'),
                          entry: entries[id],
                          size: slot == 0 ? 82 : 64,
                          onTap: id == null || entries[id] == null
                              ? onEmpty
                              : () => open(id),
                          catalog: catalog,
                        );
                      },
                    ),
                  ),
              ],
            ),
          ),
        ),
        if (next != null) _focus(context, next),
        const SizedBox(height: 12),
      ],
    );
  }

  Widget _focus(BuildContext context, _Entry item) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Material(
        color: tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(16),
        child: InkWell(
          key: ValueKey('sprint-${item.id}'),
          onTap: () => open(item.id),
          borderRadius: BorderRadius.circular(16),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Row(
              children: [
                LeaderboardBadgeSculpture(
                  id: item.id,
                  name: item.title,
                  size: 58,
                  stage: (item.stage + 1).clamp(1, 5),
                  catalog: catalog,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        context.tr('即将解锁'),
                        style: Theme.of(context).textTheme.labelSmall,
                      ),
                      Text(
                        item.title,
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                      const SizedBox(height: 6),
                      LinearProgressIndicator(
                        value: item.progress,
                        minHeight: 4,
                        color: tokens.primary,
                        backgroundColor: tokens.surfaceWell,
                        borderRadius: BorderRadius.circular(4),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '${(item.progress * 100).floor()}% · ${item.target}',
                        style: TextStyle(
                          fontSize: 12,
                          color: tokens.textSecondary,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _Slot extends StatelessWidget {
  const _Slot({
    super.key,
    required this.entry,
    required this.size,
    required this.onTap,
    this.catalog,
  });
  final _Entry? entry;
  final double size;
  final VoidCallback onTap;
  final LeaderboardBadgeCatalog? catalog;

  @override
  Widget build(BuildContext context) {
    final item = entry;
    final tokens = context.appThemeTokens;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          SizedBox(
            height: size == 52 ? 60 : 88,
            child: Center(
              child: item == null
                  ? CustomPaint(
                      painter: _DashedRing(tokens.textMuted),
                      child: SizedBox.square(
                        dimension: size * .78,
                        child: Icon(
                          Icons.add_rounded,
                          size: 18,
                          color: tokens.textMuted,
                        ),
                      ),
                    )
                  : LeaderboardBadgeSculpture(
                      id: item.id,
                      name: item.title,
                      size: size,
                      stage: item.stage,
                      catalog: catalog,
                    ),
            ),
          ),
          const SizedBox(height: 4),
          Text(
            item?.title ?? context.tr('待陈列'),
            textAlign: TextAlign.center,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 12,
              color: item == null ? tokens.textMuted : tokens.textPrimary,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

class _DashedRing extends CustomPainter {
  const _DashedRing(this.color);
  final Color color;
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..color = color.withValues(alpha: .55);
    for (int i = 0; i < 24; i++) {
      canvas.drawArc(
        Offset.zero & size,
        i * math.pi / 12,
        math.pi / 21,
        false,
        paint,
      );
    }
  }

  @override
  bool shouldRepaint(_DashedRing old) => old.color != color;
}

Future<String?> chooseHonorReplacement(
  BuildContext context,
  LeaderboardBadgeShowcaseModel data,
  String badgeId,
  LeaderboardBadgeCatalog? catalog,
) {
  final entries = _entries(data);
  final incoming = entries[badgeId];
  if (incoming == null || data.equippedIds.length != 3) {
    return Future.value();
  }
  final ids = data.equippedIds;
  return showAppModalBottomSheet<String>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: .72,
    showDragHandle: true,
    builder: (ctx) => SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(ctx.tr('选择要替换的徽章'), style: Theme.of(ctx).textTheme.titleMedium),
          const SizedBox(height: 12),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              LeaderboardBadgeSculpture(
                id: badgeId,
                name: incoming.title,
                size: 36,
                stage: incoming.stage,
                catalog: catalog,
              ),
              const SizedBox(width: 8),
              Flexible(child: Text(incoming.title)),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (final id in [ids[1], ids[0], ids[2]])
                Expanded(
                  child: _Slot(
                    key: ValueKey('replace-$id'),
                    entry: entries[id],
                    size: 52,
                    onTap: () => Navigator.pop(ctx, id),
                    catalog: catalog,
                  ),
                ),
            ],
          ),
        ],
      ),
    ),
  );
}
