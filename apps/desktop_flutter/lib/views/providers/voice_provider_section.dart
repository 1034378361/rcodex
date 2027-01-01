/// 模型服务「语音模型提供商」独立分组（对齐 Wave 3 UI 3.2）。
/// - 严格脱敏（仅显 `已配置密钥` 徽章，绝不回显明文）；
/// - 零 Antigravity `/quota` 热路径探测。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/agent_provider_config.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import 'voice_provider_config_drawer.dart';

final class VoiceProviderSection extends StatefulWidget {
  const VoiceProviderSection({
    super.key,
    required this.data,
    required this.providers,
    required this.onRefresh,
  });

  final DesktopData data;
  final List<AgentProviderConfigModel> providers;
  final VoidCallback onRefresh;

  @override
  State<VoiceProviderSection> createState() => _VoiceProviderSectionState();
}

final class _VoiceProviderSectionState extends State<VoiceProviderSection> {
  AgentProviderConfigModel? _editing;

  @override
  void didUpdateWidget(covariant VoiceProviderSection oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      _editing = null;
    }
  }

  /// 过滤语音相关 OpenAI 兼容或含 ASR/TTS/Whisper/Voice 模型的提供商。
  List<AgentProviderConfigModel> _voiceCandidates() {
    bool isVoiceModel(String m) {
      final low = m.toLowerCase();
      return low.contains('tts') ||
          low.contains('asr') ||
          low.contains('whisper') ||
          low.contains('voice') ||
          low.contains('sensevoice');
    }

    return widget.providers
        .where(
          (p) =>
              p.type == AgentProviderType.openAiCompatible &&
              (p.displayName.toLowerCase().contains('voice') ||
                  p.displayName.contains('语音') ||
                  p.models.any(isVoiceModel)),
        )
        .toList(growable: false);
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final items = _voiceCandidates();

    return Stack(
      children: [
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                const Text('语音模型提供商', style: DesktopType.title),
                const SizedBox(width: 8),
                DesktopBadge('${items.length}'),
              ],
            ),
            const SizedBox(height: 8),
            if (items.isEmpty)
              DesktopSurface(
                elevation: DesktopElevation.well,
                radius: DesktopRadius.lg,
                padding: const EdgeInsets.all(14),
                child: Text(
                  '暂无已识别的语音模型提供商。添加 OpenAI 兼容源并包含 whisper / tts / sensevoice 模型后将自动归入此处。',
                  style: DesktopType.caption.copyWith(color: tokens.textMuted),
                ),
              )
            else
              for (final p in items) ...[
                DesktopSurface(
                  elevation: DesktopElevation.l2,
                  radius: DesktopRadius.xl,
                  padding: const EdgeInsets.all(14),
                  child: Row(
                    children: [
                      DesktopIcon(
                        DesktopGlyph.volume2,
                        size: 16,
                        color: tokens.brandDot,
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              p.displayName,
                              style: DesktopType.ui.copyWith(
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                            Text(
                              p.baseUrl ?? '默认端点',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: DesktopType.code.copyWith(
                                fontSize: 11.5,
                                color: tokens.textMuted,
                              ),
                            ),
                          ],
                        ),
                      ),
                      DesktopBadge(
                        p.hasApiKey ? '密钥已配置' : '未填密钥',
                        tone: p.hasApiKey
                            ? DesktopTone.success
                            : DesktopTone.neutral,
                      ),
                      const SizedBox(width: 8),
                      DesktopButton(
                        height: 28,
                        kind: DesktopButtonKind.secondary,
                        onPressed: () => setState(() => _editing = p),
                        child: const Text('配置'),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 8),
              ],
          ],
        ),
        if (_editing != null)
          VoiceProviderConfigDrawer(
            data: widget.data,
            provider: _editing!,
            onClose: () => setState(() => _editing = null),
            onSaved: widget.onRefresh,
          ),
      ],
    );
  }
}
