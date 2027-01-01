/// 本地记忆 → OpenViking 同步弹窗（480px L4 · 防重入锁 + 1.5s 串行轮询 + 失败回执）。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/memory_hygiene.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';

Future<void> showMemorySyncDialog(
  BuildContext context, {
  required DesktopData data,
}) {
  return showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (_) => Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.all(24),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 480),
        child: _MemorySyncDialogBody(data: data),
      ),
    ),
  );
}

final class _MemorySyncDialogBody extends StatefulWidget {
  const _MemorySyncDialogBody({required this.data});

  final DesktopData data;

  @override
  State<_MemorySyncDialogBody> createState() => _MemorySyncDialogBodyState();
}

final class _MemorySyncDialogBodyState extends State<_MemorySyncDialogBody> {
  LocalToOvSyncPreviewModel? _preview;
  LocalToOvSyncJobModel? _job;
  bool _loading = true;
  bool _busy = false;
  String? _error;
  Timer? _pollTimer;

  @override
  void initState() {
    super.initState();
    unawaited(_loadPreview());
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    super.dispose();
  }

  Future<void> _loadPreview() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final p = await widget.data.api.fetchLocalToOvPreview(widget.data.endpoint);
      if (!mounted) return;
      final active = p.activeJob;
      final running = active?.isRunning == true;
      setState(() {
        _preview = p;
        if (active != null) _job = active;
        _busy = running;
        _loading = false;
      });
      if (running) _schedulePoll();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = '$e';
      });
    }
  }

  Future<void> _start({required bool retryFailedOnly}) async {
    if (_busy || _job?.isRunning == true) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final job = await widget.data.api.startLocalToOvSync(
        widget.data.endpoint,
        retryFailedOnly: retryFailedOnly,
      );
      if (!mounted) return;
      setState(() {
        _job = job;
        _busy = job.isRunning;
      });
      if (job.isRunning) {
        _schedulePoll();
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = '$e';
      });
    }
  }

  void _schedulePoll() {
    _pollTimer?.cancel();
    _pollTimer = Timer(const Duration(milliseconds: 1500), () async {
      if (!mounted || _job?.isRunning != true) return;
      try {
        final preview = await widget.data.api.fetchLocalToOvPreview(
          widget.data.endpoint,
        );
        if (!mounted) return;
        final nextJob = preview.activeJob ?? _job;
        final stillRunning = preview.activeJob?.isRunning == true;
        setState(() {
          _preview = preview;
          _job = nextJob;
          _busy = stillRunning;
          if (!stillRunning) _pollTimer?.cancel();
        });
        if (stillRunning) _schedulePoll();
      } catch (_) {
        if (mounted && _job?.isRunning == true) _schedulePoll();
      }
    });
  }

  Future<void> _cancel() async {
    try {
      final job = await widget.data.api.cancelLocalToOvSync(
        widget.data.endpoint,
      );
      _pollTimer?.cancel();
      if (!mounted) return;
      setState(() {
        _job = job;
        _busy = false;
      });
      desktopToast(context, '已取消记忆同步任务');
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final job = _job;
    final preview = _preview;
    final total = job?.total ?? preview?.totalCount ?? 0;
    final done = (job?.succeeded ?? 0) + (job?.skipped ?? 0) + (job?.failed ?? 0);
    final progress = total > 0 ? (done / total).clamp(0.0, 1.0) : 0.0;

    return PopScope(
      canPop: !_busy,
      child: DesktopSurface(
        elevation: DesktopElevation.l4,
        radius: DesktopRadius.xxl,
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                const Expanded(
                  child: Text('同步本地记忆到 OpenViking', style: DesktopType.title),
                ),
                DesktopButton.icon(
                  tooltip: _busy ? '同步中暂不可关闭' : '关闭',
                  onPressed: _busy ? null : () => Navigator.of(context).pop(),
                  child: const DesktopIcon(DesktopGlyph.close, size: 16),
                ),
              ],
            ),
            const SizedBox(height: 10),
            if (_loading)
              const DesktopLoading(rows: 1)
            else if (preview != null)
              Text(
                '待同步 ${preview.pendingCount} 条 / 本地共 ${preview.totalCount} 条（已跳过 ${preview.skippedCount} 条）',
                style: DesktopType.caption.copyWith(
                  fontFeatures: DesktopType.figures,
                  color: tokens.textSecondary,
                ),
              ),
            if (job != null) ...[
              const SizedBox(height: 12),
              LinearProgressIndicator(value: job.isRunning ? progress : 1.0),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: _StatCell(label: '成功', value: job.succeeded),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: _StatCell(label: '跳过', value: job.skipped),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: _StatCell(
                      label: '失败',
                      value: job.failed,
                      isDanger: job.failed > 0,
                    ),
                  ),
                ],
              ),
            ],
            if (_error != null) ...[
              const SizedBox(height: 8),
              Text(
                _error!,
                style: DesktopType.caption.copyWith(color: danger.foreground),
              ),
            ],
            const SizedBox(height: 16),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                if (_busy)
                  DesktopButton(
                    height: 30,
                    kind: DesktopButtonKind.secondary,
                    onPressed: _cancel,
                    child: const Text('取消导入'),
                  )
                else ...[
                  if ((job?.failed ?? 0) > 0) ...[
                    DesktopButton(
                      height: 30,
                      kind: DesktopButtonKind.secondary,
                      onPressed: () => _start(retryFailedOnly: true),
                      child: const Text('重试失败项'),
                    ),
                    const SizedBox(width: 8),
                  ],
                  DesktopButton(
                    height: 30,
                    kind: DesktopButtonKind.primary,
                    onPressed: () => _start(retryFailedOnly: false),
                    child: const Text('开始同步'),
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

final class _StatCell extends StatelessWidget {
  const _StatCell({
    required this.label,
    required this.value,
    this.isDanger = false,
  });

  final String label;
  final int value;
  final bool isDanger;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    return DesktopSurface(
      elevation: DesktopElevation.well,
      radius: DesktopRadius.md,
      padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 10),
      child: Column(
        children: [
          Text(
            '$value',
            style: DesktopType.title.copyWith(
              fontFeatures: DesktopType.figures,
              color: isDanger ? danger.foreground : tokens.textPrimary,
            ),
          ),
          Text(
            label,
            style: DesktopType.micro.copyWith(color: tokens.textMuted),
          ),
        ],
      ),
    );
  }
}
