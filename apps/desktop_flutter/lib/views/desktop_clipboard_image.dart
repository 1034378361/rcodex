import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:path/path.dart' as path;

const int kMaxClipboardImageBytes = 20 * 1024 * 1024;
const Duration kClipboardProcessTimeout = Duration(seconds: 5);

const Set<String> _supportedPasteImageExts = {
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.bmp',
  '.svg',
  '.avif',
  '.ico',
};

final RegExp _dataImageBase64Re = RegExp(
  r'^data:image/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$',
  caseSensitive: false,
);

typedef ClipboardReader = Future<ClipboardData?> Function(String format);
typedef ClipboardProcessRunner =
    Future<ProcessResult> Function(String executable, List<String> arguments);

/// 默认剪贴板子进程执行器：显式按 UTF-8 解码 stdout/stderr，
/// 避免中文 Windows 默认 GBK/CP936 导致 PowerShell UTF-8 输出路径乱码。
Future<ProcessResult> _defaultClipboardProcessRunner(
  String executable,
  List<String> arguments,
) => Process.run(
  executable,
  arguments,
  stdoutEncoding: utf8,
  stderrEncoding: utf8,
);

/// 判断按键事件是否为粘贴快捷键（macOS 为 Cmd+V，其他平台为 Ctrl+V）。
bool isClipboardPasteShortcut(KeyEvent event, {bool? isMacOS}) {
  if (event is! KeyDownEvent || event.logicalKey != LogicalKeyboardKey.keyV) {
    return false;
  }
  final mac = isMacOS ?? Platform.isMacOS;
  final keyboard = HardwareKeyboard.instance;
  return mac
      ? keyboard.isMetaPressed && !keyboard.isControlPressed
      : keyboard.isControlPressed && !keyboard.isMetaPressed;
}

/// Finder 复制单个图片文件时，系统剪贴板的纯文本槽位通常会携带该图片的文件名（如 `screenshot.png`）
/// 或 `data:image/...`；此类单行文本需放行给原生剪贴板检测，避免被当成普通文本早退。
bool _looksLikeImageClipboardText(String raw) {
  final trimmed = raw.trim();
  if (trimmed.isEmpty || trimmed.contains('\n') || trimmed.contains('\r')) {
    return false;
  }
  if (trimmed.startsWith('data:image/') || trimmed.startsWith('blob:')) {
    return true;
  }
  final ext = path.extension(trimmed).toLowerCase();
  return _supportedPasteImageExts.contains(ext);
}

const String _appleScriptExtractClipboardImage = '''
on run argv
  set pngPath to item 1 of argv
  set tiffPath to item 2 of argv
  set jpgPath to item 3 of argv
  try
    set imgData to the clipboard as «class PNGf»
    set f to open for access POSIX file pngPath with write permission
    write imgData to f
    close access f
    return "png"
  end try
  try
    set tiffData to the clipboard as «class TIFF»
    set f to open for access POSIX file tiffPath with write permission
    write tiffData to f
    close access f
    return "tiff"
  end try
  try
    set jpgData to the clipboard as «class JPEG»
    set f to open for access POSIX file jpgPath with write permission
    write jpgData to f
    close access f
    return "jpg"
  end try
  try
    set fileRef to the clipboard as «class furl»
    return "file:" & (POSIX path of fileRef)
  end try
  return "none"
end run
''';

String _escapePowerShellSingleQuoted(String value) =>
    value.replaceAll("'", "''");

String _buildWindowsClipboardImageScript(String pngPath) {
  final escaped = _escapePowerShellSingleQuoted(pngPath);
  return '''
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
if ([System.Windows.Forms.Clipboard]::ContainsImage()) {
  \$img = [System.Windows.Forms.Clipboard]::GetImage()
  if (\$null -ne \$img) {
    \$img.Save('$escaped', [System.Drawing.Imaging.ImageFormat]::Png)
    \$img.Dispose()
    Write-Output 'png'
    exit 0
  }
}
if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {
  \$files = [System.Windows.Forms.Clipboard]::GetFileDropList()
  if (\$null -ne \$files -and \$files.Count -eq 1) {
    Write-Output ('file:' + \$files[0])
    exit 0
  }
}
Write-Output 'none'
''';
}

