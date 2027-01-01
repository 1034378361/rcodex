/// 本地语音引擎状态与配置面板（对齐 Wave 3 UI 2.3 / UX 2.3）。
/// - Gateway 未开放或未检测到组件时诚实降级为只读引导卡，严禁伪造安装进度。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';

final class LocalVoicePanel extends StatefulWidget {
  const LocalVoicePanel({super.key, required this.data});

  final DesktopData? data;

  @override
  State<LocalVoicePanel> createState() => _LocalVoicePanelState();
}

final class _LocalVoicePanelState extends State<LocalVoicePanel> {
  LocalVoiceComponentSnapshotModel? _snapshot;
  LocalVoiceInstallPresetsModel? _presets;
  bool _loading = false;
  bool _testing = false;
  bool _saving = false;
  bool _unavailable = false;
  String? _testMessage;
  bool _testOk = false;
  final _urlCtrl = TextEditingController();
  final _keyCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    unawaited(_load(probe: false));
  }

  @override
  void didUpdateWidget(covariant LocalVoicePanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      _snapshot = null;
      _presets = null;
      _unavailable = false;
      _testMessage = null;
      _testing = false;
      _saving = false;
      _urlCtrl.clear();
      _keyCtrl.clear();
      unawaited(_load(probe: false));
    }
  }

  @override
  void dispose() {
    _keyCtrl.clear();
    _keyCtrl.dispose();
    _urlCtrl.dispose();
    super.dispose();
  }

  Future<void> _load({required bool probe}) async {
    final data = widget.data;
    if (data == null) return;
    setState(() {
      _loading = true;
      _unavailable = false;
    });
    try {
      final results = await Future.wait([
        data.api.fetchLocalVoiceComponent(data.endpoint, probe: probe),
        data.api.fetchLocalVoiceInstallPresets(data.endpoint),
      ]);
      if (!mounted || !identical(widget.data, data)) return;
      final snap = results[0] as LocalVoiceComponentSnapshotModel?;
      final presets = results[1] as LocalVoiceInstallPresetsModel?;
      if (snap != null) _urlCtrl.text = snap.baseUrl;
      setState(() {
        _snapshot = snap;
        _presets = presets;
        _unavailable = snap == null;
        _loading = false;
      });
    } catch (_) {
      if (!mounted || !identical(widget.data, data)) return;
      setState(() {
        _loading = false;
        _unavailable = true;
      });
    }
  }

  Future<void> _test() async {
    final data = widget.data;
    if (data == null || _testing) return;
    setState(() {
      _testing = true;
      _testMessage = null;
    });
    try {
      final res = await data.api.testLocalVoiceComponent(data.endpoint, {
        'baseUrl': _urlCtrl.text.trim(),
        if (_keyCtrl.text.trim().isNotEmpty) 'apiKey': _keyCtrl.text.trim(),
      });
      if (!mounted || !identical(widget.data, data)) return;
      setState(() {
        _testing = false;
        _testOk = res.ok;
        _testMessage = res.ok
            ? '连通正常${res.latencyMs != null ? ' · ${res.latencyMs}ms' : ''}（ASR ${res.asrReady ? '就绪' : '未就绪'} / TTS ${res.ttsReady ? '就绪' : '未就绪'}）'
            : '服务不可用（${res.error ?? '未检测到可用引擎'}）';
      });
    } catch (e) {
      if (!mounted || !identical(widget.data, data)) return;
      setState(() {
        _testing = false;
        _testOk = false;
        _testMessage = '$e';
      });
    }
  }

  Future<void> _save({required bool enabled}) async {
    final data = widget.data;
    if (data == null || _saving) return;
    setState(() => _saving = true);
    try {
      final updated = await data.api.updateLocalVoiceComponent(data.endpoint, {
        'enabled': enabled,
        'baseUrl': _urlCtrl.text.trim(),
        if (_keyCtrl.text.trim().isNotEmpty) 'apiKey': _keyCtrl.text.trim(),
      });
      if (!mounted || !identical(widget.data, data)) return;
      _keyCtrl.clear();
      setState(() {
        _snapshot = updated;
        _saving = false;
      });
      desktopToast(context, '已保存本地语音设置', tone: DesktopTone.success);
    } catch (e) {
      if (!mounted || !identical(widget.data, data)) return;
      setState(() => _saving = false);
      desktopToast(context, '$e');
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (widget.data == null) {
      return const SizedBox.shrink();
    }
    if (_loading && _snapshot == null && !_unavailable) {
      return const DesktopLoading(rows: 1);
    }
    if (_unavailable) {
      return LocalVoiceDegradedCard(presets: _presets);
    }
    final snap = _snapshot!;
    final success = tokens.semantic(DesktopTone.success);
    final danger = tokens.semantic(DesktopTone.danger);

    return DesktopSurface(
      elevation: DesktopElevation.l2,
      radius: DesktopRadius.xl,
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Text('本地语音引擎', style: DesktopType.ui),
              const SizedBox(width: 8),
              DesktopBadge(
                snap.enabled
                    ? (snap.ok ? '已连接' : '待检测')
                    : '未启用',
                tone: snap.enabled
                    ? (snap.ok ? DesktopTone.success : DesktopTone.warning)
                    : DesktopTone.neutral,
              ),
              const Spacer(),
              DesktopSwitch(
                value: snap.enabled,
                onChanged: _saving ? null : (v) => _save(enabled: v),
              ),
            ],
          ),
          const SizedBox(height: 8),
          TextField(
            controller: _urlCtrl,
            style: DesktopType.code.copyWith(fontSize: 12),
            decoration: const InputDecoration(
              labelText: '本机服务地址',
              hintText: 'http://127.0.0.1:8789',
            ),
          ),
          const SizedBox(height: 8),
          TextField(
            controller: _keyCtrl,
            obscureText: true,
            decoration: InputDecoration(
              labelText: snap.hasApiKey
                  ? '访问密钥（已保存 ${snap.apiKeyMasked}，留空保留）'
                  : '访问密钥（可选）',
            ),
          ),
          if (_testMessage != null) ...[
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              decoration: BoxDecoration(
                color: _testOk ? success.soft : danger.soft,
                borderRadius: BorderRadius.circular(DesktopRadius.md),
              ),
              child: Text(
                _testMessage!,
                style: DesktopType.caption.copyWith(
                  fontFeatures: DesktopType.figures,
                  color: _testOk ? success.foreground : danger.foreground,
                ),
              ),
            ),
          ],
          const SizedBox(height: 10),
          Row(
            children: [
              DesktopButton(
                height: 28,
                kind: DesktopButtonKind.secondary,
                onPressed: _testing ? null : _test,
                child: Text(_testing ? '检测中…' : '检测连通性'),
              ),
              const SizedBox(width: 8),
              DesktopButton(
                height: 28,
                kind: DesktopButtonKind.primary,
                onPressed: _saving ? null : () => _save(enabled: snap.enabled),
                child: const Text('保存地址'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// 只读降级引导卡（无假安装进度，供单测直接挂载核验）。
final class LocalVoiceDegradedCard extends StatelessWidget {
  const LocalVoiceDegradedCard({super.key, this.presets});

  final LocalVoiceInstallPresetsModel? presets;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final p = presets;
    return DesktopSurface(
      elevation: DesktopElevation.well,
      radius: DesktopRadius.lg,
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Text('本地语音引擎', style: DesktopType.ui),
              const SizedBox(width: 8),
              const DesktopBadge('只读降级'),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            '当前网关未启用本地语音组件或环境暂未安装。可先在「模型服务」配置云语音提供商，或在宿主机按预设目录手动部署后再刷新检测。',
            style: DesktopType.caption.copyWith(color: tokens.textMuted),
          ),
          if (p != null) ...[
            const SizedBox(height: 6),
            Text(
              '默认端点 http://${p.host}:${p.port} · 目录 ${p.installDir} · 预计磁盘 ${p.estimatedDiskMb} MB / 内存 ${p.estimatedRamMb} MB',
              style: DesktopType.micro.copyWith(
                fontFeatures: DesktopType.figures,
                color: tokens.textSecondary,
              ),
            ),
          ],
        ],
      ),
    );
  }
}
