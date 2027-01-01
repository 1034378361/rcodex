part of 'memory_entry_drawer.dart';

extension _MemoryEntryPanels on _MemoryEntryDrawerState {
  Widget _buildMetaPanel(RcodexDesktopTokens tokens) => Container(
    padding: const EdgeInsets.all(14),
    decoration: BoxDecoration(
      color: tokens.muted.withValues(alpha: 0.25),
      borderRadius: BorderRadius.circular(DesktopRadius.xl),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _MetaRow(
          label: '记忆路径',
          child: Row(
            children: [
              Expanded(
                child: Text(
                  _entry.uri.isEmpty ? '—' : _entry.uri,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.code.copyWith(
                    fontSize: 11.5,
                    color: tokens.textPrimary,
                  ),
                ),
              ),
              if (_entry.uri.isNotEmpty)
                IconButton(
                  tooltip: _copiedUri ? '已复制' : '复制路径',
                  padding: EdgeInsets.zero,
                  constraints: const BoxConstraints(
                    minWidth: 24,
                    minHeight: 24,
                  ),
                  onPressed: () => _copyText(_entry.uri, isUri: true),
                  icon: DesktopIcon(
                    _copiedUri ? DesktopGlyph.check : DesktopGlyph.copy,
                    size: 13,
                    color: _copiedUri ? tokens.primary : tokens.textMuted,
                  ),
                ),
            ],
          ),
        ),
        if (_entry.relatedPaths.isNotEmpty) ...[
          const SizedBox(height: 10),
          _MetaRow(
            label: '关联代码路径',
            child: Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                for (final path in _entry.relatedPaths)
                  InkWell(
                    onTap: () => _copyText(path),
                    borderRadius: BorderRadius.circular(DesktopRadius.sm),
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 7,
                        vertical: 2.5,
                      ),
                      decoration: BoxDecoration(
                        color: tokens.card,
                        borderRadius: BorderRadius.circular(DesktopRadius.sm),
                      ),
                      child: Text(
                        path,
                        style: DesktopType.code.copyWith(
                          fontSize: 11,
                          color: tokens.textPrimary,
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ],
        if (_entry.sourceRef.trim().isNotEmpty) ...[
          const SizedBox(height: 10),
          _MetaRow(
            label: '来源引用',
            child: Text(
              _entry.sourceRef,
              style: DesktopType.caption.copyWith(color: tokens.textPrimary),
            ),
          ),
        ],
        if (_entry.baselineCommit.trim().isNotEmpty) ...[
          const SizedBox(height: 10),
          _MetaRow(
            label: '基线提交',
            child: Align(
              alignment: Alignment.centerLeft,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                decoration: BoxDecoration(
                  color: tokens.card,
                  borderRadius: BorderRadius.circular(DesktopRadius.sm),
                ),
                child: Text(
                  _entry.baselineCommit.length > 8
                      ? _entry.baselineCommit.substring(0, 8)
                      : _entry.baselineCommit,
                  style: DesktopType.code.copyWith(
                    fontSize: 11,
                    color: tokens.textPrimary,
                  ),
                ),
              ),
            ),
          ),
        ],
      ],
    ),
  );

  Widget _buildPromotePanel(
    RcodexDesktopTokens tokens,
    ({Color base, Color soft, Color border, Color foreground}) success,
    ({Color base, Color soft, Color border, Color foreground}) info,
  ) {
    if (_createdProposalId != null) {
      return Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: success.soft.withValues(alpha: 0.65),
          borderRadius: BorderRadius.circular(DesktopRadius.xl),
          border: Border.all(color: success.border),
        ),
        child: Row(
          children: [
            Expanded(
              child: Text(
                '已提交晋升提案，等待人工审批后正式生效。',
                style: DesktopType.caption.copyWith(
                  color: success.foreground,
                  fontWeight: FontWeight.w500,
                ),
              ),
            ),
            const SizedBox(width: 8),
            DesktopButton(
              kind: DesktopButtonKind.secondary,
              height: 28,
              onPressed: () => _drawer.onJumpToProposal(_createdProposalId!),
              child: const Text('前往待审晋升查看'),
            ),
          ],
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: info.soft.withValues(alpha: 0.45),
        borderRadius: BorderRadius.circular(DesktopRadius.xl),
        border: Border.all(color: info.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            '晋升为正式规范',
            style: DesktopType.body.copyWith(
              fontSize: 13,
              fontWeight: FontWeight.w600,
              color: info.foreground,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            '高影响规范将进入「待审晋升」收件箱，由人工审核确认后生效。',
            style: DesktopType.caption.copyWith(
              fontSize: 11.5,
              color: tokens.textMuted,
            ),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final t in _promoteTargets())
                InkWell(
                  onTap: () => _update(() => _promoteTargetType = t.id),
                  borderRadius: BorderRadius.circular(DesktopRadius.md),
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 9,
                      vertical: 5,
                    ),
                    decoration: BoxDecoration(
                      color: _promoteTargetType == t.id
                          ? tokens.primary.withValues(alpha: 0.14)
                          : tokens.card,
                      borderRadius: BorderRadius.circular(DesktopRadius.md),
                      border: _promoteTargetType == t.id
                          ? Border.all(color: tokens.primary)
                          : null,
                    ),
                    child: Text(
                      t.label,
                      style: DesktopType.caption.copyWith(
                        fontSize: 11.5,
                        color: _promoteTargetType == t.id
                            ? tokens.primary
                            : tokens.textPrimary,
                        fontWeight: _promoteTargetType == t.id
                            ? FontWeight.w500
                            : FontWeight.w400,
                      ),
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 10),
          DesktopTextInput(
            controller: _promoteRationaleController,
            minLines: 2,
            maxLines: 3,
            hintText: '补充晋升理由（可选），方便审批人快速判断影响范围…',
          ),
          const SizedBox(height: 10),
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              DesktopButton(
                kind: DesktopButtonKind.ghost,
                height: 28,
                onPressed: _submittingProposal
                    ? null
                    : () => _update(() => _promoting = false),
                child: const Text('收起'),
              ),
              const SizedBox(width: 6),
              DesktopButton(
                kind: DesktopButtonKind.primary,
                height: 28,
                onPressed: _submittingProposal ? null : _submitPromotion,
                child: Text(_submittingProposal ? '提交中…' : '提交晋升提案'),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildEditForm(RcodexDesktopTokens tokens) {
    final kindOpts = memoryKindOptionsForScope(_editScope);
    final needProject = _editScope == 'project' || _editScope == 'bot_project';
    final needGroup = _editScope == 'group';
    final needBot = _editScope == 'bot_project' || _editScope == 'bot_global';

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        DesktopFormField(
          label: '标题',
          required: true,
          child: DesktopTextInput(controller: _titleController),
        ),
        const SizedBox(height: 14),
        DesktopFormField(
          label: '正文内容',
          required: true,
          child: DesktopTextInput(
            controller: _bodyController,
            minLines: 6,
            maxLines: 12,
          ),
        ),
        const SizedBox(height: 14),
        DesktopFormField(
          label: '归属域（修改可跨域迁移）',
          child: Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final s in const [
                ('project', '项目共享'),
                ('group', '协作群'),
                ('user', '用户全局'),
                ('bot_project', 'Bot × 项目'),
                ('bot_global', 'Bot 通用'),
              ])
                InkWell(
                  onTap: () => _update(() {
                    _editScope = s.$1;
                    final nextKinds = memoryKindOptionsForScope(s.$1);
                    if (!nextKinds.any((k) => k.id == _editKind)) {
                      _editKind = nextKinds.first.id;
                    }
                  }),
                  borderRadius: BorderRadius.circular(DesktopRadius.md),
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 9,
                      vertical: 5,
                    ),
                    decoration: BoxDecoration(
                      color: _editScope == s.$1
                          ? tokens.primary.withValues(alpha: 0.12)
                          : tokens.canvas,
                      borderRadius: BorderRadius.circular(DesktopRadius.md),
                      border: _editScope == s.$1
                          ? Border.all(color: tokens.primary)
                          : null,
                    ),
                    child: Text(
                      s.$2,
                      style: DesktopType.caption.copyWith(
                        fontSize: 12,
                        color: _editScope == s.$1
                            ? tokens.primary
                            : tokens.textPrimary,
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ),
        if (_editScope != _entry.scope &&
            (needProject || needGroup || needBot)) ...[
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              if (needProject && _drawer.projects.isNotEmpty)
                _MiniSelect(
                  label: '目标项目',
                  value: _editProjectId,
                  options: _drawer.projects,
                  onChanged: (v) => _update(() => _editProjectId = v),
                ),
              if (needGroup && _drawer.groups.isNotEmpty)
                _MiniSelect(
                  label: '目标协作群',
                  value: _editGroupId,
                  options: _drawer.groups,
                  onChanged: (v) => _update(() => _editGroupId = v),
                ),
              if (needBot && _drawer.bots.isNotEmpty)
                _MiniSelect(
                  label: '目标 Bot',
                  value: _editBotId,
                  options: _drawer.bots,
                  onChanged: (v) => _update(() => _editBotId = v),
                ),
            ],
          ),
        ],
        const SizedBox(height: 14),
        DesktopFormField(
          label: '记忆类目',
          child: Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final k in kindOpts)
                InkWell(
                  onTap: () => _update(() => _editKind = k.id),
                  borderRadius: BorderRadius.circular(DesktopRadius.md),
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 9,
                      vertical: 4,
                    ),
                    decoration: BoxDecoration(
                      color: _editKind == k.id
                          ? tokens.sidebarActive
                          : tokens.canvas,
                      borderRadius: BorderRadius.circular(DesktopRadius.md),
                    ),
                    child: Text(k.label, style: DesktopType.caption),
                  ),
                ),
            ],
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
            hintText: '每行一个相对路径',
          ),
        ),
        if (_entry.status == 'stale') ...[
          const SizedBox(height: 12),
          InkWell(
            onTap: () => _update(() => _refreshBaseline = !_refreshBaseline),
            child: Row(
              children: [
                SizedBox(
                  width: 18,
                  height: 18,
                  child: Checkbox(
                    value: _refreshBaseline,
                    onChanged: (v) =>
                        _update(() => _refreshBaseline = v == true),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    '保存同时刷新代码基线，解除过期状态',
                    style: DesktopType.caption.copyWith(
                      color: tokens.textPrimary,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ],
    );
  }
}

final class _MetaRow extends StatelessWidget {
  const _MetaRow({required this.label, required this.child});

  final String label;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          label,
          style: DesktopType.caption.copyWith(
            fontSize: 11,
            color: tokens.textMuted,
          ),
        ),
        const SizedBox(height: 4),
        child,
      ],
    );
  }
}

final class _MiniSelect extends StatelessWidget {
  const _MiniSelect({
    required this.label,
    required this.value,
    required this.options,
    required this.onChanged,
  });

  final String label;
  final String? value;
  final List<({String id, String name})> options;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final name = options.where((o) => o.id == value).firstOrNull?.name ?? label;
    return PopupMenuButton<String>(
      onSelected: onChanged,
      itemBuilder: (_) => [
        for (final o in options)
          PopupMenuItem<String>(
            value: o.id,
            height: 32,
            child: Text(o.name, style: DesktopType.caption),
          ),
      ],
      child: Container(
        height: 30,
        padding: const EdgeInsets.symmetric(horizontal: 10),
        decoration: BoxDecoration(
          color: tokens.canvas,
          borderRadius: BorderRadius.circular(DesktopRadius.md),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text('$label：$name', style: DesktopType.caption),
            const SizedBox(width: 4),
            DesktopIcon(
              DesktopGlyph.chevronDown,
              size: 12,
              color: tokens.textMuted,
            ),
          ],
        ),
      ),
    );
  }
}
