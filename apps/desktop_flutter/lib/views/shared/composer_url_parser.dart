/// 输入框与消息气泡共享的安全 URL 解析器（严格对齐 Console `composer-urls.ts`）。
/// - 仅扫描前 `kMaxComposerUrlScanChars`（8000）字符，避免超长粘贴阻塞主线程；
/// - 最多去重提取 `kMaxComposerUrls`（5）条有效链接；
/// - 硬编码协议白名单仅放行 `http` / `https` 且要求非空主机名，彻底拦截 `file://` / `javascript:` / `data:`。
library;

const int kMaxComposerUrlScanChars = 8000;
const int kMaxComposerUrls = 5;

final RegExp _candidateUrlPattern = RegExp(
  r'(?<![\w@:/])([a-zA-Z][a-zA-Z0-9+.-]*://[^\s<>"`]+)',
  caseSensitive: false,
);

const Set<String> _trailingTrimChars = {
  '.',
  ',',
  ';',
  ':',
  '!',
  '?',
  '。',
  '，',
  '；',
  '：',
  '！',
  '？',
  '、',
  '”',
  '’',
  '】',
  '》',
  '）',
  ']',
  '}',
  "'",
  '"',
};

/// 剥离链接尾部常见的中英文标点与不配对右括号。
String _trimTrailingPunctuation(String raw) {
  var current = raw;
  while (current.isNotEmpty) {
    final last = current[current.length - 1];
    if (_trailingTrimChars.contains(last)) {
      current = current.substring(0, current.length - 1);
      continue;
    }
    if (last == ')') {
      final openCount = '('.allMatches(current).length;
      final closeCount = ')'.allMatches(current).length;
      if (closeCount > openCount) {
        current = current.substring(0, current.length - 1);
        continue;
      }
    }
    break;
  }
  return current;
}

/// 安全外链协议白名单二次校验：仅放行 `http` / `https` 且具备非空 host 的绝对 URI。
Uri? parseSafeExternalWebUrl(String rawUrl) {
  final trimmed = rawUrl.trim();
  if (trimmed.isEmpty) return null;
  final uri = Uri.tryParse(trimmed);
  if (uri == null) return null;
  final scheme = uri.scheme.toLowerCase();
  if (scheme != 'http' && scheme != 'https') return null;
  if (uri.host.trim().isEmpty) return null;
  if (!uri.hasAuthority) return null;
  return uri;
}

/// 从输入草稿中提取最多 `maxCount` 条去重后的安全 HTTP(S) URL。
List<String> extractComposerUrls(
  String text, {
  int maxScanChars = kMaxComposerUrlScanChars,
  int maxCount = kMaxComposerUrls,
}) {
  if (text.isEmpty || maxScanChars <= 0 || maxCount <= 0) {
    return const [];
  }
  final slice = text.length > maxScanChars
      ? text.substring(0, maxScanChars)
      : text;
  final results = <String>[];
  final seen = <String>{};
  for (final match in _candidateUrlPattern.allMatches(slice)) {
    final raw = match.group(1);
    if (raw == null || raw.isEmpty) continue;
    final cleaned = _trimTrailingPunctuation(raw);
    final uri = parseSafeExternalWebUrl(cleaned);
    if (uri == null) continue;
    final normalized = uri.toString();
    if (seen.add(normalized)) {
      results.add(normalized);
      if (results.length >= maxCount) break;
    }
  }
  return List<String>.unmodifiable(results);
}

/// 生成紧凑胶囊展示文案（`host + path`，省略协议头）。
String formatComposerUrlLabel(String rawUrl) {
  final uri = parseSafeExternalWebUrl(rawUrl);
  if (uri == null) return rawUrl;
  final pathPart = uri.path == '/' ? '' : uri.path;
  final portPart = uri.hasPort &&
          !((uri.scheme == 'http' && uri.port == 80) ||
              (uri.scheme == 'https' && uri.port == 443))
      ? ':${uri.port}'
      : '';
  return '${uri.host}$portPart$pathPart';
}
