/// 遥测与榜单隐私设置卡片（复用 `gateway_api_leaderboard.dart`，对齐 Wave 3 UI 1.3）。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/leaderboard_settings.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';

final class TelemetrySettingsCard extends StatefulWidget {
  const TelemetrySettingsCard({super.key, required this.data});

  final DesktopData? data;

  @override
  State<TelemetrySettingsCard> createState() => _TelemetrySettingsCardState();
}

final class _TelemetrySettingsCardState extends State<TelemetrySettingsCard> {
  UsageReportSettingsModel? _settings;
  bool _loading = false;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    if (widget.data != null) unawaited(_load());
  }

  @override
  void didUpdateWidget(covariant TelemetrySettingsCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data) && widget.data != null) {
      unawaited(_load());
    }
  }

  Future<void> _load() async {
    final data = widget.data;
    if (data == null) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await desktopSharedApi(data)
          .fetchUsageReportSettings(data.endpoint);
      if (!mounted || !identical(widget.data, data)) return;
      setState(() => _settings = res);
    } catch (err) {
      if (mounted) setState(() => _error = '加载统计偏好失败：$err');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _patch({bool? enabled, int? intervalMinutes}) async {
    final data = widget.data;
    if (data == null || _saving || (_settings?.lockedByEnv ?? false)) return;
    setState(() => _saving = true);
    try {
      final updated = await desktopSharedApi(data).updateUsageReportSettings(
        data.endpoint,
        UsageReportPatchInput(
          enabled: enabled,
          tokenReportIntervalMinutes: intervalMinutes,
        ),
      );
      if (mounted) setState(() => _settings = updated);
    } catch (err) {
      if (mounted) desktopToast(context, '更新失败：$err');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  String _intervalLabel(int minutes) => switch (minutes) {
    60 => '每 1 小时',
    180 => '每 3 小时',
    360 => '每 6 小时',
    1440 => '每天 1 次',
    _ => '每 $minutes 分钟',
  };

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    final data = widget.data;
    if (data == null) return const SizedBox.shrink();

    return DesktopSurface(
      elevation: DesktopElevation.l2,
      radius: DesktopRadius.xl,
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            '匿名统计与上报',
            style: DesktopType.ui.copyWith(
              fontWeight: FontWeight.w600,
              color: tokens.textPrimary,
            ),
          ),
          const SizedBox(height: 8),
          if (_loading && _settings == null)
            const DesktopLoading(rows: 2)
          else if (_error != null)
            Row(
              children: [
                Expanded(
                  child: Text(
                    _error!,
                    style: DesktopType.caption.copyWith(
                      color: tokens.semantic(DesktopTone.danger).foreground,
                    ),
                  ),
                ),
                DesktopButton(
                  height: 26,
                  kind: DesktopButtonKind.secondary,
                  onPressed: () => unawaited(_load()),
                  child: const Text('重试'),
                ),
              ],
            )
          else if (_settings != null) ...[
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '启用匿名用量统计',
                        style: DesktopType.caption.copyWith(
                          color: tokens.textPrimary,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                      if (_settings!.lockedByEnv)
                        Text(
                          '已由环境变量关闭',
                          style: DesktopType.micro.copyWith(
                            color: warning.foreground,
                          ),
                        ),
                    ],
                  ),
                ),
                Switch(
                  value: _settings!.enabled,
                  onChanged: _settings!.lockedByEnv || _saving
                      ? null
                      : (v) => unawaited(_patch(enabled: v)),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: Text(
                    '自动上报频率',
                    style: DesktopType.caption.copyWith(
                      color: tokens.textSecondary,
                    ),
                  ),
                ),
                DropdownButton<int>(
                  value: kLeaderboardReportIntervals.contains(
                        _settings!.tokenReportIntervalMinutes,
                      )
                      ? _settings!.tokenReportIntervalMinutes
                      : kLeaderboardReportIntervals.first,
                  items: [
                    for (final m in kLeaderboardReportIntervals)
                      DropdownMenuItem(value: m, child: Text(_intervalLabel(m))),
                  ],
                  onChanged: _settings!.lockedByEnv ||
                          !_settings!.enabled ||
                          _saving
                      ? null
                      : (v) {
                          if (v != null) unawaited(_patch(intervalMinutes: v));
                        },
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}
