import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/agent_provider_config.dart';
import 'package:rcodex_protocol/models/diagnostics_info.dart';
import 'package:rcodex_protocol/models/gateway_update_status.dart';
import 'package:rcodex_protocol/models/runtime_settings.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../gateway/desktop_data.dart';
import '../../gateway/desktop_gateway.dart';
import '../desktop_model_picker.dart';
import '../desktop_view_parts.dart';
import 'account_profile_panel.dart';
import 'system_gateway_extras.dart';

/// 1:1 复刻 Console `系统管理 -> 运行概览`：
/// 个人资料卡 + 会话/用量 4 卡 + 主机 CPU/内存/磁盘 + 运行环境（本机隐藏底层监听地址）。
final class SystemOverviewSection extends StatefulWidget {
  const SystemOverviewSection({
    super.key,
    required this.worker,
    required this.data,
    required this.diagnostics,
    required this.extras,
    required this.onDisconnectOrStop,
  });

  final DesktopWorkerState worker;
  final DesktopData? data;
  final Future<DiagnosticsInfoModel>? diagnostics;
  final SystemGatewayExtras extras;
  final VoidCallback onDisconnectOrStop;

  @override
  State<SystemOverviewSection> createState() =>
      _SystemOverviewSectionState();
}

class _SystemOverviewSectionState extends State<SystemOverviewSection> {
  SystemOverviewSnapshot? _overview;
  SystemServerHealthSnapshot? _health;
  bool _loadingExtras = false;

  @override
  void initState() {
    super.initState();
    unawaited(_loadExtras());
  }

