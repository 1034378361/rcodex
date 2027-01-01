/// 「待你拍板」问题解析与选项决策匹配算法（1:1 对齐 Console `botgroup-ask-user-parser.ts` 与 `botgroup-ask-user-decision.ts`）。
library;

final class ParsedAskUserOption {
  const ParsedAskUserOption({
    required this.key,
    required this.label,
    required this.isSubQuestion,
  });

  final String key;
  final String label;

  /// 是否属于反问/子问题而非可直接发送的答案选项（如以 ? / ？ 结尾）。
  final bool isSubQuestion;

  ParsedAskUserOption copyWith({
    String? key,
    String? label,
    bool? isSubQuestion,
  }) => ParsedAskUserOption(
    key: key ?? this.key,
    label: label ?? this.label,
    isSubQuestion: isSubQuestion ?? this.isSubQuestion,
  );
}

final class ParsedAskUserDecision {
  const ParsedAskUserDecision({
    required this.prompt,
    required this.options,
    required this.interactiveChoices,
  });

  final String prompt;
  final List<ParsedAskUserOption> options;

  /// 当所有条目均非子问题且 >= 2 项（或后端显式提供 options）时，视为可直接点击拍板的选项集。
  final bool interactiveChoices;
}

final _trailingPunctRe = RegExp(r'[;；。\s]+$');
final _questionTailRe = RegExp(r'[?？]\s*$');
final _lineItemRe = RegExp(r'^(?:(\d+|[A-Fa-f])\s*[.、)）]|[-•*])\s+(.+)$');
final _inlineMarkerRe = RegExp(r'(?:^|[\s:：;；。？?])([1-6])\s*[)）.、]\s*');
final _leadingSepRe = RegExp(r'^[:：;；。？?]');

String _cleanOptionText(String raw) =>
    raw.trim().replaceAll(_trailingPunctRe, '').trim();

bool _looksLikeQuestion(String text) => _questionTailRe.hasMatch(text.trim());

