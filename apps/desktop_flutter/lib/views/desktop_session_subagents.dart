import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/gateway_event.dart';
import 'package:rcodex_protocol/models/session_subagent_event_page.dart';
import 'package:rcodex_protocol/models/session_subagent_snapshot.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../gateway/desktop_data.dart';
import 'desktop_media_preview.dart';
import 'desktop_view_parts.dart';

/// 会话底部子代理面板（IF-04）：
/// - 挂在消息流与底部托盘之间，存在审批/提问/活跃计划时自动折成单行；
/// - 展开为 1~3 列响应卡片网格，运行态支持单卡停止；点击卡片滑出右侧详情抽屉。
final class DesktopSessionSubagentsPanel extends StatefulWidget {
  const DesktopSessionSubagentsPanel({
    super.key,
    required this.data,
    required this.sessionId,
    required this.agents,
    this.compactOnly = false,
    this.supportsStop = false,
    this.onStopped,
  });

  final DesktopData data;
  final String sessionId;
  final List<SessionSubagentModel> agents;
  final bool compactOnly;
  final bool supportsStop;
  final VoidCallback? onStopped;

  @override
  State<DesktopSessionSubagentsPanel> createState() =>
      _DesktopSessionSubagentsPanelState();
}

final class _DesktopSessionSubagentsPanelState
    extends State<DesktopSessionSubagentsPanel> {
  bool _expanded = true;
  final Set<String> _stoppingIds = {};

  Future<void> _stopAgent(SessionSubagentModel agent) async {
    final threadId = agent.threadId?.trim() ?? agent.id;
    if (threadId.isEmpty || _stoppingIds.contains(agent.id)) return;
    setState(() => _stoppingIds.add(agent.id));
    try {
      await desktopSharedApi(
        widget.data,
      ).stopSubagents(widget.data.endpoint, widget.sessionId, [threadId]);
      if (mounted) {
        desktopToast(context, '已发送停止指令给 ${agent.name}');
        widget.onStopped?.call();
      }
    } catch (_) {
      if (mounted) desktopToast(context, '停止子代理失败，请重试');
    } finally {
      if (mounted) setState(() => _stoppingIds.remove(agent.id));
    }
  }

  void _openDetail(SessionSubagentModel agent) {
    showGeneralDialog<void>(
      context: context,
      barrierDismissible: true,
      barrierLabel: '关闭子代理详情',
      barrierColor: Colors.black.withValues(alpha: 0.24),
      pageBuilder: (context, _, _) => Align(
        alignment: Alignment.centerRight,
        child: SizedBox(
          width: math.min(540, MediaQuery.sizeOf(context).width * 0.92),
          height: MediaQuery.sizeOf(context).height,
          child: DesktopSubagentDetailSheet(
            data: widget.data,
            sessionId: widget.sessionId,
            agent: agent,
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (widget.agents.isEmpty) return const SizedBox.shrink();
    final tokens = RcodexDesktopTokens.of(context);
    final runningCount = widget.agents.where((a) => a.isRunning).length;
    final showGrid = !widget.compactOnly && _expanded;

    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: DesktopSurface(
        elevation: DesktopElevation.l2,
        radius: DesktopRadius.xl,
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          InkWell(
            onTap: widget.compactOnly
                ? () => _openDetail(widget.agents.first)
                : () => setState(() => _expanded = !_expanded),
            borderRadius: BorderRadius.circular(DesktopRadius.sm),
            child: Row(
              children: [
                if (runningCount > 0)
                  const DesktopSpinner(size: 13)
                else
                  const DesktopIcon(DesktopGlyph.bot, size: 14),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    runningCount > 0
                        ? '子代理并行 · $runningCount 运行中 / 共 ${widget.agents.length}'
                        : '子代理任务 · ${widget.agents.length} 个',
                    style: DesktopType.caption.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                if (!widget.compactOnly)
                  DesktopIcon(
                    _expanded
                        ? DesktopGlyph.chevron
                        : DesktopGlyph.chevronRight,
                    size: 13,
                    color: tokens.textMuted,
                  ),
              ],
            ),
          ),
          if (showGrid) ...[
            const SizedBox(height: 8),
            LayoutBuilder(
              builder: (context, constraints) {
                final columns = constraints.maxWidth >= 680
                    ? 3
                    : constraints.maxWidth >= 420
                    ? 2
                    : 1;
                final spacing = 8.0;
                final cardWidth =
                    (constraints.maxWidth - spacing * (columns - 1)) / columns;
                return Wrap(
                  spacing: spacing,
                  runSpacing: spacing,
                  children: [
                    for (final agent in widget.agents.take(12))
                      SizedBox(
                        width: cardWidth,
                        child: _SubagentCard(
                          agent: agent,
                          canStop: widget.supportsStop && agent.isRunning,
                          stopping: _stoppingIds.contains(agent.id),
                          onStop: () => unawaited(_stopAgent(agent)),
                          onTap: () => _openDetail(agent),
                        ),
                      ),
                  ],
                );
              },
            ),
          ],
        ],
        ),
      ),
    );
  }
}

final class _SubagentCard extends StatelessWidget {
  const _SubagentCard({
    required this.agent,
    required this.canStop,
    required this.stopping,
    required this.onStop,
    required this.onTap,
  });

  final SessionSubagentModel agent;
  final bool canStop;
  final bool stopping;
  final VoidCallback onStop;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final (statusText, tone) = switch (agent.status) {
      SessionSubagentModel.running => ('运行中', DesktopTone.info),
      SessionSubagentModel.waitingApproval => ('待审批', DesktopTone.warning),
      SessionSubagentModel.failed => ('失败', DesktopTone.danger),
      SessionSubagentModel.interrupted => ('已中止', DesktopTone.neutral),
      SessionSubagentModel.completed => ('已完成', DesktopTone.success),
      _ => ('等待中', DesktopTone.neutral),
    };
    final summary =
        agent.activitySummary ??
        agent.summary ??
        agent.task ??
        agent.result ??
        '等待子线程输出…';

    return DesktopCard(
      padding: const EdgeInsets.all(10),
      radius: DesktopRadius.lg,
      onTap: onTap,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            children: [
              if (agent.isRunning)
                const DesktopSpinner(size: 12)
              else
                Container(
                  width: 7,
                  height: 7,
                  decoration: BoxDecoration(
                    color: tokens.semantic(tone).base,
                    shape: BoxShape.circle,
                  ),
                ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  agent.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.caption.copyWith(
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              DesktopStatusDot(statusText, tone: tone, pulse: agent.isRunning),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            summary,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: DesktopType.micro.copyWith(color: tokens.textMuted),
          ),
          if (agent.role != null ||
              agent.toolCallCount != null ||
              canStop) ...[
            const SizedBox(height: 6),
            Row(
              children: [
                if (agent.role != null)
                  Flexible(
                    child: DesktopMetaText(agent.role!),
                  ),
                if (agent.toolCallCount != null) ...[
                  const SizedBox(width: 6),
                  Text(
                    '${agent.toolCallCount} 次调用',
                    style: DesktopType.micro.copyWith(color: tokens.textMuted),
                  ),
                ],
                const Spacer(),
                if (canStop)
                  DesktopButton(
                    height: 22,
                    kind: DesktopButtonKind.danger,
                    padding: const EdgeInsets.symmetric(horizontal: 6),
                    onPressed: stopping ? null : onStop,
                    child: Text(
                      stopping ? '停止中' : '停止',
                      style: DesktopType.micro,
                    ),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

/// 子代理右侧详情抽屉（IF-04）：展示任务指令、Markdown 结果与独立子线程事件流。
final class DesktopSubagentDetailSheet extends StatefulWidget {
  const DesktopSubagentDetailSheet({
    super.key,
    required this.data,
    required this.sessionId,
    required this.agent,
  });

  final DesktopData data;
  final String sessionId;
  final SessionSubagentModel agent;

  @override
  State<DesktopSubagentDetailSheet> createState() =>
      _DesktopSubagentDetailSheetState();
}

final class _DesktopSubagentDetailSheetState
    extends State<DesktopSubagentDetailSheet> {
  Future<SessionSubagentEventPage>? _eventsFuture;

  @override
  void initState() {
    super.initState();
    final threadId = widget.agent.threadId?.trim();
    if (threadId != null && threadId.isNotEmpty) {
      _eventsFuture = desktopSharedApi(widget.data).fetchSessionSubagentEventPage(
        widget.data.endpoint,
        sessionId: widget.sessionId,
        threadId: threadId,
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final agent = widget.agent;
    final tokens = RcodexDesktopTokens.of(context);
    return DesktopFormDrawer(
      title: agent.name,
      subtitle: agent.role ?? '子代理详情',
      width: 540,
      onClose: () => Navigator.of(context).pop(),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (agent.task?.trim().isNotEmpty == true) ...[
            Text(
              '委派指令',
              style: DesktopType.caption.copyWith(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 6),
            DesktopSurface(
              elevation: DesktopElevation.well,
              radius: DesktopRadius.lg,
              padding: const EdgeInsets.all(12),
              child: Text(agent.task!, style: DesktopType.caption),
            ),
            const SizedBox(height: 14),
          ],
          if (agent.result?.trim().isNotEmpty == true) ...[
            Text(
              '执行结论',
              style: DesktopType.caption.copyWith(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 6),
            DesktopRichMarkdown(content: agent.result!),
            const SizedBox(height: 14),
          ],
          if (agent.error?.trim().isNotEmpty == true) ...[
            DesktopSessionErrorCard(message: agent.error!),
            const SizedBox(height: 14),
          ],
          if (_eventsFuture != null) ...[
            Text(
              '子线程事件流水',
              style: DesktopType.caption.copyWith(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 8),
            FutureBuilder<SessionSubagentEventPage>(
              future: _eventsFuture,
              builder: (context, snapshot) {
                if (snapshot.connectionState != ConnectionState.done) {
                  return const DesktopLoading(rows: 2);
                }
                if (snapshot.hasError) {
                  return Text(
                    '暂无法加载子线程事件流。',
                    style: DesktopType.caption.copyWith(color: tokens.textMuted),
                  );
                }
                final events = snapshot.requireData.events;
                if (events.isEmpty) {
                  return Text(
                    '暂无子线程流水事件。',
                    style: DesktopType.caption.copyWith(color: tokens.textMuted),
                  );
                }
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (final event in events.take(80))
                      _SubagentEventRow(event: event),
                  ],
                );
              },
            ),
          ],
        ],
      ),
    );
  }
}

final class _SubagentEventRow extends StatelessWidget {
  const _SubagentEventRow({required this.event});

  final GatewayEvent event;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final summary =
        event.payload?['summary']?.toString() ??
        event.payload?['message']?.toString() ??
        event.payload?['chunk']?.toString() ??
        event.type;
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: DesktopCard(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
        radius: DesktopRadius.md,
        child: Row(
          children: [
            DesktopMetaText(event.type),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                summary,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.micro.copyWith(color: tokens.textSecondary),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
