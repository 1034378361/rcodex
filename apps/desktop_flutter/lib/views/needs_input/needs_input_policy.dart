/// 「待我处理」内联资格与高危防线纯函数策略（1:1 对齐 Console `needs-input.ts`）。
library;

import 'dart:math';

import 'package:rcodex_protocol/models/needs_input.dart';

/// 生成 32 位小写十六进制随机 `clientRequestId`（用于协作群拍板幂等）。
String generateNeedsInputClientRequestId() {
  final random = Random.secure();
  final buffer = StringBuffer();
  for (var i = 0; i < 16; i++) {
    buffer.write(random.nextInt(256).toRadixString(16).padLeft(2, '0'));
  }
  return buffer.toString();
}

abstract final class NeedsInputPolicy {
  static bool isL3Risk(NeedsInputItemModel item) =>
      (item.riskLevel?.trim() ?? '').toUpperCase() == 'L3';

  static bool isTakeover(NeedsInputItemModel item) =>
      item.kind == 'computer_use_takeover';

  static bool isValidTargetId(String? raw) {
    final trimmed = raw?.trim() ?? '';
    if (trimmed.isEmpty || trimmed == '.' || trimmed == '..') return false;
    // 拦截路径穿越（/、\、..）及空白/控制字符，防止拼入 API 路径造成越权请求。
    if (trimmed.contains('/') ||
        trimmed.contains('\\') ||
        trimmed.contains('..') ||
        RegExp(r'[\s\x00-\x1f\x7f]').hasMatch(trimmed)) {
      return false;
    }
    return true;
  }

  /// 严格校验 `botgroup_ask` 内联终审元数据完整性。
  static bool hasValidReviewMeta(NeedsInputItemModel item) {
    final review = item.inlinePayload.review;
    if (review == null) return true;
    if (!review.directEnabled || review.revision <= 0) return false;
    final options = item.inlinePayload.options;
    if (review.options.isEmpty) return false;
    final optionIdSet = <String>{};
    for (final opt in review.options) {
      if (opt.optionIndex < 0 ||
          opt.optionIndex >= options.length ||
          opt.optionId.trim().isEmpty ||
          opt.nextTargetName.trim().isEmpty ||
          opt.nextTaskPreview.trim().isEmpty) {
        return false;
      }
      optionIdSet.add(opt.optionId.trim());
    }
    if (review.optionId.trim().isNotEmpty &&
        !optionIdSet.contains(review.optionId.trim())) {
      return false;
    }
    return true;
  }

  /// 双重安全白名单：L3 高危与 `computer_use_takeover` 无论何种情况均严禁内联。
  static bool canInlineResolve(
    NeedsInputItemModel item, {
    String decision = '',
    int? optionIndex,
  }) {
    if (item.actionMode != 'inline_action') return false;
    if (isL3Risk(item) || isTakeover(item)) return false;

    final risk = item.riskLevel?.trim() ?? '';
    switch (item.kind) {
      case 'approval':
        if (risk.isNotEmpty && risk != 'L1' && risk != 'L2') return false;
        if (!isValidTargetId(item.target.sessionId) ||
            !isValidTargetId(item.target.approvalId)) {
          return false;
        }
        if (decision.isNotEmpty) {
          if (decision == 'approved' || decision == 'rejected') return true;
          if (decision == 'always') return item.inlinePayload.allowAlways;
          return false;
        }
        return true;

      case 'input_request':
        if (!isValidTargetId(item.target.requestId)) return false;
        final isTaskbot =
            item.domain == 'taskbot' && isValidTargetId(item.target.botId);
        if (!isTaskbot && !isValidTargetId(item.target.sessionId)) return false;
        if ((item.inlinePayload.questionId?.trim() ?? '').isEmpty) return false;
        final opts = item.inlinePayload.options;
        if (opts.isEmpty) return false;
        if (optionIndex != null &&
            (optionIndex < 0 || optionIndex >= opts.length)) {
          return false;
        }
        return true;

      case 'botgroup_ask':
        if (!isValidTargetId(item.target.groupId) ||
            !isValidTargetId(item.target.messageId) ||
            item.target.seq == null) {
          return false;
        }
        final opts = item.inlinePayload.options;
        if (opts.length < 2 || opts.length > 6) return false;
        if (optionIndex != null &&
            (optionIndex < 0 || optionIndex >= opts.length)) {
          return false;
        }
        return hasValidReviewMeta(item);

      default:
        return false;
    }
  }

  /// 构造 `botgroup_ask` 终审回执请求体（无 review 时仍提供 32-hex 幂等 clientRequestId）。
  static Map<String, dynamic>? buildBotGroupAskReviewBody(
    NeedsInputItemModel item,
    int optionIndex, {
    String? clientRequestId,
  }) {
    if (item.kind != 'botgroup_ask') return null;
    final opts = item.inlinePayload.options;
    if (optionIndex < 0 || optionIndex >= opts.length) return null;
    final reqId = (clientRequestId != null &&
            RegExp(r'^[0-9a-fA-F]{32}$').hasMatch(clientRequestId))
        ? clientRequestId.toLowerCase()
        : generateNeedsInputClientRequestId();
    final review = item.inlinePayload.review;
    if (review == null) {
      return {'clientRequestId': reqId};
    }
    if (!hasValidReviewMeta(item)) return null;
    final matched = review.optionForIndex(optionIndex);
    if (matched == null) return null;
    return {
      'optionId': matched.optionId.trim(),
      'reviewRevision': review.revision,
      'content': opts[optionIndex],
      'clientRequestId': reqId,
    };
  }
}
