/// 新建记忆弹窗（宽 576px 三段式 Dialog，1:1 对齐 Console memory-create-dialog.tsx）。
/// - 5 域（project / group / user / bot_project / bot_global）+ 动态归属对象选择器；
/// - 业务类目 kind（彻底移除 L1/L2/L3 层级选择）；
/// - 支持关联代码路径、设为置顶开关、冲突/强制创建提示与未保存离开确认。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'memory_entry_list_view.dart';
import 'memory_v2_models.dart';

const _kScopeOptions = <({String id, String label, String desc})>[
  (id: 'project', label: '项目共享', desc: '项目内所有成员与智能体共享'),
  (id: 'group', label: '协作群', desc: '仅在当前协作群内生效'),
  (id: 'user', label: '用户全局', desc: '跨项目通用的个人偏好'),
  (id: 'bot_project', label: 'Bot × 项目', desc: '仅该 Bot 在指定项目下使用'),
  (id: 'bot_global', label: 'Bot 通用', desc: '该 Bot 跨项目复用经验'),
];

const _kKindsByScope = <String, List<({String id, String label})>>{
  'project': [
    (id: 'decision', label: '架构决策'),
    (id: 'pitfall', label: '避坑指南'),
    (id: 'rule', label: '规范规则'),
    (id: 'digest', label: '模块摘要'),
    (id: 'experience', label: '执行经验'),
  ],
  'group': [
    (id: 'convention', label: '群约定'),
    (id: 'decision', label: '架构决策'),
    (id: 'pitfall', label: '避坑指南'),
    (id: 'experience', label: '执行经验'),
  ],
  'user': [
    (id: 'preference', label: '个人偏好'),
    (id: 'rule', label: '规范规则'),
  ],
  'bot_project': [
    (id: 'experience', label: '执行经验'),
    (id: 'pitfall', label: '避坑指南'),
    (id: 'decision', label: '架构决策'),
  ],
  'bot_global': [
    (id: 'experience', label: '执行经验'),
    (id: 'rule', label: '规范规则'),
    (id: 'pitfall', label: '避坑指南'),
  ],
};

List<({String id, String label})> memoryKindOptionsForScope(String scope) =>
    _kKindsByScope[scope] ?? _kKindsByScope['project']!;

Future<MemoryCreateEntryResult?> showMemoryCreateDialog(
  BuildContext context, {
  required MemoryV2Client client,
  String initialScope = 'project',
  String? initialProjectId,
  String? initialGroupId,
  String? initialBotId,
  List<({String id, String name})> projects = const [],
  List<({String id, String name})> groups = const [],
  List<({String id, String name})> bots = const [],
}) => showDialog<MemoryCreateEntryResult>(
  context: context,
  barrierDismissible: false,
  builder: (_) => _MemoryCreateDialog(
    client: client,
    initialScope: initialScope,
    initialProjectId: initialProjectId,
    initialGroupId: initialGroupId,
    initialBotId: initialBotId,
    projects: projects,
    groups: groups,
    bots: bots,
  ),
);

final class _MemoryCreateDialog extends StatefulWidget {
  const _MemoryCreateDialog({
    required this.client,
    required this.initialScope,
    this.initialProjectId,
    this.initialGroupId,
    this.initialBotId,
    required this.projects,
    required this.groups,
    required this.bots,
  });

  final MemoryV2Client client;
  final String initialScope;
  final String? initialProjectId;
  final String? initialGroupId;
  final String? initialBotId;
  final List<({String id, String name})> projects;
  final List<({String id, String name})> groups;
  final List<({String id, String name})> bots;

  @override
  State<_MemoryCreateDialog> createState() => _MemoryCreateDialogState();
}

class _MemoryCreateDialogState extends State<_MemoryCreateDialog> {
  late String _scope;
  late String _kind;
  String? _projectId;
  String? _groupId;
  String? _botId;
  final _titleController = TextEditingController();
  final _contentController = TextEditingController();
  final _pathsController = TextEditingController();
  bool _pinned = false;
  bool _submitting = false;
  String? _error;
  String? _conflictId;

  bool get _isDirty =>
      _titleController.text.trim().isNotEmpty ||
      _contentController.text.trim().isNotEmpty ||
      _pathsController.text.trim().isNotEmpty;

