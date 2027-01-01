import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'package:desktop_drop/desktop_drop.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as path;
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/models/session_file_link.dart';
import 'package:rcodex_protocol/models/user_plugin.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import '../desktop_file_preview.dart';
import '../desktop_media_preview.dart';
import '../desktop_view_parts.dart';
import 'botgroup_file_upload.dart';

part 'botgroup_file_tree.dart';
part 'botgroup_file_preview.dart';
part 'botgroup_file_viewer.dart';

/// 群文件三域浏览器抽屉（交付物 / 工作区 / 群附件）。
final class DesktopBotGroupFilesSheet extends StatefulWidget {
  const DesktopBotGroupFilesSheet({
    super.key,
    required this.api,
    required this.endpoint,
    required this.group,
    this.initialScope,
    this.initialPath = '',
    this.initialSelectedPath = '',
    required this.onClose,
  });

  final GatewayApi api;
  final AuthConfig endpoint;
  final BotGroupModel group;
  final BotGroupFileScope? initialScope;
  final String initialPath;
  final String initialSelectedPath;
  final VoidCallback onClose;

  @override
  State<DesktopBotGroupFilesSheet> createState() =>
      _DesktopBotGroupFilesSheetState();
}

typedef _Entry = BotGroupFileEntryModel;
typedef _Scope = BotGroupFileScope;

class _DesktopBotGroupFilesSheetState extends State<DesktopBotGroupFilesSheet> {
  bool get bound => widget.group.workspacePath?.trim().isNotEmpty == true;
  bool get writable => scope != _Scope.attachments;
  late _Scope scope;
  String destination = '';
  bool collapsed = false, source = false;
  _Entry? selected;
  _Viewer? viewer;
  Future<List<_Viewer>>? availableViewers;
  final listings = <String, BotGroupDirectoryListingModel>{};
  final errors = <String, String>{};
  final pending = <String, Object>{};
  final expanded = <String>{};
  final downloading = <String>{};
  int generation = 0, previewRevision = 0, treeRevision = 0;
  String pendingSelectPath = '';
  final highlights = <String>{};
  Timer? clearHighlights;
  bool uploading = false, cancel = false;
  int done = 0, total = 0;
  String? uploadError;
  String retryPath = '';
  final failed = <String>[];
  void _updateView(VoidCallback change) => setState(change);
  @override
  void initState() {
    super.initState();
    reset(
      widget.initialScope,
      widget.initialPath,
      selectedFilePath: widget.initialSelectedPath,
    );
  }

  @override
  void didUpdateWidget(DesktopBotGroupFilesSheet old) {
    super.didUpdateWidget(old);
    if (old.group.id != widget.group.id ||
        old.group.workspacePath != widget.group.workspacePath ||
        old.group.worktreeMode != widget.group.worktreeMode ||
        old.endpoint != widget.endpoint ||
        old.initialScope != widget.initialScope ||
        old.initialPath != widget.initialPath ||
        old.initialSelectedPath != widget.initialSelectedPath) {
      reset(
        widget.initialScope,
        widget.initialPath,
        selectedFilePath: widget.initialSelectedPath,
      );
    }
  }

  @override
  void dispose() {
    clearHighlights?.cancel();
    super.dispose();
  }

  void reset(_Scope? value, String directory, {String selectedFilePath = ''}) {
    generation++;
    clearHighlights?.cancel();
    highlights.clear();
    failed.clear();
    uploadError = null;
    uploading = false;
    scope = value == _Scope.deliverables && !bound
        ? _Scope.workspace
        : value ?? _Scope.workspace;
    destination = '';
    collapsed = false;
    selected = null;
    pendingSelectPath = '';
    downloading.clear();
    expanded.clear();
    if (directory.isNotEmpty && validGroupPath(directory)) {
      for (final segment in directory.split('/')) {
        destination = path.posix.join(destination, segment);
        expanded.add(destination);
      }
    }
    final targetFile = selectedFilePath.trim();
    if (targetFile.isNotEmpty && validGroupPath(targetFile)) {
      pendingSelectPath = targetFile;
      final parent = path.posix.dirname(targetFile);
      if (parent != '.' && parent.isNotEmpty) {
        var walk = '';
        for (final segment in parent.split('/')) {
          walk = walk.isEmpty ? segment : path.posix.join(walk, segment);
          expanded.add(walk);
        }
        if (destination.isEmpty) destination = parent;
      }
    }
    refresh();
  }

