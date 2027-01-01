import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as path;
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/taskbot_worklog.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'package:url_launcher/url_launcher.dart';

import '../gateway/desktop_data.dart';
import 'desktop_conversation_support.dart';
import 'desktop_media_preview.dart';
import 'desktop_view_parts.dart';

/// 本机实体的类型（文件或目录）。
enum DesktopLocalEntityKind { file, directory }

/// 本机路径解析结果（包含剥离锚点/行列后的路径、行号与实体类型）。
@immutable
final class DesktopLocalEntityResolution {
  const DesktopLocalEntityResolution({
    required this.resolvedPath,
    required this.kind,
    this.line,
  });

  final String resolvedPath;
  final DesktopLocalEntityKind kind;
  final int? line;
}

const Set<String> _blockedAutoExecuteExtensions = {
  '.sh',
  '.command',
  '.app',
  '.exe',
  '.bat',
  '.cmd',
  '.dmg',
  '.pkg',
};

const Set<String> _macPackageBundleExtensions = {
  '.app',
  '.bundle',
  '.framework',
  '.plugin',
  '.prefpane',
  '.saver',
  '.kext',
};

String _decodePercentSafely(String input) {
  if (!input.contains('%')) return input;
  return input.replaceAllMapped(RegExp(r'(?:%[0-9A-Fa-f]{2})+'), (match) {
    final token = match.group(0)!;
    try {
      return Uri.decodeComponent(token);
    } catch (_) {
      return token;
    }
  });
}

String _expandTildePath(String input, {String? homeDir}) {
  if (input != '~' && !input.startsWith('~/') && !input.startsWith('~\\')) {
    return input;
  }
  final resolvedHome =
      (homeDir?.trim().isNotEmpty == true
          ? homeDir!.trim()
          : (Platform.environment['HOME'] ??
                Platform.environment['USERPROFILE'] ??
                ''))
          .trim();
  if (resolvedHome.isEmpty) return input;
  if (input == '~') return resolvedHome;
  final suffix = input.substring(2);
  if (resolvedHome.startsWith('/')) {
    return path.posix.normalize(
      path.posix.join(resolvedHome, suffix.replaceAll('\\', '/')),
    );
  }
  return path.normalize(path.join(resolvedHome, suffix));
}

/// 解析本地/相对链接中的路径与可选 `#L10-L20` / `:line(:col)?` 行号锚点：
/// - 支持剥离尖括号/反引号包裹、`#L...` 与 `?query`；
/// - 支持 `file://` 与 `file://localhost/...` 转换为本机路径；
/// - 支持 URL 百分号解码（中文与空格）及 `~/` 家目录展开；
/// - 保留 Windows 盘符（如 `C:\...`）与协议前缀，避免被误判为 `:line`。
({String filePath, int? line}) parseDesktopFileTarget(
  String rawHref, {
  String? workspacePath,
  String? homeDir,
}) {
  var trimmed = rawHref.trim();
  if (trimmed.isEmpty) return (filePath: '', line: null);

  if ((trimmed.startsWith('<') && trimmed.endsWith('>')) ||
      (trimmed.startsWith('`') && trimmed.endsWith('`'))) {
    trimmed = trimmed.substring(1, trimmed.length - 1).trim();
  }
  if (trimmed.isEmpty) return (filePath: '', line: null);

  final hashIdx = trimmed.indexOf('#');
  int? anchorLine;
  if (hashIdx >= 0) {
    final frag = trimmed.substring(hashIdx + 1);
    trimmed = trimmed.substring(0, hashIdx);
    final lineMatch = RegExp(r'^L?(\d+)').firstMatch(frag);
    if (lineMatch != null) anchorLine = int.tryParse(lineMatch.group(1)!);
  }

  final queryIdx = trimmed.indexOf('?');
  if (queryIdx >= 0) {
    trimmed = trimmed.substring(0, queryIdx);
  }

  if (trimmed.toLowerCase().startsWith('file://')) {
    final filePathFromUri = safeFileUriToPath(trimmed);
    if (filePathFromUri != null && filePathFromUri.isNotEmpty) {
      trimmed = filePathFromUri;
    } else {
      trimmed = trimmed.replaceFirst(
        RegExp(r'^file://(?:localhost)?', caseSensitive: false),
        '',
      );
    }
  }

  trimmed = _decodePercentSafely(trimmed).trim();
  if (trimmed.isEmpty) return (filePath: '', line: null);

  final lineColMatch = RegExp(r'^(.*?):(\d+)(?::\d+)?$').firstMatch(trimmed);
  if (lineColMatch != null) {
    final prefix = lineColMatch.group(1) ?? '';
    final parsedLine = int.tryParse(lineColMatch.group(2) ?? '');
    if (prefix.isNotEmpty &&
        !prefix.endsWith('://') &&
        !(prefix.length == 1 && RegExp(r'^[A-Za-z]$').hasMatch(prefix))) {
      trimmed = prefix;
      anchorLine ??= parsedLine;
    }
  }

  trimmed = _expandTildePath(trimmed, homeDir: homeDir);

  if (trimmed.startsWith('/')) {
    return (filePath: path.posix.normalize(trimmed), line: anchorLine);
  }
  if (path.isAbsolute(trimmed)) {
    return (filePath: path.normalize(trimmed), line: anchorLine);
  }

  if (workspacePath != null && workspacePath.trim().isNotEmpty) {
    final ws = workspacePath.trim();
    final joined = ws.startsWith('/')
        ? path.posix.normalize(path.posix.join(ws, trimmed.replaceAll('\\', '/')))
        : path.normalize(path.join(ws, trimmed));
    return (filePath: joined, line: anchorLine);
  }
  return (filePath: trimmed, line: anchorLine);
}

