/// 可搜索分组式设置中心壳层（13 分区 · 4 分组，对齐 Wave 3 UI 1.1 与 UX 1.1）。
/// - 宽屏（≥768px）：左 `232px` `surfaceL1Rail` 导轨（粘性搜索 + `/` 快捷键 + `DesktopNavMotionPill` + 底部固定 关于/账号）
///   + 右 `780px` 专注区（`DesktopScrollEdgeFade` + 现状摘要点 + `1.6s` 锚点脉冲高亮）；
/// - 窄屏（<768px）：主从钻取（热区 ≥44px + 48px 返回条）；
/// - 100% 承接旧版 6 栏 `DesktopSystemSection` 能力零丢失。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/diagnostics_info.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../../gateway/desktop_gateway.dart';
import '../../platform/desktop_window.dart';
import '../desktop_system.dart';
import '../desktop_view_parts.dart';
import '../system/account_profile_panel.dart';
import '../system/desktop_gateway_scope.dart';
import '../system/system_connection_nodes_sections.dart';
import '../system/system_gateway_extras.dart';
import '../system/system_overview_runtime_sections.dart';
import '../system/system_remote_nodes_section.dart';
import '../system/system_security_components_sections.dart';
import 'network_proxy_panel.dart';
import 'managed_workspace_root_card.dart';
import 'sandbox_browser_settings_card.dart';
import 'settings_appearance_panel.dart';
import 'settings_backup_card.dart';
import 'settings_registry.dart';
import 'settings_shell_parts.dart';
import 'settings_voice_panel.dart';
import 'storage_management_card.dart';
import 'telemetry_settings_card.dart';

final class SettingsShellView extends StatefulWidget {
  const SettingsShellView({
    super.key,
    required this.worker,
    required this.data,
    required this.busy,
    required this.actions,
    required this.theme,
    required this.onTheme,
    this.window,
    this.gateway,
    this.initialSection = SettingsSectionId.status,
    this.sectionNonce = 0,
    this.checkUpdateNonce = 0,
    this.onNavigateExternalView,
  });

  final DesktopWorkerState worker;
  final DesktopData? data;
  final DesktopGateway? gateway;
  final bool busy;
  final DesktopGatewayActions actions;
  final ThemeMode theme;
  final ValueChanged<ThemeMode> onTheme;
  final DesktopWindow? window;
  final SettingsSectionId initialSection;
  final int sectionNonce;
  final int checkUpdateNonce;
  final ValueChanged<String>? onNavigateExternalView;

  @override
  State<SettingsShellView> createState() => _SettingsShellViewState();
}

final class _SettingsShellViewState extends State<SettingsShellView> {
  final _extras = SystemGatewayExtras();
  final _searchCtrl = TextEditingController();
  final _searchFocus = FocusNode();
  final _railScroll = ScrollController();
  late SettingsSectionId _section = widget.initialSection;
  bool _compactDetailOpen = false;
  bool _searchOpen = false;
  String _searchQuery = '';
  int _searchIndex = 0;
  String? _highlightedAnchor;
  Timer? _anchorTimer;
  Future<DiagnosticsInfoModel>? _info;

  @override
  void initState() {
    super.initState();
    _info = widget.data?.diagnostics();
    _searchFocus.addListener(_onSearchFocusChanged);
    HardwareKeyboard.instance.addHandler(_onGlobalKey);
  }