/// 从后端显式 `meta.askUserOptions` 或历史/纯文本 `meta.askUserQuestion` 中解析拍板问题与编号选项。
ParsedAskUserDecision parseAskUserDecision(
  String? rawQuestion, [
  Object? rawOptions,
]) {
  final question = rawQuestion?.trim() ?? '';

  // 1. 优先使用后端显式解析出的结构化 options
  if (rawOptions is Iterable) {
    final explicit = rawOptions
        .map((item) => item is String ? _cleanOptionText(item) : '')
        .where((s) => s.isNotEmpty)
        .take(6)
        .toList(growable: false);
    if (explicit.isNotEmpty) {
      return ParsedAskUserDecision(
        prompt: question,
        options: [
          for (var i = 0; i < explicit.length; i++)
            ParsedAskUserOption(
              key: '${i + 1}',
              label: explicit[i],
              isSubQuestion: false,
            ),
        ],
        interactiveChoices: true,
      );
    }
  }

  if (question.isEmpty) {
    return const ParsedAskUserDecision(
      prompt: '',
      options: [],
      interactiveChoices: false,
    );
  }

  // 2. 尝试解析多行编号列表（如 "1. ...\n2. ..." / "A. ...\nB. ..."）
  final lines = question
      .split(RegExp(r'\r?\n'))
      .map((line) => line.trim())
      .where((line) => line.isNotEmpty)
      .toList(growable: false);
  final multiLinePrompt = <String>[];
  final multiLineOptions = <ParsedAskUserOption>[];
  var seenOption = false;

  for (final line in lines) {
    final match = _lineItemRe.firstMatch(line);
    if (match != null) {
      seenOption = true;
      final rawBody = match.group(2) ?? '';
      final label = _cleanOptionText(rawBody);
      if (label.isNotEmpty && multiLineOptions.length < 6) {
        final rawKey = match.group(1);
        multiLineOptions.add(
          ParsedAskUserOption(
            key: rawKey != null && rawKey.isNotEmpty
                ? rawKey.toUpperCase()
                : '${multiLineOptions.length + 1}',
            label: label,
            isSubQuestion: _looksLikeQuestion(rawBody),
          ),
        );
      }
    } else if (!seenOption) {
      multiLinePrompt.add(line);
    } else if (multiLineOptions.isNotEmpty) {
      final last = multiLineOptions.last;
      final merged = _cleanOptionText('${last.label} $line');
      multiLineOptions[multiLineOptions.length - 1] = last.copyWith(
        label: merged,
        isSubQuestion: _looksLikeQuestion(merged),
      );
    }
  }

  if (multiLineOptions.length >= 2) {
    final allSubQuestions = multiLineOptions.every((item) => item.isSubQuestion);
    return ParsedAskUserDecision(
      prompt: multiLinePrompt.join('\n').trim(),
      options: List.unmodifiable(multiLineOptions),
      interactiveChoices: !allSubQuestions,
    );
  }

  // 3. 尝试解析行内编号列表（如 "请管理员拍板：1）... 2）..."）
  final markers = <({String num, int start, int bodyStart})>[];
  for (final match in _inlineMarkerRe.allMatches(question)) {
    final fullMatch = match.group(0) ?? '';
    final num = match.group(1);
    if (num == null || num.isEmpty) continue;
    final trimmedStart = fullMatch.trimLeft();
    final leadingLen = fullMatch.length - trimmedStart.length;
    final sepOffset = _leadingSepRe.hasMatch(trimmedStart) ? 1 : 0;
    markers.add((
      num: num,
      start: match.start + leadingLen + sepOffset,
      bodyStart: match.end,
    ));
  }

  // 仅当编号从 1 开始严格递增且至少 2 项时才切分，避免误切正文中的版本号/日期数字。
  if (markers.length >= 2 && markers.first.num == '1') {
    final sequential = <({String num, int start, int bodyStart})>[];
    for (final marker in markers) {
      if (int.tryParse(marker.num) == sequential.length + 1) {
        sequential.add(marker);
      }
    }
    if (sequential.length >= 2) {
      final prompt = question.substring(0, sequential.first.start).trim();
      final inlineOptions = <ParsedAskUserOption>[];
      for (var i = 0; i < sequential.length; i++) {
        final marker = sequential[i];
        final end = i + 1 < sequential.length
            ? sequential[i + 1].start
            : question.length;
        final rawBody = question.substring(marker.bodyStart, end).trim();
        final label = _cleanOptionText(rawBody);
        if (label.isNotEmpty) {
          inlineOptions.add(
            ParsedAskUserOption(
              key: marker.num,
              label: label,
              isSubQuestion: _looksLikeQuestion(rawBody),
            ),
          );
        }
      }
      if (inlineOptions.length >= 2) {
        final allQuestions = inlineOptions.every((item) => item.isSubQuestion);
        return ParsedAskUserDecision(
          prompt: prompt,
          options: List.unmodifiable(inlineOptions),
          interactiveChoices: !allQuestions,
        );
      }
    }
  }

  return ParsedAskUserDecision(
    prompt: question,
    options: const [],
    interactiveChoices: false,
  );
}

final _schemePrefixRe = RegExp(
  r'^((?:选择方案|Option)\s*[A-Za-z0-9_.-]+\s*[：:]\s*)',
  caseSensitive: false,
);
final _structuredChoiceRe = RegExp(
  r'(?:选择方案|Option)\s*([A-Za-z0-9_.-]+)',
  caseSensitive: false,
);
final _prefixKeyRe = RegExp(r'^([1-6A-Fa-f])(?:[\s.、)）:：]|$)');
final _tailSeparatorRe = RegExp(r'^[\s\r\n，,。.!！;；:：（）()\[\]【】-]');
final _whitespaceCollapseRe = RegExp(r'\s+');
final _colonNormalizeRe = RegExp(r'\s*[:：]\s*');
final _leadingPunctTrimRe = RegExp(r'^[\s，,。.!！;；:：-]+');

