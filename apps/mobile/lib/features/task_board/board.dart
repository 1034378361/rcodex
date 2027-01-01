import 'dart:async';
import 'package:flutter/foundation.dart';
import '../side_chat/transport.dart';
part 'interrupted.dart';

const columns = {
  'attention': '待关注',
  'running': '进行中',
  'done': '已完成',
  'ignored': '已忽略',
};
const reasons = {
  'waiting_user': '待我拍板',
  'unclaimed': '无人认领',
  'error_interrupted': '异常中断',
  'partial_cancelled': '部分取消',
};
const ranges = {'today': '今日', '7d': '近 7 天', 'open': '未完结'};
const actions = {
  'mark_done': '标记完成',
  'reopen': '重新打开',
  'ignore': '忽略',
  'restore': '恢复追踪',
};
int seq(Object? value) => value is int && value > 0 ? value : 0;
String label(Object? value) => value is String ? value.trim() : '';
typedef BoardJump = ({String group, int target, int root});

class BoardTask {
  BoardTask(this.data);
  final Data data;
  String get id => label(data['id']);
  String get group => label(data['groupId']);
  String get title => label(data['title']);
  String get status => label(data['effectiveStatus']);
  String get reason => reasons[data['attentionReason']] ?? '';
  int get root => seq(data['rootSeq']);
  int get latest =>
      seq(data['latestSeq']) > root ? seq(data['latestSeq']) : root;
  bool get merged => label(data['mergeGroupId']).isNotEmpty;
  List<Data> get steps => rows(data['steps']).take(24).toList();
  List<String> get operations => status == 'ignored'
      ? ['restore']
      : [status == 'done' ? 'reopen' : 'mark_done', 'ignore'];
  BoardJump jump([Object? step]) =>
      (group: group, target: seq(step) > 0 ? seq(step) : latest, root: root);
}

class Board extends ChangeNotifier {
  Board(this.net, {this.group});
  final MobileTransport net;
  late final interrupted = InterruptedTasks(this);
  void publishInterrupted() {
    if (!closed) notifyListeners();
  }

  String? group;
  String range = 'today', column = 'attention';
  bool includeIgnored = false, loading = false, saving = false, closed = false;
  int limit = 20;
  List<BoardTask> tasks = [];
  List<Data> groups = [];
  Data summary = {}, more = {};
  String? error;
  List<BoardTask> get visible =>
      tasks.where((t) => t.status == column).toList();
  int count(String status) => seq(
    summary['${status}Count'] ?? tasks.where((t) => t.status == status).length,
  );
  @override
  void dispose() {
    closed = true;
    super.dispose();
  }

  Future<void> load({
    String? span,
    String? filter,
    bool? ignored,
    bool expand = false,
    bool keep = false,
  }) async {
    if (closed || saving || loading) return;
    loading = true;
    error = null;
    notifyListeners();
    final nextGroup = filter == null
        ? group
        : filter.isEmpty
        ? null
        : filter;
    final nextLimit = expand
        ? (limit + 20).clamp(20, 100)
        : keep
        ? limit
        : 20;
    try {
      final raw = await net.json(
        '/botgroups/task-board',
        query: {
          'groupId': ?nextGroup,
          'range': span ?? range,
          'includeIgnored': (ignored ?? includeIgnored) ? '1' : '0',
          'limitPerColumn': '$nextLimit',
        },
      );
      if (closed) return;
      if (raw['ok'] != true || raw['tasks'] is! List) {
        throw const FormatException();
      }
      final parsed = rows(raw['tasks'])
          .map(BoardTask.new)
          .where(
            (t) =>
                t.id.isNotEmpty &&
                t.group.isNotEmpty &&
                columns.containsKey(t.status) &&
                (nextGroup == null || t.group == nextGroup),
          )
          .toList();
      range = span ?? range;
      group = nextGroup;
      includeIgnored = ignored ?? includeIgnored;
      limit = nextLimit;
      tasks = parsed;
      summary = raw['summary'] is Data ? raw['summary'] as Data : {};
      more = raw['hasMoreByColumn'] is Data
          ? raw['hasMoreByColumn'] as Data
          : {};
      if (group == null || groups.isEmpty) groups = rows(raw['groups']);
      if (!expand) unawaited(interrupted.refresh());
      if (ignored == true) {
        column = 'ignored';
      } else if (!keep && !expand || !includeIgnored && column == 'ignored') {
        column = count('attention') > 0
            ? 'attention'
            : count('running') > 0
            ? 'running'
            : 'done';
      }
    } catch (_) {
      error = '暂时无法更新看板';
    } finally {
      loading = false;
      if (!closed) notifyListeners();
    }
  }

  // 写入成功前保留原快照，失败不改变筛选与卡片；合并组交给服务端原子更新。
  Future<bool> patch(BoardTask task, String action) async {
    if (closed ||
        saving ||
        loading ||
        !tasks.contains(task) ||
        !task.operations.contains(action)) {
      return false;
    }
    saving = true;
    notifyListeners();
    try {
      final res = await net.json(
        '/botgroups/${enc(task.group)}/task-board/tasks/${enc(task.id)}',
        method: 'PATCH',
        body: {'action': action, if (task.merged) 'applyToMergeGroup': true},
      );
      if (res['ok'] != true) throw const FormatException();
    } catch (_) {
      saving = false;
      if (!closed) notifyListeners();
      return false;
    }
    saving = false;
    await load(keep: true);
    return true;
  }
}
