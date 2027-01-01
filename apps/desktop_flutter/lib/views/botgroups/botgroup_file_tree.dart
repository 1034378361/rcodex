part of 'botgroup_files_sheet.dart';

extension _TreeActions on _DesktopBotGroupFilesSheetState {
  Future<void> menu(_Entry entry, Offset point) async {
    final ticket = generation;
    // 隔离工作树的真实根目录只在 Gateway 可见，不能直接读取主仓同名文件。
    final local =
        scope == _Scope.workspace &&
        bound &&
        widget.group.worktreeMode == 'direct' &&
        isDesktopLocalEndpoint(widget.endpoint);
    final viewers = await matchingViewers(entry);
    if (!mounted || ticket != generation) return;
    final tokens = RcodexDesktopTokens.of(context);
    final blocked = isDesktopBlockedAutoExecutePath(entry.path);
    final htmlFile = _html(entry);
    final revealLabel = Platform.isMacOS ? '在 Finder 中显示' : '在文件管理器中显示';
    final bounds = Overlay.of(context).context.findRenderObject() as RenderBox;
    PopupMenuItem<String> item(
      String value,
      String label,
      DesktopGlyph icon, {
      bool enabled = true,
    }) => PopupMenuItem<String>(
      value: value,
      enabled: enabled,
      height: 32,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          DesktopIcon(
            icon,
            size: 14,
            color: enabled ? tokens.textSecondary : tokens.textMuted,
          ),
          const SizedBox(width: 8),
          Text(
            label,
            style: DesktopType.caption.copyWith(
              color: enabled ? tokens.textPrimary : tokens.textMuted,
            ),
          ),
        ],
      ),
    );
    final action = await showMenu<String>(
      context: context,
      color: tokens.surfaceL4,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(DesktopRadius.lg),
      ),
      position: RelativeRect.fromRect(
        bounds.globalToLocal(point) & Size.zero,
        Offset.zero & bounds.size,
      ),
      items: [
        for (final (index, plugin) in viewers.indexed)
          item('viewer:$index', plugin.viewer.title, DesktopGlyph.open),
        item('preview', '预览', DesktopGlyph.fileText),
        if (!entry.isImage && entry.previewKind != 'binary')
          item('source', '源码', DesktopGlyph.terminal),
        if (htmlFile && !entry.isDirectory)
          item('open_browser', '在默认浏览器中打开', DesktopGlyph.globe),
        if (!entry.isDirectory)
          item(
            'open_system',
            blocked ? '用默认应用打开（高危格式已禁启）' : '用默认应用打开',
            DesktopGlyph.open,
            enabled: !blocked,
          ),
        if (local) item('reveal', revealLabel, DesktopGlyph.folderOpen),
        item('copy_path', '复制路径', DesktopGlyph.copy),
        item('download', '下载', DesktopGlyph.download),
      ],
    );
    if (!mounted || ticket != generation || action == null) return;
    if (action.startsWith('viewer:')) {
      open(entry, plugin: viewers[int.parse(action.substring(7))]);
      return;
    }
    switch (action) {
      case 'preview':
        open(entry);
      case 'source':
        open(entry, asSource: true);
      case 'copy_path':
        await Clipboard.setData(ClipboardData(text: entry.path));
        if (mounted) desktopToast(context, '已复制路径');
      case 'download':
        await download(entry);
      case 'open_browser':
        await _openEntryExternally(entry, local: local, asBrowser: true);
      case 'open_system':
        await _openEntryExternally(entry, local: local, asBrowser: false);
      case 'reveal':
        await _revealLocalEntry(entry, local: local);
    }
  }

  Future<String?> _resolveSafeLocalEntryPath(_Entry entry) async {
    final root = await Directory(
      widget.group.workspacePath!,
    ).resolveSymbolicLinks();
    final resolved = await File(
      path.join(root, entry.path),
    ).resolveSymbolicLinks();
    if (!path.isWithin(root, resolved)) {
      throw const FileSystemException('文件超出工作区');
    }
    return resolved;
  }

  Future<void> _revealLocalEntry(_Entry entry, {required bool local}) async {
    if (!local) return;
    final ticket = generation;
    try {
      final resolved = await _resolveSafeLocalEntryPath(entry);
      if (!mounted || generation != ticket || resolved == null) return;
      final ok = await desktopRevealInFileManager(resolved);
      if (!ok && mounted) desktopToast(context, '未在本地找到路径：$resolved');
    } on FileSystemException {
      if (mounted) desktopToast(context, '本地文件不可用，请下载后打开');
    }
  }

  /// 通过本机直读或受控临时缓存（`rcodex-open-cache`，24h/30 文件/≤50MB）在系统应用或默认浏览器中打开群文件。
  Future<void> _openEntryExternally(
    _Entry entry, {
    required bool local,
    required bool asBrowser,
  }) async {
    if (entry.isDirectory) return;
    final ticket = generation;
    if (isDesktopBlockedAutoExecutePath(entry.path)) {
      if (local) {
        await _revealLocalEntry(entry, local: true);
      }
      if (mounted) {
        desktopToast(context, '出于安全策略，禁止直接启动该类型文件，请下载后自行处理。');
      }
      return;
    }

    if (local) {
      try {
        final resolved = await _resolveSafeLocalEntryPath(entry);
        if (!mounted || generation != ticket || resolved == null) return;
        final ok = asBrowser
            ? await desktopOpenHtmlInDefaultBrowser(
                localFilePath: resolved,
                fileName: path.basename(entry.name),
              )
            : await desktopOpenInSystemApp(resolved);
        if (!ok && mounted) {
          desktopToast(
            context,
            asBrowser ? '未能在默认浏览器中打开' : '无法使用默认应用打开',
          );
        }
        return;
      } on FileSystemException {
        // 本机不可用时自动降级到远端受控缓存下载打开
      }
    }

    if ((entry.size ?? 0) > kMaxDesktopOpenCacheBytes) {
      if (mounted) desktopToast(context, '文件超过 50 MB 临时打开上限，请点击下载后查看。');
      return;
    }

    final localName = path.basename(entry.name);
    if (downloading.contains(entry.path)) return;
    _updateView(() => downloading.add(entry.path));
    try {
      final result = await widget.api.downloadBotGroupFile(
        widget.endpoint,
        groupId: widget.group.id,
        scope: scope,
        path: entry.path,
        fileName: localName,
      );
      try {
        if (!mounted || ticket != generation) return;
        final cached = await copyToDesktopOpenCache(
          sourceFile: result.file,
          fileName: localName,
        );
        if (!mounted || ticket != generation) return;
        if (cached == null) {
          desktopToast(context, '该文件超出临时打开限制或被安全策略拦截，请下载后查看。');
          return;
        }
        final ok = asBrowser
            ? await desktopOpenHtmlInDefaultBrowser(
                localFilePath: cached.path,
                fileName: localName,
              )
            : await desktopOpenInSystemApp(cached.path);
        if (!ok && mounted) {
          desktopToast(
            context,
            asBrowser ? '未能在默认浏览器中打开' : '无法使用默认应用打开',
          );
        }
      } finally {
        await result.dispose();
      }
    } catch (error) {
      if (mounted) desktopToast(context, '打开失败：$error');
    } finally {
      if (mounted && ticket == generation) {
        _updateView(() => downloading.remove(entry.path));
      }
    }
  }
}