/// 构造拍板预设选项的标准回复文本。
String buildAskOptionReplyText(ParsedAskUserOption option) =>
    '选择方案 ${option.key}：${option.label}';

/// 判定当前编辑草稿相对初始预设模板是否发生过实质修改。
bool isAskOptionDraftDirty(String draft, String baseTemplate) =>
    draft.trim() != baseTemplate.trim();

enum SwitchAskOptionDraftStatus { switched, confirmNeeded }

final class SwitchAskOptionDraftResult {
  const SwitchAskOptionDraftResult({
    required this.status,
    required this.nextBaseTemplate,
    this.nextDraft,
  });

  final SwitchAskOptionDraftStatus status;
  final String nextBaseTemplate;
  final String? nextDraft;
}

/// 切换预设选项时的草稿保护逻辑，绝不静默清空用户已重写的草稿。
SwitchAskOptionDraftResult switchAskOptionDraft({
  required String currentDraft,
  required String currentBaseTemplate,
  required ParsedAskUserOption nextOption,
}) {
  final nextBaseTemplate = buildAskOptionReplyText(nextOption);

  if (!isAskOptionDraftDirty(currentDraft, currentBaseTemplate)) {
    return SwitchAskOptionDraftResult(
      status: SwitchAskOptionDraftStatus.switched,
      nextDraft: nextBaseTemplate,
      nextBaseTemplate: nextBaseTemplate,
    );
  }

  if (currentBaseTemplate.isNotEmpty &&
      currentDraft.startsWith(currentBaseTemplate)) {
    final tail = currentDraft.substring(currentBaseTemplate.length);
    if (tail.isEmpty || _tailSeparatorRe.hasMatch(tail)) {
      return SwitchAskOptionDraftResult(
        status: SwitchAskOptionDraftStatus.switched,
        nextDraft: '$nextBaseTemplate$tail',
        nextBaseTemplate: nextBaseTemplate,
      );
    }
  }

  final prefixMatch = _schemePrefixRe.firstMatch(currentDraft);
  if (prefixMatch != null) {
    final prefixEnd = prefixMatch.end;
    final remainder = currentDraft.substring(prefixEnd).trim();
    if (remainder.isNotEmpty) {
      final nextPrefix = '选择方案 ${nextOption.key}：';
      return SwitchAskOptionDraftResult(
        status: SwitchAskOptionDraftStatus.switched,
        nextDraft: '$nextPrefix${currentDraft.substring(prefixEnd)}',
        nextBaseTemplate: nextBaseTemplate,
      );
    }
    return SwitchAskOptionDraftResult(
      status: SwitchAskOptionDraftStatus.switched,
      nextDraft: nextBaseTemplate,
      nextBaseTemplate: nextBaseTemplate,
    );
  }

  return SwitchAskOptionDraftResult(
    status: SwitchAskOptionDraftStatus.confirmNeeded,
    nextBaseTemplate: nextBaseTemplate,
  );
}

/// 根据后续用户回复文本匹配当时选中的方案 Key。
String? resolveMatchedChoiceKey(
  List<ParsedAskUserOption> options, {
  String? explicitKey,
  String? matchedReply,
}) {
  if (explicitKey != null && explicitKey.trim().isNotEmpty) {
    final normalized = explicitKey.trim().toUpperCase();
    for (final opt in options) {
      if (opt.key.toUpperCase() == normalized) return opt.key;
    }
  }

  final reply = matchedReply?.trim() ?? '';
  if (reply.isEmpty) return null;

  final structuredMatch = _structuredChoiceRe.firstMatch(reply);
  if (structuredMatch?.group(1) case final target?) {
    final upper = target.toUpperCase();
    for (final opt in options) {
      if (opt.key.toUpperCase() == upper) return opt.key;
    }
  }

  final prefixMatch = _prefixKeyRe.firstMatch(reply);
  if (prefixMatch?.group(1) case final target?) {
    final upper = target.toUpperCase();
    for (final opt in options) {
      if (opt.key.toUpperCase() == upper) return opt.key;
    }
  }

  for (final opt in options) {
    if (opt.label.length >= 4 && reply.contains(opt.label)) {
      return opt.key;
    }
  }
  return null;
}

