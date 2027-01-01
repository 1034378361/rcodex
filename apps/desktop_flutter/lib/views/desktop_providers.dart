import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/agent_provider_config.dart';
import 'package:rcodex_protocol/models/extension_center.dart';
import 'package:rcodex_protocol/models/runtime_settings.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'package:url_launcher/url_launcher.dart';

import '../gateway/desktop_data.dart';
import 'desktop_view_parts.dart';
import 'providers/cli_runtime_center_drawer.dart';
import 'providers/provider_add_and_preset_dialogs.dart';
import 'providers/provider_edit_drawer.dart';
import 'providers/provider_gateway_extras.dart';
import 'providers/provider_presets_catalog.dart';
import 'providers/voucher_redeem_bar.dart';

part 'providers/provider_cards.dart';
part 'providers/provider_header.dart';

enum _ProviderKind {
  all('全部类型'),
  cli('Agent CLI'),
  api('中转与 API');

  const _ProviderKind(this.label);
  final String label;
}

enum _ProviderFilter {
  all('全部'),
  enabled('已启用'),
  disabled('未启用');

  const _ProviderFilter(this.label);
  final String label;
}

/// 1:1 复刻 Console `ProvidersView`：
/// - 顶栏：搜索、类型与启用状态筛选、刷新、`CLI 运行时` 抽屉入口、`添加模型源`
/// - 顶部算力兑换条：`VoucherRedeemBar`（TokenZ 体验码/个人 Key 升级）
/// - 区域 A：我的模型源（启用态排前、扩展快捷入口、单卡测试与反馈、720px 右侧编辑抽屉）
/// - 区域 B：推荐模型源 · 填 Key 即用（官方直连 6 + 第三方中转 3，多选运行时填 Key 弹窗）
final class DesktopProviders extends StatefulWidget {
  const DesktopProviders({
    super.key,
    required this.data,
    required this.openConsole,
  });

  final DesktopData data;
  final VoidCallback openConsole;

  @override
  State<DesktopProviders> createState() => _DesktopProvidersState();
}

final class _DesktopProvidersState extends State<DesktopProviders> {
  final _extras = ProviderGatewayExtras();
  final _searchController = TextEditingController();
  final _editDrawerKey = GlobalKey<ProviderEditDrawerState>();
  final Map<String, GlobalKey> _cardKeys = {};

  List<AgentProviderConfigModel> _providers = const [];
  List<ManagedRuntimeStatusModel> _runtimes = const [];
  List<ExtensionSourceModel> _extSources = const [];
  bool _loading = true;
  bool _loadFailed = false;
  bool _runtimesChecking = false;

  var _search = '';
  var _filter = _ProviderFilter.all;
  var _kind = _ProviderKind.all;
  void _changeKind(_ProviderKind kind) => setState(() => _kind = kind);
  void _updateHeader(VoidCallback change) => setState(change);
  bool? _presetsExpandedOverride;

  String? _testingProviderId;
  final Map<String, ({bool ok, String message})> _testFeedback = {};
  bool _mutating = false;
  String? _highlightedProviderId;
  Timer? _highlightTimer;

  AgentProviderConfigModel? _drawerProvider;
  AgentProviderType? _drawerCreateType;
  ProviderDrawerTab _drawerTab = ProviderDrawerTab.connection;
  bool _drawerOpen = false;
  bool _runtimeDrawerOpen = false;

  GatewayApi get _api => desktopSharedApi(widget.data);

  @override
  void initState() {
    super.initState();
    unawaited(_loadAll());
  }

  @override
  void dispose() {
    _highlightTimer?.cancel();
    _searchController.dispose();
    super.dispose();
  }

  Future<void> _focusRedeemedProvider(String providerId) async {
    await _loadAll();
    final id = providerId.trim();
    if (!mounted || id.isEmpty) return;
    _highlightTimer?.cancel();
    setState(() => _highlightedProviderId = id);
    _highlightTimer = Timer(const Duration(seconds: 2), () {
      if (mounted) setState(() => _highlightedProviderId = null);
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final ctx = _cardKeys[id]?.currentContext;
      if (ctx != null) {
        unawaited(
          Scrollable.ensureVisible(
            ctx,
            duration: const Duration(milliseconds: 260),
            alignment: 0.25,
          ),
        );
      }
    });
  }