/// 按「绝对路径优先 -> 多候选根目录」识别本机真实存在的文件或目录。
DesktopLocalEntityResolution? resolveDesktopLocalEntity(
  String rawHref, {
  List<String?> candidateRoots = const [],
  String? homeDir,
}) {
  final parsed = parseDesktopFileTarget(rawHref, homeDir: homeDir);
  final rawPath = parsed.filePath;
  if (rawPath.isEmpty) return null;

  DesktopLocalEntityResolution? checkPath(String candidate) {
    final normalized = path.normalize(candidate);
    if (File(normalized).existsSync()) {
      return DesktopLocalEntityResolution(
        resolvedPath: normalized,
        kind: DesktopLocalEntityKind.file,
        line: parsed.line,
      );
    }
    if (Directory(normalized).existsSync()) {
      return DesktopLocalEntityResolution(
        resolvedPath: normalized,
        kind: DesktopLocalEntityKind.directory,
        line: parsed.line,
      );
    }
    return null;
  }

  if (path.isAbsolute(rawPath)) {
    return checkPath(rawPath);
  }

  final seenRoots = <String>{};
  for (final root in candidateRoots) {
    final trimmedRoot = root?.trim() ?? '';
    if (trimmedRoot.isEmpty) continue;
    final normalizedRoot = path.normalize(
      _expandTildePath(trimmedRoot, homeDir: homeDir),
    );
    if (!seenRoots.add(normalizedRoot)) continue;
    final hit = checkPath(path.join(normalizedRoot, rawPath));
    if (hit != null) return hit;
  }
  return null;
}

/// 构造在系统文件管理器中定位/打开的命令行与参数（纯函数，便于跨平台单测）：
/// - macOS 统一注入 `--` 参数隔离，防止以 `-` 开头的文件名被 `open` 解析为选项；
/// - 对 `.app` / `.bundle` 等 macOS 目录包以及高危可执行后缀，即使在文件系统上是目录，
///   在 macOS 上也必须传 `['-R', '--', normalized]` 在 Finder 中高亮选中，严禁直接 `open` 启动。
({String executable, List<String> arguments}) buildDesktopRevealCommand(
  String targetPath, {
  required bool isDirectory,
  bool? isMacOS,
  bool? isWindows,
}) {
  final raw = targetPath.trim();
  final mac = isMacOS ?? Platform.isMacOS;
  final win = isWindows ?? Platform.isWindows;
  final normalized = (mac || (!win && raw.startsWith('/')))
      ? path.posix.normalize(raw)
      : path.normalize(raw);
  final treatAsFileReveal =
      !isDirectory || isDesktopBlockedAutoExecutePath(normalized);

  if (mac) {
    return (
      executable: 'open',
      arguments: treatAsFileReveal
          ? ['-R', '--', normalized]
          : ['--', normalized],
    );
  }
  if (win) {
    return (
      executable: 'explorer',
      arguments: treatAsFileReveal ? ['/select,', normalized] : [normalized],
    );
  }
  return (
    executable: 'xdg-open',
    arguments: [treatAsFileReveal ? path.dirname(normalized) : normalized],
  );
}

/// 构造调用系统默认应用打开文件的命令行与参数（纯函数，便于跨平台单测）：
/// - macOS 统一注入 `--` 参数隔离，防止 `-` 开头的文件名被解析为 flag。
({String executable, List<String> arguments}) buildDesktopOpenCommand(
  String targetPath, {
  bool? isMacOS,
  bool? isWindows,
}) {
  final raw = targetPath.trim();
  final mac = isMacOS ?? Platform.isMacOS;
  final win = isWindows ?? Platform.isWindows;
  final normalized = (mac || (!win && raw.startsWith('/')))
      ? path.posix.normalize(raw)
      : path.normalize(raw);
  if (mac) {
    return (executable: 'open', arguments: ['--', normalized]);
  }
  if (win) {
    return (executable: 'cmd', arguments: ['/c', 'start', '', normalized]);
  }
  return (executable: 'xdg-open', arguments: [normalized]);
}

/// 在系统文件管理器（Finder / Explorer / xdg-open）中定位文件或打开目录。
Future<bool> desktopRevealInFileManager(String targetPath) async {
  final normalized = path.normalize(targetPath.trim());
  if (normalized.isEmpty) return false;
  final isDir = Directory(normalized).existsSync();
  final isFile = !isDir && File(normalized).existsSync();
  if (!isDir && !isFile) return false;

  try {
    final cmd = buildDesktopRevealCommand(normalized, isDirectory: isDir);
    final res = await Process.run(cmd.executable, cmd.arguments);
    return res.exitCode == 0;
  } catch (_) {
    return false;
  }
}

/// 判断给定路径是否属于高危可执行/安装包后缀或 macOS 目录包（禁止自动拉起执行）。
bool isDesktopBlockedAutoExecutePath(String targetPath) {
  final ext = path.extension(targetPath.trim()).toLowerCase();
  return _blockedAutoExecuteExtensions.contains(ext) ||
      _macPackageBundleExtensions.contains(ext);
}

/// 调用系统默认应用打开文件；对高危可执行/安装包后缀强制降级为文件管理器定位。
/// 返回 `true` 表示直接打开，`false` 表示已降级为 Finder/资源管理器定位（或失败）。
Future<bool> desktopOpenInSystemApp(String targetPath) async {
  final normalized = path.normalize(targetPath.trim());
  if (normalized.isEmpty) return false;
  if (Directory(normalized).existsSync()) {
    await desktopRevealInFileManager(normalized);
    return false;
  }
  if (!File(normalized).existsSync()) return false;

  if (isDesktopBlockedAutoExecutePath(normalized)) {
    await desktopRevealInFileManager(normalized);
    return false;
  }

  try {
    final cmd = buildDesktopOpenCommand(normalized);
    final res = await Process.run(cmd.executable, cmd.arguments);
    return res.exitCode == 0;
  } catch (_) {
    return false;
  }
}

