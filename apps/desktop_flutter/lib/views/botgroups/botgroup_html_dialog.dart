part of '../desktop_botgroups_view.dart';

final class _AsyncGroupHtmlDialog extends StatefulWidget {
  const _AsyncGroupHtmlDialog({
    required this.fileName,
    required this.pathLabel,
    this.localFilePath,
    required this.loadHtml,
    this.onDownload,
    required this.onCommentInGroup,
  });

  final String fileName;
  final String pathLabel;
  final String? localFilePath;
  final Future<String> Function() loadHtml;
  final Future<void> Function()? onDownload;
  final ValueChanged<String> onCommentInGroup;

  @override
  State<_AsyncGroupHtmlDialog> createState() => _AsyncGroupHtmlDialogState();
}

class _AsyncGroupHtmlDialogState extends State<_AsyncGroupHtmlDialog> {
  String? _html;
  String? _error;
  bool _loading = true;
  bool _downloading = false;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    try {
      final html = await widget.loadHtml();
      if (mounted) {
        setState(() {
          _html = html;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString();
          _loading = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => DesktopHtmlPreviewDialog(
    fileName: widget.fileName,
    pathLabel: widget.pathLabel,
    htmlContent: _html,
    loading: _loading,
    error: _error,
    downloading: _downloading,
    onOpenInBrowser: (_html != null || widget.localFilePath != null)
        ? () => unawaited(
            desktopOpenHtmlInDefaultBrowser(
              localFilePath: widget.localFilePath,
              htmlContent: _html,
              fileName: widget.fileName,
            ),
          )
        : null,
    onDownload: widget.onDownload == null
        ? null
        : () async {
            if (_downloading) return;
            setState(() => _downloading = true);
            try {
              await widget.onDownload!();
            } finally {
              if (mounted) setState(() => _downloading = false);
            }
          },
    onCommentInGroup: widget.onCommentInGroup,
  );
}

extension _HtmlPreview on _DesktopBotGroupsViewState {
  Future<void> _openGroupHtmlPreview(
    BotGroupModel group,
    String url,
    String title,
  ) async {
    final trimmed = url.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      final parsed = Uri.tryParse(trimmed);
      final base = Uri.tryParse(widget.data.endpoint.baseUrl);
      // 仅对同源 Gateway URL 走内部鉴权拉取，外链交由系统浏览器打开。
      if (parsed == null ||
          base == null ||
          parsed.host != base.host ||
          parsed.port != base.port) {
        if (parsed != null) await launchUrl(parsed);
        return;
      }
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (dialogContext) => _AsyncGroupHtmlDialog(
          fileName: title,
          pathLabel: trimmed,
          loadHtml: () async {
            final client = HttpClient();
            try {
              final req = await client.getUrl(parsed);
              if (widget.data.endpoint.token.trim().isNotEmpty) {
                req.headers.set(
                  HttpHeaders.authorizationHeader,
                  'Bearer ${widget.data.endpoint.token.trim()}',
                );
              }
              final resp = await req.close();
              if (resp.statusCode != 200) {
                throw Exception('HTTP ${resp.statusCode}');
              }
              return await resp.transform(utf8.decoder).join();
            } finally {
              client.close(force: true);
            }
          },
          onDownload: isDesktopLocalEndpoint(widget.data.endpoint)
              ? null
              : () async {},
          onCommentInGroup: (comment) {
            Navigator.of(dialogContext).pop();
            _composerController.text = comment.trim().isNotEmpty
                ? comment
                : '关于 $title：';
            _composerFocus.requestFocus();
          },
        ),
      );
      return;
    }

    try {
      final resolved = await widget.data.api.resolveBotGroupFileLink(
        widget.data.endpoint,
        groupId: group.id,
        href: trimmed,
      );
      if (!mounted) return;
      final resolvedTitle = resolved.displayName.isNotEmpty
          ? resolved.displayName
          : title;
      await _showResolvedHtmlDialog(
        groupId: group.id,
        scope: resolved.scope,
        relativePath: resolved.relativePath,
        fileName: resolvedTitle,
      );
    } catch (e) {
      if (!mounted) return;
      desktopToast(context, '无法加载 HTML 预览：$e');
    }
  }

  Future<void> _openGroupHtmlAttachment(
    BotGroupModel group,
    SessionAttachmentModel attachment,
  ) async {
    final isLocal = isDesktopLocalEndpoint(widget.data.endpoint);
    final localPath = isLocal && attachment.absolutePath.trim().isNotEmpty
        ? attachment.absolutePath
        : null;
    await showDialog<void>(
      context: context,
      builder: (dialogContext) => _AsyncGroupHtmlDialog(
        fileName: attachment.originalName,
        pathLabel: attachment.relativePath,
        localFilePath: localPath,
        loadHtml: () async {
          final downloaded = await widget.data.api.downloadBotGroupAttachment(
            widget.data.endpoint,
            groupId: group.id,
            attachmentId: attachment.id,
            fileName: attachment.originalName,
          );
          try {
            return await downloaded.file.readAsString();
          } finally {
            await downloaded.dispose();
          }
        },
        onDownload: isLocal
            ? null
            : () => _downloadGroupAttachment(group, attachment),
        onCommentInGroup: (comment) {
          Navigator.of(dialogContext).pop();
          _composerController.text = comment.trim().isNotEmpty
              ? comment
              : '关于 ${attachment.originalName}：';
          _composerFocus.requestFocus();
        },
      ),
    );
  }

  Future<void> _downloadGroupAttachment(
    BotGroupModel group,
    SessionAttachmentModel attachment,
  ) async {
    try {
      final downloaded = await widget.data.api.downloadBotGroupAttachment(
        widget.data.endpoint,
        groupId: group.id,
        attachmentId: attachment.id,
        fileName: attachment.originalName,
      );
      try {
        final savePath = await FilePicker.platform.saveFile(
          dialogTitle: '保存附件',
          fileName: attachment.originalName,
        );
        if (savePath != null && savePath.isNotEmpty) {
          await downloaded.file.copy(savePath);
          if (mounted) desktopToast(context, '已保存 ${attachment.originalName}');
        }
      } finally {
        await downloaded.dispose();
      }
    } catch (e) {
      if (mounted) desktopToast(context, '下载失败：$e');
    }
  }

  Future<void> _showResolvedHtmlDialog({
    required String groupId,
    required BotGroupFileScope scope,
    required String relativePath,
    required String fileName,
  }) async {
    final isLocal = isDesktopLocalEndpoint(widget.data.endpoint);
    final group = _selectedGroup;
    final ws = group?.id == groupId ? group?.workspacePath?.trim() ?? '' : '';
    final candidatePath =
        isLocal && scope == BotGroupFileScope.workspace && ws.isNotEmpty
        ? path.normalize(path.join(ws, relativePath))
        : null;
    final localFilePath =
        candidatePath != null && File(candidatePath).existsSync()
        ? candidatePath
        : null;
    await showDialog<void>(
      context: context,
      builder: (dialogContext) => _AsyncGroupHtmlDialog(
        fileName: fileName,
        pathLabel: relativePath,
        localFilePath: localFilePath,
        loadHtml: () async {
          final doc = await widget.data.api.fetchBotGroupTextFile(
            widget.data.endpoint,
            groupId: groupId,
            scope: scope,
            path: relativePath,
          );
          return doc.markdown;
        },
        onDownload: isLocal
            ? null
            : () async {
                final downloaded = await widget.data.api.downloadBotGroupFile(
                  widget.data.endpoint,
                  groupId: groupId,
                  scope: scope,
                  path: relativePath,
                  fileName: fileName,
                );
                try {
                  final savePath = await FilePicker.platform.saveFile(
                    dialogTitle: '保存文件',
                    fileName: fileName,
                  );
                  if (savePath != null && savePath.isNotEmpty) {
                    await downloaded.file.copy(savePath);
                    if (mounted) desktopToast(context, '已保存 $fileName');
                  }
                } finally {
                  await downloaded.dispose();
                }
              },
        onCommentInGroup: (comment) {
          Navigator.of(dialogContext).pop();
          _composerController.text = comment.trim().isNotEmpty
              ? comment
              : '关于 $fileName：';
          _composerFocus.requestFocus();
        },
      ),
    );
  }
}