  @override
  void initState() {
    super.initState();
    _scope = switch (widget.initialScope) {
      'project' ||
      'group' ||
      'user' ||
      'bot_project' ||
      'bot_global' => widget.initialScope,
      'bot' => 'bot_project',
      _ => 'project',
    };
    _kind = memoryKindOptionsForScope(_scope).first.id;
    _projectId = widget.initialProjectId ?? widget.projects.firstOrNull?.id;
    _groupId = widget.initialGroupId ?? widget.groups.firstOrNull?.id;
    _botId = widget.initialBotId ?? widget.bots.firstOrNull?.id;
  }

  @override
  void dispose() {
    _titleController.dispose();
    _contentController.dispose();
    _pathsController.dispose();
    super.dispose();
  }

  void _onScopeChanged(String next) {
    if (next == _scope) return;
    final nextKinds = memoryKindOptionsForScope(next);
    setState(() {
      _scope = next;
      if (!nextKinds.any((k) => k.id == _kind)) {
        _kind = nextKinds.first.id;
      }
      _error = null;
      _conflictId = null;
    });
  }

  Future<void> _requestClose() async {
    if (_submitting) return;
    if (_isDirty) {
      final ok = await showMemoryConfirmDialog(
        context,
        title: '放弃未保存内容？',
        message: '关闭弹窗后，已填写的标题与内容将会丢失。',
        confirmLabel: '放弃',
        cancelLabel: '继续编辑',
        destructive: true,
      );
      if (!ok || !mounted) return;
    }
    Navigator.of(context).pop();
  }