String _relativeToWorkspace(String resolvedPath, String? workspacePath) {
  final ws = workspacePath?.trim() ?? '';
  if (ws.isEmpty || !path.isAbsolute(resolvedPath)) return resolvedPath;
  if (path.isWithin(ws, resolvedPath)) {
    return path.relative(resolvedPath, from: ws);
  }
  return resolvedPath;
}

const int _maxBrowserHtmlBytes = 5 * 1024 * 1024;
const int _maxHtmlPreviewTempFiles = 20;
const Duration _htmlTempTtl = Duration(hours: 24);
int _htmlTempSeq = 0;

/// 远端/隔离文件临时打开缓存上限（24h TTL、最多 30 个文件、单文件 ≤ 50 MB）。
const int kMaxDesktopOpenCacheBytes = 50 * 1024 * 1024;
const int kMaxDesktopOpenCacheFiles = 30;
const Duration kDesktopOpenCacheTtl = Duration(hours: 24);
int _openCacheSeq = 0;

String _sanitizeCacheFileName(String fileName) {
  final raw = path.basename(fileName.trim());
  final cleaned = raw.replaceAll(RegExp(r'[^a-zA-Z0-9._\-\u4e00-\u9fa5]'), '_');
  if (cleaned.isEmpty || cleaned == '.' || cleaned == '..') {
    return 'file';
  }
  return cleaned;
}

/// 将远端或隔离目录文件拷贝至受控临时打开缓存（`rcodex-open-cache`）。
/// - 自动清理超过 24 小时或超出 30 个上限的旧缓存；
/// - 拒绝空文件、超过 50 MB 的文件与高危可执行后缀/macOS 目录包。
Future<File?> copyToDesktopOpenCache({
  required File sourceFile,
  required String fileName,
  Directory? tempBaseDir,
  int maxFiles = kMaxDesktopOpenCacheFiles,
  int maxBytes = kMaxDesktopOpenCacheBytes,
  Duration ttl = kDesktopOpenCacheTtl,
  DateTime? now,
}) async {
  final safeName = _sanitizeCacheFileName(fileName);
  if (isDesktopBlockedAutoExecutePath(safeName) ||
      isDesktopBlockedAutoExecutePath(sourceFile.path)) {
    return null;
  }
  if (!sourceFile.existsSync()) return null;
  final size = sourceFile.lengthSync();
  if (size <= 0 || size > maxBytes) return null;

  final cacheDir = Directory(
    path.join((tempBaseDir ?? Directory.systemTemp).path, 'rcodex-open-cache'),
  );
  if (!cacheDir.existsSync()) {
    await cacheDir.create(recursive: true);
  }

  final currentTime = now ?? DateTime.now();
  final existingFiles = <(File file, DateTime modified)>[];
  for (final entity in cacheDir.listSync(followLinks: false)) {
    if (entity is! File) continue;
    try {
      final stat = entity.statSync();
      if (currentTime.difference(stat.modified) > ttl) {
        entity.deleteSync();
      } else {
        existingFiles.add((entity, stat.modified));
      }
    } catch (_) {}
  }
  if (existingFiles.length >= maxFiles) {
    existingFiles.sort((a, b) => a.$2.compareTo(b.$2));
    final overflow = existingFiles.length - maxFiles + 1;
    for (var i = 0; i < overflow; i++) {
      try {
        existingFiles[i].$1.deleteSync();
      } catch (_) {}
    }
  }

  final ext = path.extension(safeName);
  final stem = path.basenameWithoutExtension(safeName);
  _openCacheSeq += 1;
  final targetFile = File(
    path.join(
      cacheDir.path,
      '${stem.isEmpty ? 'file' : stem}_${currentTime.millisecondsSinceEpoch}_$_openCacheSeq$ext',
    ),
  );
  await sourceFile.copy(targetFile.path);
  return targetFile;
}

/// 从 macOS LaunchServices JSON 配置中解析默认 HTTP/HTTPS 浏览器 Bundle ID（纯函数，便于单测）。
/// 避免 `.html` 默认关联被改成代码编辑器时误打开编辑器。
String? resolveMacDefaultBrowserBundleIdFromLaunchServicesJson(
  String rawJson,
) {
  try {
    final decoded = jsonDecode(rawJson);
    if (decoded is! Map) return null;
    final handlers = decoded['LSHandlers'];
    if (handlers is! List) return null;
    String? httpFallback;
    for (final item in handlers) {
      if (item is! Map) continue;
      final scheme = (item['LSHandlerURLScheme']?.toString() ?? '')
          .trim()
          .toLowerCase();
      final role = (item['LSHandlerRoleAll']?.toString() ?? '').trim();
      if (role.isEmpty) continue;
      if (scheme == 'https') return role;
      if (scheme == 'http') httpFallback ??= role;
    }
    return httpFallback;
  } catch (_) {
    return null;
  }
}

Future<String?> _resolveMacDefaultBrowserBundleId() async {
  final home = Platform.environment['HOME']?.trim() ?? '';
  if (home.isEmpty) return null;
  final plistPath = path.join(
    home,
    'Library',
    'Preferences',
    'com.apple.LaunchServices',
    'com.apple.launchservices.secure.plist',
  );
  if (!File(plistPath).existsSync()) return null;
  try {
    final res = await Process.run('plutil', [
      '-convert',
      'json',
      '-o',
      '-',
      '--',
      plistPath,
    ]);
    if (res.exitCode != 0) return null;
    return resolveMacDefaultBrowserBundleIdFromLaunchServicesJson(
      res.stdout.toString(),
    );
  } catch (_) {
    return null;
  }
}

