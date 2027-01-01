part of 'local_file_preview_pane.dart';

extension _LocalFilePreviewBody on _LocalFilePreviewPaneState {
  Widget _buildBody(
    RcodexDesktopTokens tokens,
    DirectoryEntryModel? entry,
    String fullPath,
    bool isLocal,
  ) {
    if (entry == null) {
      return Center(
        child: Text(
          '点击左侧目录浏览文件（只读）',
          style: DesktopType.caption.copyWith(color: tokens.textMuted),
        ),
      );
    }
    if (_loading) return const Center(child: DesktopSpinner());
    if (_error != null || _oversizedOrBinary) {
      final msg = _error ?? '该文件超出内联预览上限，请用默认应用打开或定位文件。';
      return Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: DesktopSurface(
            elevation: DesktopElevation.l2,
            radius: DesktopRadius.xxl,
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(entry.name, style: DesktopType.title),
                const SizedBox(height: 8),
                Text(
                  msg,
                  textAlign: TextAlign.center,
                  style: DesktopType.caption.copyWith(color: tokens.textMuted),
                ),
                const SizedBox(height: 16),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  alignment: WrapAlignment.center,
                  children: [
                    if (!isDesktopBlockedAutoExecutePath(entry.name))
                      DesktopButton(
                        kind: DesktopButtonKind.primary,
                        onPressed: () =>
                            unawaited(_openExternally(asBrowser: false)),
                        child: const Text('用默认应用打开'),
                      ),
                    if (_isHtml)
                      DesktopButton(
                        kind: DesktopButtonKind.secondary,
                        onPressed: () =>
                            unawaited(_openExternally(asBrowser: true)),
                        child: const Text('在默认浏览器中打开'),
                      ),
                    if (isLocal)
                      DesktopButton(
                        kind: DesktopButtonKind.secondary,
                        onPressed: () =>
                            unawaited(desktopRevealInFileManager(fullPath)),
                        child: Text(
                          Platform.isMacOS ? '在 Finder 中显示' : '在文件管理器中显示',
                        ),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      );
    }
    if (_imageBytes != null) {
      return InteractiveViewer(
        minScale: 0.5,
        maxScale: 4.0,
        child: Center(child: Image.memory(_imageBytes!, fit: BoxFit.contain)),
      );
    }
    if (_isHtml && !_sourceMode && _text != null) {
      return DesktopHtmlSandboxBody(
        htmlContent: _text,
        fileName: entry.name,
        onSwitchToSource: () => _updateView(() => _sourceMode = true),
        onOpenInBrowser: () => unawaited(_openExternally(asBrowser: true)),
      );
    }
    if (_isMarkdown && !_sourceMode && _text != null) {
      return SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 760),
            child: DesktopRichMarkdown(content: _text!),
          ),
        ),
      );
    }
    final content = _text ?? '';
    return SingleChildScrollView(
      padding: const EdgeInsets.all(14),
      child: DesktopCodeBlock(
        code: content,
        title: entry.name,
        allowWrapToggle: true,
        showLineNumbers: true,
      ),
    );
  }
}
