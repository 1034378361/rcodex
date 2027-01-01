import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_view_parts.dart';
import '../desktop_taskbot_tags.dart';
import 'botgroup_ui_helpers.dart';

/// 推入式群设置 / 新建抽屉（400px RightSideDrawerShell，无「启停群」开关）。
final class DesktopBotGroupSettingsDrawer extends StatefulWidget {
  const DesktopBotGroupSettingsDrawer({
    super.key,
    required this.api,
    required this.endpoint,
    this.initialGroup,
    required this.onSaved,
    required this.onResetContext,
    required this.onDeleted,
    required this.onClose,
  });

  final GatewayApi api;
  final AuthConfig endpoint;
  final BotGroupModel? initialGroup;
  final ValueChanged<BotGroupModel> onSaved;
  final VoidCallback onResetContext;
  final VoidCallback onDeleted;
  final VoidCallback onClose;

  @override
  State<DesktopBotGroupSettingsDrawer> createState() =>
      DesktopBotGroupSettingsDrawerState();
}

class DesktopBotGroupSettingsDrawerState
    extends State<DesktopBotGroupSettingsDrawer> {
  late final TextEditingController _name;
  late final TextEditingController _desc;
  late final TextEditingController _workspace;
  late final TextEditingController _guidelines;
  late String _worktreeMode;
  late bool _autonomousEnabled;
  late int _maxHops;
  late List<BotGroupMemberModel> _members;
  List<TaskBotModel> _availableBots = const [];
  String _botQuery = '';
  String? _tagFilter;
  bool _saving = false;
  bool _dirty = false;
  VoidCallback? _leave;
  String? _notice;
  String? _requestId;
  final _newBots = <String, Map<String, dynamic>>{};
  String? _editingMemberId;
  BotGroupMemberModel? _removedUndoMember;
  Timer? _undoTimer;

  bool interceptClose(VoidCallback leave) {
    if (_saving) return true;
    if (!_dirty) return false;
    setState(() => _leave = leave);
    return true;
  }

  Future<void> _generate() async {
    var prompt = '';
    final accepted = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('AI 建群'),
        content: SizedBox(
          width: 440,
          child: TextField(
            autofocus: true,
            maxLines: 4,
            decoration: InputDecoration(
              labelText: '团队目标与分工',
              helperText: _dirty
                  ? '生成后会替换当前群资料与成员，保存前不会创建智能体。'
                  : '生成草稿后可以继续编辑，保存时才创建团队。',
            ),
            onChanged: (value) => prompt = value.trim(),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('取消'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('生成草稿'),
          ),
        ],
      ),
    );
    if (!mounted || accepted != true || prompt.isEmpty) return;
    setState(() {
      _saving = true;
      _notice = '正在生成团队草稿…';
    });
    try {
      final result = await widget.api.scheduleRequest(
        widget.endpoint,
        '/botgroups/ai-draft',
        method: 'POST',
        body: {
          'prompt': prompt,
          'preferReuseExisting': true,
          if (_workspace.text.trim().isNotEmpty)
            'workspacePath': _workspace.text.trim(),
        },
      );
      if (!mounted) return;
      final draft = result['draft'] as Map;
      final pending = <String, Map<String, dynamic>>{};
      final members = <BotGroupMemberModel>[];
      for (final member in (draft['members'] as List).whereType<Map>()) {
        final create = member['mode'] == 'create';
        final id = create
            ? 'draft-${members.length}'
            : member['existingBotId'] as String;
        if (create) {
          final bot = member['newBotDraft'] as Map;
          pending[id] = {
            for (final field in [
              'name',
              'description',
              'identity',
              'soul',
              'template',
              'executionMode',
              'avatar',
            ])
              if (bot[field] != null) field: bot[field],
          };
        }
        final existing = _availableBots
            .where((bot) => bot.id == id)
            .firstOrNull;
        final isLead =
            member['isLead'] == true || member['role'] == 'lead';
        final canWriteFiles =
            member['canWriteFiles'] == true || member['role'] == 'dev';
        members.add(
          BotGroupMemberModel(
            botId: id,
            isLead: isLead,
            canWriteFiles: canWriteFiles,
            handle: member['handle'] ?? id,
            focus: member['focus'] ?? '',
            name: pending[id]?['name'] ?? existing?.name ?? '',
            avatar: existing?.avatar,
          ),
        );
      }
      if (members.isEmpty) throw const FormatException('草稿中没有可用成员');
      _undoTimer?.cancel();
      setState(() {
        _newBots
          ..clear()
          ..addAll(pending);
        _members = members;
        _editingMemberId = null;
        _removedUndoMember = null;
        _requestId = 'ai-commit-${DateTime.now().microsecondsSinceEpoch}';
        _name.text = draft['name'] ?? '';
        _desc.text = draft['description'] ?? '';
        _guidelines.text = draft['guidelines'] ?? '';
        _worktreeMode = draft['worktreeMode'] == 'direct'
            ? 'direct'
            : 'isolated';
        _dirty = true;
        final warnings = result['warnings'];
        _notice = [
          '请核对成员与分工，保存后将创建团队。',
          if (warnings is List) ...warnings,
        ].join('\n');
      });
    } catch (error) {
      if (mounted) setState(() => _notice = '生成失败：$error');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _exportBlueprint() async {
    if (_dirty) {
      setState(() => _notice = '请先保存修改，再导出团队蓝图。');
      return;
    }
    setState(() {
      _saving = true;
      _notice = null;
    });
    try {
      final id = widget.initialGroup!.id;
      final scan = await widget.api.saveTemplateBlueprintFromGroup(
        widget.endpoint,
        groupId: id,
        dryRun: true,
        autoRedact: true,
        includeKnowledge: false,
      );
      if (!mounted) return;
      final findings = scan.findings
          .map((item) => '${item.field}：${item.suggestion}')
          .join('\n');
      if (scan.blocked) {
        setState(() => _notice = '发现敏感内容，无法导出。\n$findings');
        return;
      }
      final ok = await desktopConfirm(
        context,
        '存为专家团队蓝图',
        '保存「${_name.text}」的成员和协作配置，自动脱敏，不包含知识文件。\n$findings',
        '确认保存',
      );
      if (!ok || !mounted) return;
      final result = await widget.api.saveTemplateBlueprintFromGroup(
        widget.endpoint,
        groupId: id,
        dryRun: false,
        autoRedact: true,
        includeKnowledge: false,
        acknowledgeWarnings: true,
      );
      if (mounted) {
        setState(
          () => _notice = result.blocked || result.blueprint == null
              ? '未能保存蓝图，请检查敏感内容。'
              : '已保存专家团队蓝图',
        );
      }
    } catch (error) {
      if (mounted) setState(() => _notice = '导出失败：$error');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  void initState() {
    super.initState();
    final g = widget.initialGroup;
    _name = TextEditingController(text: g?.name ?? '');
    _desc = TextEditingController(text: g?.description ?? '');
    _workspace = TextEditingController(text: g?.workspacePath ?? '');
    _guidelines = TextEditingController(
      text: g?.orchestration.guidelines ?? '',
    );
    _worktreeMode = g?.worktreeMode ?? 'isolated';
    _autonomousEnabled = g?.orchestration.autonomousEnabled ?? true;
    _maxHops = g?.orchestration.maxAutonomousHops ?? 12;
    _members = List<BotGroupMemberModel>.from(g?.members ?? const []);
    unawaited(_loadBots());
  }

  Future<void> _loadBots() async {
    try {
      final bots = await widget.api.fetchTaskBots(widget.endpoint);
      if (mounted) setState(() => _availableBots = bots);
    } catch (_) {}
  }

  @override
  void dispose() {
    _undoTimer?.cancel();
    _name.dispose();
    _desc.dispose();
    _workspace.dispose();
    _guidelines.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving) return;
    final handles = _members
        .map((member) => member.handle.trim().toLowerCase())
        .toSet();
    if (_name.text.trim().isEmpty ||
        handles.contains('') ||
        handles.length != _members.length) {
      setState(() => _notice = '请填写群名称，成员提及名不能为空或重复。');
      return;
    }
    setState(() => _saving = true);
    try {
      final orchestration = BotGroupOrchestrationModel(
        autonomousEnabled: _autonomousEnabled,
        maxAutonomousHops: _maxHops,
        guidelines: _guidelines.text.trim().isEmpty
            ? null
            : _guidelines.text.trim(),
      );
      final ws = _workspace.text.trim();
      final payload = <String, dynamic>{
        'name': _name.text.trim(),
        'description': _desc.text.trim(),
        if (ws.isNotEmpty) 'workspacePath': ws,
        'worktreeMode': _worktreeMode,
        'members': _members.map((m) => m.toJson()).toList(growable: false),
        'orchestration': orchestration.toJson(),
      };
      final BotGroupModel saved;
      if (_requestId != null) {
        payload.remove('members');
        final result = await widget.api.scheduleRequest(
          widget.endpoint,
          '/botgroups/ai-commit',
          method: 'POST',
          body: {
            'clientRequestId': _requestId,
            'group': payload,
            'members': [
              for (final member in _members)
                {
                  'isLead': member.isLead,
                  'canWriteFiles': member.canWriteFiles,
                  'handle': member.handle,
                  'focus': member.focus,
                  if (_newBots.containsKey(member.botId)) ...{
                    'mode': 'create',
                    'bot': {
                      ..._newBots[member.botId]!,
                      if (ws.isNotEmpty) 'workspacePath': ws,
                    },
                  } else ...{
                    'mode': 'reuse',
                    'botId': member.botId,
                  },
                },
            ],
          },
        );
        saved = BotGroupModel.fromJson(result['group'] as Map<String, dynamic>);
      } else {
        saved = widget.initialGroup == null
            ? await widget.api.createBotGroup(widget.endpoint, payload)
            : await widget.api.updateBotGroup(
                widget.endpoint,
                widget.initialGroup!.id,
                payload,
              );
      }
      if (mounted) {
        _dirty = false;
        widget.onSaved(saved);
      }
    } catch (error) {
      if (mounted) setState(() => _notice = '保存失败：$error');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final selectedIds = _members.map((member) => member.botId).toSet();
    final available = _availableBots
        .where((bot) => !selectedIds.contains(bot.id))
        .toList();
    final pool = taskBotTagPool(available);
    final filter =
        pool.contains(_tagFilter) || (_tagFilter == '' && pool.isNotEmpty)
        ? _tagFilter
        : null;
    final candidates = available.where(
      (bot) => matchesTaskBot(bot, _botQuery, filter),
    );
    final tokens = RcodexDesktopTokens.of(context);
    final isEdit = widget.initialGroup != null;

    return DesktopFormDrawer(
      title: isEdit ? '协作群设置' : '新建协作群',
      subtitle: _dirty ? '有未保存的修改' : widget.initialGroup?.id,
      width: 400,
      onClose: () {
        if (!interceptClose(widget.onClose)) widget.onClose();
      },
      actions: [
        if (_leave != null) ...[
          DesktopButton(
            kind: DesktopButtonKind.ghost,
            onPressed: _saving ? null : () => setState(() => _leave = null),
            child: const Text('继续编辑'),
          ),
          DesktopButton(
            kind: DesktopButtonKind.ghost,
            onPressed: _saving
                ? null
                : () {
                    _dirty = false;
                    _leave!();
                  },
            child: const Text('放弃修改'),
          ),
        ] else if (isEdit) ...[
          DesktopButton(
            kind: DesktopButtonKind.ghost,
            onPressed: _saving
                ? null
                : () async {
                    final ok = await desktopConfirm(
                      context,
                      '开启新话题',
                      '将重置「${widget.initialGroup!.name}」的成员上下文记忆，是否继续？',
                      '确认开启',
                    );
                    if (ok && mounted) widget.onResetContext();
                  },
            child: const Text('开启新话题'),
          ),
          const Spacer(),
          DesktopButton(
            kind: DesktopButtonKind.ghost,
            onPressed: _saving
                ? null
                : () async {
                    final ok = await desktopConfirm(
                      context,
                      '删除协作群',
                      '确认永久删除「${widget.initialGroup!.name}」？此操作不可撤销。',
                      '长按永久删除',
                      holdToConfirm: true,
                    );
                    if (!ok || !mounted) return;
                    await widget.api.deleteBotGroup(
                      widget.endpoint,
                      widget.initialGroup!.id,
                    );
                    if (mounted) widget.onDeleted();
                  },
            child: Text(
              '删除',
              style: TextStyle(
                color: tokens.semantic(DesktopTone.danger).foreground,
              ),
            ),
          ),
          const SizedBox(width: 6),
        ],
        DesktopButton(
          onPressed: _saving ? null : _save,
          child: Text(_saving ? '保存中…' : '保存'),
        ),
      ],
      child: AbsorbPointer(
        absorbing: _saving,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            DesktopButton(
              onPressed: _saving
                  ? null
                  : isEdit
                  ? _exportBlueprint
                  : _generate,
              child: Text(isEdit ? '存为专家团队蓝图' : 'AI 建群'),
            ),
            if (_notice != null)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Text(_notice!),
              ),
            DesktopFormSection(
              title: '基础信息',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    controller: _name,
                    onChanged: (_) => setState(() => _dirty = true),
                    decoration: const InputDecoration(labelText: '群名称'),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: _desc,
                    onChanged: (_) => setState(() => _dirty = true),
                    maxLines: 2,
                    decoration: const InputDecoration(labelText: '描述'),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 14),
            DesktopFormSection(
              title: '工作区与代码隔离',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    controller: _workspace,
                    onChanged: (_) => setState(() => _dirty = true),
                    decoration: const InputDecoration(labelText: '绑定工作区路径（可选）'),
                  ),
                  const SizedBox(height: 8),
                  DesktopSegmentedControl<String>(
                    value: _worktreeMode,
                    onChanged: (next) => setState(() {
                      _worktreeMode = next;
                      _dirty = true;
                    }),
                    options: const [
                      (value: 'isolated', label: 'worktree 隔离', icon: null),
                      (value: 'direct', label: '直改主目录', icon: null),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 14),
            DesktopFormSection(
              title: '群成员矩阵（${_members.length}）',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (_removedUndoMember != null)
                    Container(
                      margin: const EdgeInsets.only(bottom: 8),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 6,
                      ),
                      decoration: BoxDecoration(
                        color: tokens.surfaceWell,
                        borderRadius: BorderRadius.circular(DesktopRadius.lg),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              '已移除 ${_removedUndoMember!.displayName}',
                              style: DesktopType.caption,
                            ),
                          ),
                          TextButton(
                            onPressed: () {
                              _undoTimer?.cancel();
                              setState(() {
                                _members.add(_removedUndoMember!);
                                _removedUndoMember = null;
                              });
                            },
                            child: const Text('撤销'),
                          ),
                        ],
                      ),
                    ),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      for (final m in _members)
                        InputChip(
                          label: Text(
                            '${m.displayName} (${formatBotGroupMemberRole(isLead: m.isLead, canWriteFiles: m.canWriteFiles)})${_newBots.containsKey(m.botId) ? ' · 待创建' : ''}',
                          ),
                          selected: _editingMemberId == m.botId,
                          onPressed: () => setState(
                            () => _editingMemberId = _editingMemberId == m.botId
                                ? null
                                : m.botId,
                          ),
                          onDeleted: () {
                            _undoTimer?.cancel();
                            setState(() {
                              _removedUndoMember = m;
                              _members.removeWhere((x) => x.botId == m.botId);
                              _dirty = true;
                            });
                            _undoTimer = Timer(const Duration(seconds: 4), () {
                              if (mounted) {
                                setState(() => _removedUndoMember = null);
                              }
                            });
                          },
                        ),
                    ],
                  ),
                  if (_editingMemberId != null) _buildInlineMemberEditor(),
                  const SizedBox(height: 8),
                  if (available.isNotEmpty) ...[
                    TextField(
                      decoration: const InputDecoration(
                        hintText: '搜索名称、职责或标签…',
                      ),
                      onChanged: (text) => setState(() => _botQuery = text),
                    ),
                    if (pool.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 8),
                        child: TaskBotTagFilter(
                          pool: pool,
                          value: filter,
                          onChanged: (tag) => setState(() => _tagFilter = tag),
                        ),
                      ),
                    DropdownButtonFormField<String>(
                      isExpanded: true,
                      key: ValueKey(_members.length),
                      decoration: const InputDecoration(labelText: '添加现有智能体'),
                      items: [
                        for (final bot in candidates)
                          DropdownMenuItem(
                            value: bot.id,
                            child: Text(
                              [bot.name, ...bot.tags].join(' · '),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                      ],
                      onChanged: (botId) {
                        if (botId == null) return;
                        final bot = _availableBots
                            .where((b) => b.id == botId)
                            .firstOrNull;
                        if (bot == null) return;
                        setState(() {
                          _members.add(
                            BotGroupMemberModel(
                              botId: bot.id,
                              isLead: false,
                              canWriteFiles: false,
                              handle: bot.id,
                              name: bot.name,
                              avatar: bot.avatar,
                            ),
                          );
                          _dirty = true;
                        });
                      },
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 14),
            DesktopFormSection(
              title: '自主协作编排',
              child: Material(
                type: MaterialType.transparency,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('启用自主接力协作'),
                      value: _autonomousEnabled,
                      onChanged: (v) => setState(() {
                        _autonomousEnabled = v;
                        _dirty = true;
                      }),
                    ),
                    TextField(
                      controller: _guidelines,
                      maxLines: 3,
                      onChanged: (_) => setState(() => _dirty = true),
                      decoration: const InputDecoration(labelText: '群协作准则'),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildInlineMemberEditor() {
    final idx = _members.indexWhere((m) => m.botId == _editingMemberId);
    if (idx < 0) return const SizedBox.shrink();
    final m = _members[idx];
    void update(String field, String value) => setState(() {
      _members[idx] = BotGroupMemberModel.fromJson({
        ..._members[idx].toJson(),
        field: value,
      });
      _dirty = true;
    });
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      key: ValueKey(m.botId),
      child: DesktopSurface(
        elevation: DesktopElevation.well,
        radius: DesktopRadius.lg,
        padding: const EdgeInsets.all(10),
        child: Material(
          type: MaterialType.transparency,
          child: Column(
            children: [
              TextFormField(
                initialValue: m.handle,
                decoration: const InputDecoration(
                  labelText: '提及名',
                  prefixText: '@',
                ),
                onChanged: (value) =>
                    update('handle', value.trim().replaceFirst(RegExp(r'^@'), '')),
              ),
              TextFormField(
                initialValue: m.focus,
                decoration: const InputDecoration(labelText: '职责与关注点'),
                maxLines: 2,
                onChanged: (value) => update('focus', value.trim()),
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('设为群负责人'),
                value: m.isLead,
                onChanged: (value) => setState(() {
                  _members[idx] = BotGroupMemberModel.fromJson({
                    ..._members[idx].toJson(),
                    'isLead': value,
                  });
                  _dirty = true;
                }),
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('允许修改工作区文件'),
                value: m.canWriteFiles,
                onChanged: (value) => setState(() {
                  _members[idx] = BotGroupMemberModel.fromJson({
                    ..._members[idx].toJson(),
                    'canWriteFiles': value,
                  });
                  _dirty = true;
                }),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