enum AskMatchedDecisionKind { exact, supplemented, custom, none }

final class AskMatchedDecisionSummary {
  const AskMatchedDecisionSummary({
    required this.selectedKey,
    required this.kind,
    required this.summaryText,
  });

  final String? selectedKey;
  final AskMatchedDecisionKind kind;
  final String summaryText;
}

String _compactSingleLine(String raw, [int maxLen = 120]) {
  final collapsed = raw.replaceAll(_whitespaceCollapseRe, ' ').trim();
  if (collapsed.isEmpty) return '';
  if (collapsed.length <= maxLen) return collapsed;
  return '${collapsed.substring(0, maxLen - 1).trimRight()}…';
}

String _normalizeForExactComparison(String raw) => raw
    .replaceAll(_whitespaceCollapseRe, ' ')
    .replaceAll(_colonNormalizeRe, '：')
    .trim();

/// 解析已拍板状态下的方案命中与补充回显。
AskMatchedDecisionSummary resolveAskMatchedDecisionSummary({
  required List<ParsedAskUserOption> options,
  String? explicitKey,
  String? matchedReply,
}) {
  final reply = matchedReply?.trim() ?? '';
  final selectedKey = resolveMatchedChoiceKey(
    options,
    explicitKey: explicitKey,
    matchedReply: reply,
  );

  if (selectedKey == null) {
    if (reply.isEmpty) {
      return const AskMatchedDecisionSummary(
        selectedKey: null,
        kind: AskMatchedDecisionKind.none,
        summaryText: '',
      );
    }
    return AskMatchedDecisionSummary(
      selectedKey: null,
      kind: AskMatchedDecisionKind.custom,
      summaryText: _compactSingleLine(reply),
    );
  }

  ParsedAskUserOption? matchedOption;
  for (final opt in options) {
    if (opt.key == selectedKey) {
      matchedOption = opt;
      break;
    }
  }
  if (matchedOption == null || reply.isEmpty) {
    return AskMatchedDecisionSummary(
      selectedKey: selectedKey,
      kind: AskMatchedDecisionKind.exact,
      summaryText: '',
    );
  }

  final canonical = buildAskOptionReplyText(matchedOption);
  final normReply = _normalizeForExactComparison(reply);
  final normCanonical = _normalizeForExactComparison(canonical);
  final normLabel = _normalizeForExactComparison(matchedOption.label);
  final normKeyDotLabel = _normalizeForExactComparison(
    '${matchedOption.key}. ${matchedOption.label}',
  );

  if (normReply == normCanonical ||
      normReply == normLabel ||
      normReply == normKeyDotLabel) {
    return AskMatchedDecisionSummary(
      selectedKey: selectedKey,
      kind: AskMatchedDecisionKind.exact,
      summaryText: '',
    );
  }

  var extracted = '';
  if (reply.startsWith(canonical)) {
    extracted = reply
        .substring(canonical.length)
        .replaceFirst(_leadingPunctTrimRe, '')
        .trim();
  } else {
    final prefixMatch = _schemePrefixRe.firstMatch(reply);
    if (prefixMatch != null) {
      extracted = reply.substring(prefixMatch.end).trim();
    }
  }

  return AskMatchedDecisionSummary(
    selectedKey: selectedKey,
    kind: AskMatchedDecisionKind.supplemented,
    summaryText: _compactSingleLine(extracted.isNotEmpty ? extracted : reply),
  );
}
