part of 'desktop_shell.dart';

extension _DesktopShellNavGroups on DesktopShellState {
  List<DesktopShellNavGroup> _buildNavGroups() {
    final store = _needsInputStore;
    final hasAuthoritativeCounts = store != null && store.revision >= 0;
    final counts = store?.byDomain;
    final sessionBadge = hasAuthoritativeCounts ? counts!.session : _approvals;
    final botBadge = hasAuthoritativeCounts
        ? counts!.taskbot
        : _botActivity.pending;
    final groupBadge = hasAuthoritativeCounts
        ? counts!.botgroup
        : _groupActivity.pending;

    return [
      (
        id: 'workspace',
        title: '工作区',
        collapsible: false,
        items: [
          (
            keyName: 'nav-sessions',
            label: '会话',
            icon: DesktopGlyph.sessions,
            selected:
                _activePluginPageKey == null &&
                _extraView == null &&
                _section == DesktopSection.sessions,
            onTap: () => _select(DesktopSection.sessions),
            badgeCount: sessionBadge,
            warningDot: false,
            tone: DesktopGroupBadgeTone.warning,
          ),
          (
            keyName: 'nav-bots',
            label: '智能体',
            icon: DesktopGlyph.bot,
            selected:
                _activePluginPageKey == null &&
                _extraView == null &&
                _section == DesktopSection.bots,
            onTap: () => _select(DesktopSection.bots),
            badgeCount: botBadge,
            warningDot:
                _resolvePluginActiveView() != 'bots' &&
                (_botActivity.running ||
                    _unreadActivity.contains(DesktopSection.bots)),
            tone: DesktopGroupBadgeTone.info,
          ),
          (
            keyName: 'nav-groups',
            label: '协作群',
            icon: DesktopGlyph.group,
            selected:
                _activePluginPageKey == null &&
                _extraView == null &&
                _section == DesktopSection.groups,
            onTap: () => _select(DesktopSection.groups),
            badgeCount: groupBadge,
            warningDot:
                _resolvePluginActiveView() != 'botgroups' &&
                (_groupActivity.running ||
                    _unreadActivity.contains(DesktopSection.groups)),
            tone: DesktopGroupBadgeTone.info,
          ),
          (
            keyName: 'extra-taskBoard',
            label: '任务看板',
            icon: DesktopGlyph.listChecks,
            selected:
                _extraView == DesktopExtraView.taskBoard &&
                _activePluginPageKey == null,
            onTap: () => _selectExtra(DesktopExtraView.taskBoard),
            badgeCount: _boardBadge?.attention ?? 0,
            warningDot: false,
            tone: DesktopGroupBadgeTone.warning,
          ),
          (
            keyName: 'extra-localFiles',
            label: '本地文件',
            icon: DesktopGlyph.folderOpen,
            selected:
                _extraView == DesktopExtraView.localFiles &&
                _activePluginPageKey == null,
            onTap: () => _selectExtra(DesktopExtraView.localFiles),
            badgeCount: 0,
            warningDot: false,
            tone: DesktopGroupBadgeTone.none,
          ),
        ],
      ),
      (
        id: 'capabilities',
        title: '能力配置',
        collapsible: true,
        items: [
          (
            keyName: 'extra-templates',
            label: '人才市场',
            icon: DesktopGlyph.store,
            selected:
                _activePluginPageKey == null &&
                _extraView == DesktopExtraView.templates,
            onTap: () => _selectExtra(DesktopExtraView.templates),
            badgeCount: 0,
            warningDot: false,
            tone: DesktopGroupBadgeTone.none,
          ),
          (
            keyName: 'extra-skills',
            label: '技能',
            icon: DesktopGlyph.wrench,
            selected:
                _activePluginPageKey == null &&
                _extraView == DesktopExtraView.skills,
            onTap: () => _selectExtra(DesktopExtraView.skills),
            badgeCount: 0,
            warningDot: false,
            tone: DesktopGroupBadgeTone.none,
          ),
          (
            keyName: 'extra-plugins',
            label: '插件',
            icon: DesktopGlyph.puzzle,
            selected:
                _activePluginPageKey == null &&
                _extraView == DesktopExtraView.plugins,
            onTap: () => _selectExtra(DesktopExtraView.plugins),
            badgeCount: 0,
            warningDot: _plugins.any(hasPluginAttentionIssue),
            tone: DesktopGroupBadgeTone.danger,
          ),
          (
            keyName: 'extra-automation',
            label: '定时任务',
            icon: DesktopGlyph.calendarClock,
            selected:
                _activePluginPageKey == null &&
                _extraView == DesktopExtraView.automation,
            onTap: () => _selectExtra(DesktopExtraView.automation),
            badgeCount: 0,
            warningDot: false,
            tone: DesktopGroupBadgeTone.none,
          ),
          (
            keyName: 'extra-memory',
            label: '记忆',
            icon: DesktopGlyph.brainCircuit,
            selected:
                _activePluginPageKey == null &&
                _extraView == DesktopExtraView.memory,
            onTap: () => _selectExtra(DesktopExtraView.memory),
            badgeCount: _memoryPendingCount,
            warningDot: false,
            tone: DesktopGroupBadgeTone.warning,
          ),
          (
            keyName: 'nav-providers',
            label: '模型服务',
            icon: DesktopGlyph.slidersHorizontal,
            selected:
                _activePluginPageKey == null &&
                _extraView == null &&
                _section == DesktopSection.providers,
            onTap: () => _select(DesktopSection.providers),
            badgeCount: 0,
            warningDot: false,
            tone: DesktopGroupBadgeTone.none,
          ),
        ],
      ),
      (
        id: 'monitoring',
        title: '监控与管理',
        collapsible: true,
        items: [
          (
            keyName: 'extra-usage',
            label: '用量',
            icon: DesktopGlyph.barChart3,
            selected:
                _activePluginPageKey == null &&
                _extraView == DesktopExtraView.usage,
            onTap: () => _selectExtra(DesktopExtraView.usage),
            badgeCount: 0,
            warningDot: false,
            tone: DesktopGroupBadgeTone.none,
          ),
          (
            keyName: 'nav-system',
            label: '设置',
            icon: DesktopGlyph.settings,
            selected:
                _activePluginPageKey == null &&
                _extraView == null &&
                _section == DesktopSection.system,
            onTap: () => _select(DesktopSection.system),
            badgeCount: 0,
            warningDot: !widget.worker.connected,
            tone: DesktopGroupBadgeTone.danger,
          ),
        ],
      ),
      if (_pluginHost.slots.sidebarNavPanels.isNotEmpty)
        (
          id: 'extensions',
          title: '扩展工具',
          collapsible: true,
          items: [
            for (final slot in _pluginHost.slots.sidebarNavPanels)
              (
                keyName: 'plugin-page-${slot.key}',
                label: slot.label,
                icon: DesktopGlyph.puzzle,
                selected:
                    _activePluginPageKey == slot.key ||
                    _pluginHost.isSlotActive(slot.key),
                onTap: () => _pluginHost.openPanel(
                  slot.plugin.id,
                  slot.panel.id,
                  openMode: slot.openMode,
                ),
                badgeCount: 0,
                warningDot: false,
                tone: DesktopGroupBadgeTone.none,
              ),
          ],
        ),
    ];
  }

}
