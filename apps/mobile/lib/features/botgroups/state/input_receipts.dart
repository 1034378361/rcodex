import 'dart:async';
import '../../../models/botgroup.dart';
import 'package:flutter/widgets.dart';
import '../../side_chat/transport.dart';

enum InputStatus {
  rejected('rejected_not_applied', '未能注入', '本条未被当前任务采纳，请确认后再发送。'),
  uncertain('uncertain', '注入待确认', '暂无法确认是否生效，请先观察后续回复，避免重复发送。'),
  sending('sending', '正在注入', '正在向当前任务投递，请稍候。'),
  recorded('recorded', '等待注入', '已登记等待注入，目前尚未生效。'),
  accepted('accepted', '已追加生效', '已追加至当前任务，不会重复执行。'),
  revoked('revoked', '已随停止撤销', '任务已停止，本条追加已撤销。');

  const InputStatus(this.code, this.label, this.detail);
  final String code, label, detail;
  static InputStatus? parse(Object? value) =>
      values.where((s) => s.code == value).firstOrNull;
  bool get pending => this == recorded || this == sending || this == uncertain;
}

class ReceiptBook {
  final entries = <Data>[];
  bool merge(Data item) {
    final v = item['version'];
    if (v is! int || v < 1 || InputStatus.parse(item['status']) == null) {
      return false;
    }
    bool valid(Object? id) => id is String && id.isNotEmpty;
    if (!valid(item['inputId']) && !valid(item['clientInputId'])) return false;
    final index = entries.indexWhere(
      (a) => [
        'inputId',
        'clientInputId',
      ].any((k) => valid(item[k]) && item[k] == a[k]),
    );
    if (index < 0) {
      entries.insert(0, {...item});
      if (entries.length > 100) entries.removeLast();
      return true;
    }
    final old = entries[index];
    final version = old['version'] as int;
    if (v < version) return false;
    if (v == version) {
      final newer =
          '${item['updatedAt'] ?? ''}'.compareTo('${old['updatedAt'] ?? ''}') >
          0;
      var changed = false;
      for (final key in [
        'inputId',
        'clientInputId',
        'expectedTurnId',
        'createdAt',
        'updatedAt',
        'reasonCode',
        'intentId',
      ]) {
        if (item[key] != null &&
            item[key] != old[key] &&
            (old[key] == null ||
                newer && (key == 'updatedAt' || key == 'reasonCode'))) {
          old[key] = item[key];
          changed = true;
        }
      }
      return changed;
    }
    entries[index] = {
      ...old,
      if (!item.containsKey('reasonCode')) 'reasonCode': null,
      ...item,
    };
    return true;
  }

  List<Data> get sorted => [...entries]
    ..sort((a, b) {
      final diff =
          InputStatus.parse(a['status'])!.index -
          InputStatus.parse(b['status'])!.index;
      return diff != 0
          ? diff
          : '${b['updatedAt']}'.compareTo('${a['updatedAt']}');
    });
}

class InputReceipts extends ChangeNotifier with WidgetsBindingObserver {
  InputReceipts(this.net, this.group, {this.onPause, this.afterSeq});
  final ValueChanged<Object?>? onPause;
  final int Function()? afterSeq;
  final MobileTransport net;
  final String group;
  final book = ReceiptBook();
  final targets = <(String, String), String>{};
  final tasks = <String>{};
  final liveTasks = <String>{};
  final _liveStarts = <(String, String), DateTime>{};
  final _latest = <String, DateTime>{};
  final _previous = <(String, int), DateTime?>{};
  List<BotGroupMessageModel>? _messages;

  // 消息按 seq 升序，列表替换时一次索引同成员上一条插话，避免同一回执覆盖连续两条。
  void indexMessages(List<BotGroupMessageModel> messages) {
    if (identical(messages, _messages)) return;
    _messages = messages;
    _previous.clear();
    final last = <String, DateTime?>{};
    for (final m in messages) {
      for (final member in m.steeredBotIds) {
        if (last.containsKey(member)) _previous[(member, m.seq)] = last[member];
        last[member] = DateTime.tryParse(m.createdAt ?? '');
      }
    }
  }

  bool replaces(String member, String? timestamp, {int? seq}) {
    final date = DateTime.tryParse(timestamp ?? '');
    final start = _latest[member];
    if (date == null || start == null || date.isBefore(start)) return false;
    final key = (member, seq);
    final previous = _previous[key];
    if (_previous.containsKey(key) && previous == null) return false;
    return book.entries.any((r) {
      final task = r['taskId'], intent = r['intentId'];
      if (!liveTasks.contains(task) ||
          _liveStarts[(task, intent)] != start ||
          bot(r) != member) {
        return false;
      }
      // 网关先登记追加再写入消息。后续状态的 updatedAt 不能当成登记时间。
      final raw =
          r['createdAt'] ?? (r['status'] == 'recorded' ? r['updatedAt'] : null);
      final created = raw is String ? DateTime.tryParse(raw) : null;
      if (created == null || created.isBefore(start) || created.isAfter(date)) {
        return false;
      }
      if (previous != null && !created.isAfter(previous)) return false;
      return date.difference(created) <= const Duration(seconds: 2);
    });
  }

