import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/memory_center.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../gateway/desktop_data.dart';
import 'desktop_view_parts.dart';

/// 群消息使用带来源的记忆写入，非聊天入口保留通用写入。
final class DesktopChatRememberDialog extends StatefulWidget {
  const DesktopChatRememberDialog({
    super.key,
    required this.data,
    required this.initialContent,
    this.defaultScope = 'project',
    this.projectId,
    this.groupId,
    this.messageId,
    this.botId,
  });

  final DesktopData data;
  final String initialContent;
  final String defaultScope;
  final String? projectId;
  final String? groupId;
  final String? messageId;
  final String? botId;

  static Future<MemoryEntrySummaryModel?> show(
    BuildContext context, {
    required DesktopData data,
    required String initialContent,
    String defaultScope = 'project',
    String? projectId,
    String? groupId,
    String? messageId,
    String? botId,
  }) => showDialog<MemoryEntrySummaryModel>(
    context: context,
    builder: (context) => DesktopChatRememberDialog(
      data: data,
      initialContent: initialContent,
      defaultScope: defaultScope,
      projectId: projectId,
      groupId: groupId,
      messageId: messageId,
      botId: botId,
    ),
  );

  @override
  State<DesktopChatRememberDialog> createState() =>
      _DesktopChatRememberDialogState();
}

final class _DesktopChatRememberDialogState
    extends State<DesktopChatRememberDialog> {
  late final TextEditingController _title;
  late final TextEditingController _content;
  late String _scope;
  bool _pinned = false;
  bool _saving = false;
  String? _error;

  static const _scopes = <(String, String)>[
    ('project', '项目共享'),
    ('group', '协作群'),
    ('bot_project', '助手经验'),
    ('bot_global', '助手全局'),
    ('user', '用户偏好'),
  ];

  @override
  void initState() {
    super.initState();
    final trimmed = widget.initialContent.trim();
    final firstLine = trimmed.split(RegExp(r'\r?\n')).first.trim();
    final seedTitle = firstLine.length > 48
        ? '${firstLine.substring(0, 48)}…'
        : firstLine;
    _title = TextEditingController(text: seedTitle);
    _content = TextEditingController(text: trimmed);
    _scope = _scopes.any((s) => s.$1 == widget.defaultScope)
        ? widget.defaultScope
        : 'user';
  }

  @override
  void dispose() {
    _title.dispose();
    _content.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving) return;
    final title = _title.text.trim();
    final body = _content.text.trim();
    if (title.isEmpty || body.isEmpty) {
      setState(() => _error = '请填写记忆标题与正文内容。');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      if (widget.groupId != null) {
        final response = await widget.data.api.scheduleRequest(
          widget.data.endpoint,
          '/memory/v2/chat/remember',
          method: 'POST',
          body: {
            'channel': 'botgroup',
            'groupId': widget.groupId,
            'messageId': ?widget.messageId,
            'botId': ?widget.botId,
            'projectId': ?widget.projectId,
            'rawText': body,
            'title': title,
            'scope': _scope,
            'pinned': _pinned,
          },
        );
        if (!mounted) return;
        final redacted =
            (response['redactedSecretCount'] as num?)?.toInt() ?? 0;
        final conflict = response['conflictId'] != null;
        final entry = response['entry'];
        if (!conflict && entry is! Map<String, dynamic>) {
          throw const FormatException();
        }
        desktopToast(
          context,
          conflict
              ? '检测到相似规则冲突，已提交裁决队列，请在记忆中心查看。'
              : redacted > 0
              ? '已记住，已自动脱敏 $redacted 处敏感凭证。'
              : '已记住：$title',
          tone: conflict ? DesktopTone.warning : DesktopTone.success,
        );
        Navigator.of(
          context,
        ).pop(conflict ? null : MemoryEntrySummaryModel.fromJson(entry));
        return;
      }
      final created = await desktopSharedApi(widget.data).createMemoryEntry(
        widget.data.endpoint,
        title: title,
        content: body,
        scope: _scope,
        projectId: _scope == 'project' || _scope == 'bot_project'
            ? widget.projectId
            : null,
        pinned: _pinned,
      );
      if (mounted) Navigator.of(context).pop(created);
    } catch (_) {
      if (mounted) setState(() => _error = '写入长期记忆失败，请检查服务连接或稍后重试。');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return AlertDialog(
      title: const Text('写入长期记忆'),
      content: SizedBox(
        width: 520,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            DesktopSegmentedControl<String>(
              value: _scope,
              expand: true,
              onChanged: _saving
                  ? (_) {}
                  : (next) => setState(() => _scope = next),
              options: [
                for (final (value, label) in _scopes)
                  if ((value != 'bot_global' || widget.botId != null) &&
                      (value != 'bot_project' ||
                          widget.groupId == null ||
                          widget.botId != null))
                    (value: value, label: label, icon: null),
              ],
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _title,
              enabled: !_saving,
              decoration: const InputDecoration(labelText: '记忆标题'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _content,
              enabled: !_saving,
              minLines: 4,
              maxLines: 8,
              decoration: const InputDecoration(labelText: '正文内容（支持 Markdown）'),
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                const Expanded(child: Text('置顶此记忆（始终优先注入上下文）')),
                DesktopSwitch(
                  value: _pinned,
                  onChanged: _saving
                      ? null
                      : (next) => setState(() => _pinned = next),
                ),
              ],
            ),
            if (_error != null) ...[
              const SizedBox(height: 8),
              Text(
                _error!,
                style: DesktopType.caption.copyWith(
                  color: tokens.semantic(DesktopTone.danger).foreground,
                ),
              ),
            ],
          ],
        ),
      ),
      actions: [
        DesktopButton(
          onPressed: _saving ? null : () => Navigator.of(context).pop(),
          child: const Text('取消'),
        ),
        DesktopButton(
          kind: DesktopButtonKind.primary,
          onPressed: _saving ? null : () => unawaited(_save()),
          child: Text(_saving ? '正在保存…' : '保存记忆'),
        ),
      ],
    );
  }
}

