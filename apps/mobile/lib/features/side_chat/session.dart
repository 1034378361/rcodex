import 'package:flutter/foundation.dart' show mapEquals;
import 'dart:async';
import 'dart:math';
import 'package:flutter/widgets.dart';
import 'transport.dart';

class SideSession extends ChangeNotifier with WidgetsBindingObserver {
  SideSession(this.net, this.scope) {
    WidgetsBinding.instance.addObserver(this);
  }
  final MobileTransport net;
  final Map<String, String> scope;
  final draft = TextEditingController();
  final drafts = <String, String>{};
  List<Data> history = [], turns = [];
  Data thread = {}, quote = {};
  Map<String, String> model = {};
  String? error, unavailable;
  String effective = '', excerpt = '';
  bool busy = false, fresh = false, closed = false, trimHidden = false;
  int epoch = 0;
  Completer<void>? stop;
  Timer? background;
  bool paused = false;
  bool _resumePending = false;
  void checkHistory() {
    background?.cancel();
    if (closed ||
        paused ||
        !history.any((h) => h['sideChatId'] != id && h['generating'] == true)) {
      return;
    }
    final ticket = epoch;
    background = Timer(const Duration(seconds: 5), () async {
      try {
        final data = await net.json(
          '/side-chats',
          query: {...scope, 'limit': '1'},
        );
        if (closed || ticket != epoch) return;
        history = rows(data['threads']);
        notifyListeners();
      } catch (_) {
        /* 保留历史状态等待下次同步。 */
      }
      if (ticket == epoch) checkHistory();
    });
  }

  String? get id => thread['sideChatId'] as String?;
  String? get active => thread['activeTurnId'] as String?;
  bool get old => thread['isCurrentProject'] == false;
  bool get generating =>
      active != null ||
      history.any((h) => h['sideChatId'] != id && h['generating'] == true);
  String get path => '/side-chats/${enc(id!)}';
  String? requestKey;
  Data? pending;
  void cancel() {
    background?.cancel();
    epoch++;
    stop?.complete();
    stop = null;
  }

  @override
  void dispose() {
    closed = true;
    cancel();
    WidgetsBinding.instance.removeObserver(this);
    draft.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (closed) return;
    if (state != AppLifecycleState.resumed) {
      paused = true;
      _resumePending = false;
      cancel();
      return;
    }
    paused = false;
    if (busy) {
      _resumePending = true;
    } else {
      unawaited(load(id));
    }
  }

  void change(Data next) {
    // 终态快照可能暂缺断流前已经展示的推理或部分正文。
    if (id != null && id == next['sideChatId'] && turns.isNotEmpty) {
      final last = turns.last;
      for (final turn in rows(next['turns'])) {
        if (turn['turnId'] == last['turnId'] &&
            ['error', 'aborted'].contains(turn['status'])) {
          for (final field in ['text', 'reasoningText']) {
            if (turn[field] == null || turn[field] == '') {
              turn[field] = last[field];
            }
          }
        }
      }
    }
    if (next['sideChatId'] != id) {
      if (draft.text.isEmpty) {
        drafts.remove(id ?? '');
      } else {
        drafts[id ?? ''] = draft.text;
      }
      draft.text = drafts[next['sideChatId'] ?? ''] ?? '';
      trimHidden = false;
    }
    thread = next;
    turns = rows(next['turns']);
  }

  void create() {
    if (busy || closed) return;
    cancel();
    change({});
    checkHistory();
    fresh = true;
    quote = {};
    error = null;
    notifyListeners();
  }

  Future<void> run(Future<void> Function() job) async {
    if (busy || closed) return;
    busy = true;
    error = null;
    notifyListeners();
    try {
      await job();
    } catch (_) {
      if (!closed) error = '暂时无法同步，请重试';
    } finally {
      busy = false;
      if (!closed) {
        notifyListeners();
        if (_resumePending && !paused) {
          _resumePending = false;
          unawaited(load(id));
        }
      }
    }
  }

  Future<void> load([String? target]) => run(() => snapshot(target));
  Future<void> snapshot(
    String? target, {
    int failures = 0,
    bool repaired = false,
  }) async {
    final data = await net.json(
      '/side-chats',
      query: {...scope, ...model, 'sideChatId': ?target, 'limit': '24'},
    );
    if (closed) return;
    cancel();
    history = rows(data['threads']);
    effective = data['effectiveModel'] as String? ?? '';
    unavailable = data['availability'] == 'unavailable'
        ? data['userMessage'] as String? ?? '暂不可用'
        : null;
    final next = (data['activeThread'] ?? data['thread']) as Data?;
    change(fresh && target == null ? {} : next ?? {});
    if (target != null) fresh = false;
    if (active != null && !paused && !_resumePending) {
      unawaited(watch(epoch, failures: failures, repaired: repaired));
    }
    checkHistory();
  }

