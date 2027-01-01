/// 跨群选群派发对话框（8s 超时带重试、高级编辑折叠、`dsp_` 幂等键防重发）。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import 'taskbot_group_dispatch_model.dart';

/// 跨群选群派发对话框（8s 超时带重试、高级编辑折叠、`dsp_` 幂等键防重发）。
final class TaskBotGroupDispatchDialog extends StatefulWidget {
  const TaskBotGroupDispatchDialog({
    super.key,
    required this.data,
    required this.botId,
    required this.sourceMessageId,
    required this.proposal,
    required this.onDispatched,
  });

  final DesktopData data;
  final String botId;
  final String sourceMessageId;
  final TaskBotGroupDispatchProposal proposal;
  final VoidCallback onDispatched;

  static Future<void> show(
    BuildContext context, {
    required DesktopData data,
    required String botId,
    required String sourceMessageId,
    required TaskBotGroupDispatchProposal proposal,
    required VoidCallback onDispatched,
  }) => showDialog<void>(
    context: context,
    barrierColor: Colors.transparent,
    builder: (_) => TaskBotGroupDispatchDialog(
      data: data,
      botId: botId,
      sourceMessageId: sourceMessageId,
      proposal: proposal,
      onDispatched: onDispatched,
    ),
  );

  @override
  State<TaskBotGroupDispatchDialog> createState() =>
      _TaskBotGroupDispatchDialogState();
}