  Future<void> refresh() async {
    availableViewers = null;
    viewer = null;
    listings.clear();
    pending.clear();
    errors.clear();
    previewRevision++;
    final revision = ++treeRevision;
    final queue = ['', ...expanded];
    for (var offset = 0; offset < queue.length; offset += 4) {
      if (!mounted || revision != treeRevision) return;
      await Future.wait(queue.skip(offset).take(4).map(load));
    }
    if (!mounted || revision != treeRevision || pendingSelectPath.isEmpty) {
      return;
    }
    final target = pendingSelectPath;
    pendingSelectPath = '';
    final rawParent = path.posix.dirname(target);
    final parentKey = rawParent == '.' ? '' : rawParent;
    final entries = listings[parentKey]?.entries ?? const <_Entry>[];
    for (final entry in entries) {
      if (entry.path == target && !entry.isDirectory) {
        open(entry);
        break;
      }
    }
  }

  void collapseTree() => setState(() {
    expanded.clear();
    if (!uploading) destination = '';
  });
  void toggleFolder(String folder) {
    setState(() {
      if (!uploading) destination = folder;
      if (!expanded.remove(folder)) {
        expanded.add(folder);
        if (!listings.containsKey(folder) && !pending.containsKey(folder)) {
          load(folder);
        }
      }
    });
  }

  Future<void> load(String directory) async {
    final ticket = Object();
    setState(() {
      pending[directory] = ticket;
      errors.remove(directory);
    });
    try {
      final result = await widget.api.fetchBotGroupFiles(
        widget.endpoint,
        widget.group.id,
        scope: scope,
        path: directory,
      );
      if (mounted && pending[directory] == ticket) listings[directory] = result;
    } catch (error) {
      if (mounted && pending[directory] == ticket) errors[directory] = '$error';
    } finally {
      if (mounted && pending[directory] == ticket) {
        setState(() => pending.remove(directory));
      }
    }
  }

  void open(_Entry entry, {bool asSource = false, _Viewer? plugin}) {
    viewer = plugin;
    if (plugin != null) collapsed = true;
    setState(() {
      selected = entry;
      source = asSource;
      previewRevision++;
      if (MediaQuery.sizeOf(context).width < 640 || _html(entry) && !source) {
        collapsed = true;
      }
    });
  }

  Future<void> download(_Entry entry) async {
    final ticket = generation;
    if (downloading.contains(entry.path)) return;
    setState(() => downloading.add(entry.path));
    try {
      final localName = path.basename(entry.name);
      final result = await widget.api.downloadBotGroupFile(
        widget.endpoint,
        groupId: widget.group.id,
        scope: scope,
        path: entry.path,
        fileName: localName,
      );
      try {
        if (!mounted || ticket != generation) return;
        final target = await FilePicker.platform.saveFile(
          dialogTitle: '保存文件',
          fileName: localName,
        );
        if (target != null && target.isNotEmpty) {
          await result.file.copy(target);
          if (mounted) desktopToast(context, '已保存 $localName');
        }
      } finally {
        await result.dispose();
      }
    } catch (error) {
      if (mounted) desktopToast(context, '下载失败：$error');
    } finally {
      if (mounted && ticket == generation) {
        setState(() => downloading.remove(entry.path));
      }
    }
  }

  Future<void> pick() async {
    final ticket = generation, folder = destination;
    final result = await FilePicker.platform.pickFiles(allowMultiple: true);
    if (!mounted || ticket != generation || result == null) return;
    await upload(result.paths.whereType<String>().toList(), folder);
  }