  @override
  void didUpdateWidget(covariant SystemOverviewSection oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      unawaited(_loadExtras());
    }
  }

  Future<void> _loadExtras() async {
    final data = widget.data;
    if (data == null) return;
    setState(() => _loadingExtras = true);
    try {
      final results = await Future.wait([
        widget.extras.fetchOverview(data.endpoint),
        widget.extras.fetchServerHealth(data.endpoint),
      ]);
      if (!mounted) return;
      setState(() {
        _overview = results[0] as SystemOverviewSnapshot;
        _health = results[1] as SystemServerHealthSnapshot;
        _loadingExtras = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loadingExtras = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final data = widget.data;
    final state = widget.worker;
    final isRemote = state.isRemote;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (data != null) ...[
          AccountProfilePanel(
            api: data.api,
            endpoint: data.endpoint,
            onLogout: isRemote ? widget.onDisconnectOrStop : null,
          ),
          const SizedBox(height: 16),
        ] else
          DesktopCard(
            padding: const EdgeInsets.all(16),
            child: Row(
              children: [
                CircleAvatar(
                  radius: 20,
                  backgroundColor: tokens.brandDot.withValues(alpha: 0.14),
                  child: DesktopIcon(
                    DesktopGlyph.user,
                    size: 18,
                    color: tokens.brandDot,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        isRemote ? '远程 Gateway' : '本机工作区',
                        style: DesktopType.title,
                      ),
                      Text(
                        state.connected
                            ? (isRemote
                                  ? '已连接远程节点 ${state.remoteHostLabel}'
                                  : '本机工作区 · 已就绪')
                            : '工作区运行时尚未激活',
                        style: DesktopType.caption.copyWith(
                          color: tokens.textMuted,
                        ),
                      ),
                    ],
                  ),
                ),
                DesktopBadge(state.label, tone: state.tone),
              ],
            ),
          ),
        if (data == null) ...[
          const SizedBox(height: 16),
          const DesktopEmpty('激活本机工作区或连接远程节点后查看运行数据'),
        ] else
          FutureBuilder<DiagnosticsInfoModel>(
            future: widget.diagnostics,
            builder: (context, snapshot) {
              if (snapshot.connectionState != ConnectionState.done &&
                  _overview == null) {
                return const DesktopLoading(rows: 2);
              }
              final info = snapshot.data;
              final ov = _overview;
              final health = _health;
              final totalSessions = ov?.totalSessions ?? info?.sessionCount ?? 0;
              final runningSessions = ov?.running ?? info?.runningCount ?? 0;
              final pendingCount = ov?.pending ?? info?.pendingApprovalCount ?? 0;
              final healthy =
                  (ov?.healthStatus ?? 'healthy') == 'healthy' &&
                  health?.degraded != true;

              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      const Text('会话与用量概览', style: DesktopType.title),
                      const Spacer(),
                      DesktopBadge(
                        healthy ? '运行健康' : (ov?.healthLabel ?? '性能降级'),
                        tone: healthy ? DesktopTone.success : DesktopTone.warning,
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: _OverviewStatCard('总会话数', '$totalSessions'),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: _OverviewStatCard('运行中', '$runningSessions'),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: _OverviewStatCard(
                          '近 7 天 Token',
                          ov != null ? _formatCompact(ov.sevenDayTokens) : '--',
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: _OverviewStatCard(
                          '累计 Token / 待审',
                          ov != null && ov.totalTokens > 0
                              ? _formatCompact(ov.totalTokens)
                              : '$pendingCount 待审批',
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                  _buildHostResourcesCard(tokens, info, health),
                  const SizedBox(height: 16),
                  _buildRuntimeEnvCard(tokens, state, info, health),
                ],
              );
            },
          ),
      ],
    );
  }

  Widget _buildHostResourcesCard(
    RcodexDesktopTokens tokens,
    DiagnosticsInfoModel? info,
    SystemServerHealthSnapshot? health,
  ) {
    final diagHealth = info?.serverHealth;
    final cpuPct =
        (health?.cpuUsagePercent ?? diagHealth?.cpuUsagePercent ?? 0)
            .clamp(0.0, 100.0);
    final memPct =
        (health?.memUsedPercent ?? diagHealth?.memoryUsedPercent ?? 0)
            .clamp(0.0, 100.0);
    final disks = health?.disks ?? const <SystemDiskSnapshot>[];

    return DesktopCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Text('主机资源', style: DesktopType.title),
              const Spacer(),
              if (health != null && health.cpuModel.isNotEmpty)
                Text(
                  '${health.cpuModel} · ${health.coreCount} 核',
                  style: DesktopType.caption.copyWith(color: tokens.textMuted),
                )
              else if (_loadingExtras)
                const DesktopSpinner(size: 13),
            ],
          ),
          const SizedBox(height: 12),
          _ResourceProgressBar(
            label: 'CPU 使用率',
            detail:
                '${cpuPct.toStringAsFixed(1)}%${health != null ? ' · 1m 负载 ${health.loadOneMinute.toStringAsFixed(2)}' : ''}',
            ratio: cpuPct / 100,
          ),
          const SizedBox(height: 10),
          _ResourceProgressBar(
            label: '系统内存',
            detail: health != null && health.memTotalBytes > 0
                ? '${_formatBytes(health.memUsedBytes)} / ${_formatBytes(health.memTotalBytes)} (${memPct.toStringAsFixed(0)}%)'
                : '${memPct.toStringAsFixed(0)}%',
            ratio: memPct / 100,
          ),
          for (final disk in disks.take(2)) ...[
            const SizedBox(height: 10),
            _ResourceProgressBar(
              label:
                  '磁盘（${disk.label.isNotEmpty ? disk.label : disk.path}）',
              detail:
                  '${_formatBytes(disk.usedBytes)} / ${_formatBytes(disk.totalBytes)} (${disk.usedPercent.toStringAsFixed(0)}%)',
              ratio: (disk.usedPercent / 100).clamp(0.0, 1.0),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildRuntimeEnvCard(
    RcodexDesktopTokens tokens,
    DesktopWorkerState state,
    DiagnosticsInfoModel? info,
    SystemServerHealthSnapshot? health,
  ) {
    final isRemote = state.isRemote;
    return DesktopCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text('服务运行环境', style: DesktopType.title),
          const SizedBox(height: 12),
          LayoutBuilder(
            builder: (context, constraints) {
              final tiles = [
                _EnvReadonlyTile(
                  isRemote ? 'Gateway 版本' : '工作区引擎版本',
                  info?.gatewayVersion.isNotEmpty == true
                      ? 'v${info!.gatewayVersion}'
                      : '--',
                ),
                _EnvReadonlyTile(
                  'Node.js 与平台',
                  health != null && health.nodeVersion.isNotEmpty
                      ? '${health.nodeVersion} · ${health.platform}/${health.arch}'
                      : Platform.operatingSystem,
                ),
                _EnvReadonlyTile(
                  isRemote ? '节点地址' : '工作区模式',
                  isRemote
                      ? (state.address?.toString() ?? state.remoteHostLabel)
                      : '本机独立隔离工作区',
                  code: isRemote,
                ),
                _EnvReadonlyTile(
                  '进程内存 (RSS / Heap)',
                  health != null && health.rssBytes > 0
                      ? '${_formatBytes(health.rssBytes)} / ${_formatBytes(health.heapUsedBytes)}'
                      : '--',
                ),
              ];
              if (constraints.maxWidth < 420) {
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (var i = 0; i < tiles.length; i++) ...[
                      if (i > 0) const SizedBox(height: 10),
                      tiles[i],
                    ],
                  ],
                );
              }
              return Column(
                children: [
                  Row(
                    children: [
                      Expanded(child: tiles[0]),
                      const SizedBox(width: 10),
                      Expanded(child: tiles[1]),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(child: tiles[2]),
                      const SizedBox(width: 10),
                      Expanded(child: tiles[3]),
                    ],
                  ),
                ],
              );
            },
          ),
        ],
      ),
    );
  }

  static String _formatCompact(int v) {
    if (v >= 1000000) return '${(v / 1000000).toStringAsFixed(1)}M';
    if (v >= 1000) return '${(v / 1000).toStringAsFixed(1)}K';
    return '$v';
  }

  static String _formatBytes(int bytes) {
    if (bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    var val = bytes.toDouble();
    var idx = 0;
    while (val >= 1024 && idx + 1 < units.length) {
      val /= 1024;
      idx++;
    }
    return '${val.toStringAsFixed(idx >= 2 ? 1 : 0)} ${units[idx]}';
  }
}