  @override
  void didUpdateWidget(covariant SettingsShellView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      _info = widget.data?.diagnostics();
    }
    if (widget.sectionNonce != oldWidget.sectionNonce) {
      _section = widget.initialSection;
      _compactDetailOpen = true;
    }
  }

  @override
  void dispose() {
    _anchorTimer?.cancel();
    HardwareKeyboard.instance.removeHandler(_onGlobalKey);
    _searchFocus.removeListener(_onSearchFocusChanged);
    _searchCtrl.dispose();
    _searchFocus.dispose();
    _railScroll.dispose();
    super.dispose();
  }

  void _onSearchFocusChanged() {
    if (!mounted) return;
    final open = _searchFocus.hasFocus;
    if (open != _searchOpen) setState(() => _searchOpen = open);
  }

  bool _isEditableFocused() {
    final node = FocusManager.instance.primaryFocus;
    final ctx = node?.context;
    if (ctx == null) return false;
    if (ctx.widget is EditableText) return true;
    return ctx.findAncestorWidgetOfExactType<EditableText>() != null;
  }

  bool _onGlobalKey(KeyEvent event) {
    if (!mounted || event is! KeyDownEvent) return false;
    if (ModalRoute.of(context)?.isCurrent == false) return false;
    final kb = HardwareKeyboard.instance;
    final hasModifier =
        kb.isControlPressed || kb.isMetaPressed || kb.isAltPressed;
    if (!hasModifier &&
        event.logicalKey == LogicalKeyboardKey.slash &&
        !_searchFocus.hasFocus) {
      if (!_isEditableFocused()) {
        _searchFocus.requestFocus();
        setState(() {
          _searchOpen = true;
          _searchIndex = 0;
        });
        return true;
      }
    }
    if (_searchOpen) {
      final hits = searchSettingsRegistry(_searchQuery);
      if (event.logicalKey == LogicalKeyboardKey.arrowDown && hits.isNotEmpty) {
        setState(() => _searchIndex = (_searchIndex + 1) % hits.length);
        return true;
      }
      if (event.logicalKey == LogicalKeyboardKey.arrowUp && hits.isNotEmpty) {
        setState(
          () => _searchIndex = (_searchIndex - 1 + hits.length) % hits.length,
        );
        return true;
      }
      if (event.logicalKey == LogicalKeyboardKey.enter && hits.isNotEmpty) {
        final safe = _searchIndex.clamp(0, hits.length - 1);
        _onPickSearchEntry(hits[safe]);
        return true;
      }
      if (event.logicalKey == LogicalKeyboardKey.escape) {
        _searchCtrl.clear();
        setState(() {
          _searchQuery = '';
          _searchIndex = 0;
          _searchOpen = false;
        });
        _searchFocus.unfocus();
        return true;
      }
    }
    return false;
  }

  void _selectSection(SettingsSectionId next, {String? anchorId}) {
    setState(() {
      _section = next;
      _compactDetailOpen = true;
      _searchOpen = false;
      if (anchorId != null && anchorId.isNotEmpty) {
        _highlightedAnchor = anchorId;
      }
    });
    _searchFocus.unfocus();
    if (anchorId != null && anchorId.isNotEmpty) {
      _anchorTimer?.cancel();
      _anchorTimer = Timer(const Duration(milliseconds: 1600), () {
        if (mounted && _highlightedAnchor == anchorId) {
          setState(() => _highlightedAnchor = null);
        }
      });
    }
  }

  void _onPickSearchEntry(SettingsSearchEntry entry) {
    if (entry.isExternal && entry.externalView != null) {
      setState(() => _searchOpen = false);
      _searchFocus.unfocus();
      widget.onNavigateExternalView?.call(entry.externalView!);
      return;
    }
    if (entry.section != null) {
      _searchCtrl.clear();
      setState(() => _searchQuery = '');
      _selectSection(entry.section!, anchorId: entry.anchorId);
    }
  }

  ({Color dot, String label}) _statusSummary(RcodexDesktopTokens tokens) {
    final success = tokens.semantic(DesktopTone.success).base;
    final warning = tokens.semantic(DesktopTone.warning).foreground;
    final neutral = tokens.textMuted.withValues(alpha: 0.60);
    return switch (_section) {
      SettingsSectionId.status || SettingsSectionId.connection => (
        dot: widget.worker.connected ? success : warning,
        label: widget.worker.connected ? '已连接' : '未连接',
      ),
      SettingsSectionId.appearance => (
        dot: success,
        label: widget.theme == ThemeMode.dark
            ? '暮色深色'
            : (widget.theme == ThemeMode.light ? '晨光浅色' : '跟随系统'),
      ),
      SettingsSectionId.proxy => (dot: neutral, label: '独立代理'),
      _ => (dot: neutral, label: _section.group.label),
    };
  }

  Widget _wrapAnchor(String anchorId, Widget child) {
    final tokens = RcodexDesktopTokens.of(context);
    final active = _highlightedAnchor == anchorId;
    final anim = DesktopMotion.resolve(context, DesktopMotion.standard);
    return AnimatedContainer(
      duration: anim,
      curve: DesktopMotion.easeOut,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(DesktopRadius.xxl),
        border: active
            ? Border.all(
                color: tokens.primary.withValues(
                  alpha: tokens.dark ? 0.55 : 0.40,
                ),
                width: 1.5,
              )
            : Border.all(color: Colors.transparent, width: 1.5),
      ),
      child: child,
    );
  }

  Widget _buildDetailBody() {
    final state = widget.worker;
    final gateway = widget.gateway ?? DesktopGatewayScope.maybeOf(context);
    final data = widget.data;
    return switch (_section) {
      SettingsSectionId.general => _wrapAnchor(
        'general',
        DesktopSurface(
          elevation: DesktopElevation.l2,
          radius: DesktopRadius.xl,
          padding: const EdgeInsets.all(18),
          child: const Text(
            '语言、托盘常驻、开机自启与底部额度栏偏好已与桌面窗口状态同步。',
            style: DesktopType.caption,
          ),
        ),
      ),
      SettingsSectionId.appearance => _wrapAnchor(
        'appearance-theme',
        SettingsAppearancePanel(
          data: data,
          window: widget.window,
          themeMode: widget.theme,
          onThemeModeChanged: widget.onTheme,
        ),
      ),
      SettingsSectionId.voice => _wrapAnchor(
        'voice',
        SettingsVoicePanel(
          data: data,
          window: widget.window,
          onOpenProviders: widget.onNavigateExternalView == null
              ? null
              : () => widget.onNavigateExternalView!.call('providers'),
        ),
      ),
      SettingsSectionId.runtime => _wrapAnchor(
        'runtime',
        SystemRuntimeSection(
          worker: state,
          data: data,
          extras: _extras,
          checkUpdateNonce: widget.checkUpdateNonce,
        ),
      ),
      SettingsSectionId.security => _wrapAnchor(
        'security-telemetry',
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SystemSecuritySection(data: data),
            const SizedBox(height: 14),
            TelemetrySettingsCard(data: data),
          ],
        ),
      ),
      SettingsSectionId.components => _wrapAnchor(
        'components',
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SystemComponentsSection(data: data, extras: _extras),
            const SizedBox(height: 14),
            SandboxBrowserSettingsCard(data: data),
          ],
        ),
      ),
      SettingsSectionId.connection => _wrapAnchor(
        'connection',
        SystemConnectionSection(
          worker: state,
          data: data,
          gateway: gateway,
          busy: widget.busy,
          extras: _extras,
          window: widget.window,
          onAttachLegacy: widget.actions.attach,
          onCopyAddress: widget.actions.copy,
          onShowConnectionLog: widget.actions.log,
          onSwitchSectionNodes: () => _selectSection(SettingsSectionId.nodes),
        ),
      ),
      SettingsSectionId.proxy => _wrapAnchor(
        'proxy',
        NetworkProxyPanel(data: data, isRemoteConnection: state.isRemote),
      ),
      SettingsSectionId.nodes => _wrapAnchor(
        'nodes',
        SystemRemoteNodesSection(data: data, gateway: gateway),
      ),
      SettingsSectionId.status => _wrapAnchor(
        'status',
        SystemOverviewSection(
          worker: state,
          data: data,
          diagnostics: _info,
          extras: _extras,
          onDisconnectOrStop: widget.actions.startStop,
        ),
      ),
      SettingsSectionId.storage => _wrapAnchor(
        'storage',
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            StorageManagementCard(data: data),
            const SizedBox(height: 14),
            ManagedWorkspaceRootCard(data: data),
            const SizedBox(height: 14),
            SettingsBackupCard(data: data),
          ],
        ),
      ),
      SettingsSectionId.about => _wrapAnchor(
        'about',
        DesktopSurface(
          elevation: DesktopElevation.l2,
          radius: DesktopRadius.xl,
          padding: const EdgeInsets.all(18),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('rCodex Desktop', style: DesktopType.title),
              const SizedBox(height: 6),
              Text(
                state.connected ? 'Gateway 已连接' : 'Gateway 未连接',
                style: DesktopType.caption,
              ),
              const SizedBox(height: 12),
              DesktopButton(
                height: 30,
                kind: DesktopButtonKind.secondary,
                onPressed: widget.actions.log,
                child: const Text('查看连接日志'),
              ),
            ],
          ),
        ),
      ),
      SettingsSectionId.account =>
        data == null
            ? const DesktopEmpty('连接 Gateway 后管理账号资料')
            : _wrapAnchor(
                'account',
                AccountProfilePanel(
                  api: desktopSharedApi(data),
                  endpoint: data.endpoint,
                ),
              ),
    };
  }

  Widget _buildRailItem(SettingsSectionId item, {bool compact = false}) =>
      SettingsRailItem(
        item: item,
        selected: _section == item,
        compact: compact,
        onTap: () => _selectSection(item),
      );

  Widget _buildDetailPane(RcodexDesktopTokens tokens, {bool compact = false}) {
    final summary = _statusSummary(tokens);
    return ColoredBox(
      color: tokens.surfaceL0,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          DesktopPageHeader(
            title: Row(
              children: [
                if (compact) ...[
                  DesktopButton.icon(
                    tooltip: '返回设置目录',
                    onPressed: () => setState(() => _compactDetailOpen = false),
                    child: const DesktopIcon(
                      DesktopGlyph.chevronLeft,
                      size: 16,
                    ),
                  ),
                  const SizedBox(width: 4),
                ],
                Text(
                  _section.label,
                  style: DesktopType.title.copyWith(
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
                    color: tokens.textPrimary,
                  ),
                ),
                const SizedBox(width: 10),
                Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: summary.dot,
                  ),
                ),
                const SizedBox(width: 5),
                Flexible(
                  child: Text(
                    summary.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: DesktopType.caption.copyWith(
                      color: tokens.textMuted,
                    ),
                  ),
                ),
              ],
            ),
            actions: [
              if (widget.data != null)
                DesktopIconAction(
                  DesktopGlyph.refresh,
                  '刷新诊断',
                  () => setState(() => _info = widget.data?.diagnostics()),
                ),
            ],
          ),
          Expanded(
            child: DesktopScrollEdgeFade(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(28, 20, 28, 36),
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 780),
                    child: _buildDetailBody(),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final groups = [
      SettingsGroupId.preferences,
      SettingsGroupId.capabilities,
      SettingsGroupId.connectionOps,
    ];
    final footerItems = [SettingsSectionId.about, SettingsSectionId.account];

    return LayoutBuilder(
      builder: (context, constraints) {
        final compact = constraints.maxWidth < 768;
        final railList = Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.all(12),
              child: DesktopSearchInput(
                controller: _searchCtrl,
                focusNode: _searchFocus,
                hintText: '搜索设置…（/）',
                onChanged: (v) => setState(() {
                  _searchQuery = v;
                  _searchIndex = 0;
                  _searchOpen = true;
                }),
              ),
            ),
            if (_searchOpen)
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
                child: SettingsSearchOverlay(
                  query: _searchQuery,
                  highlightedIndex: _searchIndex,
                  onPickSuggestion: (s) {
                    _searchCtrl.text = s;
                    setState(() {
                      _searchQuery = s;
                      _searchIndex = 0;
                    });
                  },
                  onPickEntry: _onPickSearchEntry,
                ),
              ),
            Expanded(
              child: ListView(
                controller: compact ? null : _railScroll,
                padding: const EdgeInsets.fromLTRB(8, 0, 8, 8),
                children: [
                  for (final g in groups) ...[
                    Padding(
                      padding: const EdgeInsets.fromLTRB(10, 10, 10, 4),
                      child: Text(
                        g.label,
                        style: DesktopType.micro.copyWith(
                          fontSize: 11,
                          fontWeight: FontWeight.w500,
                          color: tokens.textMuted,
                        ),
                      ),
                    ),
                    for (final item in SettingsSectionId.values.where(
                      (s) => s.group == g,
                    ))
                      _buildRailItem(item, compact: compact),
                  ],
                ],
              ),
            ),
            Divider(height: 1, color: tokens.drawerHairline),
            Padding(
              padding: const EdgeInsets.all(8),
              child: Column(
                children: [
                  for (final item in footerItems)
                    _buildRailItem(item, compact: compact),
                ],
              ),
            ),
          ],
        );

        if (compact) {
          return _compactDetailOpen
              ? _buildDetailPane(tokens, compact: true)
              : ColoredBox(color: tokens.surfaceL1Rail, child: railList);
        }

        return Row(
          children: [
            SizedBox(
              width: 232,
              child: ColoredBox(
                color: tokens.surfaceL1Rail,
                child: DesktopNavMotionPill(
                  activeKey: _section.name,
                  scrollController: _railScroll,
                  child: railList,
                ),
              ),
            ),
            VerticalDivider(width: 1, color: tokens.drawerHairline),
            Expanded(child: _buildDetailPane(tokens)),
          ],
        );
      },
    );
  }
}
