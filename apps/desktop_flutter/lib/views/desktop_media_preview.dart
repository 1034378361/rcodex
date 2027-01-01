import 'dart:async';
import 'dart:io';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show SelectedContent;
import 'package:flutter/services.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:flutter_markdown/flutter_markdown.dart';
// ignore: depend_on_referenced_packages
import 'package:markdown/markdown.dart' as md;
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'package:url_launcher/url_launcher.dart';

import 'desktop_conversation_support.dart';
import 'desktop_view_parts.dart';

/// 进程级图片内存 LRU 缓存（上限 60 张或 32 MB，防止历史图库撑爆内存）。
final class DesktopImageCache {
  DesktopImageCache({
    this.maxEntries = 60,
    this.maxTotalBytes = 32 * 1024 * 1024,
  });

  static final DesktopImageCache shared = DesktopImageCache();

  final int maxEntries;
  final int maxTotalBytes;
  final _entries = <String, Uint8List>{};
  int _totalBytes = 0;

  int get length => _entries.length;
  int get totalBytes => _totalBytes;

  Uint8List? get(String key) {
    final hit = _entries.remove(key);
    if (hit == null) return null;
    _entries[key] = hit;
    return hit;
  }

  void put(String key, Uint8List bytes) {
    if (key.isEmpty || bytes.isEmpty || bytes.length > maxTotalBytes ~/ 2) {
      return;
    }
    final existing = _entries.remove(key);
    if (existing != null) _totalBytes -= existing.length;
    _entries[key] = bytes;
    _totalBytes += bytes.length;
    while (_entries.length > maxEntries || _totalBytes > maxTotalBytes) {
      final oldestKey = _entries.keys.first;
      final removed = _entries.remove(oldestKey);
      if (removed != null) _totalBytes -= removed.length;
    }
  }

  void clear() {
    _entries.clear();
    _totalBytes = 0;
  }
}

/// 大图预览弹窗（最大 74vh `BoxFit.contain`，支持缩放与下载原图）。
final class DesktopImagePreviewDialog extends StatelessWidget {
  const DesktopImagePreviewDialog({
    super.key,
    required this.title,
    required this.imageProvider,
    this.onDownload,
  });

  final String title;
  final ImageProvider imageProvider;
  final Future<void> Function()? onDownload;

  static Future<void> show(
    BuildContext context, {
    required String title,
    required ImageProvider imageProvider,
    Future<void> Function()? onDownload,
  }) => showDialog<void>(
    context: context,
    builder: (context) => DesktopImagePreviewDialog(
      title: title,
      imageProvider: imageProvider,
      onDownload: onDownload,
    ),
  );

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final viewport = MediaQuery.sizeOf(context);
    final maxHeight = (viewport.height * 0.74).clamp(240.0, 820.0);

