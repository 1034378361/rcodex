import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:rcodex_protocol/models/botgroup_review.dart';
import '../../../services/gateway_api.dart';
import '../../../models/auth_config.dart';

typedef Need = Map<String, dynamic>;
const needKinds = {
  'computer_use_takeover': '人工接管',
  'approval': '审批',
  'input_request': '提问',
  'botgroup_ask': '待拍板',
};
const staleNeed = '已在其他设备处理或已失效';

class NeedsInput extends ChangeNotifier {
  NeedsInput(
    this.api,
    this.config,
    this.isCurrent, {
    this.pollInterval = const Duration(seconds: 35),
    this.load,
  });
  final Duration pollInterval;
  final Future<Need> Function()? load;
  Timer? _poll;
  bool _foreground = true, _resume = false;
  int _requests = 0;
  bool get foreground => _foreground;

  // 仅比较当前快照内的跨会话 ID，普通状态变化和同批对账不重启浮囊。
  Set<String> _external = {};
  int get externalCount => _external.length;
  int notice = 0;
  bool floating = false;
  List<Need>? _snapshot;

  void _syncNotice({bool reveal = false}) {
    if (total <= 0) {
      _external.clear();
      _snapshot = null;
      floating = false;
      return;
    }
    if (opened || (!reveal && identical(_snapshot, items))) return;
    _snapshot = items;
    final next = items
        .where((n) => !isCurrent(n))
        .map((n) => n['id'] as String)
        .toSet();
    if (next.isEmpty) {
      floating = false;
    } else if (reveal || next.any((id) => !_external.contains(id))) {
      floating = true;
      notice++;
    }
    _external = next;
  }

  void pageChanged() {
    if (closed) return;
    _syncNotice(reveal: true);
    emit();
  }

  void dock() {
    if (closed || !floating) return;
    floating = false;
    emit();
  }

  void setForeground(bool active) {
    if (closed || _foreground == active) return;
    _foreground = active;
    _resume = active;
    if (active) unawaited(refresh(silent: true));
    emit();
  }

  void _schedulePoll() {
    if (!_foreground || total <= 0 || config.isDemo) {
      _poll?.cancel();
      _poll = null;
      return;
    }
    _poll ??= Timer(pollInterval, () {
      _poll = null;
      if (closed) return;
      if (_requests == 0 && busy.isEmpty && _batch?.isActive != true) {
        unawaited(refresh(silent: true));
      } else {
        _schedulePoll();
      }
    });
  }

  final GatewayApi api;
  final AuthConfig config;
  final bool Function(Need) isCurrent;
  int total = 0, running = 0, _revision = -1, _serial = 0;
  bool online = true,
      opened = false,
      failed = false,
      loaded = false,
      closed = false,
      done = false;
  String info = '', busy = '';
  List<Need> items = [];
  final alerts = <String>{};
  Timer? _dismiss, _batch;
  final reviews = <String, BotGroupReview>{};
  void emit() {
    if (closed) return;
    _syncNotice();
    _schedulePoll();
    notifyListeners();
  }

  void connection(bool value) {
    online = value;
    if (value) {
      unawaited(refresh(silent: true));
    }
    emit();
  }

  void event(Need data) {
    final revision = data['revision'] as int;
    if (revision <= _revision) return;
    _revision = revision;
    final before = total;
    _counts(data);
    if (total == 0) items = [];
    final changed = (data['changedIds'] as List?) ?? [];
    // 只有明细才能判断当前页与跨端撤回，短时间内的多条事件合并为一次核对。
    if (total == 0) alerts.clear();
    if (opened || total != before || changed.isNotEmpty) {
      _serial++;
      _batch?.cancel();
      if (busy.isNotEmpty && !done) {
        emit();
        return;
      }
      _batch = Timer(
        const Duration(milliseconds: 200),
        () => refresh(alert: !opened),
      );
    }
    emit();
  }

  void _counts(Need data) {
    total = data['totalPendingCount'] as int;
    running = (data['runningSummary'] as Need)['total'] as int;
  }

