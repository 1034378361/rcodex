import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

final class DesktopBotEditor extends StatefulWidget {
  const DesktopBotEditor({
    super.key,
    this.initialName = '',
    this.initialDescription = '',
    this.initialProvider = '',
    this.initialModel = '',
    required this.onSave,
  });

  final String initialName;
  final String initialDescription;
  final String initialProvider;
  final String initialModel;
  final Future<void> Function(
    String name,
    String description,
    String provider,
    String model,
  )
  onSave;

  @override
  State<DesktopBotEditor> createState() => _DesktopBotEditorState();
}

final class _DesktopBotEditorState extends State<DesktopBotEditor> {
  late final _name = TextEditingController(text: widget.initialName);
  late final _description = TextEditingController(
    text: widget.initialDescription,
  );
  late final _provider = TextEditingController(text: widget.initialProvider);
  late final _model = TextEditingController(text: widget.initialModel);
  var _saving = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _description.dispose();
    _provider.dispose();
    _model.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving) return;
    if (_name.text.trim().isEmpty) {
      setState(() => _error = '请输入智能体名称。');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.onSave(
        _name.text.trim(),
        _description.text.trim(),
        _provider.text.trim(),
        _model.text.trim(),
      );
      if (mounted) Navigator.pop(context);
    } catch (_) {
      if (mounted) setState(() => _error = '保存失败，请检查服务端返回的配置。');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => DesktopFormDrawer(
    title: widget.initialName.isEmpty ? '创建智能体' : '编辑智能体',
    onClose: _saving ? null : () => Navigator.pop(context),
    actions: [
      DesktopButton(
        onPressed: _saving ? null : () => Navigator.pop(context),
        child: const Text('取消'),
      ),
      DesktopButton(
        kind: DesktopButtonKind.primary,
        onPressed: _saving ? null : _save,
        child: Text(_saving ? '正在保存…' : '保存'),
      ),
    ],
    child: _botContent(context),
  );

  Widget _botContent(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      DesktopFormSection(
        title: '基本信息',
        child: Column(
          children: [
            TextField(
              controller: _name,
              enabled: !_saving,
              decoration: const InputDecoration(labelText: '名称'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _description,
              enabled: !_saving,
              maxLines: 3,
              decoration: const InputDecoration(labelText: '简介'),
            ),
          ],
        ),
      ),
      DesktopFormSection(
        title: '运行时',
        detail: '可留空以沿用默认配置。',
        child: Column(
          children: [
            TextField(
              controller: _provider,
              enabled: !_saving,
              decoration: const InputDecoration(labelText: 'Provider ID'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _model,
              enabled: !_saving,
              decoration: const InputDecoration(labelText: '模型'),
            ),
          ],
        ),
      ),
      if (_error != null) ...[
        const SizedBox(height: 16),
        Text(
          _error!,
          style: TextStyle(
            color: RcodexDesktopTokens.of(
              context,
            ).semantic(DesktopTone.danger).foreground,
          ),
        ),
      ],
    ],
  );
}

final class DesktopDailyReportCard extends StatelessWidget {
  const DesktopDailyReportCard({
    super.key,
    required this.title,
    required this.summary,
    this.items = const [],
  });

  final String title;
  final String summary;
  final List<String> items;

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: DesktopType.title),
          const SizedBox(height: 6),
          Text(summary, style: DesktopType.body),
          for (final item in items) ...[
            const SizedBox(height: 8),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('•  '),
                Expanded(child: Text(item)),
              ],
            ),
          ],
        ],
      ),
    ),
  );
}

final class DesktopMentionField extends StatelessWidget {
  const DesktopMentionField({
    super.key,
    required this.controller,
    required this.members,
    this.hintText = '输入 @ 选择成员',
  });

  final TextEditingController controller;
  final List<String> members;
  final String hintText;

  @override
  Widget build(BuildContext context) => RawAutocomplete<String>(
    textEditingController: controller,
    optionsBuilder: (value) {
      final text = value.text;
      final marker = text.lastIndexOf('@');
      if (marker < 0) return const Iterable<String>.empty();
      final query = text.substring(marker + 1).toLowerCase();
      return members
          .where((member) => member.toLowerCase().contains(query))
          .take(20);
    },
    onSelected: (member) {
      final marker = controller.text.lastIndexOf('@');
      controller.value = controller.value.copyWith(
        text: '${controller.text.substring(0, marker)}@$member ',
        selection: TextSelection.collapsed(offset: marker + member.length + 2),
      );
    },
    fieldViewBuilder: (context, textController, focusNode, onFieldSubmitted) =>
        TextField(
          controller: textController,
          focusNode: focusNode,
          onSubmitted: (_) => onFieldSubmitted(),
          decoration: InputDecoration(hintText: hintText),
        ),
    optionsViewBuilder: (context, onSelected, options) => Align(
      alignment: Alignment.topLeft,
      child: Material(
        elevation: 4,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 280, maxHeight: 180),
          child: ListView(
            padding: EdgeInsets.zero,
            shrinkWrap: true,
            children: [
              for (final option in options)
                ListTile(
                  dense: true,
                  title: Text('@$option'),
                  onTap: () => onSelected(option),
                ),
            ],
          ),
        ),
      ),
    ),
  );
}

