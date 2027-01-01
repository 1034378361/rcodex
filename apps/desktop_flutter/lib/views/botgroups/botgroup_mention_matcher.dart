/// 群 `@` 提及最长前缀匹配与光标感知补全算法（1:1 对齐 Console `botgroup-mention-matcher.ts`）。
library;

final class BotGroupMentionTarget {
  const BotGroupMentionTarget({
    required this.botId,
    required this.name,
    this.handle,
  });

  final String botId;
  final String? handle;
  final String name;
}

final class MentionTextMatch {
  const MentionTextMatch({
    required this.start,
    required this.end,
    required this.token,
  });

  final int start;
  final int end;
  final String token;
}

final class CompiledMentionAlias {
  const CompiledMentionAlias({
    required this.lower,
    required this.endsWithAsciiWord,
  });

  final String lower;
  final bool endsWithAsciiWord;
}

final class BotGroupMentionMatcher {
  const BotGroupMentionMatcher._(this.entries);

  final List<CompiledMentionAlias> entries;
}

const allMentionAliases = ['全体成员', '所有人', 'all'];
final _allMentionSet = allMentionAliases.toSet();

final _fallbackShortTokenRe = RegExp(
  r'^([\p{L}\p{N}_.-]{1,32})',
  unicode: true,
);
final _leftBlockedCharRe = RegExp(r'[a-zA-Z0-9._%+@\-]');
final _asciiWordTailRe = RegExp(r'[a-zA-Z0-9_-]$');
final _asciiWordCharRe = RegExp(r'[a-zA-Z0-9_-]');
final _leadingAtRe = RegExp(r'^@+');
final _newlineRe = RegExp(r'[\r\n]');
final _whitespaceRe = RegExp(r'\s');
final _trailingWhitespaceRe = RegExp(r'\s$');

const _maxMentionQueryChars = 24;

bool isAllMentionToken(String token) =>
    _allMentionSet.contains(token.trim().replaceFirst(_leadingAtRe, '').toLowerCase());

/// 为群成员列表编译按长度降序的确定性 `@` 前缀匹配器（零模型开销）。
BotGroupMentionMatcher buildBotGroupMentionMatcher(
  Iterable<BotGroupMentionTarget> members,
) {
  final seenLower = <String>{};
  final rawAliases = <String>[];

  void pushAlias(String? raw) {
    final trimmed = raw?.trim();
    if (trimmed == null || trimmed.isEmpty) return;
    final lower = trimmed.toLowerCase();
    if (seenLower.add(lower)) {
      rawAliases.add(lower);
    }
  }

  for (final alias in allMentionAliases) {
    pushAlias(alias);
  }
  for (final member in members) {
    pushAlias(member.name);
    pushAlias(member.handle);
    pushAlias(member.botId);
  }

  rawAliases.sort((a, b) => b.length.compareTo(a.length));

  return BotGroupMentionMatcher._([
    for (final lower in rawAliases)
      CompiledMentionAlias(
        lower: lower,
        endsWithAsciiWord: _asciiWordTailRe.hasMatch(lower),
      ),
  ]);
}

bool _canStartMentionAt(String text, int atIndex) {
  if (atIndex <= 0) return true;
  final prev = text[atIndex - 1];
  return !_leftBlockedCharRe.hasMatch(prev);
}

MentionTextMatch? _matchMentionAt(
  String text,
  String lowerText,
  int atIndex,
  BotGroupMentionMatcher? matcher,
) {
  final start = atIndex + 1;
  if (start >= text.length) return null;

  if (matcher != null && matcher.entries.isNotEmpty) {
    for (final entry in matcher.entries) {
      if (!lowerText.startsWith(entry.lower, start)) continue;
      final end = start + entry.lower.length;
      if (entry.endsWithAsciiWord && end < text.length) {
        if (_asciiWordCharRe.hasMatch(text[end])) {
          continue;
        }
      }
      return MentionTextMatch(
        start: atIndex,
        end: end,
        token: text.substring(start, end),
      );
    }
  }

  final sliceEnd = (start + 33).clamp(start, text.length);
  final fallback = _fallbackShortTokenRe.firstMatch(
    text.substring(start, sliceEnd),
  );
  final token = fallback?.group(1);
  if (token == null || token.isEmpty) return null;
  return MentionTextMatch(
    start: atIndex,
    end: start + token.length,
    token: token,
  );
}

/// 扫描文本中全部合法 `@` 提及候选区间，排除 `foo@bar.com` 等邮箱前置误伤。
List<MentionTextMatch> findMentionMatchesInText(
  String text, [
  BotGroupMentionMatcher? matcher,
]) {
  if (text.isEmpty || !text.contains('@')) return const [];
  final matches = <MentionTextMatch>[];
  final lowerText = text.toLowerCase();
  var scanFrom = 0;

  while (scanFrom < text.length) {
    final atIndex = text.indexOf('@', scanFrom);
    if (atIndex < 0) break;
    if (!_canStartMentionAt(text, atIndex)) {
      scanFrom = atIndex + 1;
      continue;
    }
    final matched = _matchMentionAt(text, lowerText, atIndex, matcher);
    if (matched == null) {
      scanFrom = atIndex + 1;
      continue;
    }
    matches.add(matched);
    scanFrom = matched.end;
  }

  return matches;
}

/// 提取纯单个 `@成员` 行内代码包裹内的 token（长度受限且不含换行，避免误伤普通代码片段）。
String? extractInlineCodeMentionToken(String rawText) {
  final trimmed = rawText.trim();
  if (!trimmed.startsWith('@') || trimmed.length <= 1 || trimmed.length > 64) {
    return null;
  }
  if (_newlineRe.hasMatch(trimmed)) return null;
  final token = trimmed.substring(1).trim();
  return token.isNotEmpty ? token : null;
}

/// 基于光标位置提取光标前的 `@query` 触发片段。
({int atIndex, String query})? extractMentionTriggerAtCaret(
  String text, [
  int? caretPos,
]) {
  final caret = (caretPos ?? text.length).clamp(0, text.length);
  if (caret == 0) return null;

  final scanStart = (caret - (_maxMentionQueryChars + 1)).clamp(0, caret);
  for (var i = caret - 1; i >= scanStart; i--) {
    final ch = text[i];
    if (_whitespaceRe.hasMatch(ch)) return null;
    if (ch == '@') {
      if (!_canStartMentionAt(text, i)) return null;
      return (atIndex: i, query: text.substring(i + 1, caret));
    }
  }
  return null;
}

/// 在当前光标位原地替换或插入 `@成员 `，保留光标后缀文字并返回最新光标位置。
({String nextDraft, int nextCaret}) applyMentionSelectionAtCaret(
  String text,
  int? caretPos,
  String displayLabel,
) {
  final caret = (caretPos ?? text.length).clamp(0, text.length);
  final trigger = extractMentionTriggerAtCaret(text, caret);
  if (trigger != null) {
    final before = text.substring(0, trigger.atIndex);
    final after = text.substring(caret);
    final inserted = '@$displayLabel ';
    return (
      nextDraft: '$before$inserted$after',
      nextCaret: before.length + inserted.length,
    );
  }

  final before = text.substring(0, caret);
  final after = text.substring(caret);
  final sep = before.isNotEmpty && !_trailingWhitespaceRe.hasMatch(before)
      ? ' '
      : '';
  final inserted = '$sep@$displayLabel ';
  return (
    nextDraft: '$before$inserted$after',
    nextCaret: before.length + inserted.length,
  );
}
