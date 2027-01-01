/// 技能安装队列状态机（对齐 Console `skill-install-queue-core.ts`）。
/// - 最大并发 2、按 `skillId` 去重、已完成历史上限 32；
/// - 全部成功且无失败 3 秒后触发自动收起；存在失败项时常驻红软底警示。
library;

import 'dart:async';

import 'package:flutter/foundation.dart';

enum SkillInstallTaskStatus { queued, installing, completed, failed, cancelled }

final class SkillInstallTask {
  SkillInstallTask({
    required this.id,
    required this.skillName,
    this.status = SkillInstallTaskStatus.queued,
    this.error,
    DateTime? enqueuedAt,
  }) : enqueuedAt = enqueuedAt ?? DateTime.now();

  final String id;
  final String skillName;
  SkillInstallTaskStatus status;
  String? error;
  final DateTime enqueuedAt;
}

typedef SkillInstallRunner = Future<void> Function(SkillInstallTask task);

final class SkillInstallQueueStore extends ChangeNotifier {
  SkillInstallQueueStore({
    this.maxConcurrency = 2,
    this.maxHistory = 32,
    this.autoHideDelay = const Duration(seconds: 3),
    required this.runner,
  });

  final int maxConcurrency;
  final int maxHistory;
  final Duration autoHideDelay;
  final SkillInstallRunner runner;

  final List<SkillInstallTask> _tasks = [];
  int _activeCount = 0;
  bool _visible = false;
  bool _disposed = false;
  Timer? _autoHideTimer;

  List<SkillInstallTask> get tasks => List.unmodifiable(_tasks);
  bool get visible => _visible;
  int get activeCount => _activeCount;
  int get totalCount => _tasks.length;
  int get completedCount =>
      _tasks.where((t) => t.status == SkillInstallTaskStatus.completed).length;
  int get failedCount =>
      _tasks.where((t) => t.status == SkillInstallTaskStatus.failed).length;
  int get pendingCount => _tasks
      .where(
        (t) =>
            t.status == SkillInstallTaskStatus.queued ||
            t.status == SkillInstallTaskStatus.installing,
      )
      .length;
  bool get hasFailure => failedCount > 0;

  bool enqueue(String id, String skillName) {
    final trimmedId = id.trim();
    if (trimmedId.isEmpty) return false;
    final existing = _tasks.where((t) => t.id == trimmedId).firstOrNull;
    if (existing != null &&
        (existing.status == SkillInstallTaskStatus.queued ||
            existing.status == SkillInstallTaskStatus.installing)) {
      return false;
    }
    _autoHideTimer?.cancel();
    _visible = true;
    if (existing != null) {
      _tasks.remove(existing);
    }
    _tasks.add(SkillInstallTask(id: trimmedId, skillName: skillName.trim()));
    _trimHistory();
    _notify();
    _pump();
    return true;
  }

  void cancel(String id) {
    final task = _tasks.where((t) => t.id == id).firstOrNull;
    if (task == null || task.status != SkillInstallTaskStatus.queued) return;
    task.status = SkillInstallTaskStatus.cancelled;
    _notify();
    _scheduleAutoHideIfIdle();
  }

  void retry(String id) {
    final task = _tasks.where((t) => t.id == id).firstOrNull;
    if (task == null || task.status != SkillInstallTaskStatus.failed) return;
    _autoHideTimer?.cancel();
    task.status = SkillInstallTaskStatus.queued;
    task.error = null;
    _visible = true;
    _notify();
    _pump();
  }

  void clearFinished() {
    _autoHideTimer?.cancel();
    _tasks.removeWhere(
      (t) =>
          t.status != SkillInstallTaskStatus.queued &&
          t.status != SkillInstallTaskStatus.installing,
    );
    if (_tasks.isEmpty) _visible = false;
    _notify();
  }

  void dismiss() {
    _autoHideTimer?.cancel();
    if (pendingCount == 0) {
      _visible = false;
      _notify();
    }
  }

  void _pump() {
    while (_activeCount < maxConcurrency) {
      final next = _tasks
          .where((t) => t.status == SkillInstallTaskStatus.queued)
          .firstOrNull;
      if (next == null) break;
      next.status = SkillInstallTaskStatus.installing;
      _activeCount += 1;
      _notify();
      unawaited(_execute(next));
    }
  }

  Future<void> _execute(SkillInstallTask task) async {
    try {
      await runner(task);
      task.status = SkillInstallTaskStatus.completed;
      task.error = null;
    } catch (e) {
      task.status = SkillInstallTaskStatus.failed;
      task.error = '$e';
    } finally {
      _activeCount -= 1;
      _trimHistory();
      _notify();
      _pump();
      _scheduleAutoHideIfIdle();
    }
  }

  void _trimHistory() {
    final finished = _tasks
        .where(
          (t) =>
              t.status == SkillInstallTaskStatus.completed ||
              t.status == SkillInstallTaskStatus.cancelled,
        )
        .toList();
    final overflow = finished.length - maxHistory;
    if (overflow > 0) {
      for (final old in finished.take(overflow)) {
        _tasks.remove(old);
      }
    }
  }

  void _scheduleAutoHideIfIdle() {
    if (pendingCount > 0 || hasFailure) return;
    _autoHideTimer?.cancel();
    _autoHideTimer = Timer(autoHideDelay, () {
      if (_disposed || pendingCount > 0 || hasFailure) return;
      _tasks.clear();
      _visible = false;
      _notify();
    });
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _autoHideTimer?.cancel();
    super.dispose();
  }
}
