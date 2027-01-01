/// 「本地文件」右栏只读预览画布（52px 齐平顶栏、512KB 文本 / 2MB HTML / 16MB 图片阈值、
/// 100% 复用 P0 统一文件打开器 `desktop_file_preview.dart` 与 `rcodex-open-cache` 缓存）。
library;

import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as p;
import 'package:rcodex_protocol/models/directory_entry.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_file_preview.dart';
import '../desktop_media_preview.dart';
import '../desktop_view_parts.dart';
import 'local_files_controller.dart';
import 'quote_to_chat_popover.dart';
import 'quote_to_chat_store.dart';

part 'local_file_preview_body.dart';

const int kMaxLocalTextPreviewBytes = 512 * 1024;
const int kMaxLocalHtmlPreviewBytes = 2 * 1024 * 1024;
const int kMaxLocalImagePreviewBytes = 16 * 1024 * 1024;

final class LocalFilePreviewPane extends StatefulWidget {
  const LocalFilePreviewPane({
    super.key,
    required this.data,
    required this.rootPath,
    required this.entry,
    required this.recentTargets,
    required this.onQuoteToTarget,
    required this.onCreateSessionAndQuote,
    this.leadingToggle,
  });

  final DesktopData data;
  final String? rootPath;
  final DirectoryEntryModel? entry;
  final List<RecentChatTarget> recentTargets;
  final void Function(String fullPath, RecentChatTarget target) onQuoteToTarget;
  final ValueChanged<String> onCreateSessionAndQuote;
  final Widget? leadingToggle;

  @override
  State<LocalFilePreviewPane> createState() => _LocalFilePreviewPaneState();
}

final class _LocalFilePreviewPaneState extends State<LocalFilePreviewPane> {
  bool _loading = false;
  bool _sourceMode = false;
  bool _openingExternal = false;
  String? _text;
  Uint8List? _imageBytes;
  String? _error;
  bool _oversizedOrBinary = false;
  int _loadEpoch = 0;
  void _updateView(VoidCallback change) => setState(change);
  @override
  void initState() {
    super.initState();
    unawaited(_loadPreview());
  }