  Future<void> _submit({bool forceCreate = false}) async {
    final title = _titleController.text.trim();
    final content = _contentController.text.trim();
    if (title.isEmpty) {
      setState(() => _error = '请填写记忆标题');
      return;
    }
    if (content.isEmpty) {
      setState(() => _error = '请填写详细内容');
      return;
    }
    final needProject = _scope == 'project' || _scope == 'bot_project';
    final needGroup = _scope == 'group';
    final needBot = _scope == 'bot_project' || _scope == 'bot_global';
    if (needProject && (_projectId == null || _projectId!.isEmpty)) {
      setState(() => _error = '请选择所属项目');
      return;
    }
    if (needGroup && (_groupId == null || _groupId!.isEmpty)) {
      setState(() => _error = '请选择所属协作群');
      return;
    }
    if (needBot && (_botId == null || _botId!.isEmpty)) {
      setState(() => _error = '请选择所属 Bot');
      return;
    }

    final relatedPaths = _pathsController.text
        .split('\n')
        .map((e) => e.trim())
        .where((e) => e.isNotEmpty)
        .toList(growable: false);

    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final res = await widget.client.createEntry(
        scope: _scope,
        kind: _kind,
        title: title,
        content: content,
        projectId: needProject ? _projectId : null,
        groupId: needGroup ? _groupId : null,
        botId: needBot ? _botId : null,
        pinned: _pinned,
        relatedPaths: relatedPaths,
        forceCreate: forceCreate,
      );
      if (!mounted) return;
      if (res.status == 'conflict' ||
          (res.conflictId != null && res.entry == null)) {
        setState(() {
          _submitting = false;
          _conflictId = res.conflictId ?? 'conflict';
          _error = '检测到相似记忆，已转入冲突队列，或点击「仍要创建」强制新建。';
        });
        return;
      }
      Navigator.of(context).pop(res);
    } catch (err) {
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _error = '$err';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final warning = tokens.semantic(DesktopTone.warning);
    final needProject = _scope == 'project' || _scope == 'bot_project';
    final needGroup = _scope == 'group';
    final needBot = _scope == 'bot_project' || _scope == 'bot_global';
    final kindOptions = memoryKindOptionsForScope(_scope);
    final maxH = MediaQuery.sizeOf(context).height * 0.88;

    return Dialog(
      backgroundColor: tokens.surfaceL4,
      insetPadding: const EdgeInsets.all(20),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(DesktopRadius.xl),
      ),
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: 576, maxHeight: maxH),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // 固定 Header
            Container(
              padding: const EdgeInsets.fromLTRB(20, 16, 12, 14),
              decoration: BoxDecoration(
                border: Border(bottom: BorderSide(color: tokens.drawerHairline)),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '新建记忆',
                          style: DesktopType.title.copyWith(
                            fontSize: 15,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          '沉淀高价值决策、避坑经验或协作规范，写入后立即生效。',
                          style: DesktopType.caption.copyWith(
                            fontSize: 12,
                            color: tokens.textMuted,
                          ),
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    tooltip: '关闭',
                    padding: EdgeInsets.zero,
                    constraints: const BoxConstraints(
                      minWidth: 28,
                      minHeight: 28,
                    ),
                    onPressed: _requestClose,
                    icon: DesktopIcon(
                      DesktopGlyph.close,
                      size: 14,
                      color: tokens.textMuted,
                    ),
                  ),
                ],
              ),
            ),
            // 滚动表单区
            Flexible(
              child: SingleChildScrollView(
                padding: const EdgeInsets.all(20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    DesktopFormField(
                      label: '归属域',
                      required: true,
                      child: Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: [
                          for (final opt in _kScopeOptions)
                            _ScopeChoicePill(
                              label: opt.label,
                              tooltip: opt.desc,
                              selected: _scope == opt.id,
                              onTap: () => _onScopeChanged(opt.id),
                            ),
                        ],
                      ),
                    ),
                    if (needProject || needGroup || needBot) ...[
                      const SizedBox(height: 14),
                      Row(
                        children: [
                          if (needProject)
                            Expanded(
                              child: DesktopFormField(
                                label: '所属项目',
                                required: true,
                                child: _EntityPicker(
                                  value: _projectId,
                                  placeholder: widget.projects.isEmpty
                                      ? '暂无可用项目'
                                      : '选择项目',
                                  options: widget.projects,
                                  onChanged: (v) =>
                                      setState(() => _projectId = v),
                                ),
                              ),
                            ),
                          if (needProject && needBot) const SizedBox(width: 12),
                          if (needGroup)
                            Expanded(
                              child: DesktopFormField(
                                label: '所属协作群',
                                required: true,
                                child: _EntityPicker(
                                  value: _groupId,
                                  placeholder: widget.groups.isEmpty
                                      ? '暂无可用协作群'
                                      : '选择协作群',
                                  options: widget.groups,
                                  onChanged: (v) =>
                                      setState(() => _groupId = v),
                                ),
                              ),
                            ),
                          if (needBot)
                            Expanded(
                              child: DesktopFormField(
                                label: '所属 Bot',
                                required: true,
                                child: _EntityPicker(
                                  value: _botId,
                                  placeholder: widget.bots.isEmpty
                                      ? '暂无可用 Bot'
                                      : '选择 Bot',
                                  options: widget.bots,
                                  onChanged: (v) => setState(() => _botId = v),
                                ),
                              ),
                            ),
                        ],
                      ),
                    ],
                    const SizedBox(height: 14),
                    DesktopFormField(
                      label: '记忆类目',
                      required: true,
                      child: Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: [
                          for (final opt in kindOptions)
                            _ScopeChoicePill(
                              label: opt.label,
                              selected: _kind == opt.id,
                              onTap: () => setState(() => _kind = opt.id),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 14),
                    DesktopFormField(
                      label: '标题',
                      required: true,
                      child: DesktopTextInput(
                        controller: _titleController,
                        hintText: '一句话概括这条记忆的核心结论',
                        onChanged: (_) => setState(() => _error = null),
                      ),
                    ),
                    const SizedBox(height: 14),
                    DesktopFormField(
                      label: '详细内容',
                      required: true,
                      child: DesktopTextInput(
                        controller: _contentController,
                        minLines: 4,
                        maxLines: 6,
                        hintText: '写明适用场景、具体做法与注意事项（支持 Markdown）…',
                        onChanged: (_) => setState(() => _error = null),
                      ),
                    ),
                    const SizedBox(height: 14),
                    DesktopFormField(
                      label: '关联代码路径',
                      child: DesktopTextInput(
                        controller: _pathsController,
                        minLines: 2,
                        maxLines: 4,
                        style: DesktopType.code.copyWith(fontSize: 12),
                        hintText: '可选，每行一个相对路径',
                      ),
                    ),
                    const SizedBox(height: 14),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 10,
                      ),
                      decoration: BoxDecoration(
                        color: tokens.muted.withValues(alpha: 0.25),
                        borderRadius: BorderRadius.circular(DesktopRadius.lg),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  '设为置顶（始终生效）',
                                  style: DesktopType.caption.copyWith(
                                    fontSize: 12.5,
                                    fontWeight: FontWeight.w500,
                                    color: tokens.textPrimary,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  '置顶记忆会跳过自动归并，遗忘或覆盖需二次确认。',
                                  style: DesktopType.caption.copyWith(
                                    fontSize: 11,
                                    color: tokens.textMuted,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Switch(
                            value: _pinned,
                            onChanged: (v) => setState(() => _pinned = v),
                          ),
                        ],
                      ),
                    ),
                    if (_error != null) ...[
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: (_conflictId != null
                                  ? warning.soft
                                  : danger.soft)
                              .withValues(alpha: 0.7),
                          borderRadius: BorderRadius.circular(DesktopRadius.md),
                          border: Border.all(
                            color: _conflictId != null
                                ? warning.border
                                : danger.border,
                          ),
                        ),
                        child: Text(
                          _error!,
                          style: DesktopType.caption.copyWith(
                            color: _conflictId != null
                                ? warning.foreground
                                : danger.foreground,
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
            // 吸底 Footer
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
              decoration: BoxDecoration(
                border: Border(top: BorderSide(color: tokens.drawerHairline)),
              ),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  DesktopButton(
                    kind: DesktopButtonKind.secondary,
                    height: 32,
                    onPressed: _submitting ? null : _requestClose,
                    child: const Text('取消'),
                  ),
                  if (_conflictId != null) ...[
                    const SizedBox(width: 8),
                    DesktopButton(
                      kind: DesktopButtonKind.secondary,
                      height: 32,
                      onPressed: _submitting
                          ? null
                          : () => _submit(forceCreate: true),
                      child: const Text('仍要创建'),
                    ),
                  ],
                  const SizedBox(width: 8),
                  DesktopButton(
                    kind: DesktopButtonKind.primary,
                    height: 32,
                    onPressed: _submitting ? null : _submit,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (_submitting) ...[
                          const DesktopSpinner(size: 13),
                          const SizedBox(width: 6),
                        ],
                        Text(_submitting ? '正在保存…' : '创建记忆'),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

final class _ScopeChoicePill extends StatelessWidget {
  const _ScopeChoicePill({
    required this.label,
    required this.selected,
    required this.onTap,
    this.tooltip,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;
  final String? tooltip;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final pill = Material(
      color: selected
          ? tokens.primary.withValues(alpha: 0.12)
          : tokens.card,
      borderRadius: BorderRadius.circular(DesktopRadius.md),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(DesktopRadius.md),
        child: Container(
          height: 30,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(DesktopRadius.md),
            border: Border.all(
              color: selected ? tokens.primary : tokens.border,
            ),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Text(
                label,
                style: DesktopType.caption.copyWith(
                  fontSize: 12,
                  fontWeight: selected ? FontWeight.w500 : FontWeight.w400,
                  color: selected ? tokens.primary : tokens.textPrimary,
                ),
              ),
            ],
          ),
        ),
      ),
    );
    if (tooltip == null || tooltip!.isEmpty) return pill;
    return Tooltip(message: tooltip!, child: pill);
  }
}

final class _EntityPicker extends StatelessWidget {
  const _EntityPicker({
    required this.value,
    required this.placeholder,
    required this.options,
    required this.onChanged,
  });

  final String? value;
  final String placeholder;
  final List<({String id, String name})> options;
  final ValueChanged<String?> onChanged;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final currentLabel = value == null
        ? placeholder
        : (options.where((o) => o.id == value).firstOrNull?.name ?? value!);

    return PopupMenuButton<String>(
      enabled: options.isNotEmpty,
      onSelected: onChanged,
      itemBuilder: (_) => [
        for (final opt in options)
          PopupMenuItem<String>(
            value: opt.id,
            height: 34,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                SizedBox(
                  width: 16,
                  child: opt.id == value
                      ? DesktopIcon(
                          DesktopGlyph.check,
                          size: 13,
                          color: tokens.primary,
                        )
                      : null,
                ),
                const SizedBox(width: 6),
                Text(opt.name, style: DesktopType.caption),
              ],
            ),
          ),
      ],
      child: Container(
        height: 36,
        padding: const EdgeInsets.symmetric(horizontal: 10),
        decoration: BoxDecoration(
          color: tokens.card,
          borderRadius: BorderRadius.circular(DesktopRadius.md),
        ),
        child: Row(
          children: [
            Expanded(
              child: Text(
                currentLabel,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.caption.copyWith(
                  color: value == null ? tokens.textMuted : tokens.textPrimary,
                ),
              ),
            ),
            DesktopIcon(
              DesktopGlyph.chevronDown,
              size: 13,
              color: tokens.textMuted,
            ),
          ],
        ),
      ),
    );
  }
}