  Future<void> upload(List<String> paths, String folder) async {
    if (!writable || uploading || paths.isEmpty) return;
    final ticket = generation;
    setState(() {
      uploading = true;
      uploadError = null;
      cancel = false;
      done = 0;
      total = paths.length;
      failed.clear();
      retryPath = folder;
      destination = folder;
    });
    for (final local in paths) {
      if (cancel || !mounted || ticket != generation) break;
      try {
        final relative = await uploadGroupFile(
          widget.api,
          widget.endpoint,
          widget.group.id,
          scope,
          folder,
          File(local),
        );
        if (!mounted || ticket != generation) return;
        highlights.add(relative);
      } catch (error) {
        if (!mounted || ticket != generation) return;
        failed.add(local);
        uploadError = '$error';
      }
      setState(() => done++);
    }
    if (!mounted || ticket != generation) return;
    setState(() => uploading = false);
    if (done > failed.length) {
      if (folder.isNotEmpty) expanded.add(folder);
      load(folder);
      clearHighlights?.cancel();
      clearHighlights = Timer(const Duration(milliseconds: 3500), () {
        if (mounted) setState(highlights.clear);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final width = MediaQuery.sizeOf(context).width,
        narrow = width < 640,
        tokens = RcodexDesktopTokens.of(context);
    final scopes = {
      _Scope.workspace: (
        bound ? '工作区' : '交付目录',
        DesktopGlyph.folderOpen,
        bound ? widget.group.workspacePath! : '群独立交付工作区（无需绑定会话或代码仓库）',
      ),
      if (bound)
        _Scope.deliverables: (
          '交付物',
          DesktopGlyph.fileText,
          '群独立交付目录（交互稿、视觉原型与方案文档，与代码仓隔离）',
        ),
      _Scope.attachments: ('群附件', DesktopGlyph.paperclip, '群聊上传附件（可直接预览或下载）'),
    };
    final actions = Wrap(
      spacing: 6,
      runSpacing: 4,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        DesktopSegmentedControl<_Scope>(
          value: scope,
          onChanged: (next) {
            if (!uploading && next != scope) reset(next, '');
          },
          options: [
            for (final option in scopes.entries)
              (
                value: option.key,
                label: option.value.$1,
                icon: DesktopIcon(option.value.$2, size: 13),
              ),
          ],
        ),
        DesktopButton.icon(
          tooltip: collapsed ? '展开文件列表' : '收起文件列表',
          onPressed: () => setState(() => collapsed = !collapsed),
          child: const DesktopIcon(DesktopGlyph.sidebar),
        ),
        if (writable)
          DesktopButton(
            height: 28,
            kind: DesktopButtonKind.secondary,
            onPressed: uploading ? null : pick,
            child: const Row(
              mainAxisSize: MainAxisSize.min,
              spacing: 4,
              children: [
                DesktopIcon(DesktopGlyph.arrowUp, size: 14),
                Text('上传文件'),
              ],
            ),
          ),
        DesktopButton.icon(
          tooltip: '刷新目录',
          onPressed: refresh,
          child: const DesktopIcon(DesktopGlyph.refresh),
        ),
      ],
    );
    final entry = selected;
    return DesktopSheetShell(
      width: narrow ? width : math.min(width * .92, 1152),
      onClose: widget.onClose,
      header: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: 8,
        children: [
          Row(
            spacing: 6,
            children: [
              const Text('群文件', style: DesktopType.ui),
              Flexible(
                child: Container(
                  constraints: const BoxConstraints(maxWidth: 176),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 6,
                    vertical: 2,
                  ),
                  decoration: BoxDecoration(
                    color: tokens.muted,
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Text(
                    widget.group.name,
                    style: DesktopType.caption,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ),
              if (width >= 820) ...[const Spacer(), actions],
            ],
          ),
          if (width < 820) actions,
          Text(
            scopes[scope]!.$3,
            style: DesktopType.code.copyWith(
              color: tokens.textMuted,
              fontSize: 12,
            ),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
          Row(
            children: [
              Expanded(
                child: Text(
                  writable ? '上传至 ./$destination' : '当前目录只读',
                  style: DesktopType.caption,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (writable && destination.isNotEmpty)
                DesktopButton(
                  height: 24,
                  onPressed: uploading
                      ? null
                      : () => setState(() => destination = ''),
                  child: const Text('根目录'),
                ),
              if (uploading) ...[
                Text('$done/$total'),
                DesktopButton(
                  height: 24,
                  onPressed: cancel
                      ? null
                      : () => setState(() => cancel = true),
                  child: const Text('取消剩余'),
                ),
              ] else if (failed.isNotEmpty)
                DesktopButton(
                  height: 24,
                  onPressed: () => upload([...failed], retryPath),
                  child: const Text('重试失败项'),
                ),
            ],
          ),
          if (uploading) LinearProgressIndicator(value: done / total),
          if (uploadError != null)
            Text(
              uploadError!,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: DesktopType.caption.copyWith(
                color: tokens.semantic(DesktopTone.danger).foreground,
              ),
            ),
        ],
      ),
      body: Row(
        children: [
          if (!collapsed)
            if (narrow)
              Expanded(child: _FileTree(this))
            else
              SizedBox(width: 320, child: _FileTree(this)),
          if (!narrow || collapsed)
            Expanded(
              child: ColoredBox(
                color: tokens.surfaceL0,
                child: entry == null
                    ? const Center(
                        child: Padding(
                          padding: EdgeInsets.all(24),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            spacing: 8,
                            children: [
                              DesktopIcon(DesktopGlyph.fileText, size: 28),
                              Text('选择左侧文件查看或下载'),
                              Text(
                                '支持直接阅读 Markdown、代码与图片，或一键下载 PPT、PDF、Excel、Word 等交付文件。',
                                textAlign: TextAlign.center,
                                style: DesktopType.caption,
                              ),
                            ],
                          ),
                        ),
                      )
                    : _FilePreview(
                        key: ValueKey((generation, previewRevision)),
                        sheet: this,
                        entry: entry,
                      ),
              ),
            ),
        ],
      ),
    );
  }
}
