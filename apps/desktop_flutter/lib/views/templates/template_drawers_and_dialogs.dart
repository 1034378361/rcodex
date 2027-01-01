/// 人才市场右侧抽屉（角色编辑含脏草稿拦截、400px 聘用为智能体抽屉）与沉淀弹窗。
library;

import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';

import 'package:rcodex_protocol/models/template_library.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_endpoint.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';

/// 角色模板 500px 右侧滑出编辑抽屉（含脏草稿确认与暗亮自适应遮罩）。
final class RoleTemplateEditorDrawer extends StatefulWidget {
  const RoleTemplateEditorDrawer({
    super.key,
    required this.data,
    this.initial,
    required this.onClose,
    required this.onSaved,
  });

  final DesktopData data;
  final RoleTemplateSummaryModel? initial;
  final VoidCallback onClose;
  final VoidCallback onSaved;

  @override
  State<RoleTemplateEditorDrawer> createState() =>
      _RoleTemplateEditorDrawerState();
}

final class _RoleTemplateEditorDrawerState
    extends State<RoleTemplateEditorDrawer> {
  final _nameController = TextEditingController();
  final _descController = TextEditingController();
  final _roleController = TextEditingController(text: 'dev');
  final _focusController = TextEditingController();
  final _identityController = TextEditingController();
  final _soulController = TextEditingController();
  String _category = TemplateCategory.engineering.wireValue;
  String _initialName = '';
  String _initialDesc = '';
  String _initialRole = 'dev';
  String _initialFocus = '';
  String _initialIdentity = '';
  String _initialSoul = '';
  bool _loading = false;
  bool _saving = false;
  bool _readonly = false;

  @override
  void initState() {
    super.initState();
    if (widget.initial != null) {
      _readonly = widget.initial!.readonly;
      _initialName = widget.initial!.name;
      _initialDesc = widget.initial!.description;
      _initialRole = widget.initial!.defaultIsLead
          ? 'lead'
          : (widget.initial!.defaultCanWriteFiles ? 'dev' : 'specialist');
      _initialFocus = widget.initial!.defaultFocus ?? '';
      _nameController.text = _initialName;
      _descController.text = _initialDesc;
      _roleController.text = _initialRole;
      _focusController.text = _initialFocus;
      _category = widget.initial!.category;
      unawaited(_loadFull());
    }
  }

  @override
  void dispose() {
    _nameController.dispose();
    _descController.dispose();
    _roleController.dispose();
    _focusController.dispose();
    _identityController.dispose();
    _soulController.dispose();
    super.dispose();
  }

  bool get _hasDirtyDraft {
    if (_readonly) return false;
    return _nameController.text != _initialName ||
        _descController.text != _initialDesc ||
        _roleController.text != _initialRole ||
        _focusController.text != _initialFocus ||
        _identityController.text != _initialIdentity ||
        _soulController.text != _initialSoul;
  }

  Future<void> _requestClose() async {
    if (_saving) return;
    if (_hasDirtyDraft) {
      final discard = await _confirmDiscardDraft(context);
      if (!discard || !mounted) return;
    }
    widget.onClose();
  }

  Future<void> _loadFull() async {
    setState(() => _loading = true);
    try {
      final full = await desktopSharedApi(
        widget.data,
      ).fetchTemplateRole(widget.data.endpoint, widget.initial!.id);
      if (!mounted) return;
      setState(() {
        _initialIdentity = full.identity;
        _initialSoul = full.soul;
        _identityController.text = full.identity;
        _soulController.text = full.soul;
        _loading = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _save() async {
    final name = _nameController.text.trim();
    if (name.isEmpty) {
      desktopToast(context, '请填写角色模板名称');
      return;
    }
    setState(() => _saving = true);
    try {
      final api = desktopSharedApi(widget.data);
      final roleText = _roleController.text.trim().toLowerCase();
      final input = CreateOrUpdateRoleTemplateInput(
        name: name,
        description: _descController.text.trim(),
        category: _category,
        defaultIsLead: roleText == 'lead',
        defaultCanWriteFiles: roleText == 'dev' || roleText == 'lead',
        defaultFocus: _focusController.text.trim(),
        identity: _identityController.text,
        soul: _soulController.text,
      );
      if (widget.initial == null) {
        await api.createTemplateRole(widget.data.endpoint, input);
      } else {
        await api.updateTemplateRole(
          widget.data.endpoint,
          widget.initial!.id,
          input.toJson(),
        );
      }
      if (!mounted) return;
      desktopToast(context, widget.initial == null ? '角色模板已创建' : '角色模板已保存');
      widget.onSaved();
    } catch (err) {
      if (mounted) {
        desktopToast(context, '保存失败：$err');
        setState(() => _saving = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return DesktopSheetOverlay(
      onClose: _requestClose,
      child: DesktopSheetShell(
        width: 500,
        onClose: _requestClose,
        header: Text(
          widget.initial == null
              ? '新建角色模板'
              : (_readonly ? '查看内置角色模板' : '编辑角色模板'),
          style: DesktopType.title,
        ),
        body: _loading
            ? const Center(child: DesktopSpinner())
            : SingleChildScrollView(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    TextField(
                      controller: _nameController,
                      readOnly: _readonly,
                      decoration: const InputDecoration(labelText: '角色名称'),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: _roleController,
                      readOnly: _readonly,
                      decoration: const InputDecoration(
                        labelText: '推荐职能角色（lead / dev / specialist）',
                      ),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: _descController,
                      readOnly: _readonly,
                      maxLines: 2,
                      decoration: const InputDecoration(labelText: '简介描述'),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: _focusController,
                      readOnly: _readonly,
                      decoration: const InputDecoration(labelText: '默认专注领域'),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: _identityController,
                      readOnly: _readonly,
                      minLines: 4,
                      maxLines: 8,
                      decoration: const InputDecoration(
                        labelText: 'IDENTITY.md 身份定义',
                      ),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: _soulController,
                      readOnly: _readonly,
                      minLines: 5,
                      maxLines: 10,
                      decoration: const InputDecoration(
                        labelText: 'SOUL.md 行为准则',
                      ),
                    ),
                  ],
                ),
              ),
        footer: _readonly
            ? null
            : Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  DesktopButton(
                    kind: DesktopButtonKind.ghost,
                    onPressed: _saving ? null : _requestClose,
                    child: const Text('取消'),
                  ),
                  const SizedBox(width: 8),
                  DesktopButton(
                    kind: DesktopButtonKind.primary,
                    onPressed: _saving ? null : _save,
                    child: Text(_saving ? '保存中…' : '保存模板'),
                  ),
                ],
              ),
      ),
    );
  }
}

/// 角色模板一键聘用为智能体抽屉（400px 宽，预填人格/角色/专注领域）。
final class HireBotFromTemplateDrawer extends StatefulWidget {
  const HireBotFromTemplateDrawer({
    super.key,
    required this.data,
    required this.template,
    required this.onClose,
    required this.onHired,
  });

  final DesktopData data;
  final RoleTemplateSummaryModel template;
  final VoidCallback onClose;
  final void Function(String name, List<String> missingSkills) onHired;

  @override
  State<HireBotFromTemplateDrawer> createState() =>
      _HireBotFromTemplateDrawerState();
}

final class _HireBotFromTemplateDrawerState
    extends State<HireBotFromTemplateDrawer> {
  late final TextEditingController _nameController = TextEditingController(
    text: widget.template.name,
  );
  late final TextEditingController _handleController = TextEditingController(
    text:
        widget.template.defaultHandle ??
        widget.template.name.toLowerCase().replaceAll(
          RegExp(r'[^a-z0-9_-]+'),
          '-',
        ),
  );
  late final TextEditingController _focusController = TextEditingController(
    text: widget.template.defaultFocus ?? '',
  );
  bool _submitting = false;
  String _error = '';

  @override
  void dispose() {
    _nameController.dispose();
    _handleController.dispose();
    _focusController.dispose();
    super.dispose();
  }

  Future<void> _hire() async {
    final name = _nameController.text.trim();
    if (name.isEmpty) {
      setState(() => _error = '请填写智能体名称');
      return;
    }
    setState(() {
      _submitting = true;
      _error = '';
    });
    try {
      final api = desktopSharedApi(widget.data);
      final full = await api.fetchTemplateRole(
        widget.data.endpoint,
        widget.template.id,
      );
      final uri = GatewayEndpoint.buildHttpUri(
        widget.data.endpoint,
        '/taskbots',
      );
      final response = await widget.data.api.environment.httpClient
          .post(
            uri,
            headers: {
              'Accept': 'application/json',
              'Content-Type': 'application/json',
              if (widget.data.endpoint.token.trim().isNotEmpty)
                'Authorization': 'Bearer ${widget.data.endpoint.token.trim()}',
            },
            body: jsonEncode({
              'roleTemplateId': full.id,
              'name': name,
              'description': _focusController.text.trim(),
              'identity': full.identity,
              'soul': full.soul,
            }),
          )
          .timeout(const Duration(seconds: 15));
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw Exception('HTTP ${response.statusCode}');
      }
      final rawBody = utf8.decode(response.bodyBytes);
      final decoded = rawBody.trim().isEmpty
          ? const <String, dynamic>{}
          : jsonDecode(rawBody);
      final missingSkills = decoded is Map && decoded['missingSkills'] is List
          ? (decoded['missingSkills'] as List)
                .map((e) => '$e')
                .where((s) => s.trim().isNotEmpty)
                .toList(growable: false)
          : const <String>[];
      if (!mounted) return;
      widget.onHired(name, missingSkills);
    } catch (err) {
      if (mounted) {
        setState(() {
          _error = err.toString().replaceFirst('Exception: ', '');
          _submitting = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return DesktopSheetOverlay(
      onClose: widget.onClose,
      child: DesktopSheetShell(
        width: 400,
        onClose: widget.onClose,
        header: Text('聘用为智能体', style: DesktopType.title),
        body: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            Text(
              '基于模板「${widget.template.name}」快速生成新智能体并预填身份与技能。',
              style: DesktopType.caption.copyWith(color: tokens.textMuted),
            ),
            const SizedBox(height: 14),
            TextField(
              controller: _nameController,
              decoration: const InputDecoration(labelText: '智能体名称'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _handleController,
              decoration: const InputDecoration(
                labelText: '呼号 Handle（用于 @ 提及）',
              ),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _focusController,
              maxLines: 3,
              decoration: const InputDecoration(labelText: '专注领域'),
            ),
            if (widget.template.recommendedSkills.isNotEmpty) ...[
              const SizedBox(height: 12),
              Text('预填推荐技能', style: DesktopType.caption),
              const SizedBox(height: 6),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  for (final sk in widget.template.recommendedSkills)
                    DesktopBadge(sk),
                ],
              ),
            ],
            if (_error.isNotEmpty) ...[
              const SizedBox(height: 10),
              Text(
                _error,
                style: DesktopType.caption.copyWith(
                  color: tokens.semantic(DesktopTone.danger).foreground,
                ),
              ),
            ],
          ],
        ),
        footer: Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            DesktopButton(
              kind: DesktopButtonKind.ghost,
              onPressed: _submitting ? null : widget.onClose,
              child: const Text('取消'),
            ),
            const SizedBox(width: 8),
            DesktopButton(
              kind: DesktopButtonKind.primary,
              onPressed: _submitting ? null : _hire,
              child: Text(_submitting ? '聘用中…' : '确认聘用'),
            ),
          ],
        ),
      ),
    );
  }
}

/// 从现有智能体或协作群沉淀为模板/蓝图的扫描确认弹窗。
Future<bool> showCaptureTemplateDialog(
  BuildContext context, {
  required DesktopData data,
  required bool isBlueprint,
}) async {
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) =>
        _CaptureTemplateDialog(data: data, isBlueprint: isBlueprint),
  );
  return ok == true;
}

