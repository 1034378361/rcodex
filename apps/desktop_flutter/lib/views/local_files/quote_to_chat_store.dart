/// Quote to Chat 跨视图路径引用总线与最近对话记录（对齐 Console `pending-chat-quote.ts`）。
library;

import 'package:flutter/foundation.dart';

enum QuoteTargetDomain {
  session('session', '会话'),
  taskbot('taskbot', '智能体'),
  botgroup('botgroup', '协作群');

  const QuoteTargetDomain(this.wireValue, this.label);
  final String wireValue;
  final String label;
}

@immutable
final class RecentChatTarget {
  const RecentChatTarget({
    required this.domain,
    required this.id,
    required this.title,
    this.updatedAt,
  });

  final QuoteTargetDomain domain;
  final String id;
  final String title;
  final DateTime? updatedAt;

  String get key => '${domain.wireValue}:$id';
}

@immutable
final class PendingChatQuote {
  const PendingChatQuote({
    required this.path,
    required this.targetDomain,
    required this.targetId,
    this.label,
    required this.createdAt,
  });

  final String path;
  final QuoteTargetDomain targetDomain;
  final String targetId;
  final String? label;
  final DateTime createdAt;
}

/// 将引用路径追加至目标草稿末尾，保留用户原有未发草稿并兼容 Windows/macOS 中文路径。
/// 若已存在相同路径则不重复追加。
String appendQuotedPath(String existingDraft, String rawPath) {
  final cleanPath = rawPath.trim();
  if (cleanPath.isEmpty) return existingDraft;
  // 含空格或特殊字符的路径加反引号包裹，保持可读中文原名且避免 Markdown 截断。
  final formatted = RegExp(r'\s').hasMatch(cleanPath)
      ? '`$cleanPath`'
      : cleanPath;
  if (existingDraft.contains(cleanPath)) return existingDraft;
  if (existingDraft.trim().isEmpty) return '$formatted ';
  final needsLeadingSpace =
      !existingDraft.endsWith(' ') &&
      !existingDraft.endsWith('\n') &&
      !existingDraft.endsWith('\t');
  return '$existingDraft${needsLeadingSpace ? ' ' : ''}$formatted ';
}

/// 跨视图 Quote to Chat 轻总线（单测可独立实例化，应用层复用 `shared`）。
final class QuoteToChatBus extends ChangeNotifier {
  static final QuoteToChatBus shared = QuoteToChatBus();

  PendingChatQuote? _pending;
  final List<RecentChatTarget> _recentTargets = [];
  static const int _maxRecent = 50;

  PendingChatQuote? get pending => _pending;
  List<RecentChatTarget> get recentTargets =>
      List.unmodifiable(_recentTargets);
  RecentChatTarget? get latestTarget =>
      _recentTargets.isNotEmpty ? _recentTargets.first : null;

  void recordTarget(RecentChatTarget target) {
    if (target.id.trim().isEmpty) return;
    _recentTargets.removeWhere((item) => item.key == target.key);
    _recentTargets.insert(0, target);
    if (_recentTargets.length > _maxRecent) {
      _recentTargets.removeRange(_maxRecent, _recentTargets.length);
    }
    notifyListeners();
  }

  void enqueueQuote(PendingChatQuote quote) {
    _pending = quote;
    notifyListeners();
  }

  /// 仅当目标域与 ID 完全匹配时消费一次，避免串域误消费。
  PendingChatQuote? consumeFor(QuoteTargetDomain domain, String targetId) {
    final current = _pending;
    if (current == null ||
        current.targetDomain != domain ||
        current.targetId != targetId) {
      return null;
    }
    _pending = null;
    notifyListeners();
    return current;
  }

  void clearPending() {
    if (_pending == null) return;
    _pending = null;
    notifyListeners();
  }
}
