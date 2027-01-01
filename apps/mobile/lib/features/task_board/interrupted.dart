part of 'board.dart';

typedef TaskKey = ({String group, String id, int revision});
typedef InterruptedItem = ({
  TaskKey key,
  int root,
  String name,
  String title,
  String date,
});

class InterruptedTasks {
  InterruptedTasks(this.board);
  final Board board;
  static const limit = 50;
  static final changed = ValueNotifier(0);
  List<InterruptedItem> items = [];
  int protected = 0, _generation = 0;
  bool incomplete = false;
  Future<void>? pending;
  Future<void> refresh() => pending = _fetch(++_generation);

  Future<void> _fetch(int version) async {
    final groups = {
      for (final g in board.groups) label(g['groupId']): label(g['name']),
    };
    final cards = {for (final t in board.tasks) (t.group, t.root): t};
    final ids = board.group == null
        ? {...groups.keys, for (final t in board.tasks) t.group}
        : {board.group!};
    ids.remove('');
    final queue = ids.iterator;
    final result = <(String, String), InterruptedItem>{};
    int blocked = 0;
    bool failed = false;
    items = [];
    protected = 0;
    incomplete = false;
    // 目录可能包含大量群。限制同时读取的群数，筛选变更后停止领取旧请求。
    Future<void> worker() async {
      while (!board.closed && version == _generation && queue.moveNext()) {
        final group = queue.current;
        try {
          final data = await board.net.json(
            '/botgroups/${enc(group)}/active-tasks',
          );
          if (data['ok'] != true ||
              data['groupId'] != group ||
              data['tasks'] is! List) {
            throw const FormatException();
          }
          for (final row in rows(data['tasks'])) {
            if (row['status'] != 'interrupted_by_restart') continue;
            final root = seq(row['rootSeq']),
                id = label(row['taskId']),
                revision = row['revision'];
            if (row['canManualSettle'] != true ||
                root == 0 ||
                id.isEmpty ||
                revision is! int ||
                revision < 0) {
              blocked++;
              continue;
            }
            final card = cards[(group, root)];
            final name = label(card?.data['groupName']);
            result[(group, id)] = (
              key: (group: group, id: id, revision: revision),
              root: root,
              name: name.isEmpty ? groups[group] ?? group : name,
              title: card?.title ?? '',
              date: label(card?.data['updatedAt']),
            );
          }
        } catch (_) {
          failed = true;
        }
      }
    }

    await Future.wait(List.generate(4, (_) => worker()));
    if (board.closed || version != _generation) return;
    protected = blocked;
    incomplete = failed;
    items = result.values.toList()
      ..sort((a, b) {
        final byDate = b.date.compareTo(a.date);
        return byDate != 0 ? byDate : b.root.compareTo(a.root);
      });
    board.publishInterrupted();
  }

  Future<({int settled, int conflicts, bool failed})> settle(
    Set<TaskKey> selection,
  ) async {
    final allowed = items.map((i) => i.key).toSet();
    if (board.closed ||
        board.loading ||
        board.saving ||
        selection.isEmpty ||
        selection.length > limit ||
        !allowed.containsAll(selection)) {
      throw StateError('invalid selection');
    }
    final batches = <String, Map<String, int>>{};
    for (final k in selection) {
      (batches[k.group] ??= {})[k.id] = k.revision;
    }
    board.saving = true;
    board.publishInterrupted();
    int settled = 0, conflicts = 0;
    bool failed = false;
    try {
      for (final batch in batches.entries) {
        if (board.closed) break;
        try {
          final res = await board.net.json(
            '/botgroups/${enc(batch.key)}/tasks/settle-interrupted',
            method: 'POST',
            body: {
              'mode': 'selected',
              'taskIds': batch.value.keys.toList(),
              'expectedRevisions': batch.value,
            },
          );
          if (res['ok'] != true ||
              res['groupId'] != batch.key ||
              res['settled'] is! List) {
            throw const FormatException();
          }
          final done = rows(res['settled']).length;
          settled += done;
          conflicts += batch.value.length - done;
        } on MobileHttpError catch (e) {
          if (e.status == 409) {
            conflicts += batch.value.length;
          } else {
            failed = true;
          }
        } catch (_) {
          failed = true;
        }
      }
    } finally {
      board.saving = false;
    }
    changed.value++;
    await board.load(keep: true);
    if (board.error != null && !board.closed) await refresh();
    await pending;
    return (
      settled: settled,
      conflicts: conflicts,
      failed: failed || incomplete || board.error != null,
    );
  }
}
