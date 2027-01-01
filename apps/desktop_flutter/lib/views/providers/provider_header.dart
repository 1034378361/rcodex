part of '../desktop_providers.dart';

extension _ProviderHeader on _DesktopProvidersState {
  Widget _buildHeader(RcodexDesktopTokens tokens) {
    final enabledCount = _providers.where((p) => p.enabled).length;
    final installedRuntimes = _runtimes.where((r) => r.installed).length;
    final totalRuntimes = _runtimes.isEmpty ? 5 : _runtimes.length;
    final updatableRuntimes = _runtimes
        .where((r) => r.installed && r.hasAvailableUpdate)
        .length;
    return LayoutBuilder(
      builder: (context, c) {
        final compact = c.maxWidth < 1020;
        return DesktopPageHeader(
          title: Row(
            children: [
              Flexible(
                child: Text(
                  '模型服务',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.title.copyWith(
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              if (c.maxWidth >= 750) ...[
                const SizedBox(width: 10),
                DesktopBadge(
                  '$enabledCount 已启用',
                  tone: enabledCount > 0
                      ? DesktopTone.success
                      : DesktopTone.neutral,
                ),
              ],
            ],
          ),
          actions: [
            DesktopSearchInput(
              width: compact ? (c.maxWidth < 750 ? 100 : 145) : 220,
              controller: _searchController,
              hintText: '搜索名称、地址或中转站...',
              onChanged: (value) =>
                  _updateHeader(() => _search = value.trim().toLowerCase()),
              suffixIcon: _search.isNotEmpty
                  ? IconButton(
                      tooltip: '清空搜索',
                      padding: EdgeInsets.zero,
                      onPressed: () {
                        _searchController.clear();
                        _updateHeader(() => _search = '');
                      },
                      icon: const DesktopIcon(DesktopGlyph.close, size: 12),
                    )
                  : null,
            ),

            PopupMenuButton<_ProviderKind>(
              tooltip: '模型源类型：${_kind.label}',
              initialValue: _kind,
              onSelected: _changeKind,
              itemBuilder: (_) => [
                for (final item in _ProviderKind.values)
                  PopupMenuItem(value: item, child: Text(item.label)),
              ],
              icon: DesktopIcon(
                DesktopGlyph.slidersHorizontal,
                size: 15,
                color: _kind == _ProviderKind.all
                    ? tokens.textMuted
                    : tokens.primary,
              ),
            ),
            DesktopSegmentedControl<_ProviderFilter>(
              height: 30,
              value: _filter,
              onChanged: (next) => _updateHeader(() => _filter = next),
              options: [
                for (final item in _ProviderFilter.values)
                  (value: item, label: item.label, icon: null),
              ],
            ),
            DesktopIconAction(
              DesktopGlyph.refresh,
              '刷新模型源',
              _loading || _mutating ? null : _loadAll,
            ),
            DesktopButton(
              height: 30,
              kind: DesktopButtonKind.secondary,
              tooltip: updatableRuntimes > 0
                  ? '$updatableRuntimes 个运行时有更新'
                  : '管理 CLI 运行时 $installedRuntimes/$totalRuntimes',
              onPressed: () => _updateHeader(() {
                _runtimeDrawerOpen = true;
                _drawerOpen = false;
              }),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (updatableRuntimes > 0) ...[
                    Container(
                      width: 6,
                      height: 6,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: tokens.semantic(DesktopTone.warning).base,
                      ),
                    ),
                    const SizedBox(width: 6),
                  ],
                  if (compact)
                    const Text('CLI')
                  else
                    Text('CLI 运行时 $installedRuntimes/$totalRuntimes'),
                ],
              ),
            ),
            DesktopButton(
              kind: DesktopButtonKind.primary,
              height: 30,
              onPressed: _mutating ? null : _openAddDialog,
              tooltip: '添加模型源',
              child: c.maxWidth < 750
                  ? const DesktopIcon(DesktopGlyph.plus, size: 13)
                  : const Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        DesktopIcon(DesktopGlyph.plus, size: 13),
                        SizedBox(width: 5),
                        Text('添加模型源'),
                      ],
                    ),
            ),
          ],
        );
      },
    );
  }
}