final class _CaptureTemplateDialog extends StatefulWidget {
  const _CaptureTemplateDialog({required this.data, required this.isBlueprint});

  final DesktopData data;
  final bool isBlueprint;

  @override
  State<_CaptureTemplateDialog> createState() => _CaptureTemplateDialogState();
}

final class _CaptureTemplateDialogState extends State<_CaptureTemplateDialog> {
  List<({String id, String name})> _sources = const [];
  String? _selectedId;
  bool _loading = true;
  bool _submitting = false;
  final _nameController = TextEditingController();

  @override
  void initState() {
    super.initState();
    unawaited(_loadSources());
  }

  @override
  void dispose() {
    _nameController.dispose();
    super.dispose();
  }

  Future<void> _loadSources() async {
    try {
      final api = desktopSharedApi(widget.data);
      if (widget.isBlueprint) {
        final groups = await api.fetchBotGroups(widget.data.endpoint);
        if (!mounted) return;
        setState(() {
          _sources = [for (final g in groups) (id: g.id, name: g.name)];
          _selectedId = _sources.firstOrNull?.id;
          _loading = false;
        });
      } else {
        final bots = await api.fetchTaskBots(widget.data.endpoint);
        if (!mounted) return;
        setState(() {
          _sources = [for (final b in bots) (id: b.id, name: b.name)];
          _selectedId = _sources.firstOrNull?.id;
          _loading = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _capture() async {
    final id = _selectedId;
    if (id == null) return;
    setState(() => _submitting = true);
    try {
      final api = desktopSharedApi(widget.data);
      if (widget.isBlueprint) {
        final customName = _nameController.text.trim();
        await api.saveTemplateBlueprintFromGroup(
          widget.data.endpoint,
          groupId: id,
          dryRun: false,
          autoRedact: true,
          overrides: customName.isEmpty
              ? null
              : OrgBlueprintDraftModel(name: customName),
        );
      } else {
        final scan = await api.saveTemplateRoleFromBot(
          widget.data.endpoint,
          botId: id,
          dryRun: true,
        );
        final draft = scan.draft;
        if (draft == null) throw Exception('未生成角色草稿');
        await api.createTemplateRole(
          widget.data.endpoint,
          CreateOrUpdateRoleTemplateInput(
            name: _nameController.text.trim().isEmpty
                ? draft.name
                : _nameController.text.trim(),
            description: draft.description,
            category: draft.category,
            defaultIsLead: draft.defaultIsLead,
            defaultCanWriteFiles: draft.defaultCanWriteFiles,
            defaultHandle: draft.defaultHandle,
            defaultFocus: draft.defaultFocus,
            identity: draft.identity,
            soul: draft.soul,
            tags: draft.tags,
          ),
        );
      }
      if (!mounted) return;
      desktopToast(context, widget.isBlueprint ? '已保存为团队蓝图' : '已沉淀为角色模板');
      Navigator.of(context).pop(true);
    } catch (err) {
      if (mounted) {
        desktopToast(context, '沉淀失败：$err');
        setState(() => _submitting = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Dialog(
      backgroundColor: tokens.popover,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(DesktopRadius.xl),
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 440),
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                widget.isBlueprint ? '从现有协作群保存为蓝图' : '从现有智能体沉淀为模板',
                style: DesktopType.title,
              ),
              const SizedBox(height: 14),
              if (_loading)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 24),
                  child: Center(child: DesktopSpinner()),
                )
              else if (_sources.isEmpty)
                Text(
                  widget.isBlueprint ? '暂无可保存的协作群' : '暂无可沉淀的智能体',
                  style: DesktopType.caption.copyWith(color: tokens.textMuted),
                )
              else ...[
                DropdownButtonFormField<String>(
                  initialValue: _selectedId,
                  decoration: InputDecoration(
                    isDense: true,
                    labelText: widget.isBlueprint ? '选择协作群' : '选择智能体',
                  ),
                  items: [
                    for (final s in _sources)
                      DropdownMenuItem(value: s.id, child: Text(s.name)),
                  ],
                  onChanged: (v) => setState(() => _selectedId = v),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _nameController,
                  decoration: const InputDecoration(
                    labelText: '自定义模板名称（留空则沿用原名）',
                  ),
                ),
              ],
              const SizedBox(height: 16),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  DesktopButton(
                    kind: DesktopButtonKind.ghost,
                    onPressed: _submitting
                        ? null
                        : () => Navigator.of(context).pop(false),
                    child: const Text('取消'),
                  ),
                  const SizedBox(width: 8),
                  DesktopButton(
                    kind: DesktopButtonKind.primary,
                    onPressed: (_submitting || _selectedId == null)
                        ? null
                        : _capture,
                    child: Text(_submitting ? '处理中…' : '确认沉淀'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

Future<bool> _confirmDiscardDraft(BuildContext context) async {
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) {
      final tokens = RcodexDesktopTokens.of(ctx);
      return Dialog(
        backgroundColor: tokens.popover,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(DesktopRadius.xl),
        ),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 380),
          child: Padding(
            padding: const EdgeInsets.all(20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  '放弃未保存更改？',
                  style: DesktopType.title.copyWith(fontSize: 15),
                ),
                const SizedBox(height: 8),
                Text(
                  '当前表单仍有未保存内容，关闭后将丢失修改。',
                  style: DesktopType.caption.copyWith(
                    color: tokens.textSecondary,
                  ),
                ),
                const SizedBox(height: 16),
                Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    DesktopButton(
                      kind: DesktopButtonKind.ghost,
                      onPressed: () => Navigator.of(ctx).pop(false),
                      child: const Text('继续编辑'),
                    ),
                    const SizedBox(width: 8),
                    DesktopButton(
                      kind: DesktopButtonKind.danger,
                      onPressed: () => Navigator.of(ctx).pop(true),
                      child: const Text('放弃关闭'),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      );
    },
  );
  return ok == true;
}