  Future<void> refresh({bool alert = false, bool silent = false}) async {
    if (closed || config.isDemo) return;
    _batch?.cancel();
    final serial = ++_serial;
    _requests++;
    try {
      final data = await (load?.call() ?? api.fetchNeedsInput(config));
      if (closed || serial != _serial) return;
      final next = (data['items'] as List).cast<Need>().take(100).toList();
      final verified = <String, BotGroupReview>{};
      for (final n in next) {
        final payload = n['inlinePayload'] as Need?;
        final r = payload?['review'] as Need?;
        if (r == null || r['directEnabled'] != true || r['revision'] is! int) {
          continue;
        }
        final opts = (r['options'] as List?)?.cast<Need>();
        if (opts == null ||
            opts.length != (payload?['options'] as List?)?.length ||
            !opts.any((o) => o['optionId'] == r['optionId'])) {
          continue;
        }
        if (opts.indexed.every(
          (pair) =>
              pair.$2['optionIndex'] == pair.$1 &&
              pair.$2['optionId'] is String,
        )) {
          verified[n['id']] = BotGroupReview({...r, 'enabled': true});
        }
      }
      if (closed || serial != _serial) return;
      reviews
        ..clear()
        ..addAll(verified);
      _counts(data);
      _revision = data['revision'];
      final ids = items.map((n) => n['id']).toSet();
      final added = next.where((n) => !ids.contains(n['id'])).toList();
      alerts.removeWhere(
        (id) => !next.any((n) => n['id'] == id && !isCurrent(n)),
      );
      if (loaded && opened && busy.isEmpty) {
        if (ids.difference(next.map((n) => n['id']).toSet()).isNotEmpty) {
          info = staleNeed;
        } else if (added.isNotEmpty) {
          info = '有新的待处理事项';
        }
      }
      if (loaded && alert && !opened) {
        alerts.addAll(
          added.where((n) => !isCurrent(n)).map((n) => n['id'] as String),
        );
        if (alerts.isNotEmpty) {
          _dismiss?.cancel();
          _dismiss = Timer(const Duration(milliseconds: 2500), () {
            alerts.clear();
            emit();
          });
        }
      }
      loaded = true;
      failed = false;
      items = next;
    } catch (_) {
      if (serial == _serial && !silent) failed = true;
    } finally {
      _requests--;
      if (!closed && serial == _serial && _resume) {
        _resume = false;
        _syncNotice(reveal: true);
      }
    }
    emit();
  }

  bool canSubmit(Need n) {
    if (n['actionMode'] != 'inline_action' || n['riskLevel'] == 'L3') {
      return false;
    }
    if (n['kind'] == 'approval') {
      return [null, 'L1', 'L2'].contains(n['riskLevel']);
    }
    final p = n['inlinePayload'] as Need?, r = p?['review'] as Need?;
    final length = (p?['options'] as List?)?.length ?? 0;
    if (n['kind'] == 'input_request') {
      return length > 0 && p?['questionId'] is String;
    }
    return n['kind'] == 'botgroup_ask' &&
        length >= 2 &&
        length <= 6 &&
        (r == null ||
            (reviews.containsKey(n['id']) &&
                r['directEnabled'] == true &&
                r['nextTargetName'] != null &&
                r['nextTaskPreview'] != null));
  }

  Future<void> submit(Need n, int index, [String decision = '']) async {
    if (closed ||
        busy.isNotEmpty ||
        !online ||
        failed ||
        !items.contains(n) ||
        !canSubmit(n)) {
      return;
    }
    busy = n['id'];
    info = '';
    emit();
    try {
      final t = n['target'] as Need;
      final body = reviews[busy]
          ?.select(
            index,
            ((n['inlinePayload'] as Need)['options'] as List).cast<String>(),
          )
          .body(t['messageId'], t['seq']);
      final ok = await api.resolveNeed(
        config,
        n,
        index: index,
        decision: decision,
        reviewBody: body,
      );
      if (ok) {
        done = true;
        emit();
        await Future<void>.delayed(const Duration(milliseconds: 350));
      } else {
        info = staleNeed;
        done = true;
      }
      items = items.where((v) => v['id'] != busy).toList();
      await refresh();
      await Future<void>.delayed(const Duration(milliseconds: 250));
    } catch (_) {
      info = '提交失败，请重试';
      await refresh();
    } finally {
      busy = '';
      done = false;
      emit();
    }
  }

  @override
  void dispose() {
    closed = true;
    _poll?.cancel();
    _batch?.cancel();
    _dismiss?.cancel();
    super.dispose();
  }
}