  Future<void> _loadAll({bool checkRuntimeUpdate = false}) async {
    setState(() {
      _loading = _providers.isEmpty;
      _loadFailed = false;
    });
    try {
      final providersFuture = widget.data.providers();
      final runtimesFuture = _api
          .fetchRuntimes(widget.data.endpoint, checkUpdate: checkRuntimeUpdate)
          .catchError((Object _) => const <ManagedRuntimeStatusModel>[]);
      final extFuture = _api
          .fetchExtensionSources(widget.data.endpoint)
          .catchError((Object _) => const <ExtensionSourceModel>[]);

      final results = await Future.wait([
        providersFuture,
        runtimesFuture,
        extFuture,
      ]);
      if (!mounted) return;
      final list = results[0] as List<AgentProviderConfigModel>;
      final sorted = [...list]
        ..sort((a, b) {
          if (a.enabled != b.enabled) return a.enabled ? -1 : 1;
          return a.order.compareTo(b.order);
        });
      setState(() {
        _providers = List.unmodifiable(sorted);
        _runtimes = results[1] as List<ManagedRuntimeStatusModel>;
        _extSources = results[2] as List<ExtensionSourceModel>;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _loadFailed = _providers.isEmpty;
        _loading = false;
      });
    }
  }

  Future<void> _reloadRuntimes({bool checkUpdate = false}) async {
    if (_runtimesChecking) return;
    setState(() => _runtimesChecking = true);
    try {
      final list = await _api.fetchRuntimes(
        widget.data.endpoint,
        checkUpdate: checkUpdate,
      );
      if (mounted) setState(() => _runtimes = list);
    } catch (_) {
      if (mounted) desktopToast(context, '检查运行时更新失败');
    } finally {
      if (mounted) setState(() => _runtimesChecking = false);
    }
  }

  bool _isCliProvider(AgentProviderConfigModel p) =>
      p.type != AgentProviderType.openAiCompatible;

  List<AgentProviderConfigModel> _filteredProviders() {
    return _providers
        .where((p) {
          if (_kind == _ProviderKind.cli && !_isCliProvider(p)) return false;
          if (_kind == _ProviderKind.api && _isCliProvider(p)) return false;
          switch (_filter) {
            case _ProviderFilter.all:
              break;
            case _ProviderFilter.disabled:
              if (p.enabled) return false;
            case _ProviderFilter.enabled:
              if (!p.enabled) return false;
          }
          if (_search.isEmpty) return true;
          return '${p.displayName} ${p.id} ${p.baseUrl ?? ''} ${p.defaultModel ?? ''} ${p.type.wireValue}'
              .toLowerCase()
              .contains(_search);
        })
        .toList(growable: false);
  }

  int _extensionCategoryCount(AgentProviderConfigModel p) {
    final sp = p.type.sessionProvider;
    var count = 0;
    for (final src in _extSources) {
      if (src.providerType == sp ||
          src.providerType == p.type.wireValue ||
          src.sourceId == sp ||
          src.sourceId.startsWith('$sp:')) {
        count += src.categories.length;
      }
    }
    return count;
  }

  Future<void> _toggleEnabled(
    AgentProviderConfigModel provider,
    bool enabled,
  ) async {
    if (_mutating) return;
    setState(() => _mutating = true);
    try {
      await _api.updateProvider(
        widget.data.endpoint,
        provider.id,
        AgentProviderConfigDraft(
          type: provider.type,
          displayName: provider.displayName,
          baseUrl: provider.baseUrl ?? '',
          models: provider.models,
          defaultModel: provider.defaultModel ?? '',
          enabled: enabled,
          modelsSource: provider.modelsSource,
          providerName: provider.providerName ?? '',
        ),
      );
      await _loadAll();
    } catch (_) {
      if (mounted) desktopToast(context, '更新启用状态失败');
    } finally {
      if (mounted) setState(() => _mutating = false);
    }
  }