    return Dialog(
      backgroundColor: tokens.surfaceL4,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(DesktopRadius.xxl),
      ),
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxWidth: math.min(1080, viewport.width * 0.90),
          maxHeight: maxHeight + 56,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SizedBox(
              height: 44,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 14),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.ui.copyWith(
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    if (onDownload != null) ...[
                      DesktopButton(
                        height: 28,
                        kind: DesktopButtonKind.secondary,
                        onPressed: () => unawaited(onDownload!()),
                        child: const Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            DesktopIcon(DesktopGlyph.download, size: 13),
                            SizedBox(width: 5),
                            Text('下载原图', style: DesktopType.caption),
                          ],
                        ),
                      ),
                      const SizedBox(width: 6),
                    ],
                    DesktopIconAction(
                      DesktopGlyph.close,
                      '关闭',
                      () => Navigator.of(context).pop(),
                    ),
                  ],
                ),
              ),
            ),
            Divider(height: 1, color: tokens.drawerHairline),
            Flexible(
              child: Container(
                constraints: BoxConstraints(maxHeight: maxHeight),
                color: tokens.surfaceWell,
                child: InteractiveViewer(
                  minScale: 0.5,
                  maxScale: 4.0,
                  child: Center(
                    child: Image(
                      image: imageProvider,
                      fit: BoxFit.contain,
                      loadingBuilder: (context, child, progress) {
                        if (progress == null) return child;
                        return const Padding(
                          padding: EdgeInsets.all(32),
                          child: DesktopSkeleton(width: 240, height: 160),
                        );
                      },
                      errorBuilder: (context, error, stackTrace) => Padding(
                        padding: const EdgeInsets.all(32),
                        child: Text(
                          onDownload == null
                              ? '图片加载失败。'
                              : '图片加载失败，请尝试下载原图查看。',
                          style: DesktopType.caption.copyWith(
                            color: tokens.textMuted,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

enum DesktopHtmlPreviewMode { preview, source }

enum DesktopHtmlPreviewViewport { desktop, mobile }

typedef DesktopHtmlWebViewBuilder =
    Widget Function(BuildContext context, String htmlContent, int reloadNonce);

const String kWebView2DownloadUrl =
    'https://go.microsoft.com/fwlink/p/?LinkId=2124703';
const String _kWebView2RegKeyWow64 =
    r'HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
const String _kWebView2RegKeyHklm =
    r'HKLM\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
const String _kWebView2RegKeyHkcu =
    r'HKCU\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';

bool? _webView2AvailableCache;
bool? _webView2TestOverride;
bool Function()? _webView2TestProbe;

/// 仅用于单测覆盖 Windows WebView2 运行时可用性探测结果。
@visibleForTesting
void setDesktopWebView2AvailableOverride(bool? available) {
  _webView2TestOverride = available;
  _webView2AvailableCache = null;
}

/// 仅用于单测注入可动态变化的探测函数，验证缓存命中与 forceRefresh 重测。
@visibleForTesting
void setDesktopWebView2ProbeOverride(bool Function()? probe) {
  _webView2TestProbe = probe;
  _webView2AvailableCache = null;
}

/// 从 `reg query <key> /v pv` 输出中解析有效 WebView2 版本号（纯函数，便于跨平台单测）。
String? parseWebView2VersionFromRegQuery(String stdout) {
  final match = RegExp(
    r'^\s*pv\s+REG_\w+\s+(\S+)',
    multiLine: true,
    caseSensitive: false,
  ).firstMatch(stdout);
  final version = match?.group(1)?.trim() ?? '';
  if (version.isEmpty || version == '0.0.0.0') return null;
  return version;
}

/// 进程级缓存探测 Windows WebView2 运行时是否可用（非 Windows 默认返回 `true`）。
/// 传 `forceRefresh: true` 会清空旧缓存并重新执行探测（供「重新检测」使用）。
bool isDesktopWebView2AvailableSync({bool forceRefresh = false}) {
  final override = _webView2TestOverride;
  if (override != null) return override;
  if (forceRefresh) _webView2AvailableCache = null;
  final cached = _webView2AvailableCache;
  if (cached != null) return cached;
  final testProbe = _webView2TestProbe;
  if (testProbe != null) {
    return _webView2AvailableCache = testProbe();
  }
  if (!Platform.isWindows) {
    return _webView2AvailableCache = true;
  }
  for (final key in const [
    _kWebView2RegKeyWow64,
    _kWebView2RegKeyHkcu,
    _kWebView2RegKeyHklm,
  ]) {
    try {
      final res = Process.runSync('reg', ['query', key, '/v', 'pv']);
      if (res.exitCode == 0 &&
          parseWebView2VersionFromRegQuery(res.stdout.toString()) != null) {
        return _webView2AvailableCache = true;
      }
    } catch (_) {}
  }
  return _webView2AvailableCache = false;
}

/// 清空进程级缓存并立即重新探测 Windows WebView2 运行时可用性。
bool refreshDesktopWebView2Availability() =>
    isDesktopWebView2AvailableSync(forceRefresh: true);

/// Windows 缺少 WebView2 运行时时的统一优雅降级引导（供 HTML 预览与插件面板共用）。
final class DesktopWebView2UnavailableFallback extends StatelessWidget {
  const DesktopWebView2UnavailableFallback({
    super.key,
    required this.title,
    this.description = '当前系统未检测到 WebView2 运行时，暂不支持内嵌页面渲染。安装后重启应用即可恢复预览。',
    this.onOpenInBrowser,
    this.onSwitchToSource,
    this.onOpenLogs,
    this.onRetry,
  });

  final String title;
  final String description;
  final VoidCallback? onOpenInBrowser;
  final VoidCallback? onSwitchToSource;
  final VoidCallback? onOpenLogs;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 440),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              DesktopIcon(
                DesktopGlyph.alertTriangle,
                size: 28,
                color: warning.foreground,
              ),
              const SizedBox(height: 10),
              Text(
                title,
                style: DesktopType.title,
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 8),
              Text(
                description,
                style: DesktopType.caption.copyWith(color: tokens.textMuted),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 16),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                alignment: WrapAlignment.center,
                children: [
                  if (onOpenInBrowser != null)
                    DesktopButton(
                      kind: DesktopButtonKind.primary,
                      onPressed: onOpenInBrowser,
                      child: const Text('在默认浏览器中打开'),
                    ),
                  if (onSwitchToSource != null)
                    DesktopButton(
                      kind: DesktopButtonKind.secondary,
                      onPressed: onSwitchToSource,
                      child: const Text('查看源码'),
                    ),
                  DesktopButton(
                    kind: onOpenInBrowser == null
                        ? DesktopButtonKind.primary
                        : DesktopButtonKind.secondary,
                    onPressed: () => unawaited(
                      launchUrl(
                        Uri.parse(kWebView2DownloadUrl),
                        mode: LaunchMode.externalApplication,
                      ),
                    ),
                    child: const Text('安装 WebView2 运行时'),
                  ),
                  if (onOpenLogs != null)
                    DesktopButton(
                      kind: DesktopButtonKind.secondary,
                      onPressed: onOpenLogs,
                      child: const Text('查看日志'),
                    ),
                  if (onRetry != null)
                    DesktopButton(
                      kind: DesktopButtonKind.secondary,
                      onPressed: onRetry,
                      child: const Text('重新检测'),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 隔离沙箱 HTML 预览画布正文（支持预览/源码、桌面/390px 窄屏与重载）。
final class DesktopHtmlSandboxBody extends StatelessWidget {
  const DesktopHtmlSandboxBody({
    super.key,
    required this.htmlContent,
    required this.fileName,
    this.loading = false,
    this.error,
    this.mode = DesktopHtmlPreviewMode.preview,
    this.viewport = DesktopHtmlPreviewViewport.desktop,
    this.reloadNonce = 0,
    this.wrapLines = false,
    this.downloading = false,
    this.onSwitchToSource,
    this.onOpenInBrowser,
    this.onDownload,
    this.webViewBuilder,
  });

  final String? htmlContent;
  final String fileName;
  final bool loading;
  final String? error;
  final DesktopHtmlPreviewMode mode;
  final DesktopHtmlPreviewViewport viewport;
  final int reloadNonce;
  final bool wrapLines;
  final bool downloading;
  final VoidCallback? onSwitchToSource;
  final VoidCallback? onOpenInBrowser;
  final VoidCallback? onDownload;
  final DesktopHtmlWebViewBuilder? webViewBuilder;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (loading) {
      return Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                const DesktopSpinner(size: 14),
                const SizedBox(width: 8),
                Text(
                  '正在加载视觉稿内容…',
                  style: DesktopType.caption.copyWith(color: tokens.textMuted),
                ),
              ],
            ),
            const SizedBox(height: 12),
            const DesktopSkeleton(width: 240, height: 32),
            const SizedBox(height: 12),
            const Expanded(
              child: DesktopSkeleton(width: double.infinity, height: 280),
            ),
          ],
        ),
      );
    }

    if ((error?.trim().isNotEmpty ?? false) || htmlContent == null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  '无法在线预览「$fileName」',
                  style: DesktopType.title,
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 8),
                Text(
                  error?.trim().isNotEmpty == true
                      ? error!
                      : onDownload == null
                      ? '该视觉稿暂不支持在线预览，可使用默认浏览器打开查看。'
                      : '该视觉稿暂不支持在线预览，请下载后在本地浏览器打开。',
                  style: DesktopType.caption.copyWith(color: tokens.textMuted),
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 16),
                Wrap(
                  spacing: 8,
                  children: [
                    if (onSwitchToSource != null && htmlContent != null)
                      DesktopButton(
                        kind: DesktopButtonKind.secondary,
                        onPressed: onSwitchToSource,
                        child: const Text('查看源码'),
                      ),
                    if (onOpenInBrowser != null)
                      DesktopButton(
                        kind: DesktopButtonKind.secondary,
                        onPressed: onOpenInBrowser,
                        child: const Text('在默认浏览器中打开'),
                      ),
                    if (onDownload != null)
                      DesktopButton(
                        kind: DesktopButtonKind.primary,
                        onPressed: downloading ? null : onDownload,
                        child: Text(downloading ? '正在下载…' : '下载到本地查看'),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      );
    }

    if (mode == DesktopHtmlPreviewMode.source) {
      return Padding(
        padding: const EdgeInsets.all(16),
        child: DesktopCodeBlock(
          code: htmlContent!,
          language: 'html',
          title: fileName,
          wrapLines: wrapLines,
          allowWrapToggle: true,
          spanBuilder: (src, base, brightness) =>
              DesktopCodeSyntaxHighlighter(base, brightness: brightness)
                  .format(src),
        ),
      );
    }

    if (webViewBuilder == null && !isDesktopWebView2AvailableSync()) {
      return DesktopWebView2UnavailableFallback(
        title: '无法内嵌预览「$fileName」',
        onOpenInBrowser: onOpenInBrowser,
        onSwitchToSource: onSwitchToSource,
      );
    }

    final sandboxView = webViewBuilder != null
        ? webViewBuilder!(context, htmlContent!, reloadNonce)
        : InAppWebView(
            key: ValueKey('html-sandbox-$reloadNonce'),
            initialData: InAppWebViewInitialData(
              data: htmlContent!,
              mimeType: 'text/html',
              encoding: 'utf-8',
              baseUrl: WebUri('about:blank'),
            ),
            initialSettings: InAppWebViewSettings(
              javaScriptEnabled: true,
              javaScriptCanOpenWindowsAutomatically: false,
              supportMultipleWindows: false,
              allowFileAccessFromFileURLs: false,
              allowUniversalAccessFromFileURLs: false,
              useShouldOverrideUrlLoading: true,
            ),
            shouldOverrideUrlLoading: (controller, navigationAction) async {
              final uri = navigationAction.request.url;
              if (uri == null || uri.toString() == 'about:blank') {
                return NavigationActionPolicy.ALLOW;
              }
              return NavigationActionPolicy.CANCEL;
            },
          );

    if (viewport == DesktopHtmlPreviewViewport.mobile) {
      return ColoredBox(
        color: tokens.surfaceWell,
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Container(
              width: 390,
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(DesktopRadius.xl),
                boxShadow: tokens.elevationShadows(DesktopElevation.l3),
              ),
              clipBehavior: Clip.antiAlias,
              child: sandboxView,
            ),
          ),
        ),
      );
    }

    return ColoredBox(color: Colors.white, child: sandboxView);
  }
}

/// 专注宽屏沙箱 HTML 预览弹窗（min(94vw, 1200) × 90vh + 44px 单行顶栏，CR-02）。
final class DesktopHtmlPreviewDialog extends StatefulWidget {
  const DesktopHtmlPreviewDialog({
    super.key,
    required this.fileName,
    this.pathLabel,
    this.htmlContent,
    this.loading = false,
    this.error,
    this.downloading = false,
    this.onOpenInBrowser,
    this.onDownload,
    this.onCommentInGroup,
    this.webViewBuilder,
  });

  final String fileName;
  final String? pathLabel;
  final String? htmlContent;
  final bool loading;
  final String? error;
  final bool downloading;
  final VoidCallback? onOpenInBrowser;
  final VoidCallback? onDownload;
  final ValueChanged<String>? onCommentInGroup;
  final DesktopHtmlWebViewBuilder? webViewBuilder;

  static Future<void> show(
    BuildContext context, {
    required String fileName,
    String? pathLabel,
    String? htmlContent,
    bool loading = false,
    String? error,
    VoidCallback? onOpenInBrowser,
    VoidCallback? onDownload,
    ValueChanged<String>? onCommentInGroup,
    DesktopHtmlWebViewBuilder? webViewBuilder,
  }) => showDialog<void>(
    context: context,
    builder: (context) => DesktopHtmlPreviewDialog(
      fileName: fileName,
      pathLabel: pathLabel,
      htmlContent: htmlContent,
      loading: loading,
      error: error,
      onOpenInBrowser: onOpenInBrowser,
      onDownload: onDownload,
      onCommentInGroup: onCommentInGroup,
      webViewBuilder: webViewBuilder,
    ),
  );

  @override
  State<DesktopHtmlPreviewDialog> createState() =>
      _DesktopHtmlPreviewDialogState();
}

final class _DesktopHtmlPreviewDialogState
    extends State<DesktopHtmlPreviewDialog> {
  DesktopHtmlPreviewMode _mode = DesktopHtmlPreviewMode.preview;
  DesktopHtmlPreviewViewport _viewport = DesktopHtmlPreviewViewport.desktop;
  int _reloadNonce = 0;
  bool _copied = false;
  Timer? _copyTimer;

  @override
  void dispose() {
    _copyTimer?.cancel();
    super.dispose();
  }

  Future<void> _copySource() async {
    final source = widget.htmlContent;
    if (source == null || source.isEmpty) return;
    await Clipboard.setData(ClipboardData(text: source));
    _copyTimer?.cancel();
    if (!mounted) return;
    setState(() => _copied = true);
    _copyTimer = Timer(const Duration(milliseconds: 2000), () {
      if (mounted) setState(() => _copied = false);
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final viewportSize = MediaQuery.sizeOf(context);
    final dialogWidth = math.min(1200.0, viewportSize.width * 0.94);
    final dialogHeight = viewportSize.height * 0.90;

    return Dialog(
      insetPadding: const EdgeInsets.all(16),
      backgroundColor: tokens.surfaceL4,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(DesktopRadius.xxl),
      ),
      child: SizedBox(
        width: dialogWidth,
        height: dialogHeight,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SizedBox(
              height: 44,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 12),
                child: Row(
                  children: [
                    DesktopMetaText('HTML'),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Row(
                        children: [
                          Flexible(
                            child: Text(
                              widget.fileName.isEmpty
                                  ? '视觉稿预览'
                                  : widget.fileName,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: DesktopType.ui.copyWith(
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                          if (widget.pathLabel != null &&
                              widget.pathLabel != widget.fileName) ...[
                            const SizedBox(width: 8),
                            Flexible(
                              child: Text(
                                widget.pathLabel!,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: DesktopType.micro.copyWith(
                                  color: tokens.textMuted,
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                    DesktopSegmentedControl<DesktopHtmlPreviewMode>(
                      value: _mode,
                      height: 26,
                      onChanged: (next) => setState(() => _mode = next),
                      options: const [
                        (
                          value: DesktopHtmlPreviewMode.preview,
                          label: '预览',
                          icon: null,
                        ),
                        (
                          value: DesktopHtmlPreviewMode.source,
                          label: '源码',
                          icon: null,
                        ),
                      ],
                    ),
                    if (_mode == DesktopHtmlPreviewMode.preview) ...[
                      const SizedBox(width: 6),
                      DesktopSegmentedControl<DesktopHtmlPreviewViewport>(
                        value: _viewport,
                        height: 26,
                        onChanged: (next) => setState(() => _viewport = next),
                        options: const [
                          (
                            value: DesktopHtmlPreviewViewport.desktop,
                            label: '桌面',
                            icon: null,
                          ),
                          (
                            value: DesktopHtmlPreviewViewport.mobile,
                            label: '390px',
                            icon: null,
                          ),
                        ],
                      ),
                    ],
                    const SizedBox(width: 6),
                    DesktopIconAction(
                      DesktopGlyph.refresh,
                      '重载预览',
                      () => setState(() => _reloadNonce += 1),
                    ),
                    if (widget.htmlContent != null) ...[
                      const SizedBox(width: 4),
                      DesktopButton(
                        tooltip: _copied ? '已复制源码' : '复制源码',
                        height: 26,
                        padding: const EdgeInsets.symmetric(horizontal: 6),
                        onPressed: () => unawaited(_copySource()),
                        child: DesktopIcon(
                          _copied ? DesktopGlyph.check : DesktopGlyph.copy,
                          size: 13,
                        ),
                      ),
                    ],
                    if (widget.onOpenInBrowser != null) ...[
                      const SizedBox(width: 4),
                      DesktopButton(
                        tooltip: '在默认浏览器中打开',
                        height: 26,
                        kind: DesktopButtonKind.secondary,
                        padding: const EdgeInsets.symmetric(horizontal: 8),
                        onPressed: widget.onOpenInBrowser,
                        child: const Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            DesktopIcon(DesktopGlyph.globe, size: 12),
                            SizedBox(width: 4),
                            Text('在默认浏览器中打开', style: DesktopType.micro),
                          ],
                        ),
                      ),
                    ],
                    if (widget.onDownload != null) ...[
                      const SizedBox(width: 4),
                      DesktopIconAction(
                        DesktopGlyph.download,
                        '下载 HTML',
                        widget.downloading ? null : widget.onDownload,
                      ),
                    ],
                    if (widget.onCommentInGroup != null) ...[
                      const SizedBox(width: 6),
                      DesktopButton(
                        height: 26,
                        kind: DesktopButtonKind.primary,
                        onPressed: () {
                          Navigator.of(context).pop();
                          widget.onCommentInGroup!(widget.fileName);
                        },
                        child: const Text('去群里点评', style: DesktopType.micro),
                      ),
                    ],
                    const SizedBox(width: 4),
                    DesktopIconAction(
                      DesktopGlyph.close,
                      '关闭',
                      () => Navigator.of(context).pop(),
                    ),
                  ],
                ),
              ),
            ),
            Divider(height: 1, color: tokens.drawerHairline),
            Expanded(
              child: DesktopHtmlSandboxBody(
                htmlContent: widget.htmlContent,
                fileName: widget.fileName,
                loading: widget.loading,
                error: widget.error,
                mode: _mode,
                viewport: _viewport,
                reloadNonce: _reloadNonce,
                downloading: widget.downloading,
                onSwitchToSource: () =>
                    setState(() => _mode = DesktopHtmlPreviewMode.source),
                onOpenInBrowser: widget.onOpenInBrowser,
                onDownload: widget.onDownload,
                webViewBuilder: widget.webViewBuilder,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// 消息图文附件条目（供 Session / TaskBot / BotGroup 三视图共用，CR-04）。
@immutable
final class DesktopAttachmentItem {
  const DesktopAttachmentItem({
    required this.id,
    required this.name,
    this.sizeBytes,
    this.isImage = false,
    this.imageProvider,
    this.imageUrl,
    this.imageHeaders,
    this.onDownload,
    this.onPreviewFile,
    this.onSecondaryTapDown,
  });

  final String id;
  final String name;
  final int? sizeBytes;
  final bool isImage;
  final ImageProvider? imageProvider;
  final String? imageUrl;
  final Map<String, String>? imageHeaders;
  final Future<void> Function()? onDownload;
  final VoidCallback? onPreviewFile;
  final GestureTapDownCallback? onSecondaryTapDown;
}

/// 消息附件条（上图下文双 Wrap 排布，对齐用户右对齐 / 助手左对齐）。
final class DesktopMessageAttachments extends StatelessWidget {
  const DesktopMessageAttachments({
    super.key,
    required this.attachments,
    this.alignEnd = false,
  });

  final List<DesktopAttachmentItem> attachments;
  final bool alignEnd;

  @override
  Widget build(BuildContext context) {
    if (attachments.isEmpty) return const SizedBox.shrink();
    final images = attachments
        .where((item) => item.isImage)
        .toList(growable: false);
    final files = attachments
        .where((item) => !item.isImage)
        .toList(growable: false);
    final wrapAlignment = alignEnd ? WrapAlignment.end : WrapAlignment.start;

    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Column(
        crossAxisAlignment: alignEnd
            ? CrossAxisAlignment.end
            : CrossAxisAlignment.start,
        children: [
          if (images.isNotEmpty)
            Wrap(
              spacing: 8,
              runSpacing: 8,
              alignment: wrapAlignment,
              children: [
                for (final item in images) _AttachmentImageTile(item: item),
              ],
            ),
          if (images.isNotEmpty && files.isNotEmpty) const SizedBox(height: 6),
          if (files.isNotEmpty)
            Wrap(
              spacing: 8,
              runSpacing: 6,
              alignment: wrapAlignment,
              children: [
                for (final item in files)
                  DesktopFileArtifactCard(
                    fileName: item.name,
                    sizeBytes: item.sizeBytes,
                    onPreview: item.onPreviewFile,
                    onDownload: item.onDownload == null
                        ? null
                        : () => unawaited(item.onDownload!()),
                    onSecondaryTapDown: item.onSecondaryTapDown,
                  ),
              ],
            ),
        ],
      ),
    );
  }
}

final class _AttachmentImageTile extends StatefulWidget {
  const _AttachmentImageTile({required this.item});

  final DesktopAttachmentItem item;

  @override
  State<_AttachmentImageTile> createState() => _AttachmentImageTileState();
}

final class _AttachmentImageTileState extends State<_AttachmentImageTile> {
  bool _failed = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final provider =
        widget.item.imageProvider ??
        (widget.item.imageUrl?.trim().isNotEmpty == true
            ? NetworkImage(
                widget.item.imageUrl!,
                headers: widget.item.imageHeaders,
              )
            : null);

    if (provider == null || _failed) {
      return DesktopFileArtifactCard(
        fileName: widget.item.name,
        sizeBytes: widget.item.sizeBytes,
        onDownload: widget.item.onDownload == null
            ? null
            : () => unawaited(widget.item.onDownload!()),
        onSecondaryTapDown: widget.item.onSecondaryTapDown,
      );
    }

    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onSecondaryTapDown: widget.item.onSecondaryTapDown,
        onTap: () => unawaited(
          DesktopImagePreviewDialog.show(
            context,
            title: widget.item.name,
            imageProvider: provider,
            onDownload: widget.item.onDownload,
          ),
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(DesktopRadius.xl),
          child: Container(
            constraints: const BoxConstraints(
              minWidth: 48,
              minHeight: 48,
              maxWidth: 260,
              maxHeight: 180,
            ),
            decoration: BoxDecoration(
              color: tokens.surfaceWell,
              borderRadius: BorderRadius.circular(DesktopRadius.xl),
            ),
            child: Image(
              image: provider,
              fit: BoxFit.cover,
              loadingBuilder: (context, child, progress) {
                if (progress == null) return child;
                return const DesktopSkeleton(width: 180, height: 120);
              },
              errorBuilder: (context, error, stackTrace) {
                WidgetsBinding.instance.addPostFrameCallback((_) {
                  if (mounted && !_failed) setState(() => _failed = true);
                });
                return const SizedBox(width: 140, height: 48);
              },
            ),
          ),
        ),
      ),
    );
  }
}

/// 统一 `.rc-prose` Markdown 渲染器（CR-02）：
/// - 接入 `DesktopCodeBlock`（带语法高亮、语言头、2s 绿勾复制、换行切换）；
/// - 替换 `'图片'` 占位文字为真实图片与 `DesktopImagePreviewDialog` 大图预览；
/// - 拦截外链与本地 `file://` / `:line:col` 路径，阻止危险协议注入；
/// - 可选在行内反引号 `` `@handle` `` 中渲染 `DesktopMentionPill`。
final class DesktopRichMarkdown extends StatelessWidget {
  const DesktopRichMarkdown({
    super.key,
    required this.content,
    this.onSelectedText,
    this.imageHeaders,
    this.onOpenFileLink,
    this.onOpenExternalLink,
    this.mentionMembers = const [],
    this.imageResolver,
  });

  final String content;
  final ValueChanged<String?>? onSelectedText;
  final Map<String, String>? imageHeaders;
  final void Function(String href, String label)? onOpenFileLink;
  final ValueChanged<String>? onOpenExternalLink;
  final List<DesktopMentionTarget> mentionMembers;
  final ImageProvider? Function(Uri uri)? imageResolver;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final theme = Theme.of(context);
    final bodyStyle = DesktopType.body.copyWith(
      fontSize: DesktopProseMetrics.bodyFontSize,
      height: DesktopProseMetrics.bodyLineHeight,
      color: tokens.textPrimary,
    );

    final styleSheet = MarkdownStyleSheet.fromTheme(theme).copyWith(
      p: bodyStyle,
      pPadding: const EdgeInsets.symmetric(vertical: 2),
      blockSpacing: DesktopProseMetrics.blockSpacing,
      h1: bodyStyle.copyWith(
        fontSize: DesktopProseMetrics.h1FontSize,
        fontWeight: FontWeight.w600,
        height: 1.35,
      ),
      h2: bodyStyle.copyWith(
        fontSize: DesktopProseMetrics.h2FontSize,
        fontWeight: FontWeight.w600,
        height: 1.35,
      ),
      h3: bodyStyle.copyWith(
        fontSize: DesktopProseMetrics.h3FontSize,
        fontWeight: FontWeight.w600,
        height: 1.35,
      ),
      h4: bodyStyle.copyWith(
        fontSize: DesktopProseMetrics.h4FontSize,
        fontWeight: FontWeight.w600,
        height: 1.35,
      ),
      h1Padding: const EdgeInsets.only(top: 12, bottom: 4),
      h2Padding: const EdgeInsets.only(top: 10, bottom: 3),
      h3Padding: const EdgeInsets.only(top: 8, bottom: 2),
      listIndent: DesktopProseMetrics.listIndent,
      code: DesktopType.code.copyWith(
        fontSize: DesktopProseMetrics.inlineCodeFontSize,
        backgroundColor: tokens.textPrimary.withValues(
          alpha: tokens.dark ? 0.12 : 0.045,
        ),
        color: tokens.textPrimary,
      ),
      blockquote: bodyStyle.copyWith(color: tokens.textMuted),
      blockquotePadding: const EdgeInsets.only(left: 12),
      blockquoteDecoration: BoxDecoration(
        border: Border(left: BorderSide(color: tokens.border, width: 2)),
      ),
      tableColumnWidth: const IntrinsicColumnWidth(),
      tableHead: bodyStyle.copyWith(
        fontSize: DesktopProseMetrics.tableFontSize,
        fontWeight: FontWeight.w600,
        color: tokens.textMuted,
      ),
      tableBody: bodyStyle.copyWith(
        fontSize: DesktopProseMetrics.tableFontSize,
      ),
      tableBorder: TableBorder(
        horizontalInside: BorderSide(color: tokens.border),
        bottom: BorderSide(color: tokens.border),
      ),
      tableCellsPadding: const EdgeInsets.symmetric(
        horizontal: 10,
        vertical: 6,
      ),
      horizontalRuleDecoration: BoxDecoration(
        border: Border(top: BorderSide(color: tokens.border, width: 1)),
      ),
    );

    return SelectionArea(
      onSelectionChanged: onSelectedText == null
          ? null
          : (selection) => onSelectedText!(selection?.plainText),
      child: _SelectableMarkdownBody(
        data: content,
        extensionSet: md.ExtensionSet.gitHubFlavored,
        styleSheet: styleSheet,
        inlineSyntaxes: [
          _DesktopLocalFileInlineSyntax(),
          if (mentionMembers.isNotEmpty)
            _DesktopPlainMentionInlineSyntax(mentionMembers: mentionMembers),
        ],
        builders: {
          'pre': _DesktopPreCodeBuilder(),
          'localfile': _DesktopLocalFileChipBuilder(
            onOpenFileLink: onOpenFileLink,
          ),
          if (mentionMembers.isNotEmpty) ...{
            'mention': _DesktopMentionElementBuilder(
              mentionMembers: mentionMembers,
              imageHeaders: imageHeaders,
            ),
            'code': _DesktopInlineMentionCodeBuilder(
              mentionMembers: mentionMembers,
              imageHeaders: imageHeaders,
            ),
          },
        },
        sizedImageBuilder: (image) => _MarkdownImageView(
          uri: image.uri,
          alt: image.alt,
          imageHeaders: imageHeaders,
          imageResolver: imageResolver,
        ),
        onTapLink: (text, href, title) {
          final safe = DesktopMarkdownPolicy.safeMarkdownUrlTransform(href);
          if (safe.isEmpty || safe.startsWith('#')) return;
          if (DesktopMarkdownPolicy.isExternalHref(safe)) {
            if (onOpenExternalLink != null) {
              onOpenExternalLink!(safe);
              return;
            }
            final parsed = Uri.tryParse(safe);
            if (parsed != null) {
              unawaited(
                launchUrl(parsed, mode: LaunchMode.externalApplication),
              );
            }
            return;
          }
          if (DesktopMarkdownPolicy.isLocalFileHref(safe)) {
            onOpenFileLink?.call(safe, text.trim().isEmpty ? safe : text);
          }
        },
      ),
    );
  }
}

final class _SelectableMarkdownBody extends MarkdownBody {
  const _SelectableMarkdownBody({
    required super.data,
    super.extensionSet,
    super.styleSheet,
    super.inlineSyntaxes,
    super.builders,
    super.sizedImageBuilder,
    super.onTapLink,
  });

  @override
  Widget build(BuildContext context, List<Widget>? children) {
    if (children == null || children.isEmpty) {
      return super.build(context, children);
    }
    if (children.length == 1) return _groupListItems(children.single);
    // 以解析后的块为边界，块内粗体、链接和自动折行仍由 Flutter 原样拼接。
    return _MarkdownSelectionGroup(
      document: true,
      child: super.build(context, _groupBlocks(children)),
    );
  }

  List<Widget> _groupBlocks(List<Widget> blocks) => [
    for (final block in blocks)
      if (block is SizedBox && block.child == null)
        block
      else
        _MarkdownSelectionGroup(child: _groupListItems(block)),
  ];

  Widget _groupListItems(Widget block) {
    // flutter_markdown 将列表渲染为 Column，每个直接子 Row 同时包含标记和正文。
    // 按整项分组，不能按行内 span、项目符号或屏幕坐标猜测换行。
    if (block is! Column || block.children.whereType<Row>().length < 2) {
      return block;
    }
    return _MarkdownSelectionGroup(
      document: true,
      child: Column(
        mainAxisSize: block.mainAxisSize,
        crossAxisAlignment: block.crossAxisAlignment,
        children: _groupBlocks(block.children),
      ),
    );
  }
}

final class _MarkdownSelectionGroup extends StatefulWidget {
  const _MarkdownSelectionGroup({required this.child, this.document = false});

  final Widget child;
  final bool document;

  @override
  State<_MarkdownSelectionGroup> createState() =>
      _MarkdownSelectionGroupState();
}

final class _MarkdownSelectionGroupState
    extends State<_MarkdownSelectionGroup> {
  late final _delegate = widget.document
      ? _MarkdownDocumentDelegate()
      : StaticSelectionContainerDelegate();

  @override
  Widget build(BuildContext context) =>
      SelectionContainer(delegate: _delegate, child: widget.child);

  @override
  void dispose() {
    _delegate.dispose();
    super.dispose();
  }
}

final class _MarkdownDocumentDelegate extends StaticSelectionContainerDelegate {
  @override
  SelectedContent? getSelectedContent() {
    final result = StringBuffer();
    for (final block in selectables) {
      final text = block.getSelectedContent()?.plainText;
      if (text == null || text.isEmpty) continue;
      if (result.isNotEmpty) result.writeln();
      result.write(text);
    }
    return result.isEmpty
        ? null
        : SelectedContent(plainText: result.toString());
  }
}

final class _DesktopPreCodeBuilder extends MarkdownElementBuilder {
  // flutter_markdown 仅在行内节点非空时清栈；占位节点会被下方整块渲染替换。
  @override
  Widget visitText(md.Text text, TextStyle? preferredStyle) =>
      const SizedBox.shrink();

  @override
  Widget? visitElementAfterWithContext(
    BuildContext context,
    md.Element element,
    TextStyle? preferredStyle,
    TextStyle? parentStyle,
  ) {
    String? language;
    for (final child in element.children ?? const <md.Node>[]) {
      if (child is md.Element && child.tag == 'code') {
        final cls = child.attributes['class'] ?? '';
        for (final token in cls.split(' ')) {
          if (token.startsWith('language-') && token.length > 9) {
            language = token.substring(9);
            break;
          }
        }
      }
    }
    final raw = element.textContent.replaceFirst(RegExp(r'\n$'), '');
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: DesktopCodeBlock(
        code: raw,
        language: language,
        allowWrapToggle: true,
        showLineNumbers: false,
        spanBuilder: (src, base, brightness) =>
            DesktopCodeSyntaxHighlighter(base, brightness: brightness)
                .format(src),
      ),
    );
  }
}

final class _DesktopLocalFileInlineSyntax extends md.InlineSyntax {
  _DesktopLocalFileInlineSyntax() : super(r'\[([^\]]+)\]\(([^)\s]+)\)');

  @override
  bool tryMatch(md.InlineParser parser, [int? startMatchPos]) {
    final pos = startMatchPos ?? parser.pos;
    if (parser.source.codeUnitAt(pos) != 0x5B) return false;
    if (pos > 0 && parser.source[pos - 1] == '!') return false;
    final match = pattern.matchAsPrefix(parser.source, pos);
    if (match == null) return false;
    final label = match.group(1) ?? '';
    final rawHref = match.group(2) ?? '';
    final safe = DesktopMarkdownPolicy.safeMarkdownUrlTransform(rawHref);
    if (safe.isEmpty || !DesktopMarkdownPolicy.isLocalFileHref(safe)) {
      return false;
    }
    parser.writeText();
    final el = md.Element('localfile', [
      md.Text(label.trim().isEmpty ? safe : label),
    ])..attributes['href'] = safe;
    parser.addNode(el);
    parser.consume(match[0]!.length);
    return true;
  }

  @override
  bool onMatch(md.InlineParser parser, Match match) => false;
}

final class _DesktopLocalFileChipBuilder extends MarkdownElementBuilder {
  _DesktopLocalFileChipBuilder({this.onOpenFileLink});

  final void Function(String href, String label)? onOpenFileLink;

  @override
  Widget? visitElementAfterWithContext(
    BuildContext context,
    md.Element element,
    TextStyle? preferredStyle,
    TextStyle? parentStyle,
  ) {
    final href = element.attributes['href'] ?? '';
    final label = element.textContent.trim().isEmpty
        ? href
        : element.textContent.trim();
    return DesktopLocalFileChip(
      label: label,
      href: href,
      onTap: onOpenFileLink == null ? null : () => onOpenFileLink!(href, label),
    );
  }
}

final class _DesktopPlainMentionInlineSyntax extends md.InlineSyntax {
  _DesktopPlainMentionInlineSyntax({required this.mentionMembers})
    : _matcher = DesktopMentionMatcher.fromTargets(mentionMembers),
      super(r'@');

  final List<DesktopMentionTarget> mentionMembers;
  final DesktopMentionMatcher _matcher;

  @override
  bool tryMatch(md.InlineParser parser, [int? startMatchPos]) {
    final pos = startMatchPos ?? parser.pos;
    if (parser.source.codeUnitAt(pos) != 0x40) return false;
    if (!DesktopMentionMatcher.canStartMentionAt(parser.source, pos)) {
      return false;
    }
    final sliceEnd = math.min(parser.source.length, pos + 96);
    final window = parser.source.substring(pos, sliceEnd);
    final matches = _matcher.findMatches(window);
    if (matches.isEmpty || matches.first.start != 0) return false;
    final match = matches.first;
    final isAll = DesktopMentionMatcher.isAllMentionToken(match.token);
    final lower = match.token.trim().toLowerCase();
    final resolved = isAll
        ? true
        : mentionMembers.any(
            (item) =>
                item.name.trim().toLowerCase() == lower ||
                item.handle.trim().toLowerCase() == lower ||
                item.botId.trim().toLowerCase() == lower,
          );
    if (!resolved) return false;
    parser.writeText();
    parser.addNode(md.Element('mention', [md.Text(match.token)]));
    parser.consume(match.end);
    return true;
  }

  @override
  bool onMatch(md.InlineParser parser, Match match) => false;
}

final class _DesktopMentionElementBuilder extends MarkdownElementBuilder {
  _DesktopMentionElementBuilder({
    required this.mentionMembers,
    this.imageHeaders,
  });

  final List<DesktopMentionTarget> mentionMembers;
  final Map<String, String>? imageHeaders;

  @override
  Widget? visitElementAfterWithContext(
    BuildContext context,
    md.Element element,
    TextStyle? preferredStyle,
    TextStyle? parentStyle,
  ) {
    final token = element.textContent.trim();
    if (token.isEmpty) return null;
    final isAll = DesktopMentionMatcher.isAllMentionToken(token);
    final lower = token.toLowerCase();
    final member = isAll
        ? null
        : mentionMembers
              .where(
                (item) =>
                    item.name.trim().toLowerCase() == lower ||
                    item.handle.trim().toLowerCase() == lower ||
                    item.botId.trim().toLowerCase() == lower,
              )
              .firstOrNull;
    if (!isAll && member == null) return null;
    return DesktopMentionPill(
      member: member,
      isAll: isAll,
      fallbackLabel: token,
      imageHeaders: imageHeaders,
    );
  }
}

final class _DesktopInlineMentionCodeBuilder extends MarkdownElementBuilder {
  _DesktopInlineMentionCodeBuilder({
    required this.mentionMembers,
    this.imageHeaders,
  });

  final List<DesktopMentionTarget> mentionMembers;
  final Map<String, String>? imageHeaders;

  @override
  Widget? visitElementAfterWithContext(
    BuildContext context,
    md.Element element,
    TextStyle? preferredStyle,
    TextStyle? parentStyle,
  ) {
    final token = DesktopMentionMatcher.extractInlineCodeMentionToken(
      element.textContent,
    );
    if (token == null) return null;
    final isAll = DesktopMentionMatcher.isAllMentionToken(token);
    final lower = token.toLowerCase();
    final member = isAll
        ? null
        : mentionMembers
              .where(
                (item) =>
                    item.name.trim().toLowerCase() == lower ||
                    item.handle.trim().toLowerCase() == lower ||
                    item.botId.trim().toLowerCase() == lower,
              )
              .firstOrNull;
    if (!isAll && member == null) return null;
    return DesktopMentionPill(
      member: member,
      isAll: isAll,
      fallbackLabel: token,
      imageHeaders: imageHeaders,
    );
  }
}

final class _MarkdownImageView extends StatefulWidget {
  const _MarkdownImageView({
    required this.uri,
    this.alt,
    this.imageHeaders,
    this.imageResolver,
  });

  final Uri uri;
  final String? alt;
  final Map<String, String>? imageHeaders;
  final ImageProvider? Function(Uri uri)? imageResolver;

  @override
  State<_MarkdownImageView> createState() => _MarkdownImageViewState();
}

final class _MarkdownImageViewState extends State<_MarkdownImageView> {
  bool _failed = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final safe = DesktopMarkdownPolicy.safeMarkdownUrlTransform(
      widget.uri.toString(),
    );
    final provider = widget.imageResolver?.call(widget.uri) ??
        (safe.isNotEmpty && DesktopMarkdownPolicy.isExternalHref(safe)
            ? NetworkImage(safe, headers: widget.imageHeaders)
            : null);

    final label = widget.alt?.trim().isNotEmpty == true
        ? widget.alt!.trim()
        : widget.uri.pathSegments.lastOrNull ?? '图片';

    if (provider == null || _failed) {
      return Container(
        margin: const EdgeInsets.symmetric(vertical: 4),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
          color: tokens.surfaceWell,
          borderRadius: BorderRadius.circular(DesktopRadius.md),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            DesktopIcon(DesktopGlyph.fileDiff, size: 13, color: tokens.textMuted),
            const SizedBox(width: 6),
            Flexible(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.caption.copyWith(color: tokens.textMuted),
              ),
            ),
          ],
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        child: GestureDetector(
          onTap: () => unawaited(
            DesktopImagePreviewDialog.show(
              context,
              title: label,
              imageProvider: provider,
            ),
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(DesktopRadius.xl),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 460, maxHeight: 320),
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: tokens.surfaceWell,
                  borderRadius: BorderRadius.circular(DesktopRadius.xl),
                ),
                child: Image(
                  image: provider,
                  fit: BoxFit.contain,
                  loadingBuilder: (context, child, progress) {
                    if (progress == null) return child;
                    return const DesktopSkeleton(width: 240, height: 140);
                  },
                  errorBuilder: (context, error, stackTrace) {
                    WidgetsBinding.instance.addPostFrameCallback((_) {
                      if (mounted && !_failed) setState(() => _failed = true);
                    });
                    return const SizedBox(width: 140, height: 48);
                  },
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
