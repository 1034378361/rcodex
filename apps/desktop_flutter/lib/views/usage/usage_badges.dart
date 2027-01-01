import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/leaderboard_honors.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';

/// 进入成就页时再读当前工作区的徽章，刷新仅替换当前请求。
final class UsageBadges extends StatefulWidget {
  const UsageBadges({super.key, required this.data});
  final DesktopData data;
  @override
  State<UsageBadges> createState() => _UsageBadgesState();
}

class _UsageBadgesState extends State<UsageBadges> {
  Future<LeaderboardBadgeShowcaseModel?> _load() async {
    try {
      return await widget.data.api.fetchLeaderboardBadges(widget.data.endpoint);
    } catch (_) {
      return null;
    }
  }

  void _retry() {
    final next = _load();
    setState(() {
      _request = next;
    });
  }

  late Future<LeaderboardBadgeShowcaseModel?> _request = _load();
  @override
  Widget build(
    BuildContext context,
  ) => FutureBuilder<LeaderboardBadgeShowcaseModel?>(
    future: _request,
    builder: (context, snapshot) {
      final data = snapshot.data;
      if (snapshot.connectionState != ConnectionState.done) {
        return const Center(child: DesktopSpinner());
      }
      if (data == null) {
        return Column(
          children: [
            const DesktopEmpty('无法加载成就'),
            DesktopButton(onPressed: _retry, child: const Text('重试')),
          ],
        );
      }
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Text('成就馆', style: DesktopType.title),
              const SizedBox(width: 8),
              DesktopBadge('已解锁 ${data.unlockedCount}'),
              const Spacer(),
              DesktopButton.icon(
                tooltip: '刷新成就',
                onPressed: _retry,
                child: const DesktopIcon(DesktopGlyph.refresh, size: 14),
              ),
            ],
          ),
          if (data.masteryBadges.isEmpty && data.challengeBadges.isEmpty)
            const DesktopEmpty('暂无成就'),
          if (data.masteryBadges.isNotEmpty) ...[
            const SizedBox(height: 16),
            Text(
              '进化主章 · ${data.masteryUnlockedStages}/${data.masteryTotalStages}',
              style: DesktopType.ui,
            ),
            for (final b in data.masteryBadges)
              _badge(
                b.name,
                b.description,
                b.progressLabel,
                b.progressRatio,
                b.equipped ? '佩戴中' : '${b.stage}/${b.maxStage} 阶',
              ),
          ],
          if (data.challengeBadges.isNotEmpty) ...[
            const SizedBox(height: 16),
            Text(
              '挑战徽章 · ${data.challengeUnlocked}/${data.challengeTotal}',
              style: DesktopType.ui,
            ),
            for (final b in data.challengeBadges)
              _badge(
                b.name,
                b.description,
                b.progress.label,
                b.progress.ratio,
                b.equipped
                    ? '佩戴中'
                    : b.unlocked
                    ? '已解锁'
                    : '未解锁',
              ),
          ],
        ],
      );
    },
  );
  Widget _badge(
    String name,
    String description,
    String progress,
    double ratio,
    String status,
  ) => Padding(
    padding: const EdgeInsets.only(top: 10),
    child: DesktopSurface(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(child: Text(name, style: DesktopType.ui)),
              DesktopBadge(status),
            ],
          ),
          if (description.isNotEmpty)
            Text(description, style: DesktopType.caption),
          const SizedBox(height: 10),
          LinearProgressIndicator(value: ratio.clamp(0, 1)),
          if (progress.isNotEmpty) Text(progress, style: DesktopType.caption),
        ],
      ),
    ),
  );
}
