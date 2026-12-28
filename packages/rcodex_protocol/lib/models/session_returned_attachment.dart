/// 普通会话与智能体单聊「返回附件」结构化产物契约（PATROL-80，向后兼容）。
class SessionReturnedAttachment {
  const SessionReturnedAttachment({
    required this.id,
    required this.name,
    required this.relativePath,
    required this.scope,
    required this.mimeType,
    required this.sizeBytes,
    required this.kind,
    required this.previewable,
  });

  static const int maxPerTurn = 12;
  static const int inlineDisplayThreshold = 3;

  final String id;
  final String name;
  final String relativePath;

  /// `'workspace' | 'taskbot_output'`
  final String scope;
  final String mimeType;
  final int sizeBytes;

  /// `'image' | 'document' | 'spreadsheet' | 'presentation' | 'code' | 'archive' | 'file'`
  final String kind;
  final bool previewable;

  bool get isImage => kind == 'image' || mimeType.startsWith('image/');

  /// 校验相对 POSIX 路径：拦截绝对路径、Windows 盘符、`..` 穿越与控制字符。
  static String? sanitizeRelativePath(String? raw) {
    final trimmed = raw?.trim() ?? '';
    if (trimmed.isEmpty) return null;
    if (trimmed.contains('\x00') || trimmed.contains('\\')) return null;
    if (trimmed.startsWith('/')) return null;
    if (RegExp(r'^[a-zA-Z]:').hasMatch(trimmed)) return null;
    final segments = trimmed.split('/');
    for (final seg in segments) {
      if (seg.isEmpty || seg == '.' || seg == '..') return null;
    }
    return trimmed;
  }

  static SessionReturnedAttachment? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final map = raw.cast<String, dynamic>();
    final safePath = sanitizeRelativePath(map['relativePath']?.toString());
    if (safePath == null) return null;
    final rawName = map['name']?.toString().trim() ?? '';
    final name = rawName.isNotEmpty ? rawName : safePath.split('/').last;
    final rawId = map['id']?.toString().trim() ?? '';
    final rawScope = map['scope']?.toString().trim() ?? '';
    final scope = rawScope == 'taskbot_output' ? 'taskbot_output' : 'workspace';
    final mimeType = map['mimeType']?.toString().trim().isNotEmpty == true
        ? map['mimeType'].toString().trim()
        : 'application/octet-stream';
    final sizeRaw = map['sizeBytes'];
    final sizeBytes = sizeRaw is num && sizeRaw.isFinite && sizeRaw >= 0
        ? sizeRaw.toInt()
        : 0;
    const validKinds = <String>{
      'image',
      'document',
      'spreadsheet',
      'presentation',
      'code',
      'archive',
      'file',
    };
    final rawKind = map['kind']?.toString().trim() ?? '';
    final kind = validKinds.contains(rawKind) ? rawKind : 'file';
    final previewable = map['previewable'] == true;
    return SessionReturnedAttachment(
      id: rawId.isNotEmpty ? rawId : '$scope:$safePath',
      name: name,
      relativePath: safePath,
      scope: scope,
      mimeType: mimeType,
      sizeBytes: sizeBytes,
      kind: kind,
      previewable: previewable,
    );
  }

  static List<SessionReturnedAttachment> parseList(Object? raw) {
    if (raw is! List) return const [];
    final out = <SessionReturnedAttachment>[];
    final seen = <String>{};
    for (final item in raw) {
      final parsed = tryFromJson(item);
      if (parsed == null) continue;
      final key = '${parsed.scope}:${parsed.relativePath}';
      if (!seen.add(key)) continue;
      out.add(parsed);
      if (out.length >= maxPerTurn) break;
    }
    return List<SessionReturnedAttachment>.unmodifiable(out);
  }

  static String formatSize(int bytes) {
    if (bytes <= 0) return '0 B';
    if (bytes < 1024) return '$bytes B';
    if (bytes < 1024 * 1024) {
      return '${(bytes / 1024).toStringAsFixed(bytes < 10 * 1024 ? 1 : 0)} KB';
    }
    return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
  }
}

/// 单轮返回的附件批次（附带超限折叠计数与展示策略）。
class SessionReturnedAttachmentsBatch {
  const SessionReturnedAttachmentsBatch({
    this.turnId,
    required this.attachments,
    this.truncatedCount = 0,
  });

  final String? turnId;
  final List<SessionReturnedAttachment> attachments;
  final int truncatedCount;

  bool get isEmpty => attachments.isEmpty;
  int get totalCount =>
      attachments.length + (truncatedCount > 0 ? truncatedCount : 0);
  bool get shouldCollapseByDefault =>
      attachments.length > SessionReturnedAttachment.inlineDisplayThreshold ||
      truncatedCount > 0;

  static SessionReturnedAttachmentsBatch? tryFromPayload(
    Map<String, dynamic>? payload,
  ) {
    if (payload == null) return null;
    final list = SessionReturnedAttachment.parseList(payload['attachments']);
    if (list.isEmpty) return null;
    final turnIdRaw = payload['turnId']?.toString().trim();
    final truncRaw = payload['truncatedCount'];
    final truncatedCount = truncRaw is num && truncRaw > 0
        ? truncRaw.toInt()
        : 0;
    return SessionReturnedAttachmentsBatch(
      turnId: turnIdRaw?.isNotEmpty == true ? turnIdRaw : null,
      attachments: list,
      truncatedCount: truncatedCount,
    );
  }
}

extension ReturnedFileSource on SessionReturnedAttachment {
  ({String source, String path})? get fileSource {
    final path = SessionReturnedAttachment.sanitizeRelativePath(relativePath);
    if (path == null) return null;
    if (scope == 'workspace') return (source: 'workspace', path: path);
    if (scope != 'taskbot_output') return null;
    return (
      source: 'home',
      path: path.startsWith('outputs/') ? path : 'outputs/$path',
    );
  }
}

/// 同名歧义或含目录但不匹配时保留原链接，禁止跨目录猜测。
String returnedFileHref(String href, List<SessionReturnedAttachment> files) {
  if (files.isEmpty) return href;
  final suffix =
      RegExp(
        r'(?:#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?|:\d+(?::\d+)?(?:-\d+)?)$',
        caseSensitive: false,
      ).firstMatch(href)?.group(0) ??
      '';
  final clean = href
      .substring(0, href.length - suffix.length)
      .replaceFirst(RegExp(r'^(?:\./)+'), '');
  if (SessionReturnedAttachment.sanitizeRelativePath(clean) == null ||
      RegExp(r'^[a-zA-Z][\w+.-]*:').hasMatch(clean)) {
    return href;
  }
  final exact = files
      .where(
        (a) =>
            a.relativePath == clean ||
            a.fileSource?.path == clean ||
            (a.scope == 'taskbot_output' && a.relativePath == 'outputs/$clean'),
      )
      .toList();
  final matches = exact.isNotEmpty || clean.contains('/')
      ? exact
      : files.where((a) => a.relativePath.split('/').last == clean).toList();
  final hit = matches.length == 1 ? matches.single.fileSource : null;
  return hit == null ? href : hit.path + suffix;
}