  Future<void> _testProviderCard(AgentProviderConfigModel provider) async {
    if (_testingProviderId != null) return;
    setState(() => _testingProviderId = provider.id);
    try {
      final result = await _api.testProvider(
        widget.data.endpoint,
        provider.id,
        AgentProviderConfigDraft(
          type: provider.type,
          displayName: provider.displayName,
          baseUrl: provider.baseUrl ?? '',
          models: provider.models,
          defaultModel: provider.defaultModel ?? '',
          enabled: provider.enabled,
          providerName: provider.providerName ?? '',
        ),
      );
      if (!mounted) return;
      final msg = result.message?.trim() ?? '';
      setState(() {
        _testFeedback[provider.id] = (
          ok: result.ok,
          message: msg.isNotEmpty
              ? msg
              : (result.ok ? '已刷新 · 共 ${provider.models.length} 个模型' : '测试未通过'),
        );
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _testFeedback[provider.id] = (ok: false, message: '$error');
      });
    } finally {
      if (mounted) setState(() => _testingProviderId = null);
    }
  }

  Future<void> _refreshModelsCard(AgentProviderConfigModel provider) async {
    if (_testingProviderId != null) return;
    setState(() => _testingProviderId = provider.id);
    try {
      final updated = await _api.refreshProviderModels(
        widget.data.endpoint,
        provider.id,
      );
      if (!mounted) return;
      setState(() {
        _testFeedback[provider.id] = (
          ok: true,
          message: '已刷新 · 共 ${updated.models.length} 个模型',
        );
      });
      await _loadAll();
    } catch (error) {
      if (mounted) desktopToast(context, '刷新模型失败：$error');
    } finally {
      if (mounted) setState(() => _testingProviderId = null);
    }
  }

  Future<void> _deleteProviderById(String id, {required bool force}) async {
    if (_mutating) return;
    setState(() => _mutating = true);
    try {
      if (force) {
        await _extras.forceDeleteProvider(widget.data.endpoint, id);
      } else {
        await _api.deleteProvider(widget.data.endpoint, id);
      }
      if (!mounted) return;
      setState(() {
        if (_drawerProvider?.id == id) {
          _drawerOpen = false;
          _drawerProvider = null;
        }
      });
      await _loadAll();
      if (mounted) desktopToast(context, '已删除模型源');
    } on GatewayApiException catch (err) {
      if (err.statusCode == 409 && !force && mounted) {
        final confirmForce = await desktopConfirm(
          context,
          '强制删除模型源？',
          '该模型源正被已有智能体或定时任务引用，强制删除后引用项将失效，确认继续？',
          '强制删除',
        );
        if (confirmForce && mounted) {
          setState(() => _mutating = false);
          await _deleteProviderById(id, force: true);
          return;
        }
      } else if (mounted) {
        desktopToast(context, err.message);
      }
    } catch (error) {
      if (mounted) desktopToast(context, '删除失败：$error');
    } finally {
      if (mounted) setState(() => _mutating = false);
    }
  }

  Future<void> _confirmAndDeleteCard(AgentProviderConfigModel provider) async {
    final ok = await desktopConfirm(
      context,
      '删除模型服务？',
      '将删除「${provider.displayName}」，已有会话不会被删除，但新会话无法继续使用。',
      '删除',
    );
    if (ok && mounted) await _deleteProviderById(provider.id, force: false);
  }

  Future<void> _openAddDialog() async {
    final choice = await showAddProviderDialog(context, existing: _providers);
    if (choice == null || !mounted) return;
    if (choice.action == AddProviderActionKind.codexImport) {
      await _openCodexImport();
      return;
    }
    if (choice.type != null) {
      setState(() {
        _drawerProvider = null;
        _drawerCreateType = choice.type;
        _drawerTab = ProviderDrawerTab.connection;
        _drawerOpen = true;
        _runtimeDrawerOpen = false;
      });
    }
  }

  Future<void> _openCodexImport() async {
    final imported = await showCodexImportDialog(
      context,
      api: _api,
      endpoint: widget.data.endpoint,
    );
    if (imported && mounted) {
      desktopToast(context, '已导入 Codex 配置', tone: DesktopTone.success);
      await _loadAll();
    }
  }

  Future<void> _openPresetQuickDialog(ProviderPresetItem preset) async {
    final connected = await showQuickConnectPresetDialog(
      context,
      preset: preset,
      providers: _providers,
      api: _api,
      endpoint: widget.data.endpoint,
    );
    if (connected && mounted) await _loadAll();
  }

