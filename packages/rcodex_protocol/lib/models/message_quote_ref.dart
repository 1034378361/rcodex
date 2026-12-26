/// 统一跨端「引用回复」结构（PATROL-60：普通会话 / 智能体 / 协作群共用，向后兼容）。
class MessageQuoteRef {
  const MessageQuoteRef({
    required this.messageId,
    this.seq,
    required this.senderRole,
    this.senderName,
    required this.excerpt,
  });

  static const int maxExcerptChars = 240;
  static const int maxSenderNameChars = 40;

  final String messageId;
  final int? seq;

  /// `'user' | 'assistant' | 'bot'`
  final String senderRole;
  final String? senderName;
  final String excerpt;

  /// 规范化纯文本摘录：剥离代码块/多余换行与常见 Markdown 标记，硬截断 <= 240 字；
  /// 纯图片/纯附件消息提供优雅占位，绝不返回空引用条。
  static String normalizeExcerpt(
    String raw, {
    int maxChars = maxExcerptChars,
    bool hasImageAttachment = false,
    String? firstAttachmentName,
    bool isEnglish = false,
  }) {
    final cleaned = raw
        .replaceAll(RegExp(r'```[\s\S]*?```'), ' ')
        .replaceAll(RegExp(r'`([^`]*)`'), r'$1')
        .replaceAll(RegExp(r'!\[[^\]]*\]\([^)]*\)'), ' ')
        .replaceAll(RegExp(r'\[([^\]]+)\]\([^)]*\)'), r'$1')
        .replaceAll(RegExp(r'(^|\n)\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+)'), ' ')
        .replaceAll(RegExp(r'\s+'), ' ')
        .trim();

    if (cleaned.isEmpty) {
      if (hasImageAttachment) {
        return isEnglish ? '[Image]' : '[图片]';
      }
      final file = firstAttachmentName?.trim() ?? '';
      if (file.isNotEmpty) {
        return isEnglish ? '[File] $file' : '[文件] $file';
      }
      return isEnglish ? '[Message]' : '[消息]';
    }
    if (cleaned.length <= maxChars) return cleaned;
    return '${cleaned.substring(0, maxChars - 1).trimRight()}…';
  }

  static String? normalizeSenderName(String? raw) {
    final trimmed = raw?.trim() ?? '';
    if (trimmed.isEmpty) return null;
    if (trimmed.length <= maxSenderNameChars) return trimmed;
    return trimmed.substring(0, maxSenderNameChars);
  }

  static MessageQuoteRef? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final map = raw.cast<String, dynamic>();
    final messageId = map['messageId']?.toString().trim() ?? '';
    final seqRaw = map['seq'];
    final seq = seqRaw is num ? seqRaw.toInt() : null;
    if (messageId.isEmpty && (seq == null || seq <= 0)) return null;
    final roleRaw = map['senderRole']?.toString().trim() ?? '';
    final senderRole = (roleRaw == 'user' || roleRaw == 'assistant' || roleRaw == 'bot')
        ? roleRaw
        : 'assistant';
    final excerpt = normalizeExcerpt(map['excerpt']?.toString() ?? '');
    return MessageQuoteRef(
      messageId: messageId.isNotEmpty ? messageId : '$seq',
      seq: seq != null && seq > 0 ? seq : null,
      senderRole: senderRole,
      senderName: normalizeSenderName(map['senderName']?.toString()),
      excerpt: excerpt,
    );
  }

  Map<String, dynamic> toJson() => <String, dynamic>{
    'messageId': messageId,
    if (seq != null && seq! > 0) 'seq': seq,
    'senderRole': senderRole,
    if (senderName != null && senderName!.isNotEmpty) 'senderName': senderName,
    'excerpt': normalizeExcerpt(excerpt),
  };
}
