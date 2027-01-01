import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'package:rcodex_protocol/models/workspace_directory_page.dart';
import '../gateway/desktop_data.dart';
import 'desktop_file_preview.dart';
import 'desktop_view_parts.dart';

/// 每次只读取当前目录的一页，切换目录后不沿用旧页内容。
Future<void> showWorkspaceBrowser(
  BuildContext context,
  DesktopData data,
  String? workspace,
) async {
  if (workspace == null || workspace.trim().isEmpty) {
    desktopToast(context, '尚未选择工作目录');
    return;
  }
  Future<WorkspaceDirectoryPageModel> load(String path, int offset) =>
      data.api.listWorkspaceDirectoryPage(
        data.endpoint,
        workspacePath: workspace,
        path: path,
        offset: offset,
        limit: 100,
      );
  var path = '';
  var offset = 0;
  var page = load(path, offset);
  await showDialog<void>(
    context: context,
    builder: (context) => Dialog(
      child: SizedBox(
        width: 620,
        height: 540,
        child: StatefulBuilder(
          builder: (context, update) {
            void open(String next, [int start = 0]) => update(() {
              path = next;
              offset = start;
              page = load(path, offset);
            });
            return Column(
              children: [
                DesktopPageHeader(
                  title: Text(
                    path.isEmpty ? workspace : path,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  actions: [
                    DesktopIconAction(
                      DesktopGlyph.refresh,
                      '刷新',
                      () => open(path, offset),
                    ),
                    DesktopIconAction(
                      DesktopGlyph.close,
                      '关闭',
                      () => Navigator.pop(context),
                    ),
                  ],
                ),
                Expanded(
                  child: FutureBuilder(
                    future: page,
                    builder: (context, snapshot) {
                      if (snapshot.connectionState != ConnectionState.done) {
                        return const Center(child: DesktopSpinner());
                      }
                      final result = snapshot.data;
                      if (result == null) {
                        return DesktopEmpty(
                          '无法读取工作目录',
                          action: DesktopButton(
                            onPressed: () => open(path, offset),
                            child: const Text('重试'),
                          ),
                        );
                      }
                      return Column(
                        children: [
                          if (path.isNotEmpty)
                            DesktopButton(
                              onPressed: () => open(result.parentPath ?? ''),
                              child: const Text('上一级'),
                            ),
                          Expanded(
                            child: result.entries.isEmpty
                                ? const DesktopEmpty('目录为空')
                                : ListView.builder(
                                    itemCount: result.entries.length,
                                    itemBuilder: (context, index) {
                                      final item = result.entries[index];
                                      return ListTile(
                                        leading: DesktopIcon(
                                          item.isDirectory
                                              ? DesktopGlyph.folder
                                              : DesktopGlyph.fileText,
                                        ),
                                        title: Text(
                                          item.name,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                        ),
                                        onTap: () async {
                                          if (item.isDirectory) {
                                            open(item.path);
                                            return;
                                          }
                                          final current = page;
                                          try {
                                            final doc = await data.api
                                                .fetchWorkspaceFile(
                                                  data.endpoint,
                                                  workspacePath: workspace,
                                                  path: item.path,
                                                );
                                            if (context.mounted &&
                                                page == current) {
                                              await DesktopTextFilePreviewDialog.show(
                                                context,
                                                fileName: item.name,
                                                filePath: item.path,
                                                content: doc.markdown,
                                                allowLocalActions: false,
                                              );
                                            }
                                          } catch (_) {
                                            if (context.mounted &&
                                                page == current) {
                                              desktopToast(
                                                context,
                                                '文件无法预览',
                                                tone: DesktopTone.danger,
                                              );
                                            }
                                          }
                                        },
                                      );
                                    },
                                  ),
                          ),
                          Row(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              if (offset > 0)
                                DesktopButton(
                                  onPressed: () =>
                                      open(path, offset - result.limit),
                                  child: const Text('上一页'),
                                ),
                              if (result.hasMore)
                                DesktopButton(
                                  onPressed: () => open(
                                    path,
                                    result.nextOffset ?? offset + result.limit,
                                  ),
                                  child: const Text('下一页'),
                                ),
                            ],
                          ),
                        ],
                      );
                    },
                  ),
                ),
              ],
            );
          },
        ),
      ),
    ),
  );
}
