part of 'botgroup_editor_sheet_view.dart';

extension _EditorSections on _BotGroupEditorSheetState {
  Widget _buildStepperRow({
    required BuildContext context,
    required String label,
    required int value,
    required int min,
    required int max,
    required ValueChanged<int> onChanged,
  }) {
    final tokens = context.appThemeTokens;
    return Row(
      children: [
        Expanded(
          child: Text(
            label,
            style: Theme.of(
              context,
            ).textTheme.bodyMedium?.copyWith(color: tokens.textPrimary),
          ),
        ),
        IconButton(
          tooltip: context.tr('减少步数'),
          onPressed: !_c.submitting && value > min
              ? () => onChanged(value - 1)
              : null,
          icon: const Icon(Icons.remove_circle_outline_rounded, size: 20),
        ),
        SizedBox(
          width: 28,
          child: Text(
            '$value',
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              fontWeight: FontWeight.w700,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ),
        IconButton(
          tooltip: context.tr('增加步数'),
          onPressed: !_c.submitting && value < max
              ? () => onChanged(value + 1)
              : null,
          icon: const Icon(Icons.add_circle_outline_rounded, size: 20),
        ),
      ],
    );
  }

  List<Widget> _basicFields() {
    return [
      WellInput(
        child: TextField(
          key: const ValueKey('botgroup-editor-name-field'),
          controller: _c.nameController,
          enabled: !_c.submitting,
          decoration: InputDecoration(
            labelText: context.tr('协作群名称'),
            hintText: context.tr('例如：核心全栈协作群'),
          ),
        ),
      ),
      const SizedBox(height: 12),
      WellInput(
        child: TextField(
          key: const ValueKey('botgroup-editor-workspace-field'),
          controller: _c.workspaceController,
          decoration: InputDecoration(
            labelText: context.tr('项目目录（可选）'),
            hintText: context.tr('输入绝对路径'),
            suffixIcon: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (_c.workspaceController.text.isNotEmpty)
                  IconButton(
                    tooltip: context.tr('清除'),
                    onPressed: _c.workspaceController.clear,
                    icon: const Icon(Icons.close_rounded, size: 18),
                  ),
                if (widget.config != null)
                  IconButton(
                    key: const ValueKey('botgroup-pick-dir-btn'),
                    tooltip: context.tr('选择目录'),
                    onPressed: _c.pickingDir ? null : _pickWorkspaceDirectory,
                    icon: _c.pickingDir
                        ? const SizedBox.square(
                            dimension: 14,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.folder_open_rounded, size: 20),
                  ),
              ],
            ),
          ),
        ),
      ),
      if (_c.hasWorkspace)
        Padding(
          padding: const EdgeInsets.only(top: 10),
          child: AppSegmentTrack(
            second: _c.worktreeMode == 'direct',
            labels: (context.tr('隔离 Git worktree'), context.tr('直接修改主目录')),
            onChanged: _c.submitting
                ? null
                : (direct) =>
                      _c.updateOptions(mode: direct ? 'direct' : 'isolated'),
          ),
        ),
    ];
  }

  Widget _advancedSettings() {
    final tokens = context.appThemeTokens;
    return FormDisclosure(
      key: const ValueKey('botgroup-advanced-tile'),
      title: Row(
        children: [
          Text(
            context.tr('高级设置'),
            style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
          ),
          const SizedBox(width: 6),
          Expanded(
            child: Text(
              [
                _c.autonomousEnabled
                    ? "${context.tr('自主协作')} · ${_c.maxAutonomousHops} ${context.tr('步')}"
                    : context.tr('自主协作已关'),
                if ((_c.autoRouteModel ?? '').isNotEmpty) context.tr('自定义模型'),
              ].join(' · '),
              textAlign: TextAlign.end,
              style: _caption(tokens.textMuted),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ),
        ],
      ),
      children: [
        WellInput(
          child: TextField(
            controller: _c.descController,
            maxLines: 3,
            minLines: 1,
            enabled: !_c.submitting,
            decoration: InputDecoration(
              labelText: context.tr('群简介（可选）'),
              hintText: context.tr('简述该群负责的项目或领域'),
            ),
          ),
        ),
        const SizedBox(height: 8),
        SettingsSwitchRow(
          title: context.tr('开启成员自主协作'),
          subtitle: context.tr('成员可按职能主动交棒给其他队友接力完成任务'),
          value: _c.autonomousEnabled,
          onChanged: _c.submitting
              ? null
              : (v) => _c.updateOptions(autonomous: v),
          icon: Icons.tune_rounded,
        ),
        if (_c.autonomousEnabled)
          _buildStepperRow(
            context: context,
            label: context.tr('单轮最大接力步数'),
            value: _c.maxAutonomousHops,
            min: 1,
            max: 30,
            onChanged: (v) => _c.updateOptions(hops: v),
          ),
        const SizedBox(height: 8),
        WellInput(
          child: TextField(
            controller: _c.guidelinesController,
            enabled: !_c.submitting,
            minLines: 3,
            maxLines: 5,
            decoration: InputDecoration(
              labelText: context.tr('团队协作约定（可选）'),
              hintText: context.tr('例如：优先直接给结论，高风险变更前先请管理员确认'),
            ),
          ),
        ),
        if (widget.config != null) ...[
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: Text(
                  context.tr('本群自动认领轻量模型（可选覆盖）'),
                  style: Theme.of(context).textTheme.labelMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                    color: tokens.textPrimary,
                  ),
                ),
              ),
              if ((_c.autoRouteProviderConfigId?.trim().isNotEmpty ?? false) ||
                  (_c.autoRouteModel?.trim().isNotEmpty ?? false))
                TextButton(
                  onPressed: _c.submitting
                      ? null
                      : () => _c.setRouteModel(null, null),
                  child: Text(context.tr('恢复跟随系统')),
                ),
            ],
          ),
          const SizedBox(height: 4),
          SoftPill(
            key: const ValueKey('botgroup-editor-pick-autoroute-btn'),
            onPressed: (_c.loadingAutoRouteMeta || _c.submitting)
                ? null
                : _pickAutoRouteModel,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.auto_awesome_outlined, size: 16),
                const SizedBox(width: 6),
                Flexible(
                  child: Text(
                    _c.loadingAutoRouteMeta
                        ? context.tr('正在加载模型目录…')
                        : describeBotGroupRouteModel(
                            catalogProviders: _c.catalogProviders,
                            providerConfigId: _c.autoRouteProviderConfigId,
                            model: _c.autoRouteModel,
                            emptyLabel: context.tr('跟随系统设置（默认）'),
                          ),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 4),
          Text(
            '${context.tr('当前系统默认')}：${describeBotGroupRouteModel(catalogProviders: _c.catalogProviders, providerConfigId: _c.globalSettings?.autoRouteProviderConfigId, model: _c.globalSettings?.autoRouteModel, emptyLabel: context.tr('未配置（默认由负责人接手）'))}',
            style: Theme.of(
              context,
            ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
          ),
        ],
      ],
    );
  }
}
