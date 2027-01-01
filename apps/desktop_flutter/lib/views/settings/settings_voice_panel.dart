/// 语音与通知设置面板（对齐 Wave 3 UI 2.3 / UX 2.3）。
/// - 卡片 1：消息提示音（持久化至 `DesktopWindow.soundEnabled` + 3 场景 300ms 节流试听）；
/// - 卡片 2：云语音配置（`GET/PUT /office/voice/config`）+ 内嵌 `LocalVoicePanel`；
/// - 卡片 3：桌面通知偏好开关（持久化至 `DesktopWindow.writeExtraPreference`）。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../../platform/desktop_window.dart';
import '../desktop_view_parts.dart';
import 'local_voice_panel.dart';

final class SettingsVoicePanel extends StatefulWidget {
  const SettingsVoicePanel({
    super.key,
    required this.data,
    this.window,
    this.onOpenProviders,
  });

  final DesktopData? data;
  final DesktopWindow? window;
  final VoidCallback? onOpenProviders;

  @override
  State<SettingsVoicePanel> createState() => _SettingsVoicePanelState();
}

final class _SettingsVoicePanelState extends State<SettingsVoicePanel> {
  OfficeVoiceConfigSnapshot? _voiceConfig;
  bool _loading = false;
  bool _saving = false;
  bool _autoPolish = true;
  bool _directSendVoice = false;
  bool _defaultMuteVoice = true;
  double _speed = 1.0;
  DateTime _lastAuditionAt = DateTime.fromMillisecondsSinceEpoch(0);

  @override
  void initState() {
    super.initState();
    unawaited(_loadVoiceConfig());
  }