  int _activityRevision = 0;
  void bindActivities(List<Data> activities) {
    _activityRevision++;
    liveTasks.clear();
    _latest.clear();
    _liveStarts.clear();
    final ambiguous = <String>{};
    for (final a in activities) {
      final task = a['taskId'], intent = a['intentId'], member = a['botId'];
      if (task is! String || intent is! String || member is! String) continue;
      targets.remove((task, intent));
      targets[(task, intent)] = member;
      liveTasks.add(task);
      tasks.add(task);
      final start = DateTime.tryParse("${a['startedAt']}");
      if (start == null) {
        ambiguous.add(member);
        continue;
      }
      _liveStarts[(task, intent)] = start;
      final latest = _latest[member];
      if (latest == null || start.isAfter(latest)) _latest[member] = start;
    }
    for (final member in ambiguous) {
      _latest.remove(member);
    }
    while (targets.length > 128) {
      targets.remove(targets.keys.first);
    }
  }

  final cancel = Completer<void>();

  bool fetching = false, queued = false, paused = false;
  bool get closed => cancel.isCompleted;
  String get path => '/botgroups/${enc(group)}';
  String? bot(Data item) =>
      targets[(item['taskId'] as String, item['intentId'] as String)];
  void start() {
    WidgetsBinding.instance.addObserver(this);
    unawaited(refresh());
    unawaited(listen());
  }

  @override
  void dispose() {
    cancel.complete();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    paused = state != AppLifecycleState.resumed;
    if (!paused) unawaited(refresh());
  }

  void receive(Data item) {
    if (closed ||
        item['taskId'] is! String ||
        item['intentId'] is! String ||
        item['groupId'] != null && item['groupId'] != group) {
      return;
    }
    if (book.merge(item)) {
      tasks.add(item['taskId'] as String);
      notifyListeners();
    }
  }

  Future<void> listen() async {
    while (!closed) {
      try {
        if (!paused) {
          await for (final event in net.events('$path/stream', {
            if (afterSeq != null) 'afterSeq': '${afterSeq!()}',
          }, cancel.future)) {
            if (closed) return;
            if (event['groupId'] == group && event['type'] == 'pause_updated') {
              final payload = event['payload'];
              if (payload is Data && payload.containsKey('pauseState')) {
                onPause?.call(payload['pauseState']);
              }
              continue;
            }
            if (event['groupId'] == group &&
                event['type'] == 'live' &&
                event['payload'] is Data) {
              final payload = event['payload'] as Data;
              if (payload['liveActivities'] is List) {
                final before = liveTasks.toSet();
                bindActivities(rows(payload['liveActivities']));
                if (book.entries.isNotEmpty) notifyListeners();
                if (liveTasks.any((id) => !before.contains(id))) {
                  unawaited(refresh());
                }
              }
            }
            if (event['groupId'] != group ||
                event['type'] != 'task_input_status') {
              continue;
            }
            final item = event['payload'];
            if (item is! Data ||
                item['taskId'] is! String ||
                item['intentId'] is! String) {
              continue;
            }
            receive(item);
            if (item['createdAt'] == null ||
                !targets.containsKey((item['taskId'], item['intentId']))) {
              unawaited(refresh());
            }
          }
        }
      } catch (_) {
        /* 断流后通过任务快照收敛。 */
      }
      await Future<void>.delayed(const Duration(seconds: 6));
      if (!closed && !paused) await refresh();
    }
  }

  Future<void> refresh() async {
    if (closed || paused) return;
    if (fetching) {
      queued = true;
      return;
    }
    fetching = true;
    try {
      // 协议包的活动模型未保留 taskId / intentId，读取最小时间线页建立关联。
      try {
        final revision = _activityRevision;
        final raw = await net.json('$path/timeline', query: {'limit': '1'});
        if (closed) return;
        if (revision == _activityRevision) {
          bindActivities(rows(raw['liveActivities']));
        }
        notifyListeners();
      } catch (_) {
        /* 保持最后一次有效绑定。 */
      }
      while (tasks.length > 24) {
        tasks.remove(tasks.first);
      }
      // 优先刷新未决和在途任务，结束后只补拉最后一次，避免持续轮询历史。
      final pending = book.entries
          .where((item) => InputStatus.parse(item['status'])!.pending)
          .map((item) => item['taskId'] as String);
      for (final task in {
        ...pending,
        ...liveTasks,
        ...tasks.toList().reversed,
      }.take(12)) {
        if (closed || paused) return;
        try {
          final data = await net.json(
            '$path/tasks/${enc(task)}/inputs',
            query: {'limit': '20'},
          );
          if (closed) return;
          for (final item in rows(data['items']).reversed) {
            if (item['taskId'] == task) receive(item);
          }
          if (!liveTasks.contains(task)) tasks.remove(task);
        } catch (_) {
          continue;
        }
      }
    } finally {
      fetching = false;
      if (queued) {
        queued = false;
        if (!closed) unawaited(refresh());
      }
    }
  }
}

class ReceiptScope extends InheritedNotifier<InputReceipts> {
  const ReceiptScope({
    super.key,
    required super.notifier,
    required super.child,
  });
  static InputReceipts? of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<ReceiptScope>()?.notifier;
}
