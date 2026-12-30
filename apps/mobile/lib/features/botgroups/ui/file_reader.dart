import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import '../../../l10n/app_text.dart';
import '../../../screens/botgroup_html_preview_screen.dart';
import '../data/botgroup_html_preview_repository.dart';
import '../../../services/relay_e2ee_http_client.dart';
import '../../../shared/markdown/markdown_message_content_view.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/botgroups/botgroup_file_actions.dart';
import '../state/curated_files.dart';
import 'file_bar.dart';
import '../../../widgets/app_floating_surface.dart';

class FileReader extends StatefulWidget {
  const FileReader({
    super.key,
    required this.api,
    required this.files,
    required this.start,
    required this.onIndex,
    this.onQuote,
  });
  final CuratedFilesApi api;
  final CuratedFiles files;
  final int start;
  final ValueChanged<int> onIndex;
  final ValueChanged<String>? onQuote;
  @override
  State<FileReader> createState() => _Reader();
}

class _Reader extends State<FileReader> {
  late int index = widget.start;
  CuratedFiles get files => widget.files;
  CuratedFile get file => files.items[index];
  bool hidden = false, source = false, failed = false, slow = false;
  Uint8List? image;
  String? text;
  Timer? timer;
  http.Client? client;
  double distance = 0;
  int navigation = 0;
  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void dispose() {
    timer?.cancel();
    client?.close();
    super.dispose();
  }

  void select(int i) {
    navigation++;
    if (!mounted || i < 0 || i >= files.items.length) return;
    setState(() {
      index = i;
      hidden = source = false;
      distance = 0;
    });
    widget.onIndex(i);
    load();
  }

  void prefetch() {
    if (files.items.length - index <= 3 &&
        files.cursor != null &&
        !files.failed) {
      unawaited(files.next());
    }
  }

