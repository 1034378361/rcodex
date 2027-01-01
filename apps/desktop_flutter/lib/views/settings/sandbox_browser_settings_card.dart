/// 隔离浏览器沙箱设置卡片（对齐 Wave 3 UI 2.1 / UX 2.1）。
/// - 关闭态严格 0 次 `/sandbox/status` 探测请求；
/// - 开启后平滑展开环境体检、镜像拉取进度、高级资源与高危长按确认操作。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/computer_use_sandbox.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';
import 'sandbox_browser_secrets_dialog.dart';
import 'sandbox_browser_settings_parts.dart';

final class SandboxBrowserSettingsCard extends StatefulWidget {
  const SandboxBrowserSettingsCard({super.key, required this.data});

  final DesktopData? data;

  @override
  State<SandboxBrowserSettingsCard> createState() =>
      _SandboxBrowserSettingsCardState();
}

final class _SandboxBrowserSettingsCardState
    extends State<SandboxBrowserSettingsCard> {
  ComputerUseSettingsModel? _settings;
  SandboxStatusViewModel? _status;
  int _secretCount = 0;
  bool _loading = false;
  bool _saving = false;
  bool _advancedOpen = false;
  String? _error;
  Timer? _pullTimer;

  final _cpuCtrl = TextEditingController(text: '2');
  final _memCtrl = TextEditingController(text: '2048');
  final _pauseCtrl = TextEditingController(text: '300');

  @override
  void initState() {
    super.initState();
    unawaited(_loadSettings());
  }

  @override
  void didUpdateWidget(covariant SandboxBrowserSettingsCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      _pullTimer?.cancel();
      _settings = null;
      _status = null;
      _secretCount = 0;
      _error = null;
      _saving = false;
      unawaited(_loadSettings());
    }
  }

  @override
  void dispose() {
    _pullTimer?.cancel();
    _cpuCtrl.dispose();
    _memCtrl.dispose();
    _pauseCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadSettings() async {
    final data = widget.data;
    if (data == null) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final settings = await data.api.fetchComputerUseSettings(data.endpoint);
      final secrets = await data.api
          .fetchBrowserSecrets(data.endpoint)
          .catchError((Object _) => const <BrowserSecretPublicItemModel>[]);
      if (!mounted || !identical(widget.data, data)) return;
      _syncControllers(settings);
      setState(() {
        _settings = settings;
        _secretCount = secrets.length;
        _loading = false;
        if (!settings.enabled) {
          _status = null;
          _pullTimer?.cancel();
        }
      });
      // AC-1 硬约束：仅开启态才触发环境体检探测。
      if (settings.enabled) {
        await _loadStatus();
      }
    } catch (e) {
      if (!mounted || !identical(widget.data, data)) return;
      setState(() {
        _loading = false;
        _error = '$e';
      });
    }
  }

  void _syncControllers(ComputerUseSettingsModel settings) {
    _cpuCtrl.text = settings.docker.cpus.toString();
    _memCtrl.text = settings.docker.memoryMiB.toString();
    _pauseCtrl.text = settings.docker.idlePauseSec.toString();
  }

  Future<void> _loadStatus() async {
    final data = widget.data;
    if (data == null || _settings?.enabled != true) return;
    try {
      final view = await data.api.fetchSandboxStatus(data.endpoint);
      if (!mounted || !identical(widget.data, data)) return;
      setState(() => _status = view);
      if (view.pull.isRunning) {
        _startPullPolling();
      } else {
        _pullTimer?.cancel();
      }
    } catch (e) {
      if (mounted && identical(widget.data, data)) setState(() => _error = '$e');
    }
  }

  void _startPullPolling() {
    final data = widget.data;
    _pullTimer?.cancel();
    _pullTimer = Timer.periodic(const Duration(seconds: 1), (_) async {
      if (data == null || !mounted || !identical(widget.data, data)) {
        _pullTimer?.cancel();
        return;
      }
      try {
        final pull = await data.api.fetchSandboxImagePullStatus(data.endpoint);
        if (!mounted || !identical(widget.data, data)) return;
        final current = _status;
        if (current != null) {
          setState(() {
            _status = SandboxStatusViewModel(
              enabled: current.enabled,
              lockedByEnv: current.lockedByEnv,
              provider: current.provider,
              ready: current.ready,
              activeSessionCount: current.activeSessionCount,
              isolationLevel: current.isolationLevel,
              dockerDaemon: current.dockerDaemon,
              network: current.network,
              image: current.image,
              guestBundle: current.guestBundle,
              pull: pull,
            );
          });
        }
        if (!pull.isRunning) {
          _pullTimer?.cancel();
          if (pull.status == 'completed' || pull.status == 'ready') {
            desktopToast(context, '浏览器运行镜像已就绪', tone: DesktopTone.success);
          }
          await _loadStatus();
        }
      } catch (_) {
        _pullTimer?.cancel();
      }
    });
  }

  Future<void> _applyPatch(
    Map<String, dynamic> patch, {
    bool allowForceConfirm = true,
  }) async {
    final data = widget.data;
    if (data == null || _saving) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final updated = await data.api.updateComputerUseSettings(
        data.endpoint,
        patch,
      );
      if (!mounted || !identical(widget.data, data)) return;
      _syncControllers(updated);
      setState(() {
        _settings = updated;
        _saving = false;
        if (!updated.enabled) {
          _status = null;
          _pullTimer?.cancel();
        }
      });
      if (updated.enabled) await _loadStatus();
      if (mounted && identical(widget.data, data)) {
        desktopToast(context, '已保存沙箱浏览器设置', tone: DesktopTone.success);
      }
    } on ComputerUseBusyException catch (busy) {
      if (!mounted || !identical(widget.data, data)) return;
      setState(() => _saving = false);
      if (!allowForceConfirm) {
        setState(() => _error = busy.message);
        return;
      }
      final force = await desktopConfirm(
        context,
        '存在活跃浏览器会话',
        '${busy.message}（共 ${busy.activeSessionCount} 个活跃会话）是否停止活跃会话并继续？',
        '停止并继续',
      );
      if (force && mounted && identical(widget.data, data)) {
        await _applyPatch({...patch, 'forceStopActive': true}, allowForceConfirm: false);
      }
    } catch (e) {
      if (mounted && identical(widget.data, data)) setState(() { _saving = false; _error = '$e'; });
    }
  }

  Future<void> _saveAdvanced() async {
    final cpus = (double.tryParse(_cpuCtrl.text.trim()) ?? 2.0).clamp(0.5, 16.0);
    final mem = (int.tryParse(_memCtrl.text.trim()) ?? 2048).clamp(512, 32768);
    final pause = (int.tryParse(_pauseCtrl.text.trim()) ?? 300).clamp(30, 7200);
    await _applyPatch({'docker': {'cpus': cpus, 'memoryMiB': mem, 'idlePauseSec': pause}});
  }

  Future<void> _startPull() async {
    final data = widget.data;
    if (data == null || _saving) return;
    setState(() => _saving = true);
    try {
      await data.api.startSandboxImagePull(data.endpoint);
      if (!mounted || !identical(widget.data, data)) return;
      setState(() => _saving = false);
      _startPullPolling();
      await _loadStatus();
    } catch (e) {
      if (mounted && identical(widget.data, data)) setState(() { _saving = false; _error = '$e'; });
    }
  }

  Future<void> _cancelPull() async {
    final data = widget.data;
    if (data == null) return;
    try {
      await data.api.cancelSandboxImagePull(data.endpoint);
      if (!mounted || !identical(widget.data, data)) return;
      _pullTimer?.cancel();
      await _loadStatus();
    } catch (e) {
      if (mounted && identical(widget.data, data)) setState(() => _error = '$e');
    }
  }

  Future<void> _clearSharedProfile() async {
    final data = widget.data;
    if (data == null || _saving) return;
    setState(() => _saving = true);
    try {
      await data.api.clearSandboxSharedProfile(data.endpoint);
      if (!mounted || !identical(widget.data, data)) return;
      setState(() => _saving = false);
      desktopToast(context, '已清理共享浏览器登录态', tone: DesktopTone.success);
    } catch (e) {
      if (mounted && identical(widget.data, data)) setState(() { _saving = false; _error = '$e'; });
    }
  }

  Future<void> _removeImage() async {
    final data = widget.data;
    if (data == null || _saving) return;
    setState(() => _saving = true);
    try {
      await data.api.removeSandboxImage(data.endpoint);
      if (!mounted || !identical(widget.data, data)) return;
      setState(() => _saving = false);
      desktopToast(context, '已删除本地沙箱镜像', tone: DesktopTone.success);
      await _loadStatus();
    } catch (e) {
      if (mounted && identical(widget.data, data)) setState(() { _saving = false; _error = '$e'; });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (widget.data == null) {
      return const DesktopEmpty('连接 Gateway 后可配置隔离浏览器沙箱与网站凭据');
    }
    if (_loading && _settings == null) {
      return const DesktopLoading(rows: 2);
    }
    final settings = _settings ?? const ComputerUseSettingsModel();
    final status = _status;
    final warning = tokens.semantic(DesktopTone.warning);
    final danger = tokens.semantic(DesktopTone.danger);
    final anim = DesktopMotion.resolve(
      context,
      const Duration(milliseconds: 220),
    );

    return DesktopSurface(
      elevation: DesktopElevation.l2,
      radius: DesktopRadius.xxl,
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Text('隔离浏览器沙箱', style: DesktopType.title),
              const SizedBox(width: 8),
              DesktopBadge(
                settings.enabled ? (status?.ready == true ? '已就绪' : '待体检') : '未启用（0 探测）',
                tone: settings.enabled ? (status?.ready == true ? DesktopTone.success : DesktopTone.warning) : DesktopTone.neutral,
              ),
              const Spacer(),
              DesktopIconAction(DesktopGlyph.refresh, '刷新状态', _loading ? null : _loadSettings),
              const SizedBox(width: 6),
              DesktopSwitch(
                value: settings.enabled,
                onChanged: settings.lockedByEnv || _saving ? null : (next) => _applyPatch({'enabled': next}),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            settings.lockedByEnv
                ? '沙箱开关已由宿主机环境变量锁定，仅支持只读查看。'
                : '关闭时不执行任何 Docker 状态探测，零额外磁盘与内存开销。',
            style: DesktopType.caption.copyWith(color: tokens.textMuted),
          ),
          if (_error != null) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(
                color: danger.soft,
                borderRadius: BorderRadius.circular(DesktopRadius.md),
              ),
              child: Text(
                _error!,
                style: DesktopType.caption.copyWith(color: danger.foreground),
              ),
            ),
          ],
          AnimatedSize(
            duration: anim,
            curve: DesktopMotion.easeOut,
            alignment: Alignment.topCenter,
            child: !settings.enabled
                ? const SizedBox.shrink()
                : Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (status != null) SandboxChecksBar(status: status),
                        if (status != null && status.pull.isRunning) ...[
                          const SizedBox(height: 10),
                          SandboxPullProgressBar(
                            pull: status.pull,
                            onCancel: _cancelPull,
                          ),
                        ],
                        const SizedBox(height: 10),
                        InkWell(
                          onTap: () =>
                              setState(() => _advancedOpen = !_advancedOpen),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(vertical: 4),
                            child: Row(
                              children: [
                                DesktopIcon(
                                  _advancedOpen
                                      ? DesktopGlyph.chevronDown
                                      : DesktopGlyph.chevronRight,
                                  size: 13,
                                  color: tokens.textMuted,
                                ),
                                const SizedBox(width: 4),
                                const Text(
                                  '资源与休眠高级参数（CPU / 内存 / 空闲休眠）',
                                  style: DesktopType.caption,
                                ),
                              ],
                            ),
                          ),
                        ),
                        if (_advancedOpen) ...[
                          const SizedBox(height: 8),
                          SandboxAdvancedResourceFields(
                            cpuCtrl: _cpuCtrl,
                            memCtrl: _memCtrl,
                            pauseCtrl: _pauseCtrl,
                            saving: _saving,
                            onSave: _saveAdvanced,
                          ),
                        ],
                        const SizedBox(height: 12),
                        Divider(height: 1, color: tokens.borderSubtle),
                        const SizedBox(height: 10),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            DesktopButton(
                              height: 30,
                              kind: DesktopButtonKind.secondary,
                              onPressed: _saving || status?.pull.isRunning == true
                                  ? null
                                  : _startPull,
                              child: const Text('拉取/更新镜像'),
                            ),
                            DesktopHoldConfirmButton(
                              label: '长按清理共享登录态',
                              height: 30,
                              enabled: !_saving,
                              onConfirmed: _clearSharedProfile,
                            ),
                            DesktopHoldConfirmButton(
                              label: '长按删除本地镜像',
                              height: 30,
                              enabled: !_saving,
                              onConfirmed: _removeImage,
                            ),
                          ],
                        ),
                        if ((status?.activeSessionCount ?? 0) > 0) ...[
                          const SizedBox(height: 8),
                          Text(
                            '当前活跃隔离会话：${status!.activeSessionCount} 个',
                            style: DesktopType.caption.copyWith(
                              color: warning.foreground,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
          ),
          const SizedBox(height: 12),
          Divider(height: 1, color: tokens.borderSubtle),
          const SizedBox(height: 10),
          InkWell(
            onTap: () async {
              final nextCount = await showSandboxBrowserSecretsDialog(
                context,
                data: widget.data!,
              );
              if (nextCount != null && mounted) {
                setState(() => _secretCount = nextCount);
              }
            },
            borderRadius: BorderRadius.circular(DesktopRadius.md),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 4),
              child: Row(
                children: [
                  DesktopIcon(
                    DesktopGlyph.shieldCheck,
                    size: 15,
                    color: tokens.brandDot,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      '管理网站登录凭据（$_secretCount 项，严格脱敏）',
                      style: DesktopType.ui,
                    ),
                  ),
                  DesktopIcon(
                    DesktopGlyph.chevronRight,
                    size: 14,
                    color: tokens.textMuted,
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
