import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_media_preview.dart';
import 'botgroup_header.dart';
import 'botgroup_ui_helpers.dart';

part 'botgroup_audit_events.dart';
part 'botgroup_audit_timeline.dart';

typedef _Session = Map<String, dynamic>;

final class DesktopBotGroupSessionsSheet extends StatefulWidget {
  const DesktopBotGroupSessionsSheet({
    super.key,
    required this.api,
    required this.endpoint,
    required this.group,
    required this.liveActivities,
    this.initialBotId,
    required this.onClose,
  });
  final GatewayApi api;
  final AuthConfig endpoint;
  final BotGroupModel group;
  final List<BotGroupLiveActivityModel> liveActivities;
  final String? initialBotId;
  final VoidCallback onClose;

  @override
  State<DesktopBotGroupSessionsSheet> createState() => _SessionsState();
}

class _SessionsState extends State<DesktopBotGroupSessionsSheet> {
  late String? _member = widget.initialBotId;
  String? _session;
  bool _detail = false;
  String _filter = '全部';
  List<_Session> _sessions = const [];
  _Session _summary = const {};
  List<_AuditRow> _rows = const [];
  int _generation = 0;
  bool _loading = false, _reading = false;
  String? _error, _eventError;
  Timer? _timer;
  String get _path =>
      '/botgroups/${Uri.encodeComponent(widget.group.id)}/sessions';
  bool _wide = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final wide = MediaQuery.sizeOf(context).width >= 768;
    final selected = _selected;
    if (wide &&
        !_wide &&
        !_detail &&
        !_reading &&
        selected != null &&
        !_pending(selected)) {
      _read(selected['sessionId'], false);
    }
    _wide = wide;
  }

  bool _pending(_Session item) =>
      item['isPendingSession'] == true ||
      item['sessionId'].startsWith('queued:');
  bool _active(_Session item) => const {
    'running',
    'starting',
    'waiting_approval',
    'waiting-approval',
  }.contains(item['status']);
  int _queued(_Session item) => max(
    item['status'] == 'queued' ? 1 : 0,
    item['queuedTaskCount'] as int? ?? 0,
  );

  @override
  void initState() {
    super.initState();
    _load();
    _timer = Timer.periodic(const Duration(seconds: 3), (_) {
      if (!_loading &&
          !_reading &&
          (widget.liveActivities.isNotEmpty ||
              _sessions.any(
                (item) => _pending(item) || _active(item) || _queued(item) > 0,
              ))) {
        _load(silent: true);
      }
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Iterable<_Session> get _visible =>
      _sessions.where((item) => _member == null || item['botId'] == _member);
  _Session? get _selected =>
      _visible.where((item) => item['sessionId'] == _session).firstOrNull;

  Future<void> _load({bool silent = false}) async {
    if (_loading) return;
    _loading = true;
    if (!silent) setState(() => _error = null);
    try {
      final result = await widget.api.scheduleRequest(
        widget.endpoint,
        _path,
        query: {'limit': '50'},
      );
      if (!mounted) return;
      final entries = <String, _Session>{
        for (final item
            in (result['sessions'] as List? ?? const [])
                .whereType<_Session>()
                .take(50))
          if (item['sessionId'] is String && item['sessionId'] != '')
            item['sessionId']: item,
      };
      for (final activity in widget.liveActivities) {
        final id = activity.sessionId?.isNotEmpty == true
            ? activity.sessionId!
            : 'queued:${activity.botId}';
        if (entries.containsKey(id) ||
            id.startsWith('queued:') &&
                entries.values.any(
                  (item) =>
                      item['botId'] == activity.botId &&
                      (_active(item) || _pending(item)),
                )) {
          continue;
        }
        entries[id] = {
          'sessionId': id,
          'botId': activity.botId,
          'botName': activity.botName,
          'status': activity.status,
          'model': activity.model,
          'updatedAt': activity.updatedAt,
        };
      }
      final previous = _selected;
      _sessions = entries.values.toList();
      if (_visible.isEmpty) _member = null;
      final next =
          _selected ??
          (previous != null && _pending(previous)
              ? _visible
                    .where((item) => item['botId'] == previous['botId'])
                    .firstOrNull
              : null) ??
          _visible.firstOrNull;
      _error = null;
      if (next != null) {
        _select(next, open: false, silent: silent);
      } else {
        _session = null;
        _detail = false;
        _generation++;
        _reading = false;
      }
    } catch (error) {
      if (mounted && (!silent || _sessions.isEmpty)) _error = '读取会话失败：$error';
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _select(_Session item, {bool open = true, bool silent = false}) {
    final id = item['sessionId'] as String;
    final changed = _session != id;
    setState(() {
      if (open) _detail = true;
      if (changed) {
        _session = id;
        _rows = const [];
        _summary = const {};
        _filter = '全部';
        _eventError = null;
        _generation++;
        _reading = false;
      }
    });
    if (!_pending(item) && !_reading && (_wide || _detail)) {
      _read(id, silent && !changed);
    }
  }

  Future<void> _read(String id, bool silent) async {
    final generation = ++_generation;
    _reading = true;
    if (!silent) _eventError = null;
    try {
      final result = await widget.api.scheduleRequest(
        widget.endpoint,
        '$_path/${Uri.encodeComponent(id)}/events',
        query: {'limit': '200'},
      );
      if (!mounted || generation != _generation) return;
      _summary = result['auditSummary'] as _Session? ?? const {};
      _rows = _auditRows(result['events'] as List? ?? const []);
      _eventError = null;
    } catch (error) {
      if (mounted && generation == _generation && (!silent || _rows.isEmpty)) {
        _eventError = '读取会话失败：$error';
      }
    } finally {
      if (mounted && generation == _generation) {
        setState(() => _reading = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final running = _sessions.where(_active).length;
    final queued = _sessions.fold<int>(
      0,
      (total, item) => total + _queued(item),
    );
    final loading =
        (_loading && _sessions.isEmpty) || (_reading && _rows.isEmpty);
    return DesktopSheetShell(
      width: min(1216, MediaQuery.sizeOf(context).width * .94),
      onClose: widget.onClose,
      header: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: 5,
        children: [
          Row(
            children: [
              Expanded(
                child: Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    if (!_wide && _detail)
                      DesktopButton.icon(
                        size: 24,
                        tooltip: '返回',
                        onPressed: () => setState(() => _detail = false),
                        child: const DesktopIcon(DesktopGlyph.chevronLeft, size: 14),
                      ),
                    const Text(
                      '群会话审计',
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 176),
                      child: _tag(widget.group.name),
                    ),
                    if (running > 0)
                      DesktopStatusDot(
                        '运行中 $running',
                        tone: DesktopTone.info,
                        pulse: true,
                      ),
                    if (queued > 0)
                      DesktopStatusDot(
                        '排队中 $queued',
                        tone: DesktopTone.neutral,
                      ),
                  ],
                ),
              ),
              DesktopButton(
                height: 24,
                onPressed: _loading || _reading ? null : () => _load(),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  spacing: 4,
                  children: [
                    if (loading)
                      const SizedBox.square(
                        dimension: 12,
                        child: DesktopSpinner(),
                      )
                    else
                      const DesktopIcon(DesktopGlyph.refresh, size: 12),
                    const Text('刷新'),
                  ],
                ),
              ),
            ],
          ),
          Text(
            '查看本群关联底层会话的完整 Prompt、记忆召回注入、思考过程与工具调用明细',
            style: TextStyle(fontSize: 12, color: tokens.textMuted),
          ),
        ],
      ),
      body: _wide
          ? Row(
              children: [
                SizedBox(width: 320, child: _list(tokens)),
                Expanded(child: _events()),
              ],
            )
          : _detail
          ? _events()
          : _list(tokens),
    );
  }

  Widget _events() => ColoredBox(
    color: RcodexDesktopTokens.of(context).surfaceL0,
    child: _eventContent(),
  );

  Widget _eventContent() {
    final selected = _selected;
    if (selected == null) {
      return const Center(child: Text('请从左侧选择一个底层会话查看详细执行流水与记忆召回审计。'));
    }
    if (_pending(selected)) {
      return Center(
        child: Text(
          selected['status'] == 'queued'
              ? '任务正在排队，启动后将自动显示执行流水。'
              : '正在启动会话，稍后将自动显示执行流水。',
        ),
      );
    }
    if (_eventError != null) return _failure(_eventError!);
    if (_reading && _rows.isEmpty) {
      return const Center(child: Text('正在加载完整会话原始事件流…'));
    }
    return _Timeline(
      key: ValueKey(_session),
      session: selected,
      summary: _summary,
      rows: _rows,
      filter: _filter,
      onFilter: (value) => setState(() => _filter = value),
    );
  }

  Widget _avatar(BotGroupMemberModel member) => SizedBox.square(
    dimension: 16,
    child: FittedBox(
      child: DesktopBotAvatar(
        seed: member.botId,
        avatar: toDesktopAvatarConfig(member.avatar, widget.endpoint),
        imageHeaders: buildGatewayImageHeaders(widget.endpoint),
        size: DesktopAvatarSize.xs,
        preferStatic: true,
      ),
    ),
  );

  Widget _list(RcodexDesktopTokens tokens) {
    final counts = <String, int>{};
    for (final item in _sessions) {
      counts.update(
        '${item['botId']}',
        (value) => value + 1,
        ifAbsent: () => 1,
      );
    }
    final visible = _visible.toList();
    Widget chip(BotGroupMemberModel? member) => DesktopButton(
      height: 24,
      padding: const EdgeInsets.symmetric(horizontal: 8),
      selected: _member == member?.botId,
      onPressed: () {
        _member = member?.botId;
        _select(_visible.first, open: false);
      },
      child: Row(
        mainAxisSize: MainAxisSize.min,
        spacing: 4,
        children: [
          if (member != null) _avatar(member),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 80),
            child: Text(
              member?.displayName ?? '全部',
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 11),
            ),
          ),
          Text(
            member == null
                ? '(${_sessions.length})'
                : '${counts[member.botId]}',
            style: const TextStyle(fontSize: 11),
          ),
        ],
      ),
    );
    return ColoredBox(
      color: tokens.surfaceL1Rail,
      child: _error != null
          ? _failure(_error!)
          : _sessions.isEmpty
          ? Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                spacing: 8,
                children: [
                  if (_loading)
                    const SizedBox.square(
                      dimension: 16,
                      child: DesktopSpinner(),
                    )
                  else
                    DesktopIcon(
                      DesktopGlyph.clock,
                      color: tokens.textMuted.withValues(alpha: .4),
                    ),
                  Text(_loading ? '正在加载群关联会话…' : '当前暂无可审计的底层会话记录。'),
                ],
              ),
            )
          : ListView.builder(
              padding: const EdgeInsets.all(8),
              itemCount: visible.length + 1,
              itemBuilder: (context, index) {
                if (index == 0) {
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Wrap(
                        spacing: 4,
                        runSpacing: 4,
                        children: [
                          chip(null),
                          for (final member in widget.group.members)
                            if (counts.containsKey(member.botId)) chip(member),
                        ],
                      ),
                      const SizedBox(height: 8),
                    ],
                  );
                }
                final item = visible[index - 1];
                final selected = item['sessionId'] == _session;
                final member = widget.group.members
                    .where((member) => member.botId == item['botId'])
                    .firstOrNull;
                final (label, tone) = switch (item['status']) {
                  'running' || 'starting' => ('运行中', DesktopTone.info),
                  'queued' => ('排队中', DesktopTone.neutral),
                  'waiting_approval' ||
                  'waiting-approval' => ('待审批', DesktopTone.warning),
                  'failed' || 'error' => ('失败', DesktopTone.danger),
                  'cancelled' || 'interrupted' => ('已中断', DesktopTone.neutral),
                  _ => ('已完成', DesktopTone.neutral),
                };
                final rowInner = Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 10,
                    vertical: 8,
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    spacing: 6,
                    children: [
                      Row(
                        spacing: 4,
                        children: [
                          if (member != null) _avatar(member),
                          Expanded(
                            child: Text(
                              '${item['botName'] ?? member?.displayName ?? item['botId']}',
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ),
                          if (item['isCurrentBinding'] == true &&
                              !_pending(item))
                            _tag('当前绑定'),
                          _tag(label, tone),
                        ],
                      ),
                      DefaultTextStyle(
                        style: TextStyle(
                          fontSize: 11,
                          color: tokens.textMuted,
                          fontFeatures: DesktopType.figures,
                        ),
                        child: Wrap(
                          spacing: 8,
                          runSpacing: 2,
                          children: [
                            if (item['model'] != null)
                              ConstrainedBox(
                                constraints: const BoxConstraints(
                                  maxWidth: 144,
                                ),
                                child: Text(
                                  '${item['model']}',
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontFamily: 'monospace',
                                  ),
                                ),
                              ),
                            Text('${item['turnCount'] ?? 0} 轮'),
                            if (item['status'] != 'queued' && _queued(item) > 0)
                              _tag('+${_queued(item)} 排队'),
                            if (item['estimatedPromptTokens']
                                case final num count when count > 0)
                              Text('~${_compact(count)} tok'),
                            if (item['cacheHitRate'] case final num rate)
                              _rate(rate, '命中 '),
                            if (item['updatedAt'] != null)
                              Text(groupScheduleTime(item['updatedAt'])),
                          ],
                        ),
                      ),
                      if (item['rebuildReason'] != null ||
                          item['handoverCapsuleChars'] != null)
                        Wrap(spacing: 4, children: _badges(item)),
                    ],
                  ),
                );
                return Padding(
                  padding: const EdgeInsets.only(bottom: 4),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(DesktopRadius.lg),
                    hoverColor: selected ? Colors.transparent : tokens.hover,
                    onTap: () => _select(item),
                    child: selected
                        ? DesktopSurface(
                            elevation: DesktopElevation.l2,
                            radius: DesktopRadius.lg,
                            animate: true,
                            child: rowInner,
                          )
                        : rowInner,
                  ),
                );
              },
            ),
    );
  }
}

