import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/importable_thread.dart';
import 'package:rcodex_protocol/models/input_request.dart';
import 'package:rcodex_protocol/models/remote_session.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'desktop_view_parts.dart';

String desktopRequestError(Object error) {
  final message = error.toString().replaceFirst(RegExp(r'^(Exception|Bad state):\s*'), '').trim();
  return message.isEmpty ? '请稍后重试' : message;
}

final class DesktopAskUserCard extends StatefulWidget {
  const DesktopAskUserCard({
    super.key,
    required this.request,
    required this.onSubmit,
    this.onSubmitExtended,
    this.onCancel,
    this.actorName,
    this.useOptionLabels = true,
  });

  final InputRequestModel request;
  final String? actorName;
  final bool useOptionLabels;
  final Future<void> Function(Map<String, List<String>> answers) onSubmit;
  final Future<void> Function(
    Map<String, List<String>> answers,
    List<String> skippedQuestionIds,
  )?
  onSubmitExtended;
  final Future<void> Function()? onCancel;

  @override
  State<DesktopAskUserCard> createState() => _DesktopAskUserCardState();
}

final class _DesktopAskUserCardState extends State<DesktopAskUserCard> {
  final _answers = <String, Set<String>>{};
  final _skipped = <String>{};
  final _otherControllers = <String, TextEditingController>{};
  var _submitting = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _syncFromRequest();
  }

  @override
  void didUpdateWidget(covariant DesktopAskUserCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.request.id != widget.request.id) {
      for (final controller in _otherControllers.values) {
        controller.dispose();
      }
      _otherControllers.clear();
      _answers.clear();
      _skipped.clear();
      _error = null;
      _syncFromRequest();
    }
  }

  void _syncFromRequest() {
    for (final question in widget.request.questions) {
      _answers[question.id] = {
        ...(widget.request.answers?[question.id] ?? const <String>[]),
      };
      if (widget.request.skippedQuestionIds.contains(question.id)) {
        _skipped.add(question.id);
      }
      _otherControllers[question.id] = TextEditingController();
    }
  }

  @override
  void dispose() {
    for (final controller in _otherControllers.values) {
      controller.dispose();
    }
    super.dispose();
  }

  String _optionValue(InputRequestOptionModel option) =>
      widget.useOptionLabels || option.id.isEmpty ? option.label : option.id;

  void _toggle(InputRequestQuestionModel question, String value) {
    final selected = _answers[question.id]!;
    setState(() {
      _skipped.remove(question.id);
      if (question.multiSelect) {
        if (!selected.add(value)) selected.remove(value);
      } else {
        final deselect = selected.contains(value);
        selected.clear();
        if (!deselect) selected.add(value);
        _otherControllers[question.id]?.clear();
      }
      _error = null;
    });
  }

  void _toggleSkip(InputRequestQuestionModel question) {
    setState(() {
      if (_skipped.contains(question.id)) {
        _skipped.remove(question.id);
      } else {
        _skipped.add(question.id);
      }
      _error = null;
    });
  }

  Future<void> _submit() async {
    if (_submitting) return;
    final answers = <String, List<String>>{};
    final skippedIds = <String>[];
    for (final question in widget.request.questions) {
      if (_skipped.contains(question.id)) {
        skippedIds.add(question.id);
        continue;
      }
      final values = <String>[...?_answers[question.id]];
      final other = _otherControllers[question.id]?.text.trim() ?? '';
      if (other.isNotEmpty && (question.isOther || question.options.isEmpty)) {
        if (!question.multiSelect) values.clear();
        if (!values.contains(other)) values.add(other);
      }
      if (values.isEmpty) {
        setState(
          () => _error =
              '请回答“${question.header.isEmpty ? question.question : question.header}”，或点击暂不回答。',
        );
        return;
      }
      answers[question.id] = values;
    }
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      if (widget.onSubmitExtended != null) {
        await widget.onSubmitExtended!(answers, skippedIds);
      } else {
        await widget.onSubmit(answers);
      }
    } catch (error) {
      if (mounted) setState(() => _error = '提交失败：${desktopRequestError(error)}');
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _cancel() async {
    if (_submitting || widget.onCancel == null) return;
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      await widget.onCancel!();
    } catch (error) {
      if (mounted) setState(() => _error = '忽略失败：${desktopRequestError(error)}');
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final info = tokens.semantic(DesktopTone.info);
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 8, 16, 0),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: info.soft,
        border: Border.all(color: info.border),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              if (widget.actorName == null)
                const DesktopBadge('需要回答', tone: DesktopTone.info)
              else
                const DesktopBadge('待你回答', tone: DesktopTone.warning),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  widget.actorName != null
                      ? '${widget.actorName} 需要你确认以下问题（${widget.request.questions.length}）'
                      : widget.request.summary.isEmpty
                      ? '助手需要你的选择'
                      : widget.request.summary,
                  style: DesktopType.ui.copyWith(fontWeight: FontWeight.w600),
                ),
              ),
              if (widget.onCancel != null)
                DesktopButton(
                  height: 24,
                  kind: DesktopButtonKind.ghost,
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  onPressed: _submitting ? null : _cancel,
                  child: const Text('忽略提问'),
                ),
            ],
          ),
          for (final question in widget.request.questions) ...[
            const SizedBox(height: 14),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (question.header.trim().isNotEmpty) ...[
                        Text(
                          question.header,
                          style: DesktopType.micro.copyWith(
                            color: info.foreground,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        const SizedBox(height: 2),
                      ],
                      Text(
                        question.question,
                        style: DesktopType.body.copyWith(
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                DesktopButton(
                  height: 24,
                  kind: DesktopButtonKind.secondary,
                  selected: _skipped.contains(question.id),
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  onPressed: _submitting ? null : () => _toggleSkip(question),
                  child: Text(
                    _skipped.contains(question.id) ? '已暂不回答' : '暂不回答',
                  ),
                ),
              ],
            ),
            if (!_skipped.contains(question.id)) ...[
              const SizedBox(height: 8),
              Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (var idx = 0; idx < question.options.length; idx++) ...[
                    if (idx > 0) const SizedBox(height: 6),
                    _AskUserOptionCard(
                      index: idx + 1,
                      option: question.options[idx],
                      selected:
                          _answers[question.id]?.contains(
                            _optionValue(question.options[idx]),
                          ) ==
                          true,
                      enabled: !_submitting,
                      onTap: () => _toggle(
                        question,
                        _optionValue(question.options[idx]),
                      ),
                    ),
                  ],
                ],
              ),
              if (question.isOther || question.options.isEmpty) ...[
                const SizedBox(height: 8),
                TextField(
                  controller: _otherControllers[question.id],
                  enabled: !_submitting,
                  obscureText: question.isSecret,
                  onChanged: (value) {
                    if (!question.multiSelect &&
                        value.trim().isNotEmpty &&
                        _answers[question.id]!.isNotEmpty) {
                      setState(() => _answers[question.id]!.clear());
                    }
                    if (_error != null) setState(() => _error = null);
                  },
                  decoration: InputDecoration(
                    hintText: question.options.isEmpty ? '输入你的回答…' : '其他回答',
                  ),
                ),
              ],
            ],
          ],
          if (_error != null) ...[
            const SizedBox(height: 10),
            Text(
              _error!,
              style: DesktopType.caption.copyWith(
                color: tokens.semantic(DesktopTone.danger).foreground,
              ),
            ),
          ],
          const SizedBox(height: 12),
          Align(
            alignment: Alignment.centerRight,
            child: DesktopButton(
              kind: DesktopButtonKind.primary,
              onPressed: _submitting ? null : _submit,
              child: Text(_submitting ? '正在提交…' : '提交回答'),
            ),
          ),
        ],
      ),
    );
  }
}