/// 尝试从系统剪贴板提取图片并落盘为临时文件（或返回 Finder / 资源管理器复制的单图路径）。
/// 若剪贴板包含非空普通文本（非单行图片文件名/data URI），直接返回 `null` 以便走正常文本粘贴。
Future<String?> tryExtractClipboardImagePath({
  ClipboardReader? readClipboard,
  ClipboardProcessRunner? runProcess,
  Directory? tempDir,
  bool? isMacOS,
  bool? isWindows,
  Duration timeout = kClipboardProcessTimeout,
}) async {
  final mac = isMacOS ?? (isWindows == true ? false : Platform.isMacOS);
  final win = isWindows ?? (isMacOS == true ? false : Platform.isWindows);
  if (!mac && !win) return null;

  final clipboard = readClipboard ?? Clipboard.getData;
  final plain = await clipboard(Clipboard.kTextPlain);
  final plainText = plain?.text ?? '';
  if (plainText.isNotEmpty && !_looksLikeImageClipboardText(plainText)) {
    return null;
  }

  final dir = tempDir ?? Directory.systemTemp;
  final stamp = DateTime.now().microsecondsSinceEpoch;
  final dataMatch = _dataImageBase64Re.firstMatch(plainText.trim());
  if (dataMatch != null) {
    final extRaw = dataMatch.group(1)!.toLowerCase();
    final ext = extRaw == 'jpeg' ? 'jpg' : extRaw;
    final b64 = dataMatch.group(2)!;
    final dataOutPath = path.join(dir.path, 'rcodex-paste-$stamp.$ext');
    try {
      final bytes = Uri.parse(plainText.trim()).data?.contentAsBytes();
      if (bytes != null &&
          bytes.isNotEmpty &&
          bytes.length <= kMaxClipboardImageBytes) {
        await File(dataOutPath).writeAsBytes(bytes, flush: true);
        return _validateAndCleanupTemp(dataOutPath);
      }
      if (b64.isNotEmpty) {
        // 已由 UriData 解析兜底
      }
    } catch (_) {
      _deleteIfExists(dataOutPath);
    }
  }

  final runner = runProcess ?? _defaultClipboardProcessRunner;
  final pngPath = path.join(dir.path, 'rcodex-paste-$stamp.png');

  if (win) {
    try {
      final res = await runner('powershell', [
        '-NoProfile',
        '-NonInteractive',
        '-STA',
        '-Command',
        _buildWindowsClipboardImageScript(pngPath),
      ]).timeout(timeout);
      final out = res.stdout.toString().trim();
      if (out == 'png') {
        return _validateAndCleanupTemp(pngPath);
      }
      if (out.startsWith('file:')) {
        final filePath = out.substring('file:'.length).trim();
        final ext = path.extension(filePath).toLowerCase();
        if (_supportedPasteImageExts.contains(ext)) {
          // 资源管理器文件为原文件，校验失败时只拒绝返回，不删除用户原文件。
          return _isValidImageFile(filePath) ? filePath : null;
        }
      }
      _deleteIfExists(pngPath);
    } catch (_) {
      _deleteIfExists(pngPath);
    }
    return null;
  }

  final tiffPath = path.join(dir.path, 'rcodex-paste-$stamp.tiff');
  final jpgPath = path.join(dir.path, 'rcodex-paste-$stamp.jpg');

  try {
    final res = await runner('osascript', [
      '-e',
      _appleScriptExtractClipboardImage,
      '--',
      pngPath,
      tiffPath,
      jpgPath,
    ]).timeout(timeout);

    final out = res.stdout.toString().trim();
    if (out == 'png') {
      return _validateAndCleanupTemp(pngPath);
    }
    if (out == 'jpg') {
      return _validateAndCleanupTemp(jpgPath);
    }
    if (out == 'tiff') {
      final tiffFile = File(tiffPath);
      if (await tiffFile.exists()) {
        try {
          final conv = await runner('sips', [
            '-s',
            'format',
            'png',
            tiffPath,
            '--out',
            pngPath,
          ]).timeout(timeout);
          if (conv.exitCode == 0) {
            return _validateAndCleanupTemp(pngPath);
          }
          _deleteIfExists(pngPath);
        } finally {
          _deleteIfExists(tiffPath);
        }
      }
      return null;
    }
    if (out.startsWith('file:')) {
      final filePath = out.substring('file:'.length).trim();
      final ext = path.extension(filePath).toLowerCase();
      if (_supportedPasteImageExts.contains(ext)) {
        // Finder 文件为原文件，校验失败时只拒绝返回，不删除用户原文件。
        return _isValidImageFile(filePath) ? filePath : null;
      }
    }
  } catch (_) {
    _deleteIfExists(pngPath);
    _deleteIfExists(tiffPath);
    _deleteIfExists(jpgPath);
  }
  return null;
}

bool _isValidImageFile(String candidatePath) {
  final file = File(candidatePath);
  if (!file.existsSync()) return false;
  final len = file.lengthSync();
  return len > 0 && len <= kMaxClipboardImageBytes;
}

String? _validateAndCleanupTemp(String tempFilePath) {
  if (_isValidImageFile(tempFilePath)) return tempFilePath;
  _deleteIfExists(tempFilePath);
  return null;
}

void _deleteIfExists(String filePath) {
  try {
    final file = File(filePath);
    if (file.existsSync()) {
      file.deleteSync();
    }
  } catch (_) {}
}

/// 若粘贴图片（如 Finder 复制图片文件、data:image/...;base64 或 blob:...）导致输入框被系统额外写入了
/// 文件名或图片 URI，仅当本次新增片段符合图片剪贴板标记时，将其回退为粘贴前的文本与光标位置，避免误清已有草稿。
void revertPastedFilenameIfNeeded({
  required TextEditingController controller,
  required String textBeforePaste,
  required TextSelection selectionBeforePaste,
  required String extractedImagePath,
}) {
  final current = controller.text;
  if (current == textBeforePaste) return;

  var prefixLen = 0;
  final minLen = current.length < textBeforePaste.length
      ? current.length
      : textBeforePaste.length;
  while (prefixLen < minLen &&
      current.codeUnitAt(prefixLen) == textBeforePaste.codeUnitAt(prefixLen)) {
    prefixLen++;
  }

  var suffixLen = 0;
  while (suffixLen < minLen - prefixLen &&
      current.codeUnitAt(current.length - 1 - suffixLen) ==
          textBeforePaste.codeUnitAt(textBeforePaste.length - 1 - suffixLen)) {
    suffixLen++;
  }

  final insertedEnd = current.length - suffixLen;
  if (insertedEnd <= prefixLen) return;
  final inserted = current.substring(prefixLen, insertedEnd);
  final fileName = path.basename(extractedImagePath);

  if (inserted.trim() == fileName || _looksLikeImageClipboardText(inserted)) {
    controller.value = TextEditingValue(
      text: textBeforePaste,
      selection: selectionBeforePaste,
    );
  }
}