class _FileTree extends StatelessWidget {
  const _FileTree(this.sheet);
  final _DesktopBotGroupFilesSheetState sheet;
  Widget drop(String folder, Widget child) => sheet.writable && !sheet.uploading
      ? DropTarget(
          onDragDone: (event) => sheet.upload(
            event.files.map((file) => file.path).toList(),
            folder,
          ),
          child: child,
        )
      : child;
  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context), root = sheet.listings[''];
    final rows = <Widget Function()>[];
    void visit(String folder, int depth) {
      final listing = sheet.listings[folder];
      if (sheet.pending.containsKey(folder)) {
        rows.add(() => const LinearProgressIndicator());
      }
      if (sheet.errors.containsKey(folder)) {
        rows.add(
          () => Row(
            children: [
              Expanded(
                child: Text(
                  sheet.errors[folder] ?? '',
                  style: DesktopType.caption,
                ),
              ),
              DesktopButton(
                onPressed: () => sheet.load(folder),
                child: const Text('重试'),
              ),
            ],
          ),
        );
        return;
      }
      if (listing == null) return;
      if (listing.entries.isEmpty) {
        rows.add(
          () => const Center(child: Text('当前目录为空', style: DesktopType.caption)),
        );
      }
      for (final entry in listing.entries.take(500)) {
        if (!validGroupPath(entry.path) ||
            path.posix.dirname(entry.path) != (folder.isEmpty ? '.' : folder)) {
          continue;
        }
        rows.add(() {
          final open = sheet.expanded.contains(entry.path);
          final node = entry.isDirectory
              ? drop(
                  entry.path,
                  DesktopButton(
                    height: 32,
                    selected: sheet.destination == entry.path,
                    onPressed: () => sheet.toggleFolder(entry.path),
                    child: Row(
                      children: [
                        SizedBox.square(
                          dimension: 28,
                          child: Center(
                            child: sheet.pending.containsKey(entry.path)
                                ? const DesktopSpinner(size: 14)
                                : DesktopIcon(
                                    open
                                        ? DesktopGlyph.chevronDown
                                        : DesktopGlyph.chevronRight,
                                    size: 14,
                                  ),
                          ),
                        ),
                        DesktopIcon(
                          open ? DesktopGlyph.folderOpen : DesktopGlyph.folder,
                          color: tokens.primary,
                        ),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            entry.effectiveLabel,
                            overflow: TextOverflow.ellipsis,
                            style: DesktopType.caption.copyWith(
                              fontWeight: FontWeight.w500,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                )
              : _FileRow(key: ValueKey(entry.path), sheet: sheet, entry: entry);
          return Row(
            children: [
              for (var level = 0; level < math.min(depth, 8); level++)
                Container(
                  width: 8,
                  height: 32,
                  margin: const EdgeInsets.only(left: 6),
                  decoration: BoxDecoration(
                    border: Border(
                      left: BorderSide(color: tokens.drawerHairline),
                    ),
                  ),
                ),
              Expanded(child: node),
              if (depth > 8) Text('L${depth + 1}', style: DesktopType.micro),
            ],
          );
        });
        if (entry.isDirectory && sheet.expanded.contains(entry.path)) {
          visit(entry.path, depth + 1);
        }
      }
      if (listing.truncated || listing.entries.length > 500) {
        rows.add(
          () => const Text('仅展示前 500 项，可继续展开具体子目录', style: DesktopType.caption),
        );
      }
    }

    visit('', 0);
    return ColoredBox(
      color: tokens.surfaceL1Rail,
      child: Column(
        children: [
          drop(
            '',
            Container(
              height: 36,
              padding: const EdgeInsets.symmetric(horizontal: 10),
              child: Row(
                children: [
                  Text(
                    '/   ${root?.totalCount ?? 0} 项${root?.truncated == true ? '+' : ''}',
                    style: DesktopType.micro,
                  ),
                  const Spacer(),
                  if (sheet.expanded.isNotEmpty)
                    DesktopButton.icon(
                      size: 24,
                      tooltip: '全部折叠',
                      onPressed: sheet.collapseTree,
                      child: const DesktopIcon(DesktopGlyph.chevronsDownUp),
                    ),
                ],
              ),
            ),
          ),
          Expanded(
            child: ListView.builder(
              key: ValueKey(sheet.scope),
              padding: const EdgeInsets.all(6),
              itemCount: rows.length,
              itemBuilder: (context, index) => rows[index](),
            ),
          ),
        ],
      ),
    );
  }
}

class _FileRow extends StatefulWidget {
  const _FileRow({super.key, required this.sheet, required this.entry});
  final _DesktopBotGroupFilesSheetState sheet;
  final _Entry entry;
  @override
  State<_FileRow> createState() => _FileRowState();
}

class _FileRowState extends State<_FileRow> {
  bool hover = false, focused = false;
  @override
  Widget build(BuildContext context) {
    final sheet = widget.sheet,
        entry = widget.entry,
        tokens = RcodexDesktopTokens.of(context);
    final highlight = sheet.highlights.contains(entry.path);
    final isSelected = sheet.selected?.path == entry.path;
    final inner = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
      child: Row(
        spacing: 4,
        children: [
          DesktopIcon(_fileIcon(entry)),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  entry.effectiveLabel,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.code.copyWith(fontSize: 12),
                ),
                DesktopMetaText(entry.readableSize),
              ],
            ),
          ),
          if (hover || focused || MediaQuery.sizeOf(context).width < 640) ...[
            Builder(
              builder: (buttonContext) => DesktopButton.icon(
                tooltip: '打开方式',
                onPressed: () => sheet.menu(
                  entry,
                  (buttonContext.findRenderObject() as RenderBox).localToGlobal(
                    const Offset(0, 28),
                  ),
                ),
                child: const DesktopIcon(DesktopGlyph.moreHorizontal),
              ),
            ),
            DesktopButton.icon(
              tooltip: '下载',
              onPressed: sheet.downloading.contains(entry.path)
                  ? null
                  : () => sheet.download(entry),
              child: const DesktopIcon(DesktopGlyph.download),
            ),
          ],
        ],
      ),
    );
    return GestureDetector(
      onSecondaryTapDown: (details) =>
          sheet.menu(entry, details.globalPosition),
      child: InkWell(
        borderRadius: BorderRadius.circular(DesktopRadius.lg),
        onHover: (value) => setState(() => hover = value),
        onFocusChange: (value) => setState(() => focused = value),
        onTap: () => sheet.open(entry),
        child: isSelected && !highlight
            ? DesktopSurface(
                elevation: DesktopElevation.l2,
                radius: DesktopRadius.lg,
                animate: true,
                child: inner,
              )
            : AnimatedContainer(
                duration: DesktopMotion.resolve(context, DesktopMotion.fast),
                decoration: BoxDecoration(
                  color: highlight
                      ? tokens.primary.withValues(alpha: .15)
                      : hover
                      ? tokens.hover
                      : null,
                  borderRadius: BorderRadius.circular(DesktopRadius.lg),
                ),
                child: inner,
              ),
      ),
    );
  }
}