String _compact(num value) =>
    value >= 1000 ? '${(value / 1000).toStringAsFixed(1)}k' : '$value';
Widget _failure(String text) => Center(
  child: Container(
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(
      color: Colors.red.withValues(alpha: .06),
      borderRadius: BorderRadius.circular(8),
    ),
    child: Text(text, style: const TextStyle(color: Colors.red)),
  ),
);
Widget _tag(String label, [DesktopTone tone = DesktopTone.neutral]) => Builder(
  builder: (context) {
    final colors = RcodexDesktopTokens.of(context).semantic(tone);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
      decoration: BoxDecoration(
        color: colors.soft,
        borderRadius: BorderRadius.circular(DesktopRadius.pill),
      ),
      child: Text(
        label,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontSize: 10,
          height: 1.2,
          fontFeatures: DesktopType.figures,
          color: colors.foreground,
        ),
      ),
    );
  },
);
Widget _rate(num rate, String prefix, {int digits = 0}) => _tag(
  '$prefix${rate.toStringAsFixed(digits)}%',
  rate >= 70
      ? DesktopTone.success
      : rate >= 40
      ? DesktopTone.warning
      : DesktopTone.danger,
);
List<Widget> _badges(_Session item) {
  const reasons = {
    'initial': '首次创建',
    'continue_failed': '续聊失败降级',
    'session_missing': '原会话缺失',
    'max_turns': '超40轮轮换',
    'bootstrap_changed': '配置变更',
    'provider_changed': '模型/Provider变更',
    'workspace_changed': '工作区变更',
    'manual_reset': '手动重置',
  };
  final reason = item['rebuildReason'];
  return [
    if (reason != null)
      _tag(reasons[reason] ?? '$reason', switch (reason) {
        'continue_failed' || 'session_missing' => DesktopTone.warning,
        'max_turns' => DesktopTone.info,
        _ => DesktopTone.neutral,
      }),
    if (item['handoverCapsuleChars'] case final num count when count > 0)
      _tag('现场胶囊 $count 字', DesktopTone.info),
  ];
}
