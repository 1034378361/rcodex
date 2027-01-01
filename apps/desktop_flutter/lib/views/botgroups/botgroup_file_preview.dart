part of 'botgroup_files_sheet.dart';

bool _html(_Entry entry) =>
    const {'.html', '.htm'}.contains(path.extension(entry.name).toLowerCase());
DesktopGlyph _fileIcon(_Entry entry) => entry.isImage
    ? DesktopGlyph.monitor
    : const {
        '.js',
        '.ts',
        '.dart',
        '.py',
        '.css',
        '.html',
        '.sh',
        '.rs',
        '.go',
      }.contains(path.extension(entry.name).toLowerCase())
    ? DesktopGlyph.terminal
    : DesktopGlyph.fileText;

class _FilePreview extends StatefulWidget {
  const _FilePreview({super.key, required this.sheet, required this.entry});
  final _DesktopBotGroupFilesSheetState sheet;
  final _Entry entry;
  @override
  State<_FilePreview> createState() => _FilePreviewState();
}

class _FilePreviewState extends State<_FilePreview> {
  late bool source = widget.sheet.source;
  bool wrap = false,
      mobile = false,
      copied = false,
      loading = true,
      binary = false;
  String? text, error;
  String? canvas;
  Uint8List? image;
  int nonce = 0;
  Timer? reset;
  _Entry get entry => widget.entry;
  bool get markdown => const {
    '.md',
    '.markdown',
    '.mdown',
  }.contains(path.extension(entry.name).toLowerCase());
  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void dispose() {
    reset?.cancel();
    super.dispose();
  }