final class _AskUserOptionCard extends StatelessWidget {
  const _AskUserOptionCard({
    required this.index,
    required this.option,
    required this.selected,
    required this.enabled,
    required this.onTap,
  });

  final int index;
  final InputRequestOptionModel option;
  final bool selected;
  final bool enabled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final info = tokens.semantic(DesktopTone.info);
    return InkWell(
      onTap: enabled ? onTap : null,
      borderRadius: BorderRadius.circular(DesktopRadius.lg),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 120),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(
          color: selected ? tokens.card : tokens.card.withValues(alpha: 0.72),
          borderRadius: BorderRadius.circular(DesktopRadius.lg),
          border: Border.all(
            color: selected ? info.foreground : tokens.border,
            width: selected ? 1.5 : 1,
          ),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 20,
              height: 20,
              alignment: Alignment.center,
              margin: const EdgeInsets.only(top: 1),
              decoration: BoxDecoration(
                color: selected ? info.foreground : tokens.muted,
                borderRadius: BorderRadius.circular(5),
                border: Border.all(
                  color: selected ? info.foreground : tokens.border,
                ),
              ),
              child: Text(
                '$index',
                style: DesktopType.micro.copyWith(
                  fontWeight: FontWeight.w600,
                  color: selected ? tokens.card : tokens.textMuted,
                ),
              ),
            ),
            const SizedBox(width: 9),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    option.label,
                    style: DesktopType.ui.copyWith(
                      fontWeight: FontWeight.w600,
                      color: tokens.textPrimary,
                    ),
                  ),
                  if (option.description.trim().isNotEmpty) ...[
                    const SizedBox(height: 2),
                    Text(
                      option.description.trim(),
                      style: DesktopType.caption.copyWith(
                        color: tokens.textMuted,
                      ),
                    ),
                  ],
                ],
              ),
            ),
            if (selected) ...[
              const SizedBox(width: 8),
              Padding(
                padding: const EdgeInsets.only(top: 2),
                child: DesktopIcon(
                  DesktopGlyph.check,
                  size: 14,
                  color: info.foreground,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
final class DesktopThreadImportDialog extends StatefulWidget {
  const DesktopThreadImportDialog({
    super.key,
    required this.api,
    required this.endpoint,
  });

  final GatewayApi api;
  final AuthConfig endpoint;

  @override
  State<DesktopThreadImportDialog> createState() =>
      _DesktopThreadImportDialogState();
}

final class _DesktopThreadImportDialogState
    extends State<DesktopThreadImportDialog> {
  late Future<ImportableThreadsPayload> _threads;
  String? _importing;
  String? _error;

  @override
  void initState() {
    super.initState();
    _threads = widget.api.fetchImportableThreads(widget.endpoint);
  }

  Future<void> _import(ImportableThreadModel thread) async {
    if (_importing != null) return;
    setState(() {
      _importing = thread.id;
      _error = null;
    });
    try {
      final session = await widget.api.importSession(
        widget.endpoint,
        threadId: thread.id,
        provider: thread.provider,
        title: thread.title,
      );
      if (mounted) Navigator.pop<RemoteSessionModel>(context, session);
    } catch (_) {
      if (mounted) setState(() => _error = '导入失败，请检查本地运行时和连接状态。');
    } finally {
      if (mounted) setState(() => _importing = null);
    }
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('导入已有线程'),
    content: SizedBox(
      width: 620,
      height: 460,
      child: FutureBuilder<ImportableThreadsPayload>(
        future: _threads,
        builder: (context, snapshot) {
          if (snapshot.connectionState != ConnectionState.done) {
            return const DesktopLoading();
          }
          if (snapshot.hasError) {
            return DesktopEmpty(
              '无法读取可导入线程',
              action: DesktopButton(
                onPressed: () => setState(
                  () => _threads = widget.api.fetchImportableThreads(
                    widget.endpoint,
                  ),
                ),
                child: const Text('重试'),
              ),
            );
          }
          final groups = snapshot.requireData.groups;
          if (groups.isEmpty) return const DesktopEmpty('没有可导入的线程');
          return ListView(
            children: [
              for (final group in groups) ...[
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Text(
                    importableWorkspacePathDisplay(group.workspacePath),
                    style: DesktopType.ui,
                  ),
                ),
                for (final thread in group.threads)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: DesktopButton(
                      kind: DesktopButtonKind.secondary,
                      onPressed: _importing == null
                          ? () => _import(thread)
                          : null,
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  thread.title.isEmpty ? '未命名线程' : thread.title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                ),
                                Text(
                                  '${thread.providerLabel} · ${thread.preview}',
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: DesktopType.caption,
                                ),
                              ],
                            ),
                          ),
                          if (_importing == thread.id)
                            const SizedBox(
                              width: 14,
                              height: 14,
                              child: DesktopSpinner(),
                            ),
                        ],
                      ),
                    ),
                  ),
              ],
              if (snapshot.requireData.truncated)
                const Text('列表已截断，请在完整控制台查看其余线程。'),
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 10),
                  child: Text(_error!),
                ),
            ],
          );
        },
      ),
    ),
    actions: [
      DesktopButton(
        onPressed: _importing == null ? () => Navigator.pop(context) : null,
        child: const Text('取消'),
      ),
    ],
  );
}