/// 判断当前节点是否属于本机内置 Worker / 环回模式（`127.0.0.1` / `localhost` / `::1` / `0.0.0.0`），
/// 当已切换至 SSH 远程主机代理态（`activeRemoteNodeId != null && != 'local'`）时强制返回 `false`，严禁误读本机磁盘。
bool isDesktopLocalEndpoint(AuthConfig? endpoint) {
  if (endpoint == null) return false;
  final remoteNodeId = endpoint.activeRemoteNodeId?.trim() ?? '';
  if (remoteNodeId.isNotEmpty && remoteNodeId != 'local') return false;
  final raw = endpoint.baseUrl.trim();
  if (raw.isEmpty) return false;
  final host = (Uri.tryParse(raw)?.host ?? '').toLowerCase();
  return host == '127.0.0.1' ||
      host == 'localhost' ||
      host == '::1' ||
      host == '0.0.0.0';
}

/// 方案 1 安全边界：仅本机环回连接允许本机绝对路径直读与 Finder 定位，远程节点收紧直读回退。
bool shouldAllowDesktopLocalDirectRead(AuthConfig endpoint) =>
    isDesktopLocalEndpoint(endpoint);

String _sanitizeHtmlPreviewFileName(String? fileName) {
  final raw = path.basename((fileName ?? '').trim());
  final cleaned = raw.replaceAll(RegExp(r'[^a-zA-Z0-9._\-\u4e00-\u9fa5]'), '_');
  final lower = cleaned.toLowerCase();
  if (cleaned.isEmpty) return 'preview.html';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return cleaned;
  final stem = path.basenameWithoutExtension(cleaned);
  return '${stem.isEmpty ? 'preview' : stem}.html';
}

/// 准备可供默认浏览器打开的 `.html/.htm` 文件（本机直读优先，内存 HTML 落入受控临时目录并限制残留）。
Future<File?> prepareDesktopHtmlBrowserFile({
  String? localFilePath,
  String? htmlContent,
  String? fileName,
  Directory? tempBaseDir,
  int maxTempFiles = _maxHtmlPreviewTempFiles,
  int maxHtmlBytes = _maxBrowserHtmlBytes,
}) async {
  final rawLocal = localFilePath?.trim() ?? '';
  if (rawLocal.isNotEmpty) {
    final normalized = path.normalize(rawLocal);
    final ext = path.extension(normalized).toLowerCase();
    if ((ext == '.html' || ext == '.htm') &&
        !isDesktopBlockedAutoExecutePath(normalized)) {
      final existing = File(normalized);
      if (existing.existsSync()) {
        return existing;
      }
    }
  }

  if (htmlContent == null || htmlContent.isEmpty) return null;
  final bytes = utf8.encode(htmlContent);
  if (bytes.length > maxHtmlBytes) {
    return null;
  }

  final previewDir = Directory(
    path.join((tempBaseDir ?? Directory.systemTemp).path, 'rcodex-html-preview'),
  );
  if (!previewDir.existsSync()) {
    await previewDir.create(recursive: true);
  }

  // 清理过期或超出数量上限的历史预览文件，防止临时目录无限膨胀
  final now = DateTime.now();
  final existingFiles = <(File file, DateTime modified)>[];
  for (final entity in previewDir.listSync(followLinks: false)) {
    if (entity is! File) continue;
    try {
      final stat = entity.statSync();
      if (now.difference(stat.modified) > _htmlTempTtl) {
        entity.deleteSync();
      } else {
        existingFiles.add((entity, stat.modified));
      }
    } catch (_) {}
  }
  if (existingFiles.length >= maxTempFiles) {
    existingFiles.sort((a, b) => a.$2.compareTo(b.$2));
    final overflow = existingFiles.length - maxTempFiles + 1;
    for (var i = 0; i < overflow; i++) {
      try {
        existingFiles[i].$1.deleteSync();
      } catch (_) {}
    }
  }

  final safeName = _sanitizeHtmlPreviewFileName(fileName);
  final stem = path.basenameWithoutExtension(safeName);
  final ext = path.extension(safeName);
  _htmlTempSeq += 1;
  final outFile = File(
    path.join(
      previewDir.path,
      '${stem}_${now.millisecondsSinceEpoch}_$_htmlTempSeq$ext',
    ),
  );
  await outFile.writeAsBytes(bytes, flush: true);
  return outFile;
}

/// 在系统默认浏览器中打开 HTML 视觉稿（本机 `.html/.htm` 文件直开，内存/远端 HTML 写入受控临时文件后打开）。
Future<bool> desktopOpenHtmlInDefaultBrowser({
  String? localFilePath,
  String? htmlContent,
  String? fileName,
  Directory? tempBaseDir,
  Future<bool> Function(Uri uri)? uriLauncher,
}) async {
  final target = await prepareDesktopHtmlBrowserFile(
    localFilePath: localFilePath,
    htmlContent: htmlContent,
    fileName: fileName,
    tempBaseDir: tempBaseDir,
  );
  if (target == null) return false;
  final uri = Uri.file(target.path);
  try {
    final launched = uriLauncher != null
        ? await uriLauncher(uri)
        : await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (launched) return true;
  } catch (_) {}

  if (uriLauncher != null) return false;
  try {
    if (Platform.isMacOS) {
      final browserBundleId = await _resolveMacDefaultBrowserBundleId();
      if (browserBundleId != null && browserBundleId.isNotEmpty) {
        final byBrowser = await Process.run('open', [
          '-b',
          browserBundleId,
          '--',
          target.path,
        ]);
        if (byBrowser.exitCode == 0) return true;
      }
      final res = await Process.run('open', ['--', target.path]);
      return res.exitCode == 0;
    }
    if (Platform.isWindows) {
      final res = await Process.run('cmd', ['/c', 'start', '', target.path]);
      return res.exitCode == 0;
    }
    final res = await Process.run('xdg-open', [target.path]);
    return res.exitCode == 0;
  } catch (_) {
    return false;
  }
}