  Future<void> load() async {
    final sheet = widget.sheet, config = sheet.widget;
    try {
      if (entry.isImage) {
        const limit = 16 * 1024 * 1024;
        if ((entry.size ?? 0) > limit) {
          binary = true;
          return;
        }
        final result = await config.api.downloadBotGroupFile(
          config.endpoint,
          groupId: config.group.id,
          scope: sheet.scope,
          path: entry.path,
          fileName: path.basename(entry.name),
        );
        try {
          if (await result.file.length() > limit) {
            binary = true;
            return;
          }
          if (mounted) image = await result.file.readAsBytes();
        } finally {
          await result.dispose();
        }
      } else if (entry.previewKind == 'binary') {
        binary = true;
      } else {
        text = (await config.api.fetchBotGroupTextFile(
          config.endpoint,
          groupId: config.group.id,
          scope: sheet.scope,
          path: entry.path,
        )).markdown;
        final plugin = sheet.viewer;
        if (mounted && plugin != null) {
          try {
            final bundle = await config.api.fetchPluginViewerBundleHtml(
              config.endpoint,
              plugin.pluginId,
              plugin.viewer.id,
            );
            if (mounted) {
              canvas = _viewerDocument(
                plugin,
                entry.name,
                text!,
                bundle,
                RcodexDesktopTokens.of(context).dark,
              );
            }
          } catch (_) {
            if (mounted) {
              source = true;
              desktopToast(context, '无法载入画布，已切换至源码');
            }
          }
        }
      }
    } on SessionFilePreviewUnavailableException {
      binary = true;
    } catch (exception) {
      error = '$exception';
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  void follow(String href, String label) {
    final uri = Uri.tryParse(href);
    if (uri == null ||
        uri.hasScheme ||
        uri.hasAuthority ||
        uri.path.startsWith('/') ||
        uri.path.isEmpty) {
      return;
    }
    final relative = path.posix.normalize(
      path.posix.join(
        path.posix.dirname(entry.path),
        uri.pathSegments.join('/'),
      ),
    );
    if (!validGroupPath(relative)) return;
    final name = path.posix.basename(relative);
    final image = const {
      '.jpg',
      '.jpeg',
      '.png',
      '.gif',
      '.webp',
    }.contains(path.extension(name).toLowerCase());
    widget.sheet.open(
      _Entry(
        name: name,
        kind: 'file',
        path: relative,
        previewKind: image ? 'image' : null,
      ),
    );
  }

  Future<void> copy() async {
    await Clipboard.setData(ClipboardData(text: text!));
    if (!mounted) return;
    setState(() => copied = true);
    reset?.cancel();
    reset = Timer(const Duration(milliseconds: 1800), () {
      if (mounted) setState(() => copied = false);
    });
  }

  Widget download(String label) {
    final busy = widget.sheet.downloading.contains(entry.path);
    return DesktopButton(
      height: 26,
      kind: DesktopButtonKind.primary,
      onPressed: busy ? null : () => widget.sheet.download(entry),
      child: busy ? const DesktopSpinner(size: 14) : Text(label),
    );
  }

  Widget body() {
    final localDirect =
        widget.sheet.scope == _Scope.workspace &&
        widget.sheet.bound &&
        widget.sheet.widget.group.worktreeMode == 'direct' &&
        isDesktopLocalEndpoint(widget.sheet.widget.endpoint);
    final blocked = isDesktopBlockedAutoExecutePath(entry.path);
    if (canvas != null && !source) {
      return DesktopHtmlSandboxBody(
        htmlContent: canvas,
        fileName: entry.name,
        reloadNonce: nonce,
        onSwitchToSource: () => setState(() => source = true),
      );
    }
    if (loading) return const Center(child: DesktopSpinner());
    if (binary || error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            spacing: 10,
            children: [
              Text(binary ? entry.effectiveLabel : '无法在线预览该文件'),
              Text(
                error ?? '该文件为办公文档或二进制交付物，不支持纯文本渲染，请直接下载或用默认应用打开。',
                textAlign: TextAlign.center,
              ),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                alignment: WrapAlignment.center,
                children: [
                  if (!blocked)
                    DesktopButton(
                      height: 26,
                      kind: DesktopButtonKind.secondary,
                      onPressed: widget.sheet.downloading.contains(entry.path)
                          ? null
                          : () => unawaited(
                              widget.sheet._openEntryExternally(
                                entry,
                                local: localDirect,
                                asBrowser: false,
                              ),
                            ),
                      child: const Text('用默认应用打开'),
                    ),
                  download(binary ? '下载文件（${entry.readableSize}）' : '下载到本地查看'),
                ],
              ),
            ],
          ),
        ),
      );
    }
    if (image != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Container(
            clipBehavior: Clip.antiAlias,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(DesktopRadius.lg),
            ),
            constraints: BoxConstraints(
              maxHeight: MediaQuery.sizeOf(context).height * .72,
            ),
            child: Image.memory(
              image!,
              cacheWidth: 2048,
              fit: BoxFit.contain,
              errorBuilder: (context, exception, stack) =>
                  const Text('无法在线预览该文件'),
            ),
          ),
        ),
      );
    }
    if (_html(entry) && !source) {
      return DesktopHtmlSandboxBody(
        htmlContent: text,
        fileName: entry.name,
        viewport: mobile
            ? DesktopHtmlPreviewViewport.mobile
            : DesktopHtmlPreviewViewport.desktop,
        reloadNonce: nonce,
        onSwitchToSource: () => setState(() => source = true),
        onOpenInBrowser: () => unawaited(
          widget.sheet._openEntryExternally(
            entry,
            local: localDirect,
            asBrowser: true,
          ),
        ),
        onDownload: () => widget.sheet.download(entry),
      );
    }
    if (markdown && !source) {
      return SingleChildScrollView(
        child: Center(
          child: Container(
            width: double.infinity,
            constraints: const BoxConstraints(maxWidth: 768),
            padding: const EdgeInsets.all(24),
            child: DesktopRichMarkdown(content: text!, onOpenFileLink: follow),
          ),
        ),
      );
    }
    final code = SelectableText(
      text!,
      style: DesktopType.code.copyWith(fontSize: 12, height: 1.625),
    );
    return SingleChildScrollView(
      padding: const EdgeInsets.all(16),
      child: wrap
          ? code
          : SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: code,
            ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context),
        date = DateTime.tryParse(entry.modifiedAt ?? '')?.toLocal();
    final tools = Wrap(
      spacing: 6,
      runSpacing: 4,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        if (text != null) ...[
          if (canvas != null) ...[
            for (final value in [false, true])
              DesktopButton(
                height: 26,
                selected: source == value,
                onPressed: () => setState(() => source = value),
                child: Text(value ? '源码' : '画布'),
              ),
            if (!source) ...[
              DesktopButton.icon(
                tooltip: '重载画布',
                onPressed: () => setState(() => nonce++),
                child: const DesktopIcon(DesktopGlyph.refresh),
              ),
              DesktopButton.icon(
                tooltip: '独立大窗打开',
                onPressed: () => showDialog<void>(
                  context: context,
                  builder: (context) => Dialog.fullscreen(
                    child: Scaffold(
                      appBar: AppBar(title: Text(entry.name)),
                      body: DesktopHtmlSandboxBody(
                        htmlContent: canvas,
                        fileName: entry.name,
                      ),
                    ),
                  ),
                ),
                child: const DesktopIcon(DesktopGlyph.open),
              ),
            ],
          ] else if (_html(entry)) ...[
            const Text('沙箱隔离', style: DesktopType.micro),
            for (final value in [false, true])
              DesktopButton(
                height: 26,
                selected: source == value,
                onPressed: () => setState(() => source = value),
                child: Text(value ? '源码' : '预览'),
              ),
            if (!source) ...[
              for (final value in [false, true])
                DesktopButton(
                  height: 26,
                  selected: mobile == value,
                  onPressed: () => setState(() => mobile = value),
                  child: Text(value ? '390px' : '自适应'),
                ),
              DesktopButton.icon(
                tooltip: '重载画布',
                onPressed: () => setState(() => nonce++),
                child: const DesktopIcon(DesktopGlyph.refresh),
              ),
            ],
          ] else if (markdown)
            DesktopButton(
              height: 26,
              kind: DesktopButtonKind.secondary,
              onPressed: () => setState(() => source = !source),
              child: Text(source ? '渲染' : '源码'),
            ),
          if (source || canvas == null && !markdown && !_html(entry)) ...[
            DesktopButton(
              height: 26,
              selected: wrap,
              onPressed: () => setState(() => wrap = !wrap),
              child: const Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  DesktopIcon(DesktopGlyph.wrapText, size: 14),
                  Text('换行'),
                ],
              ),
            ),
            DesktopButton(
              height: 26,
              onPressed: copy,
              child: Text(copied ? '已复制' : '复制'),
            ),
          ],
        ],
        Builder(
          builder: (buttonContext) => DesktopButton.icon(
            tooltip: '打开方式',
            onPressed: () => widget.sheet.menu(
              entry,
              (buttonContext.findRenderObject() as RenderBox).localToGlobal(
                const Offset(0, 28),
              ),
            ),
            child: const DesktopIcon(DesktopGlyph.moreHorizontal),
          ),
        ),
        download('下载'),
      ],
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
          decoration: BoxDecoration(
            color: tokens.surfaceL1,
            border: Border(bottom: BorderSide(color: tokens.drawerHairline)),
          ),
          child: LayoutBuilder(
            builder: (context, box) {
              final stack = box.maxWidth < (_html(entry) ? 660 : 400);
              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                spacing: 6,
                children: [
                  Row(
                    spacing: 6,
                    children: [
                      DesktopIcon(_fileIcon(entry)),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              entry.effectiveLabel,
                              style: DesktopType.caption.copyWith(
                                fontWeight: FontWeight.w600,
                              ),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                            Text(
                              [
                                entry.path,
                                if (entry.readableSize.isNotEmpty)
                                  entry.readableSize,
                                if (date != null)
                                  date.toString().substring(5, 16),
                              ].join(' · '),
                              style: DesktopType.code.copyWith(
                                fontSize: 11,
                                color: tokens.textMuted,
                              ),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ],
                        ),
                      ),
                      if (!stack) tools,
                    ],
                  ),
                  if (stack) tools,
                ],
              );
            },
          ),
        ),
        Expanded(child: body()),
      ],
    );
  }
}