final class DesktopDirectoryTree extends StatelessWidget {
  const DesktopDirectoryTree({
    super.key,
    required this.paths,
    required this.onSelected,
    this.selectedPath,
    this.statuses = const {},
  });

  final List<String> paths;
  final String? selectedPath;
  final Map<String, String> statuses;
  final ValueChanged<String> onSelected;

  @override
  Widget build(BuildContext context) {
    final nodes = <String, List<String>>{};
    for (final path in paths.take(500)) {
      final parts = path.split('/').where((part) => part.isNotEmpty).toList();
      var parent = '';
      for (var partIndex = 0; partIndex < parts.length; partIndex++) {
        final part = parts[partIndex];
        final current = parent.isEmpty ? part : '$parent/$part';
        nodes.putIfAbsent(parent, () => <String>[]).add(current);
        parent = current;
      }
    }
    final visible = <String>{};
    void append(String parent) {
      for (final child in nodes[parent] ?? const <String>[]) {
        if (!visible.add(child)) continue;
        if (nodes.containsKey(child)) append(child);
      }
    }

    append('');
    return ListView(
      primary: false,
      children: [
        for (final path in visible)
          DesktopButton(
            selected: path == selectedPath,
            height: 30,
            onPressed: nodes.containsKey(path) ? null : () => onSelected(path),
            child: Row(
              children: [
                SizedBox(width: path.split('/').length * 8.0),
                DesktopIcon(
                  nodes.containsKey(path)
                      ? DesktopGlyph.folder
                      : DesktopGlyph.fileText,
                  size: 14,
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    path.split('/').last,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                if (statuses[path]?.isNotEmpty ?? false)
                  Text(
                    statuses[path]!,
                    style: DesktopType.code.copyWith(
                      color: RcodexDesktopTokens.of(context).textMuted,
                    ),
                  ),
              ],
            ),
          ),
      ],
    );
  }
}
