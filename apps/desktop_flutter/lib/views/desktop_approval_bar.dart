import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/approval_request.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'desktop_conversation_support.dart';

/// 停靠在输入框正上方托盘内的审批条（左 3px warning 竖条 + 可折叠命令详情）。
final class DesktopApprovalBar extends StatelessWidget {
  const DesktopApprovalBar({
    super.key,
    required this.approvals,
    required this.busyApprovalId,
    required this.onResolve,
    this.allowAlways = true,
  });

  final List<ApprovalRequestModel> approvals;
  final String? busyApprovalId;
  final bool allowAlways;
  final Future<void> Function(ApprovalRequestModel approval, String decision)
  onResolve;

  @override
  Widget build(BuildContext context) {
    if (approvals.isEmpty) return const SizedBox.shrink();
    final tokens = RcodexDesktopTokens.of(context);
    return ConstrainedBox(
      constraints: const BoxConstraints(maxHeight: 260),
      child: ListView.separated(
        shrinkWrap: true,
        itemCount: approvals.length,
        separatorBuilder: (_, _) =>
            Divider(height: 16, color: tokens.drawerHairline),
        itemBuilder: (context, index) {
          final approval = approvals[index];
          return _ApprovalRow(
            approval: approval,
            busy: busyApprovalId == approval.id,
            allowAlways: allowAlways,
            onResolve: onResolve,
          );
        },
      ),
    );
  }
}

final class _ApprovalRow extends StatefulWidget {
  const _ApprovalRow({
    required this.approval,
    required this.busy,
    required this.allowAlways,
    required this.onResolve,
  });

  final ApprovalRequestModel approval;
  final bool busy;
  final bool allowAlways;
  final Future<void> Function(ApprovalRequestModel approval, String decision)
  onResolve;

  @override
  State<_ApprovalRow> createState() => _ApprovalRowState();
}

final class _ApprovalRowState extends State<_ApprovalRow> {
  static final _dangerousCommand = RegExp(
    r'(?:^|\s)(?:rm\s+-rf|sudo\s+|mkfs|dd\s+if=|git\s+push\s+--force|git\s+reset\s+--hard|drop\s+)',
    caseSensitive: false,
  );
  late bool _commandExpanded;

  @override
  void initState() {
    super.initState();
    _commandExpanded = !_shouldAutoCollapse(widget.approval.command ?? '');
  }