/// 1:1 复刻 Console `系统管理 -> 运行与更新`：
/// Gateway 在线更新 + CLI 并发上限 + 群聊执行并发 + 默认智能认领模型。
final class SystemRuntimeSection extends StatefulWidget {
  const SystemRuntimeSection({
    super.key,
    required this.worker,
    required this.data,
    required this.extras,
    this.checkUpdateNonce = 0,
  });

  final DesktopWorkerState worker;
  final DesktopData? data;
  final SystemGatewayExtras extras;
  final int checkUpdateNonce;

  @override
  State<SystemRuntimeSection> createState() => _SystemRuntimeSectionState();
}

class _SystemRuntimeSectionState extends State<SystemRuntimeSection> {
  GatewayUpdateStatus? _updateStatus;
  SystemRuntimeSettingsModel? _runtimeSettings;
  List<AgentProviderConfigModel> _providers = const [];

  final _acpController = TextEditingController(text: '16');
  final _perBotController = TextEditingController(text: '3');
  final _globalGroupController = TextEditingController(text: '4');
  String _selectedRouteProvider = '';
  String? _selectedRouteProviderId;
  String? _selectedRouteModel;
  String? _selectedRouteReasoningEffort;

  bool _loading = false;
  bool _checkingUpdate = false;
  bool _savingAcp = false;
  bool _savingGroupConcurrency = false;
  bool _savingRoute = false;

  @override
  void initState() {
    super.initState();
    unawaited(_loadAll());
  }