  @override
  void didUpdateWidget(covariant SettingsVoicePanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      _voiceConfig = null;
      _saving = false;
      unawaited(_loadVoiceConfig());
    }
  }

  Future<void> _loadVoiceConfig() async {
    final data = widget.data;
    if (data == null) return;
    setState(() => _loading = true);
    try {
      final cfg = await data.api.fetchOfficeVoiceConfig(data.endpoint);
      if (!mounted || !identical(widget.data, data)) return;
      setState(() {
        _voiceConfig = cfg;
        _autoPolish = cfg.autoPolish;
        _directSendVoice = cfg.directSendVoice;
        _defaultMuteVoice = cfg.defaultMuteVoice;
        _speed = cfg.speed;
        _loading = false;
      });
    } catch (_) {
      if (mounted && identical(widget.data, data)) {
        setState(() => _loading = false);
      }
    }
  }

  Future<void> _saveVoiceConfig() async {
    final data = widget.data;
    if (data == null || _saving) return;
    setState(() => _saving = true);
    try {
      final updated = await data.api.updateOfficeVoiceConfig(data.endpoint, {
        'autoPolish': _autoPolish,
        'directSendVoice': _directSendVoice,
        'defaultMuteVoice': _defaultMuteVoice,
        'speed': _speed,
      });
      if (!mounted || !identical(widget.data, data)) return;
      setState(() {
        _voiceConfig = updated;
        _saving = false;
      });
      desktopToast(context, '已保存云语音偏好', tone: DesktopTone.success);
    } catch (e) {
      if (!mounted || !identical(widget.data, data)) return;
      setState(() => _saving = false);
      desktopToast(context, '$e');
    }
  }

  void _auditionSound(String label) {
    final now = DateTime.now();
    if (now.difference(_lastAuditionAt).inMilliseconds < 300) return;
    _lastAuditionAt = now;
    SystemSound.play(SystemSoundType.click);
    final soundOn = widget.window?.soundEnabled ?? true;
    desktopToast(
      context,
      soundOn ? '试听：$label' : '试听：$label · 开启上方开关后生效',
    );
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final win = widget.window;
    final soundEnabled = win?.soundEnabled ?? true;
    final bannerEnabled =
        (win?.readExtraPreference('desktopNotifyBanner') as bool?) ?? true;
    final askNotifyEnabled =
        (win?.readExtraPreference('desktopNotifyNeedsInput') as bool?) ?? true;
    final cfg = _voiceConfig;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // 卡片 1：消息提示音
        DesktopSurface(
          elevation: DesktopElevation.l2,
          radius: DesktopRadius.xxl,
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  const Text('消息提示音', style: DesktopType.title),
                  const Spacer(),
                  DesktopSwitch(
                    value: soundEnabled,
                    onChanged: win == null
                        ? null
                        : (v) => setState(() => win.setSoundEnabled(v)),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              for (final scene in const ['任务开始', '任务完成', '需要确认']) ...[
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(
                    children: [
                      Expanded(child: Text(scene, style: DesktopType.ui)),
                      DesktopButton(
                        height: 28,
                        kind: DesktopButtonKind.secondary,
                        onPressed: () => _auditionSound(scene),
                        child: const Text('试听'),
                      ),
                    ],
                  ),
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 14),
        // 卡片 2：云语音与本地语音
        DesktopSurface(
          elevation: DesktopElevation.l2,
          radius: DesktopRadius.xxl,
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  const Text('云语音与本地语音', style: DesktopType.title),
                  const SizedBox(width: 8),
                  if (cfg != null)
                    DesktopBadge(
                      cfg.configured ? '已配置' : '未配置',
                      tone: cfg.configured
                          ? DesktopTone.success
                          : DesktopTone.neutral,
                    ),
                ],
              ),
              const SizedBox(height: 10),
              if (widget.data == null)
                const DesktopEmpty('连接 Gateway 后可同步云语音与本地语音状态')
              else if (_loading && cfg == null)
                const DesktopLoading(rows: 2)
              else if (cfg != null && !cfg.configured) ...[
                DesktopSurface(
                  elevation: DesktopElevation.well,
                  radius: DesktopRadius.lg,
                  padding: const EdgeInsets.all(12),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          '尚未绑定云语音服务，请前往模型服务添加语音提供商。',
                          style: DesktopType.caption.copyWith(
                            color: tokens.textMuted,
                          ),
                        ),
                      ),
                      if (widget.onOpenProviders != null)
                        DesktopButton(
                          height: 28,
                          kind: DesktopButtonKind.secondary,
                          onPressed: widget.onOpenProviders,
                          child: const Text('去模型服务配置 →'),
                        ),
                    ],
                  ),
                ),
              ] else ...[
                Row(
                  children: [
                    Text(
                      '播报语速 ${_speed.toStringAsFixed(2)}x',
                      style: DesktopType.caption.copyWith(
                        fontFeatures: DesktopType.figures,
                      ),
                    ),
                    Expanded(
                      child: Slider(
                        value: _speed.clamp(0.75, 2.0),
                        min: 0.75,
                        max: 2.0,
                        divisions: 10,
                        onChanged: (v) => setState(() => _speed = v),
                      ),
                    ),
                  ],
                ),
                Row(
                  children: [
                    const Expanded(
                      child: Text('转写后自动润色', style: DesktopType.caption),
                    ),
                    DesktopSwitch(
                      value: _autoPolish,
                      onChanged: (v) => setState(() => _autoPolish = v),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Row(
                  children: [
                    const Expanded(
                      child: Text('语音识别完成直发', style: DesktopType.caption),
                    ),
                    DesktopSwitch(
                      value: _directSendVoice,
                      onChanged: (v) => setState(() => _directSendVoice = v),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Row(
                  children: [
                    const Expanded(
                      child: Text('默认静音播报', style: DesktopType.caption),
                    ),
                    DesktopSwitch(
                      value: _defaultMuteVoice,
                      onChanged: (v) => setState(() => _defaultMuteVoice = v),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Align(
                  alignment: Alignment.centerRight,
                  child: DesktopButton(
                    height: 30,
                    kind: DesktopButtonKind.primary,
                    onPressed: _saving ? null : _saveVoiceConfig,
                    child: Text(_saving ? '保存中…' : '保存语音偏好'),
                  ),
                ),
              ],
              const SizedBox(height: 12),
              LocalVoicePanel(data: widget.data),
            ],
          ),
        ),
        const SizedBox(height: 14),
        // 卡片 3：桌面通知偏好
        DesktopSurface(
          elevation: DesktopElevation.l2,
          radius: DesktopRadius.xxl,
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text('桌面通知偏好', style: DesktopType.title),
              const SizedBox(height: 10),
              Row(
                children: [
                  const Expanded(
                    child: Text('后台任务完成桌面提醒', style: DesktopType.caption),
                  ),
                  DesktopSwitch(
                    value: bannerEnabled,
                    onChanged: win == null
                        ? null
                        : (v) => setState(
                            () => win.writeExtraPreference(
                              'desktopNotifyBanner',
                              v,
                            ),
                          ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Row(
                children: [
                  const Expanded(
                    child: Text('需要我确认时优先提醒', style: DesktopType.caption),
                  ),
                  DesktopSwitch(
                    value: askNotifyEnabled,
                    onChanged: win == null
                        ? null
                        : (v) => setState(
                            () => win.writeExtraPreference(
                              'desktopNotifyNeedsInput',
                              v,
                            ),
                          ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }
}