  @override
  void didUpdateWidget(covariant LocalFilePreviewPane oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.rootPath != widget.rootPath ||
        oldWidget.entry?.path != widget.entry?.path) {
      _sourceMode = false;
      unawaited(_loadPreview());
    }
  }

  String? get _fullPath {
    final root = widget.rootPath;
    final entry = widget.entry;
    if (root == null || entry == null) return null;
    return joinLocalFilesystemPath(root, entry.path);
  }

  bool get _isHtml {
    final ext = p.extension(widget.entry?.name ?? '').toLowerCase();
    return ext == '.html' || ext == '.htm';
  }

  bool get _isMarkdown {
    final ext = p.extension(widget.entry?.name ?? '').toLowerCase();
    return ext == '.md' || ext == '.markdown';
  }

  bool get _isImage => const {
    '.png',
    '.jpg',
    '.jpeg',
    '.gif',
    '.webp',
    '.bmp',
  }.contains(p.extension(widget.entry?.name ?? '').toLowerCase());

  Future<void> _loadPreview() async {
    final epoch = ++_loadEpoch;
    final root = widget.rootPath;
    final entry = widget.entry;
    if (root == null || entry == null || entry.isDirectory) {
      setState(() {
        _loading = false;
        _text = null;
        _imageBytes = null;
        _error = null;
        _oversizedOrBinary = false;
      });
      return;
    }

    final size = entry.size ?? 0;
    final limit = _isImage
        ? kMaxLocalImagePreviewBytes
        : (_isHtml ? kMaxLocalHtmlPreviewBytes : kMaxLocalTextPreviewBytes);
    if (isSensitiveLocalFileName(entry.name)) {
      setState(() {
        _loading = false;
        _text = null;
        _imageBytes = null;
        _oversizedOrBinary = false;
        _error = '受安全策略保护，该敏感文件不展示明文预览。';
      });
      return;
    }
    if (size > limit) {
      setState(() {
        _loading = false;
        _text = null;
        _imageBytes = null;
        _oversizedOrBinary = true;
        _error = null;
      });
      return;
    }

    setState(() {
      _loading = true;
      _text = null;
      _imageBytes = null;
      _error = null;
      _oversizedOrBinary = false;
    });

    try {
      final api = desktopSharedApi(widget.data);
      final downloaded = await api.downloadWorkspaceFile(
        widget.data.endpoint,
        workspacePath: root,
        path: entry.path,
        fileName: entry.name,
      );
      try {
        if (!mounted || epoch != _loadEpoch) return;
        final fileLen = await downloaded.file.length();
        if (fileLen > limit) {
          setState(() {
            _loading = false;
            _oversizedOrBinary = true;
          });
          return;
        }
        if (_isImage) {
          final bytes = await downloaded.file.readAsBytes();
          if (!mounted || epoch != _loadEpoch) return;
          setState(() {
            _loading = false;
            _imageBytes = bytes;
          });
        } else {
          final content = await downloaded.file.readAsString();
          if (!mounted || epoch != _loadEpoch) return;
          setState(() {
            _loading = false;
            _text = content;
          });
        }
      } finally {
        await downloaded.dispose();
      }
    } catch (err) {
      if (!mounted || epoch != _loadEpoch) return;
      setState(() {
        _loading = false;
        _error = LocalFilesController.classifySensitiveOrReadError(err);
      });
    }
  }

  /// 100% 复用 P0 统一文件打开器：本机环回直开，远程节点走 `rcodex-open-cache` 缓存。
  Future<void> _openExternally({required bool asBrowser}) async {
    final root = widget.rootPath;
    final entry = widget.entry;
    final fullPath = _fullPath;
    if (root == null || entry == null || fullPath == null || _openingExternal) {
      return;
    }
    final isLocal = shouldAllowDesktopLocalDirectRead(widget.data.endpoint);
    if (isDesktopBlockedAutoExecutePath(entry.name)) {
      if (isLocal && File(fullPath).existsSync()) {
        await desktopRevealInFileManager(fullPath);
      }
      if (mounted) desktopToast(context, '出于安全策略，已禁用直接启动该类型文件。');
      return;
    }

    _openingExternal = true;
    try {
      if (isLocal && File(fullPath).existsSync()) {
        final ok = asBrowser
            ? await desktopOpenHtmlInDefaultBrowser(
                localFilePath: fullPath,
                fileName: entry.name,
              )
            : await desktopOpenInSystemApp(fullPath);
        if (!ok && mounted) {
          desktopToast(context, asBrowser ? '未能在默认浏览器中打开' : '无法使用默认应用打开');
        }
        return;
      }

      if ((entry.size ?? 0) > kMaxDesktopOpenCacheBytes) {
        if (mounted) desktopToast(context, '文件超过 50 MB 临时打开上限。');
        return;
      }
      final downloaded = await desktopSharedApi(widget.data)
          .downloadWorkspaceFile(
            widget.data.endpoint,
            workspacePath: root,
            path: entry.path,
            fileName: entry.name,
          );
      try {
        final cached = await copyToDesktopOpenCache(
          sourceFile: downloaded.file,
          fileName: entry.name,
        );
        if (cached == null) {
          if (mounted) desktopToast(context, '该文件超出临时打开限制或被安全策略拦截。');
          return;
        }
        final ok = asBrowser
            ? await desktopOpenHtmlInDefaultBrowser(
                localFilePath: cached.path,
                fileName: entry.name,
              )
            : await desktopOpenInSystemApp(cached.path);
        if (!ok && mounted) {
          desktopToast(context, asBrowser ? '未能在默认浏览器中打开' : '无法使用默认应用打开');
        }
      } finally {
        await downloaded.dispose();
      }
    } catch (err) {
      if (mounted) desktopToast(context, '打开失败：$err');
    } finally {
      _openingExternal = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final entry = widget.entry;
    final fullPath = _fullPath ?? '';
    final isLocal = shouldAllowDesktopLocalDirectRead(widget.data.endpoint);

    return ColoredBox(
      color: tokens.surfaceL0,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // 52px 顶栏严格与左栏 DesktopTrailDirectory 齐平
          Container(
            height: DesktopMetrics.header,
            decoration: BoxDecoration(
              color: tokens.dark ? tokens.surfaceL1 : tokens.surfaceL1Rail,
              border: Border(bottom: BorderSide(color: tokens.drawerHairline)),
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: Row(
                children: [
                  if (widget.leadingToggle != null) ...[
                    widget.leadingToggle!,
                    const SizedBox(width: 8),
                  ],
                  Expanded(
                    child: entry == null
                        ? Text(
                            '选择文件以预览',
                            style: DesktopType.caption.copyWith(
                              color: tokens.textMuted,
                            ),
                          )
                        : Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                entry.name,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: DesktopType.ui.copyWith(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                              Text(
                                fullPath,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: DesktopType.micro.copyWith(
                                  fontWeight: FontWeight.w400,
                                  color: tokens.textMuted,
                                ),
                              ),
                            ],
                          ),
                  ),
                  if (entry != null && !entry.isDirectory) ...[
                    if (_isHtml || _isMarkdown)
                      Padding(
                        padding: const EdgeInsets.only(right: 6),
                        child: DesktopSegmentedControl<bool>(
                          value: _sourceMode,
                          height: 26,
                          onChanged: (v) => setState(() => _sourceMode = v),
                          options: const [
                            (value: false, label: '渲染', icon: null),
                            (value: true, label: '源码', icon: null),
                          ],
                        ),
                      ),
                    DesktopButton.icon(
                      tooltip: '复制路径',
                      size: 28,
                      onPressed: () {
                        unawaited(
                          Clipboard.setData(ClipboardData(text: fullPath)),
                        );
                        desktopToast(context, '已复制路径');
                      },
                      child: const DesktopIcon(DesktopGlyph.copy, size: 14),
                    ),
                    const SizedBox(width: 4),
                    Builder(
                      builder: (btnContext) => DesktopButton.icon(
                        tooltip: '更多打开方式',
                        size: 28,
                        onPressed: () {
                          final box =
                              btnContext.findRenderObject() as RenderBox?;
                          if (box == null || !box.hasSize) return;
                          unawaited(
                            showDesktopLocalFileContextMenu(
                              btnContext,
                              box.localToGlobal(Offset(0, box.size.height)),
                              filePath: fullPath,
                              isHtml: _isHtml,
                              allowLocalSystemActions: isLocal,
                              htmlFallbackContent: _isHtml ? _text : null,
                              htmlFileName: entry.name,
                            ),
                          );
                        },
                        child: const DesktopIcon(
                          DesktopGlyph.moreHorizontal,
                          size: 14,
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    DesktopPopover(
                      width: 340,
                      triggerBuilder: (_, toggle, open) => DesktopButton(
                        height: 28,
                        selected: open,
                        kind: DesktopButtonKind.secondary,
                        onPressed: toggle,
                        child: const Text('引用到聊天 ↗'),
                      ),
                      contentBuilder: (_, close) => QuoteToChatPopoverContent(
                        quotedPath: fullPath,
                        targets: widget.recentTargets,
                        onClose: close,
                        onSelectTarget: (target) {
                          close();
                          widget.onQuoteToTarget(fullPath, target);
                        },
                        onCreateSessionAndQuote: () {
                          close();
                          widget.onCreateSessionAndQuote(fullPath);
                        },
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),

          if (_isHtml && !_sourceMode && _text != null)
            Container(
              height: 32,
              padding: const EdgeInsets.symmetric(horizontal: 14),
              color: tokens.surfaceWell,
              alignment: Alignment.centerLeft,
              child: Text(
                '安全沙箱预览中 · 可切换源码或在默认浏览器打开',
                style: DesktopType.micro.copyWith(
                  fontWeight: FontWeight.w400,
                  color: tokens.textSecondary,
                ),
              ),
            ),
          Expanded(child: _buildBody(tokens, entry, fullPath, isLocal)),
        ],
      ),
    );
  }
}
