/// 插件中心与插件市场。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/user_plugin.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_media_preview.dart';
import '../desktop_view_parts.dart';
import 'plugin_card.dart';
import 'plugin_confirm_dialogs.dart';
import 'plugin_dialogs.dart';
import 'plugin_helpers.dart';
import 'plugin_marketplace_panel.dart';

/// 一级「插件」视图：已安装插件管控 + 发现市场双 Tab。
final class DesktopPluginsView extends StatefulWidget {
  const DesktopPluginsView({
    super.key,
    required this.data,
    this.onPluginsChanged,
    this.onOpenPluginPage,
    this.onOpenSkills,
    this.sandboxWebViewBuilder,
  });

  final DesktopData? data;
  final ValueChanged<List<UserPluginModel>>? onPluginsChanged;
  final void Function(UserPluginModel plugin, PluginPanelDefModel panel)?
  onOpenPluginPage;
  final VoidCallback? onOpenSkills;
  final DesktopHtmlWebViewBuilder? sandboxWebViewBuilder;

  @override
  State<DesktopPluginsView> createState() => _DesktopPluginsViewState();
}

final class _DesktopPluginsViewState extends State<DesktopPluginsView> {
  String _tab = 'installed';
  List<UserPluginModel> _plugins = const [];
  String _pluginsDir = '';
  List<PluginMarketplaceSourceModel> _sources = const [];
  List<PluginCatalogItemModel> _catalog = const [];

  final _installedSearchController = TextEditingController();
  final _marketSearchController = TextEditingController();
  String _capFilter = 'all';
  bool _onlyIssues = false;
  bool _copiedDir = false;

  String _marketFilter = 'all';
  String _categoryFilter = 'all';

  bool _loading = false;
  bool _checkingUpdates = false;
  bool _retryingSync = false;
  String? _busyPluginId;

