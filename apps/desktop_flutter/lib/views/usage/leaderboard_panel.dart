/// 用量排行榜面板（对齐 Wave 3 UI 3.1 / UX 3.1）。
/// - 今日榜 / 本周榜 / 总榜、立即同步、未入榜引导横幅、昵称与隐私弹窗；
/// - 切 Gateway 清理旧态 + 异步归属校验；全数值等宽数字、零假数据。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/leaderboard_board.dart';
import 'package:rcodex_protocol/models/leaderboard_honors.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';
import 'leaderboard_profile_dialog.dart';
import 'usage_analytics_models.dart';

final class LeaderboardPanel extends StatefulWidget {
  const LeaderboardPanel({super.key, required this.data});

  final DesktopData? data;

  @override
  State<LeaderboardPanel> createState() => _LeaderboardPanelState();
}

final class _LeaderboardPanelState extends State<LeaderboardPanel> {
  LeaderboardPeriod _period = LeaderboardPeriod.today;
  LeaderboardBoardModel? _board;
  int _loadEpoch = 0;
  bool _loading = false;
  bool _syncing = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void didUpdateWidget(covariant LeaderboardPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      _board = null;
      _error = null;
      _syncing = false;
      unawaited(_load());
    }
  }

  Future<void> _load() async {
    final epoch = ++_loadEpoch;
    final data = widget.data;
    if (data == null) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final board = await data.api.fetchLeaderboardBoard(
        data.endpoint,
        period: _period,
      );
      if (!mounted || epoch != _loadEpoch || !identical(widget.data, data)) {
        return;
      }
      setState(() {
        _board = board;
        _loading = false;
      });
    } catch (e) {
      if (!mounted || epoch != _loadEpoch || !identical(widget.data, data)) {
        return;
      }
      setState(() {
        _loading = false;
        _error = '$e';
      });
    }
  }

  Future<void> _syncNow() async {
    final data = widget.data;
    if (data == null || _syncing) return;
    setState(() => _syncing = true);
    try {
      await data.api.syncLeaderboard(data.endpoint);
      if (!mounted || !identical(widget.data, data)) return;
      desktopToast(context, '已触发排行榜数据同步', tone: DesktopTone.success);
      await _load();
    } catch (e) {
      if (mounted && identical(widget.data, data)) {
        desktopToast(context, '同步失败：$e');
      }
    } finally {
      if (mounted && identical(widget.data, data)) {
        setState(() => _syncing = false);
      }
    }
  }

  Future<void> _openProfile() async {
    final data = widget.data;
    if (data == null) return;
    final me = _board?.me;
    final updated = await showLeaderboardProfileDialog(
      context,
      data: data,
      initialDisplayName: me?.identity.displayName ?? '',
      initialPublicOptIn: me?.publicOptIn ?? false,
    );
    if (updated == true && mounted && identical(widget.data, data)) {
      await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (widget.data == null) return const SizedBox.shrink();
    final board = _board;
    final danger = tokens.semantic(DesktopTone.danger);
    final warning = tokens.semantic(DesktopTone.warning);

    return DesktopSurface(
      elevation: DesktopElevation.l2,
      radius: DesktopRadius.xxl,
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 8,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              const Text('用量排行榜', style: DesktopType.title),
              Wrap(
                spacing: 8,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  DesktopSegmentedControl<LeaderboardPeriod>(
                    value: _period,
                    onChanged: (next) {
                      if (_period == next) return;
                      setState(() {
                        _period = next;
                        _board = null;
                      });
                      unawaited(_load());
                    },
                    options: const [
                      (
                        value: LeaderboardPeriod.today,
                        label: '今日榜',
                        icon: null,
                      ),
                      (value: LeaderboardPeriod.week, label: '本周榜', icon: null),
                      (value: LeaderboardPeriod.all, label: '总榜', icon: null),
                    ],
                  ),
                  DesktopButton(
                    height: 28,
                    kind: DesktopButtonKind.secondary,
                    onPressed: _syncing ? null : _syncNow,
                    child: Text(_syncing ? '同步中…' : '立即同步'),
                  ),
                  DesktopButton(
                    height: 28,
                    kind: DesktopButtonKind.secondary,
                    onPressed: _openProfile,
                    child: const Text('资料与隐私'),
                  ),
                ],
              ),
            ],
          ),
          if (board != null && board.me?.publicOptIn == false) ...[
            const SizedBox(height: 10),
            DesktopSurface(
              elevation: DesktopElevation.well,
              radius: DesktopRadius.lg,
              padding: const EdgeInsets.all(12),
              child: Row(
                children: [
                  DesktopIcon(
                    DesktopGlyph.sparkles,
                    size: 15,
                    color: warning.foreground,
                  ),
                  const SizedBox(width: 8),
                  const Expanded(
                    child: Text(
                      '当前未公开参与排行榜，设置昵称后可随时入榜或退出。',
                      style: DesktopType.caption,
                    ),
                  ),
                  DesktopButton(
                    height: 28,
                    kind: DesktopButtonKind.primary,
                    onPressed: _openProfile,
                    child: const Text('参与排行榜'),
                  ),
                ],
              ),
            ),
          ],
          if (_error != null) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: danger.soft,
                borderRadius: BorderRadius.circular(DesktopRadius.md),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      '排行榜暂不可用：$_error',
                      style: DesktopType.caption.copyWith(
                        color: danger.foreground,
                      ),
                    ),
                  ),
                  DesktopButton(
                    height: 24,
                    kind: DesktopButtonKind.secondary,
                    onPressed: _load,
                    child: const Text('重试'),
                  ),
                ],
              ),
            ),
          ] else if (_loading && board == null) ...[
            const SizedBox(height: 12),
            const DesktopLoading(rows: 3),
          ] else if (board != null && board.items.isEmpty) ...[
            const SizedBox(height: 12),
            const DesktopEmpty('当前周期暂无上榜数据'),
          ] else if (board != null) ...[
            const SizedBox(height: 12),
            for (final row in board.items)
              Container(
                margin: const EdgeInsets.only(bottom: 4),
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 8,
                ),
                decoration: BoxDecoration(
                  color: row.isMe
                      ? tokens.primary.withValues(alpha: 0.08)
                      : Colors.transparent,
                  borderRadius: BorderRadius.circular(DesktopRadius.md),
                  border: row.isMe
                      ? Border(
                          left: BorderSide(color: tokens.primary, width: 2),
                        )
                      : null,
                ),
                child: Row(
                  children: [
                    SizedBox(
                      width: 28,
                      child: Text(
                        '#${row.rank}',
                        style: DesktopType.caption.copyWith(
                          fontFeatures: DesktopType.figures,
                          fontWeight: FontWeight.w600,
                          color: row.rank <= 3
                              ? warning.foreground
                              : tokens.textMuted,
                        ),
                      ),
                    ),
                    Expanded(
                      child: Text(
                        row.identity.displayName + (row.isMe ? '（我）' : ''),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.ui,
                      ),
                    ),
                    Text(
                      formatCompactTokens(row.totalTokens),
                      style: DesktopType.caption.copyWith(
                        fontFeatures: DesktopType.figures,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(width: 12),
                    SizedBox(
                      width: 52,
                      child: Text(
                        row.cacheHitPercent != null
                            ? '${row.cacheHitPercent}%'
                            : '—',
                        textAlign: TextAlign.right,
                        style: DesktopType.micro.copyWith(
                          fontFeatures: DesktopType.figures,
                          color: tokens.textMuted,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ],
      ),
    );
  }
}