/// 本地文件统一右键菜单动作类型。
enum DesktopLocalFileMenuAction {
  preview,
  openInBrowser,
  openInDefaultApp,
  revealInFileManager,
  copyPath,
}

/// 构造本地文件右键菜单项列表（纯函数，严格按统一顺序与高危后缀安全防呆生成）。
List<
  ({
    DesktopLocalFileMenuAction action,
    String label,
    DesktopGlyph icon,
    bool enabled,
  })
>
buildDesktopLocalFileContextMenuItems({
  required String filePath,
  bool isDirectory = false,
  bool? isHtml,
  bool hasPreview = false,
  bool allowLocalSystemActions = true,
  bool? isMacOS,
}) {
  final normalized = filePath.trim();
  final blocked = isDesktopBlockedAutoExecutePath(normalized);
  final ext = path.extension(normalized).toLowerCase();
  final htmlFile = isHtml ?? (ext == '.html' || ext == '.htm');
  final mac = isMacOS ?? Platform.isMacOS;

  return [
    if (hasPreview)
      (
        action: DesktopLocalFileMenuAction.preview,
        label: '预览',
        icon: DesktopGlyph.fileText,
        enabled: true,
      ),
    if (allowLocalSystemActions && !isDirectory && htmlFile)
      (
        action: DesktopLocalFileMenuAction.openInBrowser,
        label: '在默认浏览器中打开',
        icon: DesktopGlyph.globe,
        enabled: true,
      ),
    if (allowLocalSystemActions && (!isDirectory || blocked))
      (
        action: DesktopLocalFileMenuAction.openInDefaultApp,
        label: blocked ? '用默认应用打开（高危格式已禁启）' : '用默认应用打开',
        icon: DesktopGlyph.open,
        enabled: !blocked,
      ),
    if (allowLocalSystemActions)
      (
        action: DesktopLocalFileMenuAction.revealInFileManager,
        label: mac ? '在 Finder 中显示' : '在文件管理器中显示',
        icon: DesktopGlyph.folderOpen,
        enabled: normalized.isNotEmpty,
      ),
    (
      action: DesktopLocalFileMenuAction.copyPath,
      label: '复制路径',
      icon: DesktopGlyph.copy,
      enabled: normalized.isNotEmpty,
    ),
  ];
}

/// 弹出桌面端本地文件统一右键上下文菜单，并严格执行高危可执行包安全防呆。
Future<void> showDesktopLocalFileContextMenu(
  BuildContext context,
  Offset globalPosition, {
  required String filePath,
  bool isDirectory = false,
  bool? isHtml,
  VoidCallback? onPreview,
  bool allowLocalSystemActions = true,
  String? htmlFallbackContent,
  String? htmlFileName,
}) async {
  final overlayBox =
      Overlay.maybeOf(context)?.context.findRenderObject() as RenderBox?;
  if (overlayBox == null || !overlayBox.hasSize) return;
  final items = buildDesktopLocalFileContextMenuItems(
    filePath: filePath,
    isDirectory: isDirectory,
    isHtml: isHtml,
    hasPreview: onPreview != null,
    allowLocalSystemActions: allowLocalSystemActions,
  );
  if (items.isEmpty) return;

  final tokens = RcodexDesktopTokens.of(context);
  final position = RelativeRect.fromRect(
    Rect.fromLTWH(globalPosition.dx, globalPosition.dy, 1, 1),
    Offset.zero & overlayBox.size,
  );
  final selected = await showMenu<DesktopLocalFileMenuAction>(
    context: context,
    position: position,
    color: tokens.surfaceL4,
    shape: RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(DesktopRadius.lg),
    ),
    items: [
      for (final item in items)
        PopupMenuItem<DesktopLocalFileMenuAction>(
          value: item.action,
          enabled: item.enabled,
          height: 32,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              DesktopIcon(
                item.icon,
                size: 14,
                color: item.enabled ? tokens.textSecondary : tokens.textMuted,
              ),
              const SizedBox(width: 8),
              Text(
                item.label,
                style: DesktopType.caption.copyWith(
                  color: item.enabled ? tokens.textPrimary : tokens.textMuted,
                ),
              ),
            ],
          ),
        ),
    ],
  );
  if (selected == null || !context.mounted) return;

  switch (selected) {
    case DesktopLocalFileMenuAction.preview:
      onPreview?.call();
    case DesktopLocalFileMenuAction.openInBrowser:
      final opened = await desktopOpenHtmlInDefaultBrowser(
        localFilePath: filePath,
        htmlContent: htmlFallbackContent,
        fileName: htmlFileName ?? path.basename(filePath),
      );
      if (context.mounted && !opened) {
        desktopToast(context, '未能在默认浏览器中打开：$filePath');
      }
    case DesktopLocalFileMenuAction.openInDefaultApp:
      // 二次安全防呆兜底：严禁直接拉起高危可执行格式或 macOS 目录包
      if (isDesktopBlockedAutoExecutePath(filePath)) {
        await desktopRevealInFileManager(filePath);
        if (context.mounted) {
          desktopToast(context, '出于安全策略，已改为在文件管理器中定位。');
        }
        return;
      }
      final opened = await desktopOpenInSystemApp(filePath);
      if (context.mounted && !opened) {
        desktopToast(context, '无法使用默认应用打开：$filePath');
      }
    case DesktopLocalFileMenuAction.revealInFileManager:
      final revealed = await desktopRevealInFileManager(filePath);
      if (context.mounted && !revealed) {
        desktopToast(context, '未在本地找到路径：$filePath');
      }
    case DesktopLocalFileMenuAction.copyPath:
      await Clipboard.setData(ClipboardData(text: filePath));
      if (context.mounted) desktopToast(context, '已复制路径');
  }
}

