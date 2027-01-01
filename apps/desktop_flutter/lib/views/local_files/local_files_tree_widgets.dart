part of 'local_files_view.dart';

extension _LocalFilesEntryRow on _DesktopLocalFilesViewState {
  Widget _buildEntryRow(
    RcodexDesktopTokens tokens,
    String rootPath,
    DirectoryEntryModel entry, {
    required int depth,
  }) {
    final selected = _controller.selectedEntry?.path == entry.path;
    final expanded = _controller.expanded.contains(entry.path);
    final sensitive = isSensitiveLocalFileName(entry.name);
    final fullPath = joinLocalFilesystemPath(rootPath, entry.path);
    final isLocal = shouldAllowDesktopLocalDirectRead(widget.data.endpoint);

    return GestureDetector(
      onSecondaryTapDown: (details) => showDesktopLocalFileContextMenu(
        context,
        details.globalPosition,
        filePath: fullPath,
        isDirectory: entry.isDirectory,
        allowLocalSystemActions: isLocal,
        onPreview: entry.isDirectory
            ? null
            : () => _controller.selectEntry(entry),
      ),
      child: DesktopDirectoryRow(
        selected: selected,
        onTap: () {
          if (entry.isDirectory) {
            unawaited(_controller.toggleFolder(entry.path));
          } else {
            _controller.selectEntry(entry);
          }
        },
        child: Container(
          height: 30,
          padding: EdgeInsets.only(left: 8.0 + depth * 14.0, right: 8),

          child: Row(
            children: [
              DesktopIcon(
                entry.isDirectory
                    ? (expanded ? DesktopGlyph.folderOpen : DesktopGlyph.folder)
                    : DesktopGlyph.fileText,
                size: 14,
                color: entry.isDirectory
                    ? tokens.primary
                    : tokens.textSecondary,
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  entry.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.caption.copyWith(
                    color: selected ? tokens.textPrimary : tokens.textSecondary,
                  ),
                ),
              ),
              if (sensitive)
                DesktopIcon(
                  DesktopGlyph.shieldAlert,
                  size: 12,
                  color: tokens.semantic(DesktopTone.warning).foreground,
                ),
            ],
          ),
        ),
      ),
    );
  }
}

final class _RootRow extends StatelessWidget {
  const _RootRow({
    required this.label,
    required this.path,
    required this.selected,
    required this.removable,
    required this.onTap,
    this.onRemove,
  });

  final String label;
  final String path;
  final bool selected;
  final bool removable;
  final VoidCallback onTap;
  final VoidCallback? onRemove;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return DesktopDirectoryRow(
      selected: selected,
      onTap: onTap,
      child: Container(
        height: 30,
        padding: const EdgeInsets.symmetric(horizontal: 8),

        child: Row(
          children: [
            DesktopIcon(
              DesktopGlyph.folderOpen,
              size: 13,
              color: tokens.primary,
            ),
            const SizedBox(width: 6),
            Expanded(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.caption.copyWith(
                  fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
                  color: selected ? tokens.textPrimary : tokens.textSecondary,
                ),
              ),
            ),
            if (removable && onRemove != null)
              DesktopButton.icon(
                tooltip: '移除快捷入口',
                size: 22,
                onPressed: onRemove,
                child: const DesktopIcon(DesktopGlyph.close, size: 12),
              ),
          ],
        ),
      ),
    );
  }
}