@immutable
final class DesktopGroupMemberDraft {
  const DesktopGroupMemberDraft({
    required this.botId,
    required this.role,
    required this.handle,
    this.focus = '',
  });

  final String botId;
  final String role;
  final String handle;
  final String focus;

  Map<String, dynamic> toJson() => {
    'botId': botId,
    'role': role,
    'handle': handle,
    if (focus.trim().isNotEmpty) 'focus': focus.trim(),
  };
}

final class DesktopGroupSettingsPanel extends StatefulWidget {
  const DesktopGroupSettingsPanel({
    super.key,
    this.initialName = '',
    this.initialDescription = '',
    this.members = const [],
    required this.onSave,
  });

  final String initialName;
  final String initialDescription;
  final List<DesktopGroupMemberDraft> members;
  final Future<void> Function(
    String name,
    String description,
    String note,
    List<DesktopGroupMemberDraft> members,
  )
  onSave;

  @override
  State<DesktopGroupSettingsPanel> createState() =>
      _DesktopGroupSettingsPanelState();
}

final class _DesktopGroupSettingsPanelState
    extends State<DesktopGroupSettingsPanel> {
  late final _name = TextEditingController(text: widget.initialName);
  late final _description = TextEditingController(
    text: widget.initialDescription,
  );
  late final _note = TextEditingController();
  late final _memberId = TextEditingController();
  late final _members = [...widget.members];
  var _memberRole = 'specialist';
  var _saving = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _description.dispose();
    _note.dispose();
    _memberId.dispose();
    super.dispose();
  }

  void _addMember() {
    final botId = _memberId.text.trim();
    if (botId.isEmpty || _members.any((member) => member.botId == botId)) {
      return;
    }
    setState(() {
      _members.add(
        DesktopGroupMemberDraft(botId: botId, role: _memberRole, handle: botId),
      );
      _memberId.clear();
    });
  }

  Future<void> _save() async {
    if (_saving) return;
    if (_name.text.trim().isEmpty) {
      setState(() => _error = '请输入协作群名称。');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.onSave(
        _name.text.trim(),
        _description.text.trim(),
        _note.text.trim(),
        List.unmodifiable(_members),
      );
      if (mounted) Navigator.pop(context);
    } catch (_) {
      if (mounted) setState(() => _error = '保存协作群设置失败。');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => DesktopFormDrawer(
    title: '协作群设置',
    onClose: _saving ? null : () => Navigator.pop(context),
    actions: [
      DesktopButton(
        onPressed: _saving ? null : () => Navigator.pop(context),
        child: const Text('取消'),
      ),
      DesktopButton(
        kind: DesktopButtonKind.primary,
        onPressed: _saving ? null : _save,
        child: Text(_saving ? '正在保存…' : '保存'),
      ),
    ],
    child: _groupContent(context),
  );

  Widget _groupContent(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      DesktopFormSection(
        title: '基本信息',
        child: Column(
          children: [
            TextField(
              controller: _name,
              enabled: !_saving,
              decoration: const InputDecoration(labelText: '名称'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _description,
              enabled: !_saving,
              maxLines: 3,
              decoration: const InputDecoration(labelText: '说明'),
            ),
          ],
        ),
      ),
      DesktopFormSection(
        title: '成员编排',
        detail: '输入 @ 可快速补全成员。',
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (_members.isEmpty)
              const Text('暂无可用成员')
            else
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  for (final member in _members)
                    InputChip(
                      label: Text('@${member.handle} · ${member.role}'),
                      onDeleted: _saving
                          ? null
                          : () => setState(() => _members.remove(member)),
                    ),
                ],
              ),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _memberId,
                    enabled: !_saving,
                    onSubmitted: (_) => _addMember(),
                    decoration: const InputDecoration(labelText: 'Bot ID'),
                  ),
                ),
                const SizedBox(width: 8),
                DropdownButton<String>(
                  value: _memberRole,
                  items: const [
                    DropdownMenuItem(value: 'lead', child: Text('负责人')),
                    DropdownMenuItem(value: 'reviewer', child: Text('审阅者')),
                    DropdownMenuItem(value: 'specialist', child: Text('专家')),
                  ],
                  onChanged: _saving
                      ? null
                      : (value) =>
                            setState(() => _memberRole = value ?? _memberRole),
                ),
                DesktopButton(
                  onPressed: _saving ? null : _addMember,
                  child: const Text('添加'),
                ),
              ],
            ),
            const SizedBox(height: 10),
            DesktopMentionField(
              controller: _note,
              members: [for (final member in _members) member.handle],
            ),
          ],
        ),
      ),
      if (_error != null) ...[
        const SizedBox(height: 16),
        Text(
          _error!,
          style: TextStyle(
            color: RcodexDesktopTokens.of(
              context,
            ).semantic(DesktopTone.danger).foreground,
          ),
        ),
      ],
    ],
  );
}