  Future<void> earlier() => run(() async {
    final data = await net.json(
      '/side-chats',
      query: {
        ...scope,
        'sideChatId': id!,
        'beforeTurnId': turns.first['turnId'] as String,
        'limit': '24',
      },
    );
    if (closed) return;
    final page = (data['activeThread'] ?? data['thread']) as Data;
    if (page['sideChatId'] != id) return;
    turns.insertAll(0, rows(page['turns']));
    thread['hasMore'] = page['hasMore'];
  });
  Future<void> send() => run(() async {
    final text = draft.text.trim();
    if (text.isEmpty || old || active != null || unavailable != null) return;
    final body = <String, dynamic>{
      ...scope,
      ...model,
      if (fresh || id == null) 'createNew': true else 'sideChatId': id,
      'prompt': text,
      ...quote,
    };
    // 未获应答时，相同请求复用幂等键，避免弱网重发创建两条线程。
    if (pending == null || !mapEquals(body, pending)) {
      requestKey =
          'mobile_${DateTime.now().microsecondsSinceEpoch}_${Random.secure().nextInt(1 << 30)}';
    }
    pending = body;
    final result = await net.json(
      '/side-chats/turns',
      method: 'POST',
      body: {...body, 'clientRequestId': requestKey},
    );
    if (closed) return;
    pending = null;
    fresh = false;
    draft.clear();
    quote = {};
    drafts.remove('');
    // 已接收的轮次先绑定到返回 ID，后续快照失败也不会将重试发往旧线程。
    final sentId = result['sideChatId'] as String;
    if (result['turnId'] != null) {
      cancel();
      change({
        ...result,
        'activeTurnId': result['turnId'],
        'turns': [
          if (id == sentId) ...turns,
          {
            'turnId': result['turnId'],
            'prompt': text,
            'status': 'starting',
            'createdAt': DateTime.now().toIso8601String(),
          },
        ],
      });
    }
    try {
      await snapshot(sentId);
    } catch (_) {
      if (!closed && active != null) unawaited(watch(epoch));
      rethrow;
    }
  });
  Future<void> abort() => run(() async {
    if (active == null) return;
    final result = await net.json(
      '$path/abort',
      method: 'POST',
      body: {'turnId': active},
    );
    if (!closed && result['aborted'] == true && active != null) {
      for (final turn in turns.where((t) => t['turnId'] == active)) {
        turn['status'] = 'aborted';
      }
      thread['activeTurnId'] = null;
    }
    if (!closed) await snapshot(id);
  });
  Future<void> remove(String target) => run(() async {
    final res = await net.json(
      '/side-chats/${enc(target)}',
      method: 'DELETE',
      query: scope,
    );
    if (closed) return;
    if (res['deleted'] != true) throw StateError('delete');
    history.removeWhere((item) => item['sideChatId'] == target);
    if (id == target) {
      cancel();
      change({});
      fresh = false;
      await snapshot(history.firstOrNull?['sideChatId'] as String?);
    }
    drafts.remove(target);
  });
  // 只接受当前轮次递增事件，重连快照替换后旧订阅失效。
  int get _cursor =>
      thread['lastEventId'] is int ? thread['lastEventId'] as int : 0;
  bool apply(Data event) {
    final cursor = event['id'];
    if (cursor is! int || cursor <= 0 || active == null || id == null) {
      return false;
    }
    if (event['sideChatId'] != id ||
        event['turnId'] != active ||
        cursor <= _cursor) {
      return false;
    }
    final turn = turns.reversed.where((t) => t['turnId'] == active).firstOrNull;
    if (turn == null) return false;
    thread['lastEventId'] = cursor;
    final type = event['type'];
    if (type == 'side_chat.delta' || type == 'side_chat.reasoning_delta') {
      final field = type == 'side_chat.delta' ? 'text' : 'reasoningText';
      turn[field] = '${turn[field] ?? ''}${event['delta']}';
    } else if (const [
      'side_chat.completed',
      'side_chat.aborted',
      'side_chat.error',
    ].contains(type)) {
      turn['status'] = type.toString().split('.').last;
      final partial = event['partialText'];
      turn['text'] =
          event['text'] ??
          (partial is String && partial.isNotEmpty ? partial : turn['text']);
      if (event['reasoningText'] case final String reasoning
          when reasoning.isNotEmpty) {
        turn['reasoningText'] = reasoning;
      }
      if (event['contextWindowTrimmed'] == true) {
        thread['contextWindowTrimmed'] = true;
      }
      thread['activeTurnId'] = null;
    }
    return true;
  }

  // 自动收敛不能重置失败预算，只有有效增量或用户主动恢复才能重置。
  Future<void> watch(
    int ticket, {
    int failures = 0,
    bool repaired = false,
  }) async {
    bool valid() => !closed && !paused && ticket == epoch;
    if (!valid() || active == null) return;
    final token = stop = Completer<void>();
    var empty = 0;
    while (valid() && active != null) {
      final cursor = _cursor;
      var mismatch = false;
      try {
        await for (final event in net.events('$path/stream', {
          'afterEventId': '$cursor',
        }, token.future)) {
          if (!valid()) return;
          if (!apply(event)) {
            final n = event['id'];
            if (n is! int ||
                n <= 0 ||
                (event['sideChatId'] == id &&
                    event['turnId'] == active &&
                    n > _cursor)) {
              mismatch = true;
              break;
            }
            continue;
          }
          failures = 0;
          repaired = false;
          error = null;
          notifyListeners();
          if (active == null) break;
        }
        if (!valid()) return;
        empty = cursor == _cursor ? empty + 1 : 0;
        if (!mismatch && active != null && empty < 8) {
          await Future<void>.delayed(const Duration(seconds: 1));
          continue;
        }
        if (mismatch && repaired) {
          _stopRecovery();
          return;
        }
        repaired = mismatch;
      } catch (_) {
        if (!valid()) return;
        if (failures >= 3) {
          _stopRecovery();
          return;
        }
        error = '连接中断，正在恢复';
        notifyListeners();
        await Future<void>.delayed(Duration(seconds: 1 << failures));
        failures++;
      }
      while (valid() && busy) {
        await Future<void>.delayed(const Duration(milliseconds: 100));
      }
      if (!valid()) return;
      await run(() => snapshot(id, failures: failures, repaired: repaired));
      return;
    }
  }

  void _stopRecovery() {
    error = '暂时无法同步，请重试';
    notifyListeners();
  }
}