  UserPluginModel? _auditPlugin;
  PluginCatalogItemModel? _detailCatalogItem;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void didUpdateWidget(covariant DesktopPluginsView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      unawaited(_load());
    }
  }

  @override
  void dispose() {
    _installedSearchController.dispose();
    _marketSearchController.dispose();
    super.dispose();
  }

  String get _effectivePluginsDir =>
      _pluginsDir.trim().isEmpty ? '~/.rcodex/plugins' : _pluginsDir.trim();

  int _loadEpoch = 0;

  Future<void> _load() async {
    final epoch = ++_loadEpoch;
    final data = widget.data;
    if (data == null) return;
    setState(() => _loading = true);
    try {
      final api = desktopSharedApi(data);
      final results = await Future.wait([
        api.fetchUserPlugins(data.endpoint),
        api.fetchPluginMarketplaces(data.endpoint),
        api.fetchPluginMarketplaceCatalog(data.endpoint),
      ]);
      if (!mounted || epoch != _loadEpoch) return;
      final listRes = results[0] as UserPluginsListResponse;
      final sources = results[1] as List<PluginMarketplaceSourceModel>;
      final catalogRes = results[2] as PluginMarketplaceCatalogResponse;
      setState(() {
        _plugins = listRes.plugins;
        _pluginsDir = listRes.pluginsDir;
        _sources = sources;
        _catalog = catalogRes.items;
        _loading = false;
      });
      widget.onPluginsChanged?.call(listRes.plugins);
    } catch (_) {
      if (!mounted || epoch != _loadEpoch) return;
      setState(() => _loading = false);
      desktopToast(context, '插件加载失败，请刷新重试', tone: DesktopTone.danger);
    }
  }

  Future<void> _rescan() async {
    final data = widget.data;
    if (data == null) return;
    setState(() => _loading = true);
    try {
      final res = await desktopSharedApi(data).rescanUserPlugins(data.endpoint);
      if (!mounted) return;
      setState(() {
        _plugins = res.plugins;
        if (res.pluginsDir.isNotEmpty) _pluginsDir = res.pluginsDir;
        _loading = false;
      });
      widget.onPluginsChanged?.call(res.plugins);
      desktopToast(context, '已重新扫描插件目录', tone: DesktopTone.success);
    } catch (err) {
      if (mounted) {
        setState(() => _loading = false);
        desktopToast(context, '重扫失败：$err');
      }
    }
  }

  Future<void> _checkUpdates() async {
    final data = widget.data;
    if (data == null || _checkingUpdates) return;
    setState(() => _checkingUpdates = true);
    try {
      final res = await desktopSharedApi(
        data,
      ).checkAllPluginUpdates(data.endpoint);
      if (!mounted) return;
      final updates = res.results.where((r) => r.hasUpdate).length;
      desktopToast(context, updates > 0 ? '发现 $updates 个可更新插件' : '全部插件已是最新');
      await _load();
    } catch (err) {
      if (mounted) desktopToast(context, '检查更新失败：$err');
    } finally {
      if (mounted) setState(() => _checkingUpdates = false);
    }
  }

  Future<void> _checkSingleUpdate(UserPluginModel plugin) async {
    final data = widget.data;
    if (data == null) return;
    setState(() => _busyPluginId = plugin.id);
    try {
      final res = await desktopSharedApi(
        data,
      ).checkPluginUpdate(data.endpoint, plugin.id);
      if (!mounted) return;
      if (res.result.hasUpdate) {
        desktopToast(context, '「${plugin.name}」检测到可用更新');
      } else {
        desktopToast(
          context,
          '「${plugin.name}」已是最新',
          tone: DesktopTone.success,
        );
      }
      await _load();
    } catch (err) {
      if (mounted) desktopToast(context, '检查更新失败：$err');
    } finally {
      if (mounted) setState(() => _busyPluginId = null);
    }
  }

  Future<void> _reviewAndConfirmPermissions(UserPluginModel plugin) async {
    final data = widget.data;
    if (data == null) return;
    final choice = await showPluginPermissionAlertDialog(
      context,
      plugin: plugin,
    );
    if (!mounted) return;
    if (choice == PluginPermissionConfirmResult.rollback) {
      await _rollbackPlugin(plugin);
      return;
    }
    if (choice != PluginPermissionConfirmResult.confirm) return;
    setState(() => _busyPluginId = plugin.id);
    try {
      await desktopSharedApi(
        data,
      ).enablePlugin(data.endpoint, plugin.id, confirmPermissions: true);
      if (mounted) desktopToast(context, '已确认权限并启用「${plugin.name}」');
      await _load();
    } catch (err) {
      if (mounted) desktopToast(context, '启用失败：$err');
    } finally {
      if (mounted) setState(() => _busyPluginId = null);
    }
  }

  Future<void> _togglePlugin(UserPluginModel plugin) async {
    final data = widget.data;
    if (data == null) return;
    if (!plugin.enabled && plugin.needsPermissionConfirm) {
      await _reviewAndConfirmPermissions(plugin);
      return;
    }
    setState(() => _busyPluginId = plugin.id);
    try {
      final api = desktopSharedApi(data);
      if (plugin.enabled) {
        await api.disablePlugin(data.endpoint, plugin.id);
      } else {
        await api.enablePlugin(data.endpoint, plugin.id);
      }
      if (mounted) {
        desktopToast(context, plugin.enabled ? '已停用插件' : '已启用插件');
      }
      await _load();
    } catch (err) {
      if (mounted) desktopToast(context, '操作失败：$err');
    } finally {
      if (mounted) setState(() => _busyPluginId = null);
    }
  }

  Future<void> _updatePlugin(UserPluginModel plugin) async {
    final data = widget.data;
    if (data == null) return;
    setState(() => _busyPluginId = plugin.id);
    try {
      await desktopSharedApi(data).updatePlugin(data.endpoint, plugin.id);
      if (mounted) desktopToast(context, '插件「${plugin.name}」已更新');
      await _load();
    } catch (err) {
      if (mounted) desktopToast(context, '更新失败：$err');
    } finally {
      if (mounted) setState(() => _busyPluginId = null);
    }
  }

  Future<void> _rollbackPlugin(UserPluginModel plugin) async {
    final data = widget.data;
    if (data == null) return;
    final ok = await showPluginRollbackAlertDialog(context, plugin: plugin);
    if (!ok || !mounted) return;
    setState(() => _busyPluginId = plugin.id);
    try {
      await desktopSharedApi(data).rollbackPlugin(data.endpoint, plugin.id);
      if (mounted) desktopToast(context, '已将「${plugin.name}」回滚至上一版本');
      await _load();
    } catch (err) {
      if (mounted) desktopToast(context, '回滚失败：$err');
    } finally {
      if (mounted) setState(() => _busyPluginId = null);
    }
  }

  Future<void> _resetCircuit(UserPluginModel plugin) async {
    final data = widget.data;
    if (data == null) return;
    setState(() => _busyPluginId = plugin.id);
    try {
      await desktopSharedApi(data).resetPluginHooks(data.endpoint, plugin.id);
      if (mounted) desktopToast(context, '已重置「${plugin.name}」运行保护');
      await _load();
    } catch (err) {
      if (mounted) desktopToast(context, '复位失败：$err');
    } finally {
      if (mounted) setState(() => _busyPluginId = null);
    }
  }

  Future<void> _deletePlugin(UserPluginModel plugin) async {
    final data = widget.data;
    if (data == null) return;
    final res = await showPluginUninstallAlertDialog(context, plugin: plugin);
    if (!res.confirmed || !mounted) return;
    setState(() => _busyPluginId = plugin.id);
    try {
      await desktopSharedApi(
        data,
      ).deletePlugin(data.endpoint, plugin.id, deleteFiles: res.deleteFiles);
      if (mounted) desktopToast(context, '已卸载插件「${plugin.name}」');
      await _load();
    } catch (err) {
      if (mounted) desktopToast(context, '卸载失败：$err');
    } finally {
      if (mounted) setState(() => _busyPluginId = null);
    }
  }

  Future<void> _openAddDialog(String initialTab) async {
    final data = widget.data;
    if (data == null) return;
    final ok = await showPluginAddDialog(
      context,
      data: data,
      initialTab: initialTab,
      pluginsDir: _effectivePluginsDir,
    );
    if (ok) unawaited(_load());
  }

  Future<void> _copyText(String value, {bool isRootDir = false}) async {
    await Clipboard.setData(ClipboardData(text: value));
    if (!mounted) return;
    if (isRootDir) {
      setState(() => _copiedDir = true);
      Timer(const Duration(milliseconds: 1800), () {
        if (mounted) setState(() => _copiedDir = false);
      });
    }
    desktopToast(context, '已复制到剪贴板', tone: DesktopTone.success);
  }

  Future<void> _installOrUpdateCatalogItem(PluginCatalogItemModel item) async {
    final data = widget.data;
    if (data == null) return;
    final installed = _plugins.where((p) => p.id == item.id).firstOrNull;
    setState(() => _busyPluginId = item.id);
    try {
      final api = desktopSharedApi(data);
      if (installed != null && (item.hasUpdate || installed.hasUpdate)) {
        await api.updatePlugin(data.endpoint, installed.id);
        if (mounted) desktopToast(context, '已升级「${item.name}」');
      } else {
        await api.installGitPlugin(
          data.endpoint,
          InstallGitPluginRequest(
            repoUrl: item.repoUrl,
            ref: item.ref,
            marketplaceId: item.marketId,
          ),
        );
        if (mounted) desktopToast(context, '已安装「${item.name}」');
      }
      if (mounted) {
        setState(() {
          _detailCatalogItem = null;
          _tab = 'installed';
        });
      }
      await _load();
    } catch (err) {
      if (mounted) desktopToast(context, '操作失败：$err');
    } finally {
      if (mounted) setState(() => _busyPluginId = null);
    }
  }

  Future<void> _retrySyncMarketplaces() async {
    final data = widget.data;
    if (data == null || _retryingSync) return;
    setState(() => _retryingSync = true);
    try {
      final api = desktopSharedApi(data);
      await Future.wait([
        for (final s in _sources)
          api
              .refreshPluginMarketplace(data.endpoint, s.id)
              .catchError((Object _) => null),
      ]);
      await _load();
      if (mounted) desktopToast(context, '已重新同步市场索引');
    } finally {
      if (mounted) setState(() => _retryingSync = false);
    }
  }

  void _openPluginPanel(UserPluginModel plugin, PluginPanelDefModel panel) {
    final data = widget.data;
    if (data == null) return;
    if (panel.location == 'page' && widget.onOpenPluginPage != null) {
      widget.onOpenPluginPage!(plugin, panel);
      return;
    }
    unawaited(
      showPluginPanelSandboxDialog(
        context,
        data: data,
        plugin: plugin,
        panel: panel,
        webViewBuilder: widget.sandboxWebViewBuilder,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final data = widget.data;
    if (data == null) {
      return const DesktopEmpty(
        '尚未连接到工作区',
        detail: '连接就绪后即可管理已安装插件、插件市场与安全审计日志。',
      );
    }

    final hasIssue = _plugins.any(hasPluginAttentionIssue);

    return Stack(
      children: [
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _buildHeader(tokens, hasIssue: hasIssue),
            Expanded(
              child: SingleChildScrollView(
                padding: const EdgeInsets.all(24),
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 1280),
                    child: _tab == 'installed'
                        ? _buildInstalledContent(tokens, data)
                        : DesktopPluginMarketplacePanel(
                            sources: _sources,
                            catalog: _catalog,
                            installedPlugins: _plugins,
                            searchController: _marketSearchController,
                            marketFilter: _marketFilter,
                            categoryFilter: _categoryFilter,
                            busyPluginId: _busyPluginId,
                            retryingSync: _retryingSync,
                            onSearchChanged: (_) => setState(() {}),
                            onMarketFilterChanged: (v) =>
                                setState(() => _marketFilter = v),
                            onCategoryFilterChanged: (v) =>
                                setState(() => _categoryFilter = v),
                            onRetrySync: () =>
                                unawaited(_retrySyncMarketplaces()),
                            onOpenManageSources: () => unawaited(
                              showPluginMarketplaceManageDialog(
                                context,
                                data: data,
                                initialSources: _sources,
                                onChanged: () => unawaited(_load()),
                              ),
                            ),
                            onInspectDetail: (item) =>
                                setState(() => _detailCatalogItem = item),
                            onInstallOrUpdate: (item) =>
                                unawaited(_installOrUpdateCatalogItem(item)),
                            onSwitchToInstalled: (_) =>
                                setState(() => _tab = 'installed'),
                          ),
                  ),
                ),
              ),
            ),
          ],
        ),
        if (_auditPlugin != null)
          PluginAuditDrawerOverlay(
            data: data,
            plugin: _auditPlugin!,
            onClose: () => setState(() => _auditPlugin = null),
          ),
        if (_detailCatalogItem != null)
          PluginMarketplaceDetailDrawerOverlay(
            item: _detailCatalogItem!,
            installed: _plugins
                .where((p) => p.id == _detailCatalogItem!.id)
                .firstOrNull,
            busy: _busyPluginId == _detailCatalogItem!.id,
            onClose: () => setState(() => _detailCatalogItem = null),
            onInstallOrUpdate: () =>
                unawaited(_installOrUpdateCatalogItem(_detailCatalogItem!)),
            onSwitchToInstalled: () => setState(() {
              _detailCatalogItem = null;
              _tab = 'installed';
            }),
          ),
      ],
    );
  }

  Widget _buildHeader(
    RcodexDesktopTokens tokens, {
    required bool hasIssue,
  }) => DesktopPageHeader(
    title: Row(
      children: [
        Text('插件', style: DesktopType.title.copyWith(fontSize: 16)),
        const SizedBox(width: 8),
        DesktopBadge(
          (_tab == 'installed' ? _plugins.length : _catalog.length).toString(),
        ),
        DesktopButton.icon(
          tooltip: '刷新',
          onPressed: _loading ? null : _load,
          child: _loading
              ? const DesktopSpinner(size: 13)
              : const DesktopIcon(DesktopGlyph.refresh, size: 14),
        ),
      ],
    ),
    actions: [
      DesktopSegmentedControl<String>(
        value: _tab,
        onChanged: (v) => setState(() => _tab = v),
        dots: {
          if (hasIssue) 'installed': tokens.semantic(DesktopTone.danger).base,
        },
        options: const [
          (
            value: 'installed',
            label: '已安装',
            icon: DesktopIcon(DesktopGlyph.puzzle, size: 13),
          ),
          (
            value: 'marketplace',
            label: '插件市场',
            icon: DesktopIcon(DesktopGlyph.store, size: 13),
          ),
        ],
      ),
    ],
  );

  /// PLG-P0-2：1280px 内容区 3 行控制条（统计+操作 / 能力筛选+搜索 / 插件目录+技能中心）+ 卡片列表。
  Widget _buildInstalledContent(RcodexDesktopTokens tokens, DesktopData data) {
    final enabledCount = _plugins.where((p) => p.enabled).length;
    final issueCount = _plugins.where(hasPluginAttentionIssue).length;
    final updatableCount = _plugins.where((p) => p.hasUpdate).length;
    final query = _installedSearchController.text.trim().toLowerCase();

    final filtered = _plugins
        .where((p) {
          if (_onlyIssues && !hasPluginAttentionIssue(p)) return false;
          final caps = p.capabilities;
          if (_capFilter == 'panels' && (caps?.panels.isEmpty ?? true)) {
            return false;
          }
          if (_capFilter == 'fileViewers' &&
              (caps?.fileViewers.isEmpty ?? true)) {
            return false;
          }
          if (_capFilter == 'commands' && (caps?.commands.isEmpty ?? true)) {
            return false;
          }
          if (_capFilter == 'updatable' && !p.hasUpdate) return false;
          if (query.isEmpty) return true;
          return p.name.toLowerCase().contains(query) ||
              p.id.toLowerCase().contains(query) ||
              (p.description ?? '').toLowerCase().contains(query);
        })
        .toList(growable: false);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // 第 1 行：统计 + 异常筛选胶囊 ｜ 检查更新 + 重新扫描 + 添加插件 ∨
        Wrap(
          spacing: 12,
          runSpacing: 8,
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Wrap(
              spacing: 8,
              runSpacing: 6,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(
                  '共 ${_plugins.length} 个 · 已启用 $enabledCount 个',
                  style: DesktopType.caption.copyWith(
                    fontFeatures: DesktopType.figures,
                    color: tokens.textMuted,
                  ),
                ),
                if (issueCount > 0)
                  DesktopButton(
                    kind: _onlyIssues
                        ? DesktopButtonKind.danger
                        : DesktopButtonKind.secondary,
                    height: 26,
                    onPressed: () => setState(() => _onlyIssues = !_onlyIssues),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        DesktopIcon(
                          DesktopGlyph.alertTriangle,
                          size: 12,
                          color: _onlyIssues
                              ? tokens.onPrimary
                              : tokens.textPrimary,
                        ),
                        const SizedBox(width: 4),
                        Text('仅看异常 ($issueCount)'),
                      ],
                    ),
                  ),
              ],
            ),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: [
                DesktopButton(
                  kind: DesktopButtonKind.secondary,
                  height: 30,
                  onPressed: (_checkingUpdates || _loading)
                      ? null
                      : _checkUpdates,
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _checkingUpdates
                          ? const DesktopSpinner(size: 12)
                          : DesktopIcon(
                              DesktopGlyph.arrowUp,
                              size: 13,
                              color: tokens.textPrimary,
                            ),
                      const SizedBox(width: 5),
                      Text(_checkingUpdates ? '检查中…' : '检查更新'),
                    ],
                  ),
                ),
                DesktopButton(
                  kind: DesktopButtonKind.secondary,
                  height: 30,
                  onPressed: (_loading || _checkingUpdates) ? null : _rescan,
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      DesktopIcon(
                        DesktopGlyph.refresh,
                        size: 13,
                        color: tokens.textPrimary,
                      ),
                      const SizedBox(width: 5),
                      const Text('重新扫描'),
                    ],
                  ),
                ),
                PopupMenuButton<String>(
                  tooltip: '选择安装方式',
                  onSelected: (tab) => unawaited(_openAddDialog(tab)),
                  itemBuilder: (_) => [
                    PopupMenuItem<String>(
                      value: 'git',
                      height: 34,
                      child: _AddMenuRow(
                        icon: DesktopGlyph.gitBranch,
                        label: '从 Git 安装',
                        color: tokens.textPrimary,
                      ),
                    ),
                    PopupMenuItem<String>(
                      value: 'local',
                      height: 34,
                      child: _AddMenuRow(
                        icon: DesktopGlyph.folderOpen,
                        label: '本地导入',
                        color: tokens.textPrimary,
                      ),
                    ),
                    PopupMenuItem<String>(
                      value: 'scaffold',
                      height: 34,
                      child: _AddMenuRow(
                        icon: DesktopGlyph.terminal,
                        label: '开发者模式',
                        color: tokens.textPrimary,
                      ),
                    ),
                  ],
                  child: Container(
                    height: 30,
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    decoration: BoxDecoration(
                      color: tokens.primary,
                      borderRadius: BorderRadius.circular(DesktopRadius.md),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        DesktopIcon(
                          DesktopGlyph.plus,
                          size: 13,
                          color: tokens.onPrimary,
                        ),
                        const SizedBox(width: 5),
                        Text(
                          '添加插件',
                          style: DesktopType.caption.copyWith(
                            fontWeight: FontWeight.w500,
                            color: tokens.onPrimary,
                          ),
                        ),
                        const SizedBox(width: 4),
                        DesktopIcon(
                          DesktopGlyph.chevronDown,
                          size: 12,
                          color: tokens.onPrimary.withValues(alpha: 0.85),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ],
        ),
        const SizedBox(height: 12),

        // 第 2 行：能力筛选胶囊 + 208px 搜索框
        if (_plugins.isNotEmpty) ...[
          Wrap(
            spacing: 8,
            runSpacing: 8,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  for (final opt in const [
                    (id: 'all', label: '全部'),
                    (id: 'panels', label: '面板'),
                    (id: 'fileViewers', label: '文件打开'),
                    (id: 'commands', label: '命令'),
                  ])
                    DesktopButton(
                      kind: _capFilter == opt.id
                          ? DesktopButtonKind.primary
                          : DesktopButtonKind.secondary,
                      height: 26,
                      onPressed: () => setState(() => _capFilter = opt.id),
                      child: Text(opt.label),
                    ),
                  if (updatableCount > 0)
                    DesktopButton(
                      kind: _capFilter == 'updatable'
                          ? DesktopButtonKind.primary
                          : DesktopButtonKind.secondary,
                      height: 26,
                      onPressed: () => setState(
                        () => _capFilter = _capFilter == 'updatable'
                            ? 'all'
                            : 'updatable',
                      ),
                      child: Text('有更新 ($updatableCount)'),
                    ),
                ],
              ),
              DesktopSearchInput(
                controller: _installedSearchController,
                width: 208,
                hintText: '筛选插件…',
                onChanged: (_) => setState(() {}),
                suffixIcon: _installedSearchController.text.isEmpty
                    ? null
                    : IconButton(
                        tooltip: '清空筛选',
                        padding: EdgeInsets.zero,
                        constraints: const BoxConstraints(
                          minWidth: 28,
                          minHeight: 28,
                        ),
                        onPressed: () {
                          _installedSearchController.clear();
                          setState(() {});
                        },
                        icon: DesktopIcon(
                          DesktopGlyph.close,
                          size: 12,
                          color: tokens.textMuted,
                        ),
                      ),
              ),
            ],
          ),
          const SizedBox(height: 10),
        ],

        // 第 3 行：插件目录信息条 + 前往技能中心
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
          decoration: BoxDecoration(
            color: tokens.muted.withValues(alpha: 0.30),
            borderRadius: BorderRadius.circular(DesktopRadius.xl),
          ),
          child: Row(
            children: [
              DesktopIcon(
                DesktopGlyph.folder,
                size: 14,
                color: tokens.textMuted,
              ),
              const SizedBox(width: 8),
              Text(
                '插件目录：',
                style: DesktopType.caption.copyWith(color: tokens.textMuted),
              ),
              Expanded(
                child: Text(
                  _effectivePluginsDir,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.code.copyWith(
                    fontSize: 12,
                    color: tokens.textPrimary,
                  ),
                ),
              ),
              IconButton(
                tooltip: '复制插件目录',
                padding: EdgeInsets.zero,
                constraints: const BoxConstraints(minWidth: 26, minHeight: 26),
                onPressed: () =>
                    unawaited(_copyText(_effectivePluginsDir, isRootDir: true)),
                icon: DesktopIcon(
                  _copiedDir ? DesktopGlyph.check : DesktopGlyph.copy,
                  size: 12,
                  color: tokens.textMuted,
                ),
              ),
              if (widget.onOpenSkills != null) ...[
                const SizedBox(width: 8),
                InkWell(
                  onTap: widget.onOpenSkills,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 4,
                      vertical: 2,
                    ),
                    child: Text(
                      '前往技能中心',
                      style: DesktopType.caption.copyWith(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w500,
                        color: tokens.textMuted,
                      ),
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 16),

        if (_loading && _plugins.isEmpty)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 48),
            child: Center(child: DesktopSpinner()),
          )
        else if (_plugins.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 32),
            child: DesktopEmpty(
              '暂未安装任何插件',
              detail: '可前往「发现市场」安装社区插件，或点击「添加插件」从 Git 仓库或本地目录导入。',
              action: Wrap(
                spacing: 8,
                children: [
                  DesktopButton(
                    kind: DesktopButtonKind.primary,
                    onPressed: () => setState(() => _tab = 'marketplace'),
                    child: const Text('发现市场'),
                  ),
                  DesktopButton(
                    kind: DesktopButtonKind.secondary,
                    onPressed: () => unawaited(_openAddDialog('git')),
                    child: const Text('添加插件'),
                  ),
                ],
              ),
            ),
          )
        else if (filtered.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 32),
            child: DesktopEmpty(
              '未找到匹配的已安装插件',
              detail: '可尝试清空关键词或切换能力筛选标签。',
              action: DesktopButton(
                kind: DesktopButtonKind.secondary,
                onPressed: () {
                  _installedSearchController.clear();
                  setState(() {
                    _capFilter = 'all';
                    _onlyIssues = false;
                  });
                },
                child: const Text('重置筛选'),
              ),
            ),
          )
        else
          for (final p in filtered) ...[
            DesktopPluginCard(
              plugin: p,
              pluginsDir: _effectivePluginsDir,
              busy: _busyPluginId == p.id,
              onToggleEnabled: () => unawaited(_togglePlugin(p)),
              onOpenSettings: () async {
                final ok = await showPluginSettingsDialog(
                  context,
                  data: data,
                  plugin: p,
                );
                if (ok) unawaited(_load());
              },
              onOpenPanel: (panel) => _openPluginPanel(p, panel),
              onReviewPermissions: () =>
                  unawaited(_reviewAndConfirmPermissions(p)),
              onOpenAudit: () => setState(() => _auditPlugin = p),
              onOpenLogs: () => unawaited(
                showPluginLogsDialog(
                  context,
                  data: data,
                  plugin: p,
                  onRefresh: () => unawaited(_load()),
                ),
              ),
              onCheckUpdate: () => unawaited(_checkSingleUpdate(p)),
              onUpdatePlugin: () => unawaited(_updatePlugin(p)),
              onRollbackPlugin: () => unawaited(_rollbackPlugin(p)),
              onResetCircuit: () => unawaited(_resetCircuit(p)),
              onCopyText: (val) => unawaited(_copyText(val)),
              onRequestUninstall: () => unawaited(_deletePlugin(p)),
            ),
            const SizedBox(height: 12),
          ],
      ],
    );
  }
}

final class _AddMenuRow extends StatelessWidget {
  const _AddMenuRow({
    required this.icon,
    required this.label,
    required this.color,
  });

  final DesktopGlyph icon;
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        DesktopIcon(icon, size: 13, color: color),
        const SizedBox(width: 8),
        Text(label, style: DesktopType.caption.copyWith(color: color)),
      ],
    );
  }
}
