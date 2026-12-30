import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as p;

import '../../../l10n/app_text.dart';
import '../../../utils/app_haptics.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/botgroups/botgroup_file_actions.dart';
import '../state/curated_files.dart';

const _channel = MethodChannel('rcodex/image_gallery');

// 系统分享面板返回时接收方可能尚未读取，保留独立副本，下次分享时清除过期副本。
Future<void> shareGroupFile(File file, String name) async {
  final path = await _channel.invokeMethod<String>('getSaveCacheDirectory');
  if (path == null) throw StateError('cache');
  final root = Directory(path);
  final cutoff = DateTime.now().subtract(const Duration(hours: 24));
  await for (final entry in root.list(followLinks: false)) {
    if (entry is Directory &&
        p.basename(entry.path).startsWith('group-share-')) {
      try {
        if ((await entry.stat()).modified.isBefore(cutoff)) {
          await entry.delete(recursive: true);
        }
      } on FileSystemException {
        /* 下次重试 */
      }
    }
  }
  final folder = await root.createTemp('group-share-');
  try {
    final clean = p
        .basename(name.replaceAll('\\', '/'))
        .replaceAll(RegExp(r'[\x00-\x1f]'), '_');
    final target = p.join(
      folder.path,
      {'', '.', '..'}.contains(clean) ? 'file' : clean,
    );
    await file.copy(target);
    final shared = await _channel.invokeMethod<bool>('shareGroupFile', {
      'path': target,
    });
    if (shared != true) throw StateError('share');
  } catch (_) {
    await folder.delete(recursive: true);
    rethrow;
  }
}

Future<void> fileShortcuts(
  BuildContext context,
  CuratedFilesApi api,
  CuratedFile file,
  ValueChanged<String>? quote,
) async {
  AppHaptics.confirm();
  final action = await showAppModalBottomSheet<String>(
    context: context,
    isScrollControlled: true,
    builder: (sheet) {
      Widget entry(String id, IconData icon, String title) => ListTile(
        leading: Icon(icon),
        title: Text(sheet.tr(title)),
        onTap: () => Navigator.pop(sheet, id),
      );
      return SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (quote != null) entry('quote', Icons.format_quote, '引用到群聊'),
            entry('download', Icons.download_outlined, '下载'),
            entry('share', Icons.share_outlined, '分享'),
          ],
        ),
      );
    },
  );
  if (!context.mounted || action == null) return;
  if (action == 'quote') {
    final label = context.tr(file.attachment ? '群附件' : '交付物');
    Navigator.pop(context);
    quote?.call('[$label] ${file.reference}');
    return;
  }
  final error = context.tr('下载文件失败');
  final failed = context.tr('分享失败，请重试');
  await downloadAndSaveBotGroupBinary(
    context,
    fileName: file.name,
    download: (cancel, progress) => api.download(file, cancel, progress, error),
    saveFile: action != 'share'
        ? null
        : (name, download) async {
            try {
              await shareGroupFile(download.file, name);
            } catch (_) {
              throw Exception(failed);
            }
            return false; // 分享成功无需提示「文件已保存」。
          },
  );
}
