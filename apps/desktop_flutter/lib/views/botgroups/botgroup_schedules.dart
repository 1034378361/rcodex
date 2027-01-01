import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/automation.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_view_parts.dart';
import 'botgroup_header.dart';

part 'botgroup_schedule_form.dart';

final class DesktopBotGroupSchedulesSheet extends StatefulWidget {
  const DesktopBotGroupSchedulesSheet({
    super.key,
    required this.api,
    required this.endpoint,
    required this.group,
    required this.onClose,
    this.onChanged,
  });
  final GatewayApi api;
  final AuthConfig endpoint;
  final BotGroupModel group;
  final VoidCallback onClose;
  final VoidCallback? onChanged;

  @override
  State<DesktopBotGroupSchedulesSheet> createState() => _ScheduleSheetState();
}

class _ScheduleSheetState extends State<DesktopBotGroupSchedulesSheet> {
  List<ScheduleItemModel> _items = const [];
  bool _busy = false;
  String? _error;
  bool _editing = false;
  ScheduleItemModel? _selected;
  Timer? _timer;
  bool _polling = false;
  String? _runningId;

  @override
  void initState() {
    super.initState();
    _run();
    _timer = Timer.periodic(const Duration(seconds: 4), (_) {
      if (!_editing &&
          !_busy &&
          !_polling &&
          _error == null &&
          _items.any((item) => item.isRunning)) {
        _poll();
      }
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<List<ScheduleItemModel>> _fetch() async {
    final result = await widget.api.fetchSchedules(
      widget.endpoint,
      executionMode: 'botgroup',
      targetGroupId: widget.group.id,
      limit: 100,
    );
    return result
        .where((item) => item.targetGroupId == widget.group.id)
        .toList();
  }

  Future<void> _poll() async {
    _polling = true;
    final previous = _items;
    try {
      final items = await _fetch();
      if (!mounted || _busy || _editing || previous != _items) return;
      setState(() => _items = items);
      if (!items.any((item) => item.isRunning)) widget.onChanged?.call();
    } catch (_) {
      // 后台轮询失败保留当前列表，下一轮自动重试。
    } finally {
      _polling = false;
    }
  }

  Future<void> _run([Future<void> Function()? mutation]) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (mutation != null) {
        await mutation();
        if (!mounted) return;
        setState(() => _editing = false);
        widget.onChanged?.call();
      }
      final result = await _fetch();
      if (mounted) setState(() => _items = result);
    } catch (error) {
      if (mounted) setState(() => _error = '操作失败：$error');
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
          _runningId = null;
        });
      }
    }
  }

  void _edit(ScheduleItemModel? item) => setState(() {
    _selected = item;
    _editing = true;
    _error = null;
  });

  Future<void> _act(ScheduleItemModel item, String action) async {
    if (action == 'delete') {
      final confirmed = await desktopConfirm(
        context,
        '删除定时任务',
        '确定删除定时任务「${item.name}」吗？此操作不可撤销。',
        '确认删除',
      );
      if (!confirmed || !mounted) return;
      return _run(
        () => widget.api.deleteSchedule(
          widget.endpoint,
          scheduleId: item.id,
          expectedVersion: item.version,
        ),
      );
    }
    if (action == 'run-once') _runningId = item.id;
    return _run(
      () => widget.api.triggerScheduleAction(
        widget.endpoint,
        scheduleId: item.id,
        expectedVersion: item.version,
        action: action,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_editing) {
      return _GroupScheduleForm(
        sheet: widget,
        item: _selected,
        busy: _busy,
        error: _error,
        onCancel: () => setState(() {
          _editing = false;
          _error = null;
        }),
        onSave: (input) => _run(() async {
          final item = _selected;
          if (item == null) {
            await widget.api.createSchedule(widget.endpoint, input);
          } else {
            await widget.api.updateSchedule(
              widget.endpoint,
              scheduleId: item.id,
              expectedVersion: item.version,
              input: input,
            );
          }
        }),
      );
    }
    final tokens = RcodexDesktopTokens.of(context);
    final running = _items.where((item) => item.isRunning).toList();
    final active = _items
        .where((item) => !item.isRunning && item.isActive)
        .toList();
    final inactive = _items
        .where((item) => !item.isRunning && !item.isActive)
        .toList();
    final create = DesktopButton(
      kind: DesktopButtonKind.primary,
      height: 24,
      onPressed: _busy ? null : () => _edit(null),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        spacing: 4,
        children: [
          DesktopIcon(DesktopGlyph.plus, size: 13, color: tokens.onPrimary),
          const Text('新建定时任务'),
        ],
      ),
    );
    final ready = !_busy && _error == null;
    final danger = tokens.semantic(DesktopTone.danger).base;
    final success = tokens.semantic(DesktopTone.success).base;
    return DesktopSheetShell(
      width: _scheduleWidth(context),
      onClose: widget.onClose,
      headerPadding: _padding,
      header: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: 6,
        children: [
          SizedBox(
            width: double.infinity,
            child: Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 6,
              runSpacing: 4,
              children: [
                Wrap(
                  spacing: 8,
                  runSpacing: 4,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    const Text(
                      '协作群定时任务',
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                    if (ready)
                      DesktopMetaText(
                        '${running.isEmpty ? '' : '运行中 ${running.length} · '}调度中 ${active.length}',
                      ),
                  ],
                ),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  spacing: 6,
                  children: [
                    DesktopButton.icon(
                      size: 24,
                      tooltip: '刷新',
                      onPressed: _busy ? null : () => _run(),
                      child: const DesktopIcon(DesktopGlyph.refresh, size: 14),
                    ),
                    if (ready && _items.isNotEmpty) create,
                  ],
                ),
              ],
            ),
          ),
          Text(
            '管理绑定到「${widget.group.name}」的定时任务，到期会自动唤醒群成员协作并回写群消息。',
            style: TextStyle(fontSize: 12, color: tokens.textMuted),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
        children: [
          if (_error != null || _items.isEmpty && !_busy)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 36),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(DesktopRadius.xl),
                color: _error == null
                    ? Colors.transparent
                    : danger.withValues(alpha: .06),
              ),
              child: Column(
                spacing: 10,
                children: [
                  if (_error != null) ...[
                    DesktopIcon(DesktopGlyph.alertCircle, size: 20, color: danger),
                    const Text('操作失败'),
                    Text(_error!),
                    DesktopButton(
                      kind: DesktopButtonKind.secondary,
                      onPressed: () => _run(),
                      child: const Text('重试'),
                    ),
                  ] else ...[
                    const DesktopIcon(DesktopGlyph.calendarClock, size: 24),
                    const Text('暂无定时任务'),
                    const Text(
                      '暂未绑定定时任务。你可以点下方按钮新建，或直接在对话里交代“每天早上 9 点帮我巡检一次 / 30 分钟后复查”。',
                      textAlign: TextAlign.center,
                    ),
                    create,
                  ],
                ],
              ),
            )
          else if (_items.isEmpty)
            for (var index = 0; index < 3; index++)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: DesktopSurface(
                  elevation: DesktopElevation.l2,
                  radius: DesktopRadius.xl,
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    spacing: 12,
                    children: [
                      for (final factor in [.55, 1.0, .75])
                        FractionallySizedBox(
                          widthFactor: factor,
                          child: const DesktopSkeleton(height: 14),
                        ),
                    ],
                  ),
                ),
              )
          else
            for (final (title, items) in [
              ('正在运行', running),
              ('调度中', active),
              ('已暂停 / 已结束', inactive),
            ])
              if (items.isNotEmpty) ...[
                Text(
                  '$title (${items.length})',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w500,
                    color: items == running ? success : tokens.textMuted,
                  ),
                ),
                for (final item in items) _card(item, tokens),
                const SizedBox(height: 16),
              ],
        ],
      ),
    );
  }

  Widget _card(ScheduleItemModel item, RcodexDesktopTokens tokens) {
    final paused = item.status == 'paused';
    final running = item.isRunning;
    final success = tokens.semantic(DesktopTone.success).base;
    final trigger = item.trigger;
    final minutes = (trigger?.intervalSeconds ?? 0) ~/ 60;
    final expression = switch (trigger?.type) {
      'once' => '单次 · ${groupScheduleTime(trigger?.runAt)}',
      'interval' =>
        minutes % 60 == 0 ? '每 ${minutes ~/ 60} 小时' : '每 $minutes 分钟',
      _ => trigger?.expression ?? '',
    };
    final metadata = [
      if (item.isActive) '下次执行：${groupScheduleTime(item.nextRunAt)}',
      if (item.lastRunAt != null)
        '上次：${groupScheduleTime(item.lastRunAt)}${item.lastRunStatus == null ? '' : ' (${item.lastRunStatus})'}',
      if (item.targetMentions.isNotEmpty)
        '指定成员：${item.targetMentions.length} 位',
    ];
    Widget action(String label, DesktopGlyph glyph, VoidCallback? callback) =>
        DesktopButton.icon(
          tooltip: label,
          size: 24,
          onPressed: _busy ? null : callback,
          child: glyph == DesktopGlyph.zap && _runningId == item.id
              ? _spinner
              : DesktopIcon(glyph, size: 14),
        );
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: DesktopSurface(
        elevation: running
            ? DesktopElevation.l3
            : item.isActive
            ? DesktopElevation.l2
            : DesktopElevation.well,
        radius: DesktopRadius.xl,
        color: running
            ? Color.alphaBlend(success.withValues(alpha: .06), tokens.surfaceL3)
            : null,
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          spacing: 10,
          children: [
            Row(
              children: [
                Expanded(
                  child: Wrap(
                    spacing: 8,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        item.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                      DesktopStatusDot(
                        running
                            ? '运行中'
                            : item.isActive
                            ? '调度中'
                            : paused
                            ? '已暂停'
                            : '已结束',
                        tone: running
                            ? DesktopTone.success
                            : item.isActive
                            ? DesktopTone.info
                            : DesktopTone.neutral,
                        pulse: running,
                      ),
                      DesktopMetaText(expression),
                    ],
                  ),
                ),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  spacing: 4,
                  children: [
                    action(
                      '立即执行一次',
                      DesktopGlyph.zap,
                      running ? null : () => _act(item, 'run-once'),
                    ),
                    if (item.isActive || paused)
                      action(
                        paused ? '恢复' : '暂停',
                        paused ? DesktopGlyph.play : DesktopGlyph.pause,
                        () => _act(item, paused ? 'resume' : 'pause'),
                      ),
                    action('编辑', DesktopGlyph.pencil, () => _edit(item)),
                    action('删除', DesktopGlyph.trash2, () => _act(item, 'delete')),
                  ],
                ),
              ],
            ),
            Text(
              item.prompt,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 12,
                height: 1.6,
                color: tokens.textMuted,
              ),
            ),
            if (metadata.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Wrap(
                  spacing: 12,
                  children: [
                    for (final label in metadata) DesktopMetaText(label),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

double _scheduleWidth(BuildContext context) =>
    math.min(576, MediaQuery.sizeOf(context).width);

const _padding = EdgeInsets.fromLTRB(20, 20, 48, 14);
const _spinner = SizedBox.square(
  dimension: 12,
  child: DesktopSpinner(),
);