final class _TaskBotGroupDispatchDialogState
    extends State<TaskBotGroupDispatchDialog> {
  final _lock = DispatchLockGuard();
  late final TextEditingController _contentCtrl;
  List<BotGroupDispatchTargetSummary>? _groups;
  String? _loadError;
  String? _submitError;
  bool _loading = true;
  bool _submitting = false;
  bool _advanced = false;
  bool _autoCallback = true;
  bool _wakeSourceBot = true;
  String _search = '';
  String _selectedGroupId = '';
  Set<String> _mentions = {};
  late String _idempotencyKey;

  @override
  void initState() {
    super.initState();
    _contentCtrl = TextEditingController(text: widget.proposal.content);
    _autoCallback = widget.proposal.autoCallback;
    _wakeSourceBot = widget.proposal.wakeSourceBot;
    _selectedGroupId = widget.proposal.groupId;
    _mentions = widget.proposal.mentions.toSet();
    _idempotencyKey = widget.proposal.idempotencyKey.isNotEmpty
        ? widget.proposal.idempotencyKey
        : generateDispatchIdempotencyKey();
    unawaited(_loadGroups());
  }

  @override
  void dispose() {
    _contentCtrl.dispose();
    super.dispose();
  }

  void _resetKey() {
    _idempotencyKey = generateDispatchIdempotencyKey();
  }

  Future<void> _loadGroups() async {
    setState(() {
      _loading = true;
      _loadError = null;
    });
    try {
      final list = await widget.data.api
          .listTaskBotDispatchGroups(widget.data.endpoint, widget.botId)
          .timeout(const Duration(seconds: 8));
      if (!mounted) return;
      setState(() {
        _groups = list;
        if (_selectedGroupId.isEmpty && list.isNotEmpty) {
          _selectedGroupId = list.first.groupId;
        }
      });
    } catch (error) {
      if (mounted) setState(() => _loadError = formatDispatchError(error));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _dispatchTo(String groupId) async {
    final content = _contentCtrl.text.trim();
    if (content.isEmpty || groupId.isEmpty) return;
    final key = widget.proposal.id.isNotEmpty
        ? widget.proposal.id
        : widget.sourceMessageId;
    if (!_lock.tryAcquire(key)) return;
    setState(() {
      _submitting = true;
      _submitError = null;
      _selectedGroupId = groupId;
    });
    try {
      await widget.data.api.dispatchTaskBotChatToGroup(
        widget.data.endpoint,
        widget.botId,
        threadId: widget.proposal.sourceThreadId,
        proposalId:
            widget.proposal.id.isNotEmpty ? widget.proposal.id : null,
        groupId: groupId,
        content: content,
        sourceMessageId: widget.sourceMessageId,
        idempotencyKey: _idempotencyKey,
        mentions: _mentions.toList(growable: false),
        attachments: widget.proposal.attachments,
        autoCallback: _autoCallback,
        wakeSourceBot: _wakeSourceBot,
      );
      if (!mounted) return;
      widget.onDispatched();
      Navigator.of(context).pop();
    } catch (error) {
      if (mounted) setState(() => _submitError = formatDispatchError(error));
    } finally {
      _lock.release(key);
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final width = _advanced ? 380.0 : 320.0;
    final visibleGroups = (_groups ?? const <BotGroupDispatchTargetSummary>[])
        .where(
          (g) =>
              _search.isEmpty ||
              g.name.toLowerCase().contains(_search) ||
              g.description.toLowerCase().contains(_search),
        )
        .toList(growable: false);
    final currentGroup = _groups
        ?.where((g) => g.groupId == _selectedGroupId)
        .firstOrNull;

    return PopScope(
      canPop: !_submitting,
      child: Dialog(
        backgroundColor: Colors.transparent,
        child: AnimatedContainer(
          duration: DesktopMotion.resolve(context, DesktopMotion.fast),
          width: width,
          child: DesktopSurface(
            elevation: DesktopElevation.l4,
            radius: DesktopRadius.xl,
            padding: const EdgeInsets.all(14),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        '转发至协作群',
                        style: DesktopType.ui.copyWith(
                          fontWeight: FontWeight.w600,
                          color: tokens.textPrimary,
                        ),
                      ),
                    ),
                    DesktopButton(
                      height: 24,
                      kind: DesktopButtonKind.ghost,
                      onPressed: () => setState(() => _advanced = !_advanced),
                      child: Text(_advanced ? '精简' : '高级编辑'),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                TextField(
                  onChanged: (v) =>
                      setState(() => _search = v.trim().toLowerCase()),
                  style: DesktopType.caption,
                  decoration: const InputDecoration(
                    hintText: '搜索目标协作群…',
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 8),
                if (_loading)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 16),
                    child: Center(child: DesktopSpinner()),
                  )
                else if (_loadError != null)
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          _loadError!,
                          style: DesktopType.caption.copyWith(
                            color: danger.foreground,
                          ),
                        ),
                      ),
                      DesktopButton(
                        height: 26,
                        kind: DesktopButtonKind.secondary,
                        onPressed: () => unawaited(_loadGroups()),
                        child: const Text('重试'),
                      ),
                    ],
                  )
                else if (visibleGroups.isEmpty)
                  Text(
                    '暂无可选协作群',
                    style: DesktopType.caption.copyWith(color: tokens.textMuted),
                  )
                else
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxHeight: 200),
                    child: ListView.builder(
                      shrinkWrap: true,
                      itemCount: visibleGroups.length,
                      itemBuilder: (_, i) {
                        final g = visibleGroups[i];
                        return ListTile(
                          dense: true,
                          contentPadding: const EdgeInsets.symmetric(
                            horizontal: 8,
                          ),
                          title: Text(
                            g.name,
                            style: DesktopType.caption.copyWith(
                              color: tokens.textPrimary,
                            ),
                          ),
                          trailing: const DesktopIcon(
                            DesktopGlyph.arrowRight,
                            size: 13,
                          ),
                          onTap: _submitting
                              ? null
                              : () {
                                  if (_advanced) {
                                    setState(() {
                                      _selectedGroupId = g.groupId;
                                      _mentions = {};
                                      _resetKey();
                                    });
                                  } else {
                                    unawaited(_dispatchTo(g.groupId));
                                  }
                                },
                        );
                      },
                    ),
                  ),
                if (_advanced) ...[
                  const SizedBox(height: 10),
                  TextField(
                    controller: _contentCtrl,
                    maxLines: 3,
                    onChanged: (_) => _resetKey(),
                    style: DesktopType.caption,
                    decoration: const InputDecoration(labelText: '转发内容'),
                  ),
                  if (currentGroup != null && currentGroup.members.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 6,
                      runSpacing: 4,
                      children: [
                        for (final entry in currentGroup.members.entries)
                          FilterChip(
                            label: Text(
                              resolveDispatchMemberLabel(
                                currentGroup,
                                entry.key,
                              ),
                              style: DesktopType.micro,
                            ),
                            selected: _mentions.contains(entry.key),
                            onSelected: (selected) => setState(() {
                              if (selected) {
                                _mentions.add(entry.key);
                              } else {
                                _mentions.remove(entry.key);
                              }
                              _resetKey();
                            }),
                          ),
                      ],
                    ),
                  ],
                  const SizedBox(height: 8),
                  SwitchListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    title: const Text('完成后自动回传'),
                    value: _autoCallback,
                    onChanged: (v) => setState(() {
                      _autoCallback = v;
                      _resetKey();
                    }),
                  ),
                  const SizedBox(height: 6),
                  DesktopButton(
                    height: 30,
                    kind: DesktopButtonKind.primary,
                    onPressed: _submitting || _selectedGroupId.isEmpty
                        ? null
                        : () => unawaited(_dispatchTo(_selectedGroupId)),
                    child: Text(_submitting ? '正在发送…' : '确认转发'),
                  ),
                ],
                if (_submitError != null) ...[
                  const SizedBox(height: 8),
                  Text(
                    _submitError!,
                    style: DesktopType.caption.copyWith(color: danger.foreground),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
