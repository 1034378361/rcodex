/// 三域共用输入框 URL 自动识别条（对齐 Wave 2 UI 规范 1.4 与 Console `composer-url-strip.tsx`）。
/// - 最多 5 枚安全 HTTP(S) 胶囊，点击经 `parseSafeExternalWebUrl` 二次校验后交系统默认浏览器打开；
/// - 支持单条关闭忽略（按草稿版本在父层重置）。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'package:url_launcher/url_launcher.dart';

import 'composer_url_parser.dart';

/// 通用安全链接识别条：无有效 URL 时零占位（`SizedBox.shrink`）。
final class ComposerUrlStrip extends StatelessWidget {
  const ComposerUrlStrip({
    super.key,
    required this.urls,
    this.dismissedUrls = const {},
    this.onDismiss,
    this.onOpenUrl,
    this.padding = const EdgeInsets.fromLTRB(14, 0, 14, 6),
  });

  final List<String> urls;
  final Set<String> dismissedUrls;
  final ValueChanged<String>? onDismiss;
  final Future<void> Function(Uri uri)? onOpenUrl;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    final visible = urls
        .where((url) => !dismissedUrls.contains(url))
        .where((url) => parseSafeExternalWebUrl(url) != null)
        .take(kMaxComposerUrls)
        .toList(growable: false);
    if (visible.isEmpty) return const SizedBox.shrink();

    return Padding(
      padding: padding,
      child: Wrap(
        spacing: 6,
        runSpacing: 6,
        children: [
          for (final url in visible)
            _ComposerUrlChip(
              url: url,
              onDismiss: onDismiss == null ? null : () => onDismiss!(url),
              onOpen: () {
                final safeUri = parseSafeExternalWebUrl(url);
                if (safeUri == null) return;
                if (onOpenUrl != null) {
                  unawaited(onOpenUrl!(safeUri));
                } else {
                  unawaited(
                    launchUrl(safeUri, mode: LaunchMode.externalApplication),
                  );
                }
              },
            ),
        ],
      ),
    );
  }
}

final class _ComposerUrlChip extends StatefulWidget {
  const _ComposerUrlChip({
    required this.url,
    required this.onOpen,
    this.onDismiss,
  });

  final String url;
  final VoidCallback onOpen;
  final VoidCallback? onDismiss;

  @override
  State<_ComposerUrlChip> createState() => _ComposerUrlChipState();
}

final class _ComposerUrlChipState extends State<_ComposerUrlChip> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final label = formatComposerUrlLabel(widget.url);
    final bg = _hovered
        ? tokens.hover
        : tokens.surfaceWell.withValues(alpha: 0.50);
    final borderColor = _hovered
        ? tokens.primary.withValues(alpha: 0.45)
        : tokens.borderSubtle;

    return Tooltip(
      message: widget.url,
      waitDuration: const Duration(milliseconds: 280),
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: Container(
          height: 22,
          constraints: const BoxConstraints(maxWidth: 256),
          padding: const EdgeInsets.symmetric(horizontal: 8),
          decoration: BoxDecoration(
            color: bg,
            borderRadius: BorderRadius.circular(DesktopRadius.pill),
            border: Border.all(color: borderColor),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: widget.onOpen,
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    DesktopIcon(
                      DesktopGlyph.globe,
                      size: 12,
                      color: tokens.primary.withValues(alpha: 0.80),
                    ),
                    const SizedBox(width: 5),
                    ConstrainedBox(
                      constraints: BoxConstraints(
                        maxWidth: widget.onDismiss == null ? 204 : 186,
                      ),
                      child: Text(
                        label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.code.copyWith(
                          fontSize: 11,
                          height: 1.1,
                          color: tokens.textPrimary.withValues(alpha: 0.85),
                        ),
                      ),
                    ),
                    const SizedBox(width: 4),
                    Opacity(
                      opacity: 0.60,
                      child: DesktopIcon(
                        DesktopGlyph.open,
                        size: 10,
                        color: tokens.textMuted,
                      ),
                    ),
                  ],
                ),
              ),
              if (widget.onDismiss != null) ...[
                const SizedBox(width: 4),
                Tooltip(
                  message: '忽略此链接',
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: widget.onDismiss,
                    child: SizedBox(
                      width: 14,
                      height: 14,
                      child: Center(
                        child: DesktopIcon(
                          DesktopGlyph.close,
                          size: 9,
                          color: tokens.textMuted,
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