/// 记忆召回折叠条（CR-05）：展示本轮参考的记忆条目并支持快速遗忘/查看。
final class DesktopMemoryRecallTraceBar extends StatefulWidget {
  const DesktopMemoryRecallTraceBar({
    super.key,
    required this.entries,
    this.onForget,
  });

  final List<MemoryEntrySummaryModel> entries;
  final Future<void> Function(MemoryEntrySummaryModel entry)? onForget;

  @override
  State<DesktopMemoryRecallTraceBar> createState() =>
      _DesktopMemoryRecallTraceBarState();
}

class _DesktopMemoryRecallTraceBarState
    extends State<DesktopMemoryRecallTraceBar> {
  bool _expanded = false;

  @override
  Widget build(BuildContext context) {
    if (widget.entries.isEmpty) return const SizedBox.shrink();
    final tokens = RcodexDesktopTokens.of(context);
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          InkWell(
            onTap: () => setState(() => _expanded = !_expanded),
            borderRadius: BorderRadius.circular(DesktopRadius.pill),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              decoration: BoxDecoration(
                color: tokens.muted.withValues(alpha: 0.4),
                borderRadius: BorderRadius.circular(DesktopRadius.pill),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  DesktopIcon(
                    DesktopGlyph.brain,
                    size: 12,
                    color: tokens.textMuted,
                  ),
                  const SizedBox(width: 6),
                  Text(
                    '已参考 ${widget.entries.length} 条记忆',
                    style: DesktopType.micro.copyWith(color: tokens.textMuted),
                  ),
                  const SizedBox(width: 4),
                  DesktopIcon(
                    _expanded
                        ? DesktopGlyph.chevron
                        : DesktopGlyph.chevronRight,
                    size: 11,
                    color: tokens.textMuted,
                  ),
                ],
              ),
            ),
          ),
          if (_expanded)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (final entry in widget.entries)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 4),
                      child: DesktopCard(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 8,
                        ),
                        radius: DesktopRadius.lg,
                        child: Row(
                          children: [
                            DesktopBadge(entry.scopeLabel),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    entry.title,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: DesktopType.caption.copyWith(
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                  if (entry.abstractText.isNotEmpty)
                                    Text(
                                      entry.abstractText,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: DesktopType.micro.copyWith(
                                        color: tokens.textMuted,
                                      ),
                                    ),
                                ],
                              ),
                            ),
                            if (widget.onForget != null) ...[
                              const SizedBox(width: 6),
                              DesktopButton(
                                height: 24,
                                kind: DesktopButtonKind.danger,
                                onPressed: () =>
                                    unawaited(widget.onForget!(entry)),
                                child: const Text(
                                  '遗忘',
                                  style: DesktopType.micro,
                                ),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

/// 本轮记忆沉淀胶囊（CR-05）：支持置顶与 8 秒内撤销遗忘。
final class DesktopChatMemoryCaptureCapsule extends StatefulWidget {
  const DesktopChatMemoryCaptureCapsule({
    super.key,
    required this.data,
    required this.entries,
    this.onChanged,
  });

  final DesktopData data;
  final List<MemoryEntrySummaryModel> entries;
  final VoidCallback? onChanged;

  @override
  State<DesktopChatMemoryCaptureCapsule> createState() =>
      _DesktopChatMemoryCaptureCapsuleState();
}

class _DesktopChatMemoryCaptureCapsuleState
    extends State<DesktopChatMemoryCaptureCapsule> {
  bool _expanded = false;
  final Set<String> _hiddenIds = {};

  Future<void> _togglePin(MemoryEntrySummaryModel entry) async {
    try {
      await desktopSharedApi(widget.data).pinMemoryEntry(
        widget.data.endpoint,
        entry.id,
        pinned: !entry.pinned,
        version: entry.version,
      );
      widget.onChanged?.call();
      if (mounted) desktopToast(context, entry.pinned ? '已取消置顶' : '已置顶记忆');
    } catch (_) {
      if (mounted) desktopToast(context, '更新置顶失败');
    }
  }

  Future<void> _undo(MemoryEntrySummaryModel entry) async {
    try {
      await desktopSharedApi(widget.data).forgetMemoryEntry(
        widget.data.endpoint,
        entry.id,
        version: entry.version,
        confirmPinned: entry.pinned,
      );
      if (mounted) {
        setState(() => _hiddenIds.add(entry.id));
        desktopToast(context, '已撤销本轮沉淀记忆');
        widget.onChanged?.call();
      }
    } catch (_) {
      if (mounted) desktopToast(context, '撤销记忆失败');
    }
  }

  @override
  Widget build(BuildContext context) {
    final visible = widget.entries
        .where((e) => !_hiddenIds.contains(e.id))
        .toList(growable: false);
    if (visible.isEmpty) return const SizedBox.shrink();
    final tokens = RcodexDesktopTokens.of(context);
    final success = tokens.semantic(DesktopTone.success);

    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          InkWell(
            onTap: () => setState(() => _expanded = !_expanded),
            borderRadius: BorderRadius.circular(DesktopRadius.pill),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              decoration: BoxDecoration(
                color: success.soft,
                borderRadius: BorderRadius.circular(DesktopRadius.pill),
                border: Border.all(color: success.border),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  DesktopIcon(
                    DesktopGlyph.brainCircuit,
                    size: 12,
                    color: success.foreground,
                  ),
                  const SizedBox(width: 6),
                  Text(
                    '本轮沉淀 ${visible.length} 条记忆',
                    style: DesktopType.micro.copyWith(
                      color: success.foreground,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                  const SizedBox(width: 4),
                  DesktopIcon(
                    _expanded
                        ? DesktopGlyph.chevron
                        : DesktopGlyph.chevronRight,
                    size: 11,
                    color: success.foreground,
                  ),
                ],
              ),
            ),
          ),
          if (_expanded)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Column(
                children: [
                  for (final entry in visible)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 4),
                      child: DesktopCard(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 8,
                        ),
                        radius: DesktopRadius.lg,
                        child: Row(
                          children: [
                            Expanded(
                              child: Text(
                                entry.title,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: DesktopType.caption,
                              ),
                            ),
                            DesktopButton(
                              height: 24,
                              onPressed: () => unawaited(_togglePin(entry)),
                              child: Text(
                                entry.pinned ? '取消置顶' : '置顶',
                                style: DesktopType.micro,
                              ),
                            ),
                            const SizedBox(width: 4),
                            DesktopButton(
                              height: 24,
                              kind: DesktopButtonKind.danger,
                              onPressed: () => unawaited(_undo(entry)),
                              child: const Text('撤销', style: DesktopType.micro),
                            ),
                          ],
                        ),
                      ),
                    ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

/// `/forget <关键词>` 唤起的候选遗忘胶囊（CR-05）。
final class DesktopForgetCandidatesCapsule extends StatefulWidget {
  const DesktopForgetCandidatesCapsule({
    super.key,
    required this.data,
    required this.query,
    required this.candidates,
    required this.onDismiss,
  });

  final DesktopData data;
  final String query;
  final List<MemoryEntrySummaryModel> candidates;
  final VoidCallback onDismiss;

  @override
  State<DesktopForgetCandidatesCapsule> createState() =>
      _DesktopForgetCandidatesCapsuleState();
}

class _DesktopForgetCandidatesCapsuleState
    extends State<DesktopForgetCandidatesCapsule> {
  late List<MemoryEntrySummaryModel> _items = List.of(widget.candidates);
  String? _busyId;

  Future<void> _forget(MemoryEntrySummaryModel entry) async {
    if (_busyId != null) return;
    setState(() => _busyId = entry.id);
    try {
      await desktopSharedApi(widget.data).forgetMemoryEntry(
        widget.data.endpoint,
        entry.id,
        version: entry.version,
        confirmPinned: entry.pinned,
      );
      if (!mounted) return;
      setState(() {
        _items = _items.where((e) => e.id != entry.id).toList(growable: false);
        _busyId = null;
      });
      desktopToast(context, '已遗忘「${entry.title}」');
      if (_items.isEmpty) widget.onDismiss();
    } catch (_) {
      if (mounted) {
        setState(() => _busyId = null);
        desktopToast(context, '遗忘失败，请重试');
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: tokens.card,
        borderRadius: BorderRadius.circular(DesktopRadius.xl),
        border: Border.all(color: tokens.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            children: [
              const DesktopIcon(DesktopGlyph.brainCircuit, size: 14),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  '检索记忆「${widget.query}」· ${_items.length} 条匹配',
                  style: DesktopType.caption.copyWith(
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              DesktopIconAction(DesktopGlyph.close, '关闭', widget.onDismiss),
            ],
          ),
          const SizedBox(height: 6),
          if (_items.isEmpty)
            Text(
              '未找到匹配的生效记忆。',
              style: DesktopType.caption.copyWith(color: tokens.textMuted),
            )
          else
            for (final entry in _items.take(6))
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Row(
                  children: [
                    DesktopBadge(entry.scopeLabel),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        entry.title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.caption,
                      ),
                    ),
                    const SizedBox(width: 6),
                    DesktopButton(
                      height: 24,
                      kind: DesktopButtonKind.danger,
                      onPressed: _busyId == entry.id
                          ? null
                          : () => unawaited(_forget(entry)),
                      child: Text(
                        _busyId == entry.id ? '处理中…' : '遗忘',
                        style: DesktopType.micro,
                      ),
                    ),
                  ],
                ),
              ),
        ],
      ),
    );
  }
}
