part of 'memory_entry_sheets.dart';

/// 新增记忆条目页面。
Future<bool> showCreateMemoryEntrySheet(
  BuildContext context, {
  required AuthConfig config,
  required MemoryApi gatewayApi,
  List<MemoryProjectFacetModel> projects = const [],
}) async {
  final created = await AppRouter.pushPage<bool>(
    context,
    (_) => _CreateMemoryEntrySheetBody(
      config: config,
      gatewayApi: gatewayApi,
      projects: projects,
    ),
  );
  return created == true;
}

class _CreateMemoryEntrySheetBody extends StatefulWidget {
  const _CreateMemoryEntrySheetBody({
    required this.config,
    required this.gatewayApi,
    required this.projects,
  });

  final AuthConfig config;
  final MemoryApi gatewayApi;
  final List<MemoryProjectFacetModel> projects;

  @override
  State<_CreateMemoryEntrySheetBody> createState() =>
      _CreateMemoryEntrySheetBodyState();
}

class _CreateMemoryEntrySheetBodyState
    extends State<_CreateMemoryEntrySheetBody> {
  final _titleController = TextEditingController();
  final _contentController = TextEditingController();
  bool get _dirty =>
      _titleController.text.isNotEmpty ||
      _contentController.text.isNotEmpty ||
      _pinned ||
      _scope != 'user' ||
      _kind != 'experience' ||
      _projectId != null;
  String _scope = 'user';
  String _kind = 'experience';
  String? _projectId;
  bool _pinned = false;
  bool _saving = false;

  @override
  void dispose() {
    _titleController.dispose();
    _contentController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_saving) return;
    final title = _titleController.text.trim();
    final content = _contentController.text.trim();
    if (title.isEmpty || content.isEmpty) {
      AppToast.showError(context, context.tr('标题与正文不能为空'));
      return;
    }
    if (_scope == 'project' && (_projectId == null || _projectId!.isEmpty)) {
      AppToast.showError(context, context.tr('请选择所属项目'));
      return;
    }
    setState(() => _saving = true);
    try {
      await MemoryEntryController(widget.gatewayApi, widget.config).create(
        title: title,
        content: content,
        scope: _scope,
        kind: _kind,
        projectId: _projectId,
        pinned: _pinned,
      );
      if (!mounted) return;
      AppToast.showSuccess(context, context.tr('已添加记忆条目'));
      Navigator.of(context).pop(true);
    } catch (error) {
      if (!mounted) return;
      setState(() => _saving = false);
      AppToast.showError(
        context,
        error.toString().replaceFirst('Exception: ', ''),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return SettingsDraftGuard(
      busy: _saving,
      changes: Listenable.merge([_titleController, _contentController]),
      dirty: () => _dirty,
      child: SettingsScaffold(
        appBar: AppFloatingAppBar(title: Text(context.tr('新增记忆条目'))),
        body: Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                TextField(
                  key: const ValueKey('memory-create-title-input'),
                  controller: _titleController,
                  decoration: InputDecoration(labelText: context.tr('标题')),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: SelectSheetField<String>(
                        onChanged: (value) {
                          setState(() {
                            _scope = value;
                            if (value == 'project' &&
                                _projectId == null &&
                                widget.projects.isNotEmpty) {
                              _projectId = widget.projects.first.projectId;
                            }
                          });
                        },
                        value: _scope,
                        label: context.tr('记忆域'),
                        options: [
                          SelectOption(
                            value: 'user',
                            title: context.tr('个人偏好'),
                          ),
                          if (widget.projects.isNotEmpty)
                            SelectOption(
                              value: 'project',
                              title: context.tr('项目记忆'),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: SelectSheetField<String>(
                        onChanged: (value) {
                          setState(() => _kind = value);
                        },
                        value: _kind,
                        label: context.tr('类别'),
                        options: [
                          SelectOption(
                            value: 'experience',
                            title: context.tr('经验'),
                          ),
                          SelectOption(
                            value: 'preference',
                            title: context.tr('偏好'),
                          ),
                          SelectOption(
                            value: 'convention',
                            title: context.tr('约定'),
                          ),
                          SelectOption(
                            value: 'pitfall',
                            title: context.tr('避坑'),
                          ),
                          SelectOption(
                            value: 'decision',
                            title: context.tr('决策'),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                if (_scope == 'project' && widget.projects.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  SelectSheetField<String>(
                    onChanged: (value) => setState(() => _projectId = value),
                    value: _projectId ?? widget.projects.first.projectId,
                    label: context.tr('目标项目'),
                    options: widget.projects
                        .map(
                          (p) => SelectOption(
                            value: p.projectId,
                            title: p.name.isEmpty ? p.projectId : p.name,
                          ),
                        )
                        .toList(growable: false),
                  ),
                ],
                const SizedBox(height: 10),
                TextField(
                  key: const ValueKey('memory-create-content-input'),
                  controller: _contentController,
                  maxLines: 5,
                  minLines: 3,
                  decoration: InputDecoration(labelText: context.tr('正文内容')),
                ),
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  value: _pinned,
                  onChanged: (value) =>
                      setState(() => _pinned = value ?? false),
                  title: Text(context.tr('置顶保存')),
                ),
                FilledButton(
                  key: const ValueKey('memory-create-submit-button'),
                  onPressed: _saving ? null : () => unawaited(_submit()),
                  child: Text(context.tr(_saving ? '提交中…' : '创建条目')),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