  @override
  void didUpdateWidget(covariant _ApprovalRow oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.approval.id != widget.approval.id) {
      _commandExpanded = !_shouldAutoCollapse(widget.approval.command ?? '');
    }
  }

  static bool _shouldAutoCollapse(String rawCommand) {
    final command = rawCommand.trim();
    return command.length > 120 || command.contains('\n');
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    final danger = tokens.semantic(DesktopTone.danger);
    final command = widget.approval.command?.trim() ?? '';
    final cwd = widget.approval.cwd?.trim() ?? '';
    final human = widget.approval.isHumanInput;
    final title = widget.approval.summary.trim().isNotEmpty
        ? widget.approval.summary.trim()
        : human
        ? '浏览器任务需要人工接管'
        : '待授权操作';
    final reason = widget.approval.reason.trim();
    final reasonText = reason.isNotEmpty && reason != title && reason != command
        ? reason
        : human && command.isEmpty
        ? '浏览器已暂停，请接管后完成当前操作'
        : '';
    final isHighRisk =
        const {
          'high',
          'critical',
        }.contains(widget.approval.riskLevel?.toLowerCase()) ||
        _dangerousCommand.hasMatch(command) ||
        widget.approval.reason.contains('高风险');

    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            width: 3,
            decoration: BoxDecoration(
              color: warning.foreground,
              borderRadius: BorderRadius.circular(2),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    DesktopIcon(
                      DesktopGlyph.shieldAlert,
                      size: 14,
                      color: warning.foreground,
                    ),
                    const SizedBox(width: 6),
                    const DesktopBadge('需要确认', tone: DesktopTone.warning),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        title,
                        style: DesktopType.ui.copyWith(
                          fontWeight: FontWeight.w600,
                        ),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    if (command.isNotEmpty || cwd.isNotEmpty)
                      DesktopButton(
                        height: 24,
                        padding: const EdgeInsets.symmetric(horizontal: 8),
                        onPressed: () => setState(
                          () => _commandExpanded = !_commandExpanded,
                        ),
                        child: Text(_commandExpanded ? '收起命令' : '展开命令'),
                      ),
                  ],
                ),
                if (isHighRisk) ...[
                  const SizedBox(height: 6),
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 5,
                    ),
                    decoration: BoxDecoration(
                      color: danger.soft,
                      borderRadius: BorderRadius.circular(DesktopRadius.md),
                    ),
                    child: Row(
                      children: [
                        DesktopIcon(
                          DesktopGlyph.alertTriangle,
                          size: 13,
                          color: danger.foreground,
                        ),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            '高风险操作，请仔细核对命令与工作目录后再授权。',
                            style: DesktopType.caption.copyWith(
                              color: danger.foreground,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
                if (reasonText.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Text(
                    reasonText,
                    style: DesktopType.caption.copyWith(
                      color: tokens.textMuted,
                    ),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
                if (_commandExpanded &&
                    (command.isNotEmpty || cwd.isNotEmpty)) ...[
                  const SizedBox(height: 6),
                  DesktopCodeBlock(
                    code: [
                      if (command.isNotEmpty) command,
                      if (cwd.isNotEmpty) 'cwd: $cwd',
                    ].join('\n'),
                    language: 'bash',
                    title: '待授权命令',
                    size: DesktopCodeBlockSize.sm,
                    variant: isHighRisk
                        ? DesktopCodeBlockVariant.destructive
                        : DesktopCodeBlockVariant.standard,
                    wrapLines: true,
                    allowWrapToggle: true,
                    showLineNumbers: false,
                    maxHeight: 80,
                    spanBuilder: (source, base, brightness) =>
                        DesktopCodeSyntaxHighlighter(
                          base,
                          brightness: brightness,
                        ).format(source),
                  ),
                ],
                const SizedBox(height: 8),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    if (widget.approval.canResolve('approved'))
                      isHighRisk
                          ? DesktopHoldConfirmButton(
                              key: ValueKey('hold-${widget.approval.id}'),
                              label: '长按授权高危操作',
                              height: 28,
                              enabled: !widget.busy,
                              onConfirmed: () => unawaited(
                                widget.onResolve(widget.approval, 'approved'),
                              ),
                            )
                          : DesktopButton(
                              kind: DesktopButtonKind.primary,
                              height: 26,
                              onPressed: widget.busy
                                  ? null
                                  : () => widget.onResolve(
                                      widget.approval,
                                      'approved',
                                    ),
                              child: Text(human ? '同意并接管' : '允许本次'),
                            ),
                    if (!human &&
                        widget.allowAlways &&
                        widget.approval.canResolve('always'))
                      DesktopButton(
                        tooltip: '允许该类操作在当前会话后续自动放行',
                        kind: DesktopButtonKind.secondary,
                        height: 26,
                        onPressed: widget.busy
                            ? null
                            : () => widget.onResolve(widget.approval, 'always'),
                        child: const Text('本会话始终允许'),
                      ),
                    if (widget.approval.canResolve('rejected'))
                      DesktopButton(
                        tooltip: '拒绝本次授权请求',
                        kind: DesktopButtonKind.ghost,
                        height: 26,
                        onPressed: widget.busy
                            ? null
                            : () =>
                                  widget.onResolve(widget.approval, 'rejected'),
                        child: Text(
                          '拒绝',
                          style: TextStyle(color: danger.foreground),
                        ),
                      ),
                    if (widget.busy) const DesktopSpinner(size: 14),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