  void _openEditDrawer(
    AgentProviderConfigModel provider, {
    ProviderDrawerTab tab = ProviderDrawerTab.connection,
  }) {
    setState(() {
      _drawerProvider = provider;
      _drawerCreateType = null;
      _drawerTab = tab;
      _drawerOpen = true;
      _runtimeDrawerOpen = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final filtered = _filteredProviders();
    final presetsExpanded =
        _presetsExpandedOverride ?? (_providers.isEmpty || _search.isNotEmpty);

    return Stack(
      children: [
        Column(
          children: [
            _buildHeader(tokens),
            Expanded(
              child: SingleChildScrollView(
                padding: const EdgeInsets.all(24),
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 1320),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        VoucherRedeemBar(
                          api: _api,
                          endpoint: widget.data.endpoint,
                          onProviderChanged: (id) =>
                              unawaited(_focusRedeemedProvider(id)),
                        ),
                        const SizedBox(height: 18),
                        Wrap(
                          spacing: 8,
                          runSpacing: 4,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            Text(
                              '我的模型源 (${filtered.length})',
                              style: DesktopType.title,
                            ),
                            Text(
                              '点击卡片查看或编辑连接、模型与扩展配置',
                              style: DesktopType.caption.copyWith(
                                color: tokens.textMuted,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 12),
                        if (_loading)
                          const DesktopLoading(rows: 3)
                        else if (_loadFailed)
                          DesktopEmpty(
                            '无法加载模型服务',
                            action: DesktopButton(
                              onPressed: _loadAll,
                              child: const Text('重试'),
                            ),
                          )
                        else if (filtered.isEmpty)
                          DesktopEmpty(
                            _providers.isEmpty ? '暂未接入任何模型源' : '没有匹配当前筛选的模型源',
                            action: _providers.isEmpty
                                ? Wrap(
                                    spacing: 8,
                                    children: [
                                      DesktopButton(
                                        kind: DesktopButtonKind.primary,
                                        onPressed: _openAddDialog,
                                        child: const Text('添加模型源'),
                                      ),
                                      DesktopButton(
                                        kind: DesktopButtonKind.secondary,
                                        onPressed: _openCodexImport,
                                        child: const Text('导入 Codex'),
                                      ),
                                    ],
                                  )
                                : DesktopButton(
                                    onPressed: () {
                                      _searchController.clear();
                                      setState(() {
                                        _search = '';
                                        _filter = _ProviderFilter.all;
                                        _kind = _ProviderKind.all;
                                      });
                                    },
                                    child: const Text('清空筛选'),
                                  ),
                          )
                        else
                          _buildProviderGrid(tokens, filtered),
                        const SizedBox(height: 24),
                        _buildPresetsSection(tokens, presetsExpanded),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
        if (_drawerOpen)
          DesktopSheetOverlay(
            onClose: () {
              final state = _editDrawerKey.currentState;
              if (state != null) {
                unawaited(state.requestClose());
              } else {
                setState(() => _drawerOpen = false);
              }
            },
            child: KeyedSubtree(
              key: ValueKey(
                _drawerProvider?.id ??
                    _drawerCreateType?.wireValue ??
                    'create-provider',
              ),
              child: ProviderEditDrawer(
                key: _editDrawerKey,
                api: _api,
                extras: _extras,
                endpoint: widget.data.endpoint,
                provider: _drawerProvider,
                allProviders: _providers,
                runtimes: _runtimes,
                extensionSources: _extSources,
                initialType: _drawerCreateType,
                initialTab: _drawerTab,
                onSaved: (saved) async {
                  setState(() => _drawerProvider = saved);
                  await _loadAll();
                },
                onDeleted: (id, {required force}) =>
                    _deleteProviderById(id, force: force),
                onOpenRuntimeDrawer: () => setState(() {
                  _drawerOpen = false;
                  _runtimeDrawerOpen = true;
                }),
                onClose: () => setState(() => _drawerOpen = false),
              ),
            ),
          ),
        if (_runtimeDrawerOpen)
          DesktopSheetOverlay(
            onClose: () => setState(() => _runtimeDrawerOpen = false),
            child: CliRuntimeCenterDrawer(
              api: _api,
              endpoint: widget.data.endpoint,
              runtimes: _runtimes,
              providers: _providers,
              checking: _runtimesChecking,
              onReloadRuntimes: _reloadRuntimes,
              onJumpToProvider: (p) => _openEditDrawer(p),
              onClose: () => setState(() => _runtimeDrawerOpen = false),
            ),
          ),
      ],
    );
  }

  Widget _buildProviderGrid(
    RcodexDesktopTokens tokens,
    List<AgentProviderConfigModel> items,
  ) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final w = constraints.maxWidth;
        final cols = w >= 1160
            ? 4
            : w >= 860
            ? 3
            : w >= 560
            ? 2
            : 1;
        final itemWidth = (w - (cols - 1) * 10) / cols;
        return Wrap(
          spacing: 10,
          runSpacing: 10,
          children: [
            for (final provider in items)
              SizedBox(
                key: _cardKeys.putIfAbsent(provider.id, GlobalKey.new),
                width: itemWidth,
                child: _ProviderCard(
                  provider: provider,
                  extCategoryCount: _extensionCategoryCount(provider),
                  testing: _testingProviderId == provider.id,
                  mutating: _mutating,
                  highlighted: _highlightedProviderId == provider.id,
                  feedback: _testFeedback[provider.id],
                  onTap: () => _openEditDrawer(provider),
                  onOpenExtensions: () => _openEditDrawer(
                    provider,
                    tab: ProviderDrawerTab.extensions,
                  ),
                  onToggle: (v) => _toggleEnabled(provider, v),
                  onTest: () => _testProviderCard(provider),
                  onRefreshModels: () => _refreshModelsCard(provider),
                  onDelete: () => _confirmAndDeleteCard(provider),
                ),
              ),
          ],
        );
      },
    );
  }

  Widget _buildPresetsSection(RcodexDesktopTokens tokens, bool expanded) {
    final domestic = featuredProviderPresets
        .where((p) => p.group == ProviderPresetGroup.domestic)
        .where(
          (p) =>
              _search.isEmpty ||
              '${p.name} ${p.domain} ${p.desc}'.toLowerCase().contains(_search),
        )
        .toList(growable: false);
    final relay = featuredProviderPresets
        .where((p) => p.group == ProviderPresetGroup.relay)
        .where(
          (p) =>
              _search.isEmpty ||
              '${p.name} ${p.domain} ${p.desc}'.toLowerCase().contains(_search),
        )
        .toList(growable: false);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        InkWell(
          onTap: () => setState(() => _presetsExpandedOverride = !expanded),
          borderRadius: BorderRadius.circular(DesktopRadius.sm),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(
              children: [
                DesktopIcon(
                  expanded ? DesktopGlyph.chevron : DesktopGlyph.chevronRight,
                  size: 14,
                  color: tokens.textMuted,
                ),
                const SizedBox(width: 6),
                const Text('推荐模型源 · 填 Key 即用', style: DesktopType.title),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    '预置接口地址与协议，填入 API Key 即可直接使用',
                    style: DesktopType.caption.copyWith(
                      color: tokens.textMuted,
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                DesktopButton(
                  height: 26,
                  onPressed: () =>
                      setState(() => _presetsExpandedOverride = !expanded),
                  child: Text(expanded ? '收起推荐' : '展开推荐'),
                ),
              ],
            ),
          ),
        ),
        if (expanded) ...[
          if (domestic.isNotEmpty) ...[
            const SizedBox(height: 10),
            Text(
              '官方直连',
              style: DesktopType.micro.copyWith(color: tokens.textMuted),
            ),
            const SizedBox(height: 8),
            _buildPresetGroupGrid(tokens, domestic),
          ],
          if (relay.isNotEmpty) ...[
            const SizedBox(height: 16),
            Text(
              '第三方中转',
              style: DesktopType.micro.copyWith(color: tokens.textMuted),
            ),
            const SizedBox(height: 8),
            _buildPresetGroupGrid(tokens, relay),
          ],
        ],
      ],
    );
  }

  Widget _buildPresetGroupGrid(
    RcodexDesktopTokens tokens,
    List<ProviderPresetItem> items,
  ) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final w = constraints.maxWidth;
        final cols = w >= 1000
            ? 3
            : w >= 640
            ? 2
            : 1;
        final itemWidth = (w - (cols - 1) * 10) / cols;
        return Wrap(
          spacing: 10,
          runSpacing: 10,
          children: [
            for (final preset in items)
              SizedBox(
                width: itemWidth,
                child: _PresetCard(
                  preset: preset,
                  connectedProviders: findProvidersForPreset(
                    preset,
                    _providers,
                  ),
                  onQuickConnect: () => _openPresetQuickDialog(preset),
                  onManage: _openEditDrawer,
                ),
              ),
          ],
        );
      },
    );
  }
}