/// 会话、智能体与协作群消息中的文件链接直达预览入口：
/// - 优先按绝对路径与多候选根目录识别本机真实文件/目录（支持群外全路径）；
/// - 目录直接交由 Finder/资源管理器打开；
/// - 本机文件按图片 / HTML / 只读文本（<=512KB）/ 系统应用（含高危脚本降级定位）直达处理；
/// - 本机缺失时再按 `section` 尝试通过 Gateway 文件接口拉取预览，或回退检查器。
Future<void> desktopOpenTargetFilePreview(
  BuildContext context, {
  required DesktopData data,
  required DesktopSection section,
  required String ownerId,
  required String rawHref,
  String? label,
  String? workspacePath,
  List<String?> candidateRoots = const [],
  VoidCallback? onFallbackInspect,
}) async {
  final allowLocalDirectRead = shouldAllowDesktopLocalDirectRead(data.endpoint);
  final mergedRoots = <String?>[
    if (workspacePath != null && workspacePath.trim().isNotEmpty) workspacePath,
    ...candidateRoots,
  ];
  final localEntity = allowLocalDirectRead
      ? resolveDesktopLocalEntity(rawHref, candidateRoots: mergedRoots)
      : null;
  final target = parseDesktopFileTarget(rawHref, workspacePath: workspacePath);
  final resolved = localEntity?.resolvedPath ?? target.filePath;
  final line = localEntity?.line ?? target.line;

  if (resolved.isEmpty) {
    onFallbackInspect?.call();
    return;
  }

  if (allowLocalDirectRead &&
      localEntity?.kind == DesktopLocalEntityKind.directory) {
    final opened = await desktopRevealInFileManager(resolved);
    if (context.mounted) {
      desktopToast(
        context,
        opened ? '已打开目录：$resolved' : '无法打开目录：$resolved',
      );
    }
    return;
  }

  final fileName = (label?.trim().isNotEmpty == true)
      ? label!.trim()
      : path.basename(resolved);
  final ext = path.extension(resolved).toLowerCase();
  const imageExts = {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp'};

  if (imageExts.contains(ext)) {
    final localFile = allowLocalDirectRead ? File(resolved) : null;
    if (localFile != null && localFile.existsSync()) {
      await DesktopImagePreviewDialog.show(
        context,
        title: fileName,
        imageProvider: FileImage(localFile),
      );
      return;
    }
    if (section == DesktopSection.sessions) {
      try {
        final downloaded = await desktopSharedApi(data).downloadSessionFile(
          data.endpoint,
          sessionId: ownerId,
          path: _relativeToWorkspace(resolved, workspacePath),
        );
        if (!context.mounted) {
          await downloaded.dispose();
          return;
        }
        try {
          await DesktopImagePreviewDialog.show(
            context,
            title: fileName,
            imageProvider: FileImage(downloaded.file),
          );
        } finally {
          await downloaded.dispose();
        }
        return;
      } catch (_) {}
    }
    if (context.mounted) onFallbackInspect?.call();
    return;
  }

  if (ext == '.html' || ext == '.htm') {
    String? htmlContent;
    String? loadError;
    final localFile = allowLocalDirectRead ? File(resolved) : null;
    final hasLocalFile = localFile != null && localFile.existsSync();
    try {
      if (hasLocalFile) {
        if (localFile.lengthSync() > 2 * 1024 * 1024) {
          loadError = 'HTML 文件超过 2 MB 预览上限，请使用本地应用打开。';
        } else {
          htmlContent = await localFile.readAsString();
        }
      } else if (section == DesktopSection.bots ||
          section == DesktopSection.sessions) {
        htmlContent = await _fetchRemoteTextFile(
          data: data,
          section: section,
          ownerId: ownerId,
          pathArg: _relativeToWorkspace(resolved, workspacePath),
        );
      } else {
        loadError = '未找到本地 HTML 文件：$resolved';
      }
    } catch (error) {
      loadError = '读取 HTML 失败：$error';
    }
    if (!context.mounted) return;
    final isLocal = isDesktopLocalEndpoint(data.endpoint);
    await DesktopHtmlPreviewDialog.show(
      context,
      fileName: fileName,
      pathLabel: resolved,
      htmlContent: htmlContent,
      error: loadError,
      onOpenInBrowser: hasLocalFile || (htmlContent?.isNotEmpty ?? false)
          ? () => unawaited(
              desktopOpenHtmlInDefaultBrowser(
                localFilePath: hasLocalFile ? resolved : null,
                htmlContent: htmlContent,
                fileName: fileName,
              ),
            )
          : null,
      onDownload: isLocal ? null : onFallbackInspect,
    );
    return;
  }

  final localFile = allowLocalDirectRead ? File(resolved) : null;
  if (localFile != null && localFile.existsSync()) {
    if (localFile.lengthSync() > 512 * 1024) {
      final openedDirect = await desktopOpenInSystemApp(resolved);
      if (context.mounted) {
        desktopToast(
          context,
          openedDirect
              ? '文件超过 512 KB，已使用系统应用打开。'
              : '出于安全策略，已为您在文件管理器中定位该文件。',
        );
      }
      return;
    }

    try {
      final textContent = await localFile.readAsString();
      if (!context.mounted) return;
      await DesktopTextFilePreviewDialog.show(
        context,
        fileName: fileName,
        filePath: resolved,
        content: textContent,
        line: line,
        onOpenInspector: onFallbackInspect,
      );
      return;
    } catch (_) {
      // 非 UTF-8 / 二进制文档转交系统应用或 Finder 定位
      final openedDirect = await desktopOpenInSystemApp(resolved);
      if (context.mounted) {
        desktopToast(
          context,
          openedDirect
              ? '已使用系统应用打开：$fileName'
              : '出于安全策略或格式限制，已在文件管理器中定位该文件。',
        );
      }
      return;
    }
  }

  String? textContent;
  if (section == DesktopSection.bots || section == DesktopSection.sessions) {
    try {
      textContent = await _fetchRemoteTextFile(
        data: data,
        section: section,
        ownerId: ownerId,
        pathArg: _relativeToWorkspace(resolved, workspacePath),
      );
    } catch (_) {
      textContent = null;
    }
  }

  if (!context.mounted) return;
  if (textContent == null) {
    desktopToast(context, '未找到本地文件：$resolved');
    onFallbackInspect?.call();
    return;
  }

  final relativeArg = _relativeToWorkspace(resolved, workspacePath);
  VoidCallback? remoteOpenInSystemApp;
  if (section == DesktopSection.sessions &&
      !isDesktopBlockedAutoExecutePath(fileName)) {
    var opening = false;
    remoteOpenInSystemApp = () {
      if (opening) return;
      opening = true;
      unawaited(() async {
        try {
          final downloaded = await desktopSharedApi(data).downloadSessionFile(
            data.endpoint,
            sessionId: ownerId,
            path: relativeArg,
          );
          try {
            final cached = await copyToDesktopOpenCache(
              sourceFile: downloaded.file,
              fileName: fileName,
            );
            if (cached == null) {
              if (context.mounted) {
                desktopToast(context, '该文件超出临时打开限制或被安全策略拦截，请下载后查看。');
              }
              return;
            }
            final ok = await desktopOpenInSystemApp(cached.path);
            if (!ok && context.mounted) {
              desktopToast(context, '无法使用默认应用打开：$fileName');
            }
          } finally {
            await downloaded.dispose();
          }
        } catch (error) {
          if (context.mounted) {
            desktopToast(context, '打开失败：$error');
          }
        } finally {
          opening = false;
        }
      }());
    };
  }

  await DesktopTextFilePreviewDialog.show(
    context,
    fileName: fileName,
    filePath: resolved,
    content: textContent,
    line: line,
    allowLocalActions: allowLocalDirectRead,
    onOpenInspector: onFallbackInspect,
    onOpenInSystemApp: remoteOpenInSystemApp,
  );
}

Future<String?> _fetchRemoteTextFile({
  required DesktopData data,
  required DesktopSection section,
  required String ownerId,
  required String pathArg,
}) async {
  final api = desktopSharedApi(data);
  if (section == DesktopSection.bots) {
    try {
      final doc = await api.fetchTaskBotTextFile(
        data.endpoint,
        botId: ownerId,
        scope: TaskBotFileScope.workspace,
        path: pathArg,
      );
      return doc.markdown;
    } catch (_) {
      final doc = await api.fetchTaskBotTextFile(
        data.endpoint,
        botId: ownerId,
        scope: TaskBotFileScope.home,
        path: pathArg,
      );
      return doc.markdown;
    }
  }
  final doc = await api.fetchSessionTextFile(
    data.endpoint,
    sessionId: ownerId,
    path: pathArg,
  );
  return doc.markdown;
}

/// 文本/代码/Markdown 文件直达只读预览弹窗（支持 `line` 目标行高亮与自动定位夹紧）。
final class DesktopTextFilePreviewDialog extends StatefulWidget {
  const DesktopTextFilePreviewDialog({
    super.key,
    required this.fileName,
    required this.filePath,
    required this.content,
    this.line,
    this.allowLocalActions = true,
    this.onOpenInspector,
    this.onOpenInSystemApp,
  });

  final String fileName;
  final String filePath;
  final String content;
  final int? line;
  final bool allowLocalActions;
  final VoidCallback? onOpenInspector;
  final VoidCallback? onOpenInSystemApp;

  static Future<void> show(
    BuildContext context, {
    required String fileName,
    required String filePath,
    required String content,
    int? line,
    bool allowLocalActions = true,
    VoidCallback? onOpenInspector,
    VoidCallback? onOpenInSystemApp,
  }) => showDialog<void>(
    context: context,
    builder: (context) => DesktopTextFilePreviewDialog(
      fileName: fileName,
      filePath: filePath,
      content: content,
      line: line,
      allowLocalActions: allowLocalActions,
      onOpenInspector: onOpenInspector,
      onOpenInSystemApp: onOpenInSystemApp,
    ),
  );

  @override
  State<DesktopTextFilePreviewDialog> createState() =>
      _DesktopTextFilePreviewDialogState();
}

final class _DesktopTextFilePreviewDialogState
    extends State<DesktopTextFilePreviewDialog> {
  static const double _codeLineHeight = 20.0;
  final ScrollController _verticalScroll = ScrollController();

  late List<String> _lines;
  int? _clampedLine;

  @override
  void initState() {
    super.initState();
    _syncLines();
    _scheduleScrollToTargetLine();
  }

  @override
  void didUpdateWidget(covariant DesktopTextFilePreviewDialog oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.content != widget.content || oldWidget.line != widget.line) {
      _syncLines();
      _scheduleScrollToTargetLine();
    }
  }

  @override
  void dispose() {
    _verticalScroll.dispose();
    super.dispose();
  }

  void _syncLines() {
    _lines = widget.content.split('\n');
    final rawLine = widget.line;
    if (rawLine == null || _lines.isEmpty) {
      _clampedLine = null;
      return;
    }
    _clampedLine = rawLine.clamp(1, _lines.length);
  }

  void _scheduleScrollToTargetLine() {
    final target = _clampedLine;
    if (target == null) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_verticalScroll.hasClients) return;
      final viewportHeight = _verticalScroll.position.viewportDimension;
      final rawOffset = (target - 1) * _codeLineHeight - viewportHeight * 0.35;
      final clampedOffset = rawOffset.clamp(
        0.0,
        _verticalScroll.position.maxScrollExtent,
      );
      _verticalScroll.jumpTo(clampedOffset);
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final viewport = MediaQuery.sizeOf(context);
    final ext = path
        .extension(widget.fileName)
        .toLowerCase()
        .replaceFirst('.', '');
    final isMarkdown = ext == 'md' || ext == 'markdown';
    final hasLocal =
        widget.allowLocalActions && File(widget.filePath).existsSync();
    final targetLine = _clampedLine;

    return Dialog(
      backgroundColor: tokens.surfaceL4,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(DesktopRadius.xxl),
      ),
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxWidth: math.min(920, viewport.width * 0.88),
          maxHeight: math.min(720, viewport.height * 0.84),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 10, 12, 10),
              child: Row(
                children: [
                  DesktopIcon(
                    DesktopGlyph.fileDiff,
                    size: 15,
                    color: tokens.textMuted,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Row(
                          children: [
                            Flexible(
                              child: Text(
                                widget.fileName,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: DesktopType.ui.copyWith(
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                            if (targetLine != null) ...[
                              const SizedBox(width: 8),
                              DesktopMetaText('第 $targetLine 行'),
                            ],
                          ],
                        ),
                        Text(
                          widget.filePath,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: DesktopType.micro.copyWith(
                            color: tokens.textMuted,
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (hasLocal || widget.onOpenInSystemApp != null) ...[
                    if (!isDesktopBlockedAutoExecutePath(widget.filePath)) ...[
                      DesktopButton(
                        height: 28,
                        kind: DesktopButtonKind.secondary,
                        onPressed:
                            widget.onOpenInSystemApp ??
                            () => unawaited(
                              desktopOpenInSystemApp(widget.filePath),
                            ),
                        child: const Text('用默认应用打开', style: DesktopType.caption),
                      ),
                      const SizedBox(width: 6),
                    ],
                  ],
                  if (hasLocal) ...[
                    DesktopButton(
                      height: 28,
                      kind: DesktopButtonKind.secondary,
                      onPressed: () => unawaited(
                        desktopRevealInFileManager(widget.filePath),
                      ),
                      child: Text(
                        Platform.isMacOS ? '在 Finder 中显示' : '在文件管理器中显示',
                        style: DesktopType.caption,
                      ),
                    ),
                    const SizedBox(width: 6),
                  ],
                  if (widget.onOpenInspector != null) ...[
                    DesktopButton(
                      height: 28,
                      kind: DesktopButtonKind.secondary,
                      onPressed: () {
                        Navigator.of(context).pop();
                        widget.onOpenInspector!();
                      },
                      child: const Text('工作区详情', style: DesktopType.caption),
                    ),
                    const SizedBox(width: 6),
                  ],
                  DesktopIconAction(
                    DesktopGlyph.close,
                    '关闭',
                    () => Navigator.of(context).pop(),
                  ),
                ],
              ),
            ),
            Divider(height: 1, color: tokens.drawerHairline),
            Expanded(
              child: isMarkdown
                  ? SingleChildScrollView(
                      controller: _verticalScroll,
                      padding: const EdgeInsets.all(14),
                      child: DesktopRichMarkdown(content: widget.content),
                    )
                  : targetLine != null
                  ? _buildHighlightedCodeView(tokens, targetLine)
                  : SingleChildScrollView(
                      controller: _verticalScroll,
                      padding: const EdgeInsets.all(14),
                      child: DesktopCodeBlock(
                        code: widget.content,
                        language: ext.isEmpty ? null : ext,
                        title: widget.fileName,
                        allowWrapToggle: true,
                        showLineNumbers: true,
                        spanBuilder: (src, base, brightness) =>
                            DesktopCodeSyntaxHighlighter(
                              base,
                              brightness: brightness,
                            ).format(src),
                      ),
                    ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildHighlightedCodeView(RcodexDesktopTokens tokens, int targetLine) {
    final numberWidth = math.max(36.0, '${_lines.length}'.length * 9.0 + 16.0);
    final baseStyle = DesktopType.code.copyWith(
      fontSize: 12.5,
      height: _codeLineHeight / 12.5,
      color: tokens.textPrimary,
    );
    return SingleChildScrollView(
      controller: _verticalScroll,
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: SelectionArea(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (var i = 0; i < _lines.length; i++)
                _buildHighlightedLineRow(
                  tokens: tokens,
                  lineNumber: i + 1,
                  text: _lines[i],
                  isHighlighted: i + 1 == targetLine,
                  numberWidth: numberWidth,
                  baseStyle: baseStyle,
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildHighlightedLineRow({
    required RcodexDesktopTokens tokens,
    required int lineNumber,
    required String text,
    required bool isHighlighted,
    required double numberWidth,
    required TextStyle baseStyle,
  }) {
    return Container(
      key: ValueKey('preview-line-$lineNumber'),
      height: _codeLineHeight,
      constraints: const BoxConstraints(minWidth: 640),
      padding: const EdgeInsets.only(right: 16),
      decoration: BoxDecoration(
        color: isHighlighted ? tokens.primary.withValues(alpha: 0.14) : null,
        border: Border(
          left: BorderSide(
            color: isHighlighted ? tokens.primary : Colors.transparent,
            width: 3,
          ),
        ),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          SizedBox(
            width: numberWidth,
            child: Padding(
              padding: const EdgeInsets.only(right: 10),
              child: Text(
                '$lineNumber',
                textAlign: TextAlign.right,
                style: baseStyle.copyWith(
                  color: isHighlighted ? tokens.primary : tokens.textMuted,
                  fontWeight: isHighlighted ? FontWeight.w600 : FontWeight.w400,
                ),
              ),
            ),
          ),
          Text(text, style: baseStyle),
        ],
      ),
    );
  }
}