  @override
  void didUpdateWidget(covariant SystemRuntimeSection oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      _savingRoute = false;
      unawaited(_loadAll());
    } else if (widget.checkUpdateNonce != oldWidget.checkUpdateNonce &&
        widget.checkUpdateNonce > 0) {
      unawaited(_checkOrUpdateGateway(action: 'check'));
    }
  }

  @override
  void dispose() {
    _acpController.dispose();
    _perBotController.dispose();
    _globalGroupController.dispose();
    super.dispose();
  }

  void _restoreRoute(
    SystemBotGroupConcurrencySnapshot settings, {
    bool afterSave = false,
  }) {
    final id = settings.autoRouteProviderConfigId;
    final source = _providers
        .where((provider) => provider.id == id)
        .firstOrNull;
    // 模型目录可能比服务源列表更新，仅同一配置保存回显时保留选择器返回的服务源。
    final keepProvider =
        afterSave && id != null && id == _selectedRouteProviderId;
    _selectedRouteProvider =
        source?.sessionProvider ?? (keepProvider ? _selectedRouteProvider : '');
    _selectedRouteProviderId = id;
    _selectedRouteModel = settings.autoRouteModel;
    _selectedRouteReasoningEffort = settings.autoRouteReasoningEffort;
  }

  Future<void> _loadAll() async {
    final data = widget.data;
    if (data == null) return;
    setState(() => _loading = true);
    try {
      final api = data.api;
      final results = await Future.wait([
        api.fetchGatewayUpdateStatus(data.endpoint).catchError(
          (Object _) => const GatewayUpdateStatus(
            phase: 'idle',
            currentVersion: '0.0.0',
            supported: false,
          ),
        ),
        api.fetchSystemRuntimeSettings(data.endpoint).catchError(
          (Object _) => const SystemRuntimeSettingsModel(acpMaxProcesses: 16),
        ),
        widget.extras.fetchBotGroupConcurrency(data.endpoint).catchError(
          (Object _) => const SystemBotGroupConcurrencySnapshot(),
        ),
        api.fetchProviders(data.endpoint).catchError(
          (Object _) => const <AgentProviderConfigModel>[],
        ),
      ]);
      if (!mounted || !identical(widget.data, data)) return;
      final update = results[0] as GatewayUpdateStatus;
      final runtime = results[1] as SystemRuntimeSettingsModel;
      final group = results[2] as SystemBotGroupConcurrencySnapshot;
      final providers = results[3] as List<AgentProviderConfigModel>;
      setState(() {
        _updateStatus = update;
        _runtimeSettings = runtime;
        _providers = providers;
        _acpController.text = '${runtime.acpMaxProcesses}';
        _perBotController.text = '${group.maxPerBotConcurrency}';
        _globalGroupController.text = '${group.maxGlobalConcurrency}';
        _restoreRoute(group);
        _loading = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _checkOrUpdateGateway({required String action}) async {
    final data = widget.data;
    if (data == null || _checkingUpdate) return;
    if (action == 'restart') {
      final ok = await desktopConfirm(
        context,
        '立即重启并应用 Gateway 更新',
        '重启将短暂断开当前活动连接并在几秒后恢复，确认继续？',
        '立即重启',
      );
      if (!ok || !mounted) return;
    }
    setState(() => _checkingUpdate = true);
    try {
      final status = switch (action) {
        'download' => await data.api.downloadGatewayUpdate(data.endpoint),
        'restart' => await data.api.restartGatewayUpdate(data.endpoint),
        _ => await data.api.fetchGatewayUpdateStatus(data.endpoint),
      };
      if (!mounted) return;
      setState(() {
        _updateStatus = status;
        _checkingUpdate = false;
      });
    } catch (error) {
      if (mounted) {
        setState(() => _checkingUpdate = false);
        desktopToast(context, '$error');
      }
    }
  }

  Future<void> _saveAcpConcurrency() async {
    final data = widget.data;
    final cfg = _runtimeSettings;
    if (data == null || cfg == null || _savingAcp) return;
    final val = int.tryParse(_acpController.text.trim());
    if (val == null ||
        val < cfg.minAcpMaxProcesses ||
        val > cfg.maxAcpMaxProcesses) {
      desktopToast(
        context,
        '请输入 ${cfg.minAcpMaxProcesses} 至 ${cfg.maxAcpMaxProcesses} 之间的整数。',
      );
      return;
    }
    setState(() => _savingAcp = true);
    try {
      final updated = await data.api.updateSystemRuntimeSettings(
        data.endpoint,
        acpMaxProcesses: val,
      );
      if (!mounted) return;
      setState(() {
        _runtimeSettings = updated;
        _savingAcp = false;
      });
      desktopToast(context, '已保存 CLI 并发上限', tone: DesktopTone.success);
    } catch (error) {
      if (mounted) {
        setState(() => _savingAcp = false);
        desktopToast(context, '$error');
      }
    }
  }

  Future<void> _saveGroupConcurrency() async {
    final data = widget.data;
    if (data == null || _savingGroupConcurrency) return;
    final perBot = int.tryParse(_perBotController.text.trim());
    final globalMax = int.tryParse(_globalGroupController.text.trim());
    if (perBot == null || perBot < 1 || perBot > 16) {
      desktopToast(context, '单智能体跨群最大并发须为 1 ~ 16 整数。');
      return;
    }
    if (globalMax == null || globalMax < 1 || globalMax > 32) {
      desktopToast(context, '全局群聊最大并发须为 1 ~ 32 整数。');
      return;
    }
    setState(() => _savingGroupConcurrency = true);
    try {
      await widget.extras.updateBotGroupConcurrency(
        data.endpoint,
        {
          'maxPerBotConcurrency': perBot,
          'maxGlobalConcurrency': globalMax,
        },
      );
      if (!mounted) return;
      setState(() {
        _savingGroupConcurrency = false;
      });
      desktopToast(context, '已保存群聊并发设置', tone: DesktopTone.success);
    } catch (error) {
      if (mounted) {
        setState(() => _savingGroupConcurrency = false);
        desktopToast(context, '$error');
      }
    }
  }

  Future<void> _saveAutoRouteModel() async {
    final data = widget.data;
    if (data == null || _savingRoute || _loading) return;
    final providerId = _selectedRouteProviderId?.trim() ?? '';
    final model = _selectedRouteModel?.trim() ?? '';
    setState(() => _savingRoute = true);
    try {
      // 只提交认领字段，用同一响应回填群聊并发，不额外请求设置。
      final updated = await widget.extras.updateBotGroupConcurrency(data.endpoint, {
        'autoRouteProviderConfigId': providerId.isEmpty ? null : providerId,
        'autoRouteModel': providerId.isEmpty || model.isEmpty ? null : model,
        'autoRouteReasoningEffort': providerId.isEmpty || model.isEmpty ? null : _selectedRouteReasoningEffort,
      });
      if (!mounted || !identical(widget.data, data)) return;
      setState(() {
        _perBotController.text = '${updated.maxPerBotConcurrency}';
        _globalGroupController.text = '${updated.maxGlobalConcurrency}';
        _restoreRoute(updated, afterSave: true);
        _savingRoute = false;
      });
      desktopToast(
        context,
        '群聊智能认领模型已保存',
        tone: DesktopTone.success,
      );
    } catch (error) {
      if (mounted && identical(widget.data, data)) {
        setState(() => _savingRoute = false);
        desktopToast(context, '保存失败：$error');
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (widget.data == null) {
      return const DesktopEmpty('激活工作区或连接节点后可调整运行时参数与并发上限');
    }
    if (_loading) {
      return const DesktopLoading(rows: 3);
    }

    final upd = _updateStatus;
    final hasNewVersion =
        upd != null &&
        upd.targetVersion.isNotEmpty &&
        upd.targetVersion != upd.currentVersion;
    final selectedProvider = _providers
        .where((p) => p.id == _selectedRouteProviderId)
        .firstOrNull;
    final hasRoute = (_selectedRouteProviderId?.isNotEmpty ?? false) ||
        (_selectedRouteModel?.isNotEmpty ?? false);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (widget.worker.isRemote) ...[
          DesktopCard(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Text('Gateway 在线更新', style: DesktopType.title),
                    const SizedBox(width: 8),
                    if (hasNewVersion)
                      DesktopBadge(
                        '新版本 v${upd.targetVersion}',
                        tone: DesktopTone.warning,
                      )
                    else if (upd != null)
                      DesktopBadge(
                        '当前 v${upd.currentVersion}',
                        tone: DesktopTone.success,
                      ),
                    const Spacer(),
                    DesktopButton(
                      height: 28,
                      onPressed: _checkingUpdate
                          ? null
                          : () => _checkOrUpdateGateway(action: 'check'),
                      child: Text(_checkingUpdate ? '检查中…' : '检查更新'),
                    ),
                    if (upd?.canRestart == true) ...[
                      const SizedBox(width: 6),
                      DesktopButton(
                        height: 28,
                        kind: DesktopButtonKind.primary,
                        onPressed: _checkingUpdate
                            ? null
                            : () => _checkOrUpdateGateway(action: 'restart'),
                        child: const Text('立即重启'),
                      ),
                    ] else if (hasNewVersion && upd.supported) ...[
                      const SizedBox(width: 6),
                      DesktopButton(
                        height: 28,
                        kind: DesktopButtonKind.primary,
                        onPressed: _checkingUpdate || upd.installing
                            ? null
                            : () => _checkOrUpdateGateway(action: 'download'),
                        child: Text(upd.installing ? '下载安装中…' : '下载更新'),
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        upd?.supported == false
                            ? '当前采用桌面端内置托管运行时，随桌面安装包同步升级。'
                            : (upd?.effectiveStage ?? '版本状态正常'),
                        style: DesktopType.caption.copyWith(
                          color: tokens.textMuted,
                        ),
                      ),
                    ),
                    DesktopButton(
                      height: 26,
                      onPressed: () => launchUrl(
                        Uri.parse('https://dl.rcodex.org/rcodex/deploy.html'),
                        mode: LaunchMode.externalApplication,
                      ),
                      child: const Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text('查看升级文档'),
                          SizedBox(width: 4),
                          DesktopIcon(DesktopGlyph.open, size: 11),
                        ],
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
        ],
        DesktopCard(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('CLI 并发上限', style: DesktopType.title),
              const SizedBox(height: 4),
              Text(
                '控制 Antigravity / DevEco Code 等受管 CLI 同时运行的最大进程数（${_runtimeSettings?.minAcpMaxProcesses ?? 4}~${_runtimeSettings?.maxAcpMaxProcesses ?? 64} 路）。',
                style: DesktopType.caption.copyWith(color: tokens.textMuted),
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  SizedBox(
                    width: 110,
                    height: 32,
                    child: TextField(
                      controller: _acpController,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(suffixText: '路'),
                    ),
                  ),
                  for (final preset in const [8, 16, 24, 32])
                    DesktopButton(
                      height: 28,
                      onPressed: () =>
                          setState(() => _acpController.text = '$preset'),
                      child: Text('$preset'),
                    ),
                  DesktopButton(
                    height: 30,
                    kind: DesktopButtonKind.primary,
                    onPressed: _savingAcp ? null : _saveAcpConcurrency,
                    child: Text(_savingAcp ? '保存中…' : '保存配置'),
                  ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        DesktopCard(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('群聊执行并发', style: DesktopType.title),
              const SizedBox(height: 10),
              Wrap(
                spacing: 12,
                runSpacing: 10,
                crossAxisAlignment: WrapCrossAlignment.end,
                children: [
                  SizedBox(
                    width: 190,
                    child: TextField(
                      controller: _perBotController,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(
                        labelText: '单智能体跨群最大并发 (1~16)',
                        suffixText: '路',
                      ),
                    ),
                  ),
                  SizedBox(
                    width: 190,
                    child: TextField(
                      controller: _globalGroupController,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(
                        labelText: '全局群聊最大并发 (1~32)',
                        suffixText: '路',
                      ),
                    ),
                  ),
                  for (final preset in const [1, 3, 4, 8])
                    DesktopButton(
                      height: 28,
                      onPressed: () => setState(() {
                        _perBotController.text = '$preset';
                      }),
                      child: Text('$preset'),
                    ),
                  DesktopButton(
                    height: 30,
                    kind: DesktopButtonKind.primary,
                    onPressed:
                        _savingGroupConcurrency ? null : _saveGroupConcurrency,
                    child: Text(_savingGroupConcurrency ? '保存中…' : '保存配置'),
                  ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        DesktopCard(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('默认智能认领模型', style: DesktopType.title),
              const SizedBox(height: 6),
              Text(
                '未 @ 成员时的默认接活模型（单个群可在「编辑群」覆盖）',
                style: DesktopType.caption.copyWith(color: tokens.textMuted),
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  DesktopModelPickerPopover(
                    data: widget.data,
                    disabled: _savingRoute,
                    placeholder: '不启用轻量模型（默认由群 Lead 接手）',
                    showRuntimeControls: true,
                    triggerVariant: DesktopModelPickerTriggerVariant.outline,
                    value: DesktopModelPickerValue(
                      provider: _selectedRouteProvider,
                      providerConfigId: _selectedRouteProviderId,
                      model: _selectedRouteModel ?? '',
                      reasoningEffort: _selectedRouteReasoningEffort,
                    ),
                    onChanged: (value) => setState(() {
                      _selectedRouteProvider = value.provider;
                      _selectedRouteProviderId = value.providerConfigId;
                      _selectedRouteModel = value.model;
                      _selectedRouteReasoningEffort = value.reasoningEffort;
                    }),
                  ),
                  if (hasRoute)
                    DesktopButton(
                      height: 30,
                      onPressed: _savingRoute
                          ? null
                          : () => setState(() {
                              _selectedRouteProvider = '';
                              _selectedRouteProviderId = null;
                              _selectedRouteModel = null;
                              _selectedRouteReasoningEffort = null;
                            }),
                      child: const Text('清除设置'),
                    ),
                ],
              ),
              if (selectedProvider != null &&
                  (selectedProvider.baseUrl?.trim().isEmpty ?? true))
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    '「${selectedProvider.displayName.isEmpty ? selectedProvider.id : selectedProvider.displayName}」为本地 CLI 模型源，建议优先选择带 API 地址的模型源以获得秒级认领响应。',
                    style: DesktopType.caption.copyWith(
                      color: tokens.semantic(DesktopTone.warning).foreground,
                    ),
                  ),
                ),
              Divider(height: 24, color: tokens.drawerHairline),
              Align(
                alignment: Alignment.centerRight,
                child: DesktopButton(
                  height: 30,
                  kind: DesktopButtonKind.primary,
                  onPressed: _savingRoute ? null : _saveAutoRouteModel,
                  child: Text(_savingRoute ? '保存中…' : '保存设置'),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

final class _OverviewStatCard extends StatelessWidget {
  const _OverviewStatCard(this.label, this.value);

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: tokens.muted.withValues(alpha: 0.45),
        borderRadius: BorderRadius.circular(DesktopRadius.xl),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: DesktopType.micro.copyWith(color: tokens.textMuted),
          ),
          const SizedBox(height: 6),
          Text(
            value,
            style: DesktopType.code.copyWith(
              fontSize: 17,
              fontWeight: FontWeight.w600,
            ),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
        ],
      ),
    );
  }
}

final class _ResourceProgressBar extends StatelessWidget {
  const _ResourceProgressBar({
    required this.label,
    required this.detail,
    required this.ratio,
  });

  final String label;
  final String detail;
  final double ratio;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final tone = ratio > 0.88
        ? DesktopTone.danger
        : ratio > 0.72
        ? DesktopTone.warning
        : DesktopTone.info;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(child: Text(label, style: DesktopType.caption)),
            Text(
              detail,
              style: DesktopType.caption.copyWith(
                fontFeatures: DesktopType.figures,
                fontWeight: FontWeight.w500,
              ),
            ),
          ],
        ),
        const SizedBox(height: 5),
        ClipRRect(
          borderRadius: BorderRadius.circular(DesktopRadius.pill),
          child: LinearProgressIndicator(
            value: ratio.clamp(0.0, 1.0),
            minHeight: 6,
            backgroundColor: tokens.muted,
            valueColor: AlwaysStoppedAnimation(tokens.semantic(tone).base),
          ),
        ),
      ],
    );
  }
}

final class _EnvReadonlyTile extends StatelessWidget {
  const _EnvReadonlyTile(this.label, this.value, {this.code = true});

  final bool code;

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: tokens.muted.withValues(alpha: 0.35),
        borderRadius: BorderRadius.circular(DesktopRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: DesktopType.micro.copyWith(color: tokens.textMuted),
          ),
          const SizedBox(height: 4),
          Text(
            value,
            style: (code ? DesktopType.code : DesktopType.ui).copyWith(
              fontSize: 12,
              fontFeatures: DesktopType.figures,
            ),
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
          ),
        ],
      ),
    );
  }
}