  void load() {
    timer?.cancel();
    client?.close();
    client = null;
    image = null;
    text = null;
    slow = failed = false;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) prefetch();
    });
    if (!file.readable) return;
    final req = client = createRelayE2eeClient();
    timer = Timer(const Duration(seconds: 8), () {
      if (mounted && client == req) setState(() => slow = true);
    });
    unawaited(read(req, file));
  }

  Future<void> read(http.Client req, CuratedFile current) async {
    try {
      final bytes = await widget.api.preview(current, req);
      if (!mounted || client != req) return;
      if (bytes.isEmpty) throw const FormatException();
      if (current.image) {
        image = bytes;
      } else {
        text = utf8.decode(bytes);
      }
    } catch (_) {
      if (mounted && client == req) failed = true;
    } finally {
      req.close();
      if (mounted && client == req) {
        timer?.cancel();
        setState(() => slow = false);
      }
    }
  }

  Future<void> download() {
    final target = file;
    final error = context.tr('下载文件失败');
    return downloadAndSaveBotGroupBinary(
      context,
      fileName: target.name,
      download: (cancel, progress) =>
          widget.api.download(target, cancel, progress, error),
    );
  }

  Future<void> menu() async {
    final action = await showAppModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) {
        Widget option(String id, IconData icon, String title) => ListTile(
          leading: Icon(icon),
          title: Text(ctx.tr(title)),
          onTap: () => Navigator.pop(ctx, id),
        );
        return SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (widget.onQuote != null)
                option('quote', Icons.format_quote, '引用到群聊'),
              option('download', Icons.download_outlined, '下载保存'),
              if (text != null && (file.markdown || file.html))
                option('source', Icons.code, source ? '预览' : '源码'),
              ListTile(
                title: Text(ctx.tr('文件详情')),
                subtitle: Text(
                  [
                    file.name,
                    ctx.tr(file.attachment ? '群附件' : '交付物'),
                    if (file.owner.isNotEmpty) file.owner,
                    file.stamp,
                    file.size,
                  ].join(' · '),
                  style: fileNumbers,
                ),
              ),
            ],
          ),
        );
      },
    );
    if (!mounted) return;
    if (action == 'quote') {
      final label = context.tr(file.attachment ? '群附件' : '交付物');
      widget.onQuote?.call('[$label] ${file.reference}');
      Navigator.pop(context);
    } else if (action == 'download') {
      await download();
    } else if (action == 'source') {
      setState(() {
        source = !source;
        hidden = false;
      });
    }
  }

  Future<void> directory() async {
    final choice = await showAppModalBottomSheet<int>(
      context: context,
      isScrollControlled: true,
      maxHeightRatio: .65,
      builder: (ctx) => ListenableBuilder(
        listenable: files,
        builder: (ctx, _) => ListView.builder(
          shrinkWrap: true,
          itemExtent: 56,
          itemCount: files.items.length + (files.cursor == null ? 0 : 1),
          itemBuilder: (ctx, i) {
            if (i == files.items.length) {
              return TextButton(
                onPressed: files.more ? null : files.next,
                child: Text(ctx.tr(files.failed ? '点击重试' : '加载更多')),
              );
            }
            return ListTile(
              selected: i == index,
              leading: Text('${i + 1}', style: fileNumbers),
              title: Text(
                files.items[i].name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              onTap: () => Navigator.pop(ctx, i),
            );
          },
        ),
      ),
    );
    if (choice != null) select(choice);
  }

  Widget fallback(String message, {bool retry = false}) => Center(
    child: SingleChildScrollView(
      padding: const EdgeInsets.all(20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(Icons.description_outlined, size: 40),
          Text(file.name, maxLines: 2, overflow: TextOverflow.ellipsis),
          Text('${file.size} · ${context.tr(message)}', style: fileNumbers),
          FilledButton(onPressed: download, child: Text(context.tr('下载原件'))),
          if (retry)
            TextButton(
              onPressed: () => select(index),
              child: Text(context.tr('重试')),
            ),
        ],
      ),
    ),
  );
  void toggle() => setState(() {
    distance = 0;
    hidden = !hidden;
  });
  Widget content() {
    final t = context.appThemeTokens;
    if (!file.readable) return fallback('此文件暂不支持预览');
    if (failed || slow) return fallback(slow ? '加载较慢' : '预览失败', retry: true);
    if (image != null) {
      return GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: toggle,
        child: InteractiveViewer(
          maxScale: 6,
          child: Center(
            child: Image.memory(
              image!,
              cacheWidth: 2048,
              fit: BoxFit.contain,
              errorBuilder: (_, _, _) => fallback('预览失败', retry: true),
            ),
          ),
        ),
      );
    }
    if (text == null) return const Center(child: CircularProgressIndicator());
    if (file.html && !source) {
      final target =
          !file.attachment &&
              !file.office &&
              isAllowedHtmlPreviewScope(file.scope) &&
              file.path.trim().isNotEmpty
          ? BotGroupHtmlPreviewTarget(
              groupId: widget.api.group,
              scope: file.scope,
              path: file.path,
            )
          : null;
      return BotGroupHtmlPreviewScreen(
        title: file.name,
        pathLabel: file.path,
        htmlContent: text!,
        gatewayConfig: widget.api.config,
        previewTarget: target,
        embedded: true,
      );
    }
    return NotificationListener<ScrollUpdateNotification>(
      onNotification: (event) {
        if (event.depth != 0 || event.metrics.axis != Axis.vertical) {
          return false;
        }
        final dy = event.scrollDelta ?? 0;
        if (dy < 0) {
          distance = 0;
          if (hidden) toggle();
        } else if ((distance += dy) > 48 && !hidden) {
          distance = 0;
          toggle();
        }
        return false;
      },
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: toggle,
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(18, 72, 18, 88),
          child: file.markdown && !source
              ? MarkdownMessageContent(
                  text: text!,
                  foregroundColor: t.textPrimary,
                  codeBackgroundColor: t.surfaceSoft,
                  quoteAccentColor: t.accent,
                )
              : SelectableText(text!),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: files,
    builder: (context, _) {
      final progress =
          '${index + 1} / ${files.total < files.items.length ? files.items.length : files.total}';
      final web = file.html && !source;
      final last = index == files.items.length - 1;
      final t = context.appThemeTokens;
      Widget nav(bool next) {
        final end = next ? last && files.cursor == null : index == 0;
        final label = next && last && files.failed
            ? '点击重试'
            : next
            ? '下一份'
            : '上一份';
        return Expanded(
          child: TextButton(
            style: TextButton.styleFrom(minimumSize: const Size(44, 48)),
            onPressed: end || next && last && files.more
                ? null
                : () async {
                    final target = index + (next ? 1 : -1);
                    final ticket = ++navigation;
                    if (next && last) await files.next();
                    if (mounted && ticket == navigation) select(target);
                  },
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                next ? '${context.tr(label)}  ›' : '‹  ${context.tr(label)}',
              ),
            ),
          ),
        );
      }

      return Scaffold(
        backgroundColor: t.pageBackground,
        body: SafeArea(
          child: Stack(
            fit: StackFit.expand,
            children: [
              Padding(
                padding: EdgeInsets.symmetric(
                  vertical: web && !hidden ? 64 : 0,
                ),
                child: KeyedSubtree(
                  key: ValueKey((file.id, source)),
                  child: content(),
                ),
              ),
              if (!hidden)
                Positioned(
                  left: 16,
                  right: 16,
                  top: 8,
                  child: Row(
                    spacing: 6,
                    children: [
                      AppFloatingSurface(
                        child: fileButton(
                          Icons.arrow_back,
                          MaterialLocalizations.of(context).backButtonTooltip,
                          () => Navigator.pop(context),
                        ),
                      ),
                      Expanded(
                        child: AppFloatingSurface(
                          child: Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 12),
                            child: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                Flexible(
                                  child: Text(
                                    file.name,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                      fontSize: 14,
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                ),
                                Flexible(
                                  child: Text(progress, style: fileNumbers),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                      AppFloatingSurface(
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            if (web)
                              fileButton(
                                Icons.fullscreen,
                                context.tr('全屏阅读'),
                                toggle,
                              ),
                            fileButton(
                              Icons.more_horiz,
                              context.tr('更多'),
                              menu,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              if (hidden && web)
                Positioned(
                  right: 16,
                  top: 8,
                  child: AppFloatingSurface(
                    child: fileButton(
                      Icons.fullscreen_exit,
                      context.tr('退出全屏'),
                      toggle,
                    ),
                  ),
                ),
              if (!hidden)
                Positioned(
                  left: 16,
                  right: 16,
                  bottom: 8,
                  child: AppFloatingSurface(
                    child: Row(
                      children: [
                        nav(false),
                        Expanded(
                          child: TextButton(
                            style: TextButton.styleFrom(
                              minimumSize: const Size(44, 48),
                            ),
                            onPressed: directory,
                            child: FittedBox(
                              fit: BoxFit.scaleDown,
                              child: Text('$progress ▾', style: fileNumbers),
                            ),
                          ),
                        ),
                        nav(true),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ),
      );
    },
  );
}
