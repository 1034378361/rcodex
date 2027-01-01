import 'dart:async';
import 'dart:io';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path_provider/path_provider.dart';
import 'package:rcodex_protocol/models/task_board.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';
import 'package:rcodex_protocol/services/gateway_api_task_board.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import '../../gateway/desktop_data.dart';
import '../../gateway/desktop_needs_input_store.dart';
import '../botgroups/botgroup_ui_helpers.dart';
import 'task_board_model.dart';

part 'task_board_cards.dart';
part 'task_board_drawer.dart';
part 'task_board_flow.dart';
part 'task_board_popover.dart';

class DesktopTaskBoard extends StatefulWidget {
  const DesktopTaskBoard({
    super.key,
    required this.data,
    required this.foreground,
    required this.onJump,
    this.initialGroupId,
    this.onBadgeSync,
    this.onClose,
    this.onGlobal,
    this.needsInputStore,
  });
  final DesktopData data;
  final bool foreground;
  final String? initialGroupId;
  final void Function(String groupId, int seq) onJump;
  final VoidCallback? onBadgeSync, onClose;
  final ValueChanged<String>? onGlobal;
  final DesktopNeedsInputStore? needsInputStore;
  @override
  State<DesktopTaskBoard> createState() => _BoardState();
}

class _BoardState extends State<DesktopTaskBoard> with WidgetsBindingObserver {
  void update(VoidCallback change) => setState(change);
  bool get drawer => widget.onClose != null;
  RcodexDesktopTokens get tokens => RcodexDesktopTokens.of(context);
  Timer? timer;
  int epoch = 0, limit = 20;
  bool loading = false,
      writing = false,
      flow = false,
      allLanes = false,
      ignored = false,
      picking = false;
  String? group, error, focus;
  TaskBoardRange range = TaskBoardRange.today;
  _ColumnKind? mobile;
  final collapsed = <_ColumnKind>{};
  bool railCollapsed = false;
  final search = TextEditingController();
  String query = '';
  bool resumed = true;
  bool get active => resumed && widget.foreground;
  bool get animate => active && !MediaQuery.disableAnimationsOf(context);
  List<BoardTask> filtered = [];
  final runningSummaries = <String, String>{};

  final expanded = <String>{};
  TaskBoardSnapshot? snapshot;
  List<BoardTask> tasks = [];
  List<BoardLane> lanes = [];
  BoardTask? selected;
  BoardStep? step;
  Offset anchor = Offset.zero;
  final surface = GlobalKey();
  File? preferences;
  bool preferencesChanged = false;
  int scope = 0;
  static const _undoWindow = Duration(seconds: 6);
  int _undoGeneration = 0;
  Timer? _undoTimer;
  VoidCallback? _dismissUndo;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final state = WidgetsBinding.instance.lifecycleState;
    resumed = state == null || state == AppLifecycleState.resumed;
    start();
  }

  @override
  void didUpdateWidget(DesktopTaskBoard old) {
    super.didUpdateWidget(old);
    if (old.data != widget.data ||
        old.initialGroupId != widget.initialGroupId) {
      start();
    } else if (old.foreground != widget.foreground) {
      syncTimer();
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final next = state == AppLifecycleState.resumed;
    if (next == resumed) return;
    setState(() => resumed = next);
    syncTimer();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    search.dispose();
    _invalidateUndo();
    timer?.cancel();
    epoch++;
    scope++;
    super.dispose();
  }

  void start() {
    _invalidateUndo();
    scope++;
    epoch++;
    writing = false;
    loading = false;
    search.clear();
    query = '';
    group = widget.initialGroupId;
    reset();
    syncTimer();
    if (!drawer) unawaited(readPreferences(scope, epoch));
  }

  Future<void> readPreferences(int generation, int request) async {
    try {
      final dir = await getApplicationSupportDirectory();
      if (!mounted || generation != scope) return;
      final file = preferences = File('${dir.path}/task-board-prefs');
      if (!await file.exists()) return;
      final saved = await file.readAsLines();
      if (!mounted ||
          generation != scope ||
          preferencesChanged ||
          request != epoch ||
          saved.length != 2 ||
          writing) {
        return;
      }
      final next = TaskBoardRange.values
          .where((item) => item.value == saved.first)
          .firstOrNull;
      setState(() => flow = saved.last == 'flow');
      if (next != null && next != range) {
        range = next;
        reset();
        load();
      }
    } on Exception {
      return;
    }
  }

  Future<void> savePreferences() async {
    if (drawer) return;
    preferencesChanged = true;
    try {
      await preferences?.writeAsString(
        '${range.value}\n${flow ? 'flow' : 'board'}',
      );
    } on FileSystemException {
      return;
    }
  }

  void syncTimer() {
    timer?.cancel();
    if (!active) {
      epoch++;
      loading = false;
      return;
    }
    load();
    timer = Timer.periodic(const Duration(seconds: 10), (_) {
      if (!loading && !writing) load(silent: true);
    });
  }

  void reset() {
    limit = drawer ? 30 : 20;
    snapshot = null;
    tasks = [];
    filtered = [];
    runningSummaries.clear();
    mobile = null;
    lanes = [];
    focus = null;
    allLanes = false;
    expanded.clear();
    collapsed.clear();
    closeDetails();
    error = null;
  }

  void applyFilters() {
    // 保留完整快照供详情、合并与撤销使用，仅在数据或筛选变化时重建泳道。
    filtered = tasks.where((task) {
      if (task.status == BoardStatus.ignored) return false;
      if (focus != null &&
          task.owner.botId != focus &&
          !task.steps.any((step) => step.botId == focus)) {
        return false;
      }
      return query.isEmpty ||
          [
            task.title,
            task.fullTitle,
            task.summary,
            task.groupName,
            task.owner.name,
            '#${task.rootSeq}',
            ...task.steps.map((step) => step.name),
          ].any((field) => field.toLowerCase().contains(query));
    }).toList();
    lanes = buildTaskBoardLaneUnits(filtered, snapshot?.merges ?? const []);
  }

  void selectMember(String? id) => setState(() {
    focus = focus == id ? null : id;
    mobile = null;
    closeDetails();
    applyFilters();
  });

  void closeDetails() {
    selected = null;
    step = null;
    picking = false;
    ignored = false;
  }

  void select(BoardTask task, Offset position, [BoardStep? target]) {
    final box = surface.currentContext!.findRenderObject()! as RenderBox;
    setState(() {
      closeDetails();
      selected = task;
      step = target;
      anchor = box.globalToLocal(position);
    });
  }

  void jump(BoardTask task, [BoardStep? target]) {
    final seq = target?.seq ?? 0;
    setState(closeDetails);
    widget.onJump(task.groupId, seq > 0 ? seq : task.rootSeq);
  }

  void filter(String? id, TaskBoardRange next) {
    if (writing) return;
    _invalidateUndo();
    setState(() {
      group = id;
      range = next;
      reset();
    });
    savePreferences();
    load();
  }

  Future<void> load({bool silent = false}) async {
    if (!active || writing) return;
    final ticket = ++epoch;
    setState(() {
      loading = true;
      if (!silent) error = null;
    });
    try {
      final result = await widget.data.api.getTaskBoard(
        widget.data.endpoint,
        range: range,
        groupId: group,
        limitPerColumn: limit,
        includeIgnored: !drawer,
      );
      if (!mounted || ticket != epoch) return;
      snapshot = result;
      error = null;
      tasks =
          result.tasks
              .where((task) => group == null || task.groupId == group)
              .toList()
            ..sort(compareBoardTasks);
      // 每次快照仅扫描一次步骤，成员栏不按人数重复遍历任务。
      runningSummaries.clear();
      for (final task in tasks) {
        for (final item in task.steps) {
          if (item.state == 'running' && item.summary.isNotEmpty) {
            runningSummaries.putIfAbsent(item.botId, () => item.summary);
          }
        }
      }
      applyFilters();
      final old = selected;
      if (old != null) {
        selected = tasks
            .where((task) => task.groupId == old.groupId && task.id == old.id)
            .firstOrNull;
        step = selected?.steps.where((item) => item.id == step?.id).firstOrNull;
      }
    } catch (failure) {
      if (mounted && ticket == epoch) error = boardError(failure);
    } finally {
      if (mounted && ticket == epoch) setState(() => loading = false);
    }
  }

  void _invalidateUndo() {
    _undoGeneration++;
    _undoTimer?.cancel();
    _undoTimer = null;
    _dismissUndo?.call();
    _dismissUndo = null;
  }

  void _showUndo(VoidCallback undo) {
    final generation = _undoGeneration;
    var expired = false;
    var consumed = false;
    // 有效期从写入成功开始，不依赖提示条入场、退场或无障碍模式的时长。
    _undoTimer = Timer(_undoWindow, () {
      expired = true;
      if (generation == _undoGeneration) _invalidateUndo();
    });
    _dismissUndo = DesktopToastHost.show(
      context,
      '任务状态已更新',
      duration: _undoWindow,
      action: (
        label: '撤销',
        onPressed: () {
          if (!mounted ||
              expired ||
              consumed ||
              generation != _undoGeneration) {
            return;
          }
          consumed = true;
          undo();
        },
      ),
    );
  }

  Future<void> write(
    Future<void> Function() action, {
    VoidCallback? undo,
  }) async {
    if (writing || !active) return;
    _invalidateUndo();
    final ticket = scope;
    epoch++;
    setState(() {
      writing = true;
      loading = false;
      error = null;
    });
    try {
      await action();
      if (!mounted || ticket != scope) return;
      setState(() {
        writing = false;
        closeDetails();
      });
      widget.onBadgeSync?.call();
      if (undo != null) _showUndo(undo);
      await load(silent: true);
    } catch (failure) {
      if (mounted && ticket == scope) {
        setState(() {
          writing = false;
          error = boardError(failure);
          closeDetails();
        });
      }
    }
  }

  void mutate(BoardTask task, TaskAction action) {
    late final TaskAction previous;
    write(
      () async {
        previous = await widget.data.api.mutateTaskBoardTask(
          widget.data.endpoint,
          task,
          action,
        );
      },
      undo: () => write(
        () => widget.data.api.mutateTaskBoardTask(
          widget.data.endpoint,
          task,
          previous,
        ),
      ),
    );
  }

  String boardError(Object failure) {
    if (failure is GatewayApiException) {
      return switch (failure.code) {
        'botgroup_task_merge_conflict' => '请选择同群内未合并、未忽略的其他需求',
        'botgroup_task_merge_invalid' => '合并参数无效，请重新选择目标需求',
        'botgroup_task_not_found' ||
        'botgroup_task_merge_not_found' => '需求或合并分支不存在，请刷新后重试',
        'botgroup_not_found' => '协作群不存在或已移除',
        _ => failure.statusCode == 403 ? '无权访问该协作群' : '任务看板请求失败，请重试',
      };
    }
    return '无法更新任务看板，请检查连接后重试';
  }

  Widget button(String label, VoidCallback? action, {bool active = false}) =>
      DesktopButton(
        height: 28,
        selected: active,
        onPressed: writing ? null : action,
        child: Text(label, style: DesktopType.caption),
      );
  Widget icon(DesktopGlyph glyph, String label, VoidCallback? action) =>
      DesktopButton.icon(
        tooltip: label,
        onPressed: writing ? null : action,
        child: DesktopIcon(glyph, size: 15),
      );
  Widget header(double width, bool showRail, bool canExpand) {
    final counts = snapshot?.summary;
    final groups = snapshot?.groups ?? const {};
    final hidden = tasks
        .where((task) => task.status == BoardStatus.ignored)
        .length;
    final compact = width < 900;
    final active = snapshot?.members.where((m) => m.botId == focus).firstOrNull;
    final title = Row(
      mainAxisSize: MainAxisSize.min,
      spacing: 8,
      children: [
        const DesktopIcon(DesktopGlyph.listChecks),
        Flexible(
          child: Text(
            '任务看板',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: DesktopType.title,
          ),
        ),
        if (!drawer && canExpand && !showRail)
          icon(
            DesktopGlyph.sidebar,
            '展开成员栏',
            () => setState(() => railCollapsed = false),
          ),
        if (!drawer && !showRail) memberMenu(),
        if (widget.needsInputStore != null)
          ListenableBuilder(
            listenable: widget.needsInputStore!,
            builder: (context, _) {
              final count = widget.needsInputStore!.totalPendingCount;
              if (count <= 0) return const SizedBox.shrink();
              return DesktopBadge('待我处理 ($count)', tone: DesktopTone.warning);
            },
          ),
        if (!drawer && !compact && width >= 1140 && counts != null) ...[
          Text(
            counts.todayTotal == 0
                ? '今日暂无任务'
                : '今日 ${counts.todayDone}/${counts.todayTotal} 完成',
            style: DesktopType.caption.copyWith(color: tokens.textMuted),
          ),
          if (counts.todayTotal > 0)
            SizedBox(
              width: 80,
              child: LinearProgressIndicator(
                value: (counts.todayDone / counts.todayTotal).clamp(0, 1),
                color: tokens.semantic(DesktopTone.success).base,
                backgroundColor: tokens.muted,
                minHeight: 6,
                borderRadius: BorderRadius.circular(4),
              ),
            ),
        ],
      ],
    );
    final rangeSegment = DesktopSegmentedControl<TaskBoardRange>(
      height: 30,
      value: range,
      onChanged: (next) {
        if (!writing) filter(group, next);
      },
      options: [
        for (final item in TaskBoardRange.values)
          if (!drawer || item != TaskBoardRange.open)
            (value: item, label: item.label, icon: null),
      ],
    );
    if (drawer) {
      return Padding(
        padding: const EdgeInsets.fromLTRB(14, 0, 0, 10),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              height: DesktopMetrics.header,
              child: Row(
                children: [
                  Expanded(
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      alignment: Alignment.centerLeft,
                      child: title,
                    ),
                  ),
                  if (widget.onGlobal != null)
                    icon(
                      DesktopGlyph.open,
                      '打开全局任务看板',
                      () => widget.onGlobal!(group!),
                    ),
                  icon(DesktopGlyph.refresh, '刷新任务看板', loading ? null : load),
                ],
              ),
            ),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: rangeSegment,
            ),
          ],
        ),
      );
    }
    final inline = groups.entries.take(3);
    final more = groups.entries.skip(inline.length);
    final groupSegment = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Flexible(
          child: SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: DesktopSegmentedControl<String?>(
              value: group,
              height: 30,
              onChanged: (key) => filter(key, range),
              options: [
                (value: null, label: width < 640 ? '全部' : '全部群', icon: null),
                for (final entry in inline)
                  (value: entry.key, label: entry.value.name, icon: null),
              ],
            ),
          ),
        ),
        if (more.isNotEmpty)
          PopupMenuButton<String>(
            tooltip: '筛选协作群',
            enabled: !writing,
            color: tokens.surfaceL4,
            onSelected: (key) => filter(key, range),
            itemBuilder: (_) => [
              for (final entry in more)
                PopupMenuItem(value: entry.key, child: Text(entry.value.name)),
            ],
            child: Container(
              constraints: const BoxConstraints(maxWidth: 128),
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 6),
              decoration: tokens.surfaceDecoration(
                DesktopElevation.well,
                radius: 8,
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (width < 640 || group != null)
                    Flexible(
                      child: Text(
                        groups[group]?.name ?? '更多群',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.caption,
                      ),
                    ),
                  const DesktopIcon(DesktopGlyph.chevronDown, size: 13),
                ],
              ),
            ),
          ),
      ],
    );
    final modeSegment = DesktopSegmentedControl<bool>(
      height: 30,
      value: flow,
      options: const [
        (
          value: false,
          label: '看板',
          icon: DesktopIcon(DesktopGlyph.listChecks, size: 13),
        ),
        (
          value: true,
          label: '流向',
          icon: DesktopIcon(DesktopGlyph.gitBranch, size: 13),
        ),
      ],
      onChanged: (value) {
        if (writing || value == flow) return;
        setState(() {
          flow = value;
          closeDetails();
        });
        savePreferences();
      },
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        DesktopPageHeader(
          title: FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: title,
          ),
          actions: [
            if (!compact) rangeSegment,
            if (width >= 540) modeSegment,
            icon(DesktopGlyph.refresh, '刷新任务看板', loading ? null : load),
            if (hidden > 0)
              button(
                '已忽略 $hidden',
                () => setState(() {
                  closeDetails();
                  ignored = true;
                  anchor = Offset.zero;
                }),
              ),
          ],
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
          child: Wrap(
            spacing: 6,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              if (focus != null)
                Tooltip(
                  message: '清除成员筛选',
                  child: InkWell(
                    onTap: () => selectMember(null),
                    child: Container(
                      constraints: const BoxConstraints(maxWidth: 134),
                      height: 26,
                      padding: const EdgeInsets.symmetric(horizontal: 6),
                      decoration: BoxDecoration(
                        color: tokens.brandDot.withValues(alpha: .13),
                        borderRadius: BorderRadius.circular(7),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Flexible(
                            child: Text(
                              active?.name ?? focus!,
                              overflow: TextOverflow.ellipsis,
                              style: DesktopType.caption,
                            ),
                          ),
                          const DesktopIcon(DesktopGlyph.close, size: 12),
                        ],
                      ),
                    ),
                  ),
                ),
              groupSegment,
              if (compact) rangeSegment,
              if (width < 540) modeSegment,
              Container(
                width: 156,
                height: 30,
                decoration: tokens.surfaceDecoration(
                  DesktopElevation.input,
                  radius: 8,
                ),
                padding: const EdgeInsets.symmetric(horizontal: 8),
                child: Row(
                  spacing: 5,
                  children: [
                    const DesktopIcon(DesktopGlyph.search, size: 13),
                    Expanded(
                      child: TextField(
                        controller: search,
                        style: DesktopType.caption,
                        decoration: const InputDecoration.collapsed(
                          hintText: '搜索任务',
                        ),
                        onChanged: (value) => setState(() {
                          query = value.trim().toLowerCase();
                          mobile = null;
                          closeDetails();
                          applyFilters();
                        }),
                      ),
                    ),
                    if (query.isNotEmpty)
                      InkWell(
                        onTap: () => setState(() {
                          search.clear();
                          query = '';
                          mobile = null;
                          applyFilters();
                        }),
                        child: const DesktopIcon(DesktopGlyph.close, size: 14),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) => TickerMode(
    enabled: animate,
    child: drawer
        ? DesktopSheetShell(
            width: 380,
            header: header(380, false, false),
            headerPadding: const EdgeInsets.only(right: 42),
            body: _content(false, false),
            onClose: widget.onClose,
          )
        : LayoutBuilder(
            builder: (context, outer) {
              final canExpand = outer.maxWidth >= 1080;
              final showRail = canExpand && !railCollapsed;
              return Row(
                children: [
                  if (showRail) memberRail(),
                  Expanded(child: _content(showRail, canExpand)),
                ],
              );
            },
          ),
  );
  Widget _content(bool showRail, bool canExpand) => ColoredBox(
    color: drawer ? tokens.surfaceL4 : tokens.surfaceL0,
    child: LayoutBuilder(
      builder: (context, box) => Shortcuts(
        shortcuts: const {
          SingleActivator(LogicalKeyboardKey.escape): DismissIntent(),
        },
        child: Actions(
          actions: {
            DismissIntent: CallbackAction<DismissIntent>(
              onInvoke: (_) {
                if (selected != null || ignored) {
                  setState(closeDetails);
                } else {
                  widget.onClose?.call();
                }
                return null;
              },
            ),
          },
          child: Focus(
            autofocus: true,
            child: Stack(
              key: surface,
              children: [
                Column(
                  children: [
                    if (!drawer) header(box.maxWidth, showRail, canExpand),
                    if (loading && !writing && snapshot == null || writing)
                      const LinearProgressIndicator(minHeight: 2),
                    if (error != null)
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              error!,
                              style: DesktopType.caption.copyWith(
                                color: tokens
                                    .semantic(DesktopTone.danger)
                                    .foreground,
                              ),
                            ),
                          ),
                          button('重试', load),
                        ],
                      ),
                    Expanded(
                      child: snapshot == null
                          ? const SizedBox.shrink()
                          : drawer
                          ? drawerBody()
                          : flow
                          ? flowBody(box.maxWidth)
                          : cards(box.maxWidth),
                    ),
                    if (!drawer &&
                        snapshot?.more.isNotEmpty == true &&
                        limit < 100)
                      button(
                        '加载更多',
                        loading
                            ? null
                            : () {
                                limit += 20;
                                load();
                              },
                      ),
                  ],
                ),
                if (selected != null || ignored) details(box),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

extension _BoardMembers on _BoardState {
  Widget memberRail() {
    final members = snapshot?.members ?? const <BoardPerson>[];
    return Container(
      width: 220,
      color: tokens.surfaceL1Rail,
      child: Column(
        children: [
          SizedBox(
            height: 52,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      'AGENTS · 执勤',
                      style: DesktopType.caption.copyWith(
                        color: tokens.textMuted,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  DesktopButton.icon(
                    size: 28,
                    tooltip: '收起成员栏',
                    onPressed: () => update(() => railCollapsed = true),
                    child: const DesktopIcon(DesktopGlyph.sidebar, size: 15),
                  ),
                ],
              ),
            ),
          ),
          Expanded(
            child: ListView.builder(
              padding: const EdgeInsets.symmetric(horizontal: 8),
              itemCount: members.length,
              itemBuilder: (_, index) {
                final member = members[index];
                final active = member.botId == focus;
                return Material(
                  color: Colors.transparent,
                  child: InkWell(
                    borderRadius: BorderRadius.circular(14),
                    onTap: () => selectMember(member.botId),
                    child: DecoratedBox(
                      decoration: active
                          ? tokens.surfaceDecoration(
                              DesktopElevation.l2,
                              radius: 14,
                            )
                          : const BoxDecoration(),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          vertical: 9,
                          horizontal: 10,
                        ),
                        child: memberLabel(
                          member,
                          active ? tokens.surfaceL2 : tokens.surfaceL1Rail,
                        ),
                      ),
                    ),
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }

  Widget memberLabel(BoardPerson member, Color ring) {
    final summary = member.busy ? runningSummaries[member.botId] : null;
    return Row(
      spacing: 10,
      children: [
        Stack(
          clipBehavior: Clip.none,
          children: [
            avatar(member),
            Positioned(
              right: -2,
              bottom: -2,
              child: Container(
                width: 13,
                height: 13,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: member.busy ? tokens.brandDot : tokens.textMuted,
                  border: Border.all(width: 2, color: ring),
                ),
              ),
            ),
          ],
        ),
        Expanded(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                member.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.ui,
              ),
              Text(
                summary ?? (member.busy ? '执行中' : '参与 ${member.laneCount} 项'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.caption.copyWith(
                  color: tokens.textMuted,
                  fontFeatures: DesktopType.figures,
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget memberMenu() {
    final members = snapshot?.members ?? const <BoardPerson>[];
    final busy = members.where((member) => member.busy).length;
    return PopupMenuButton<String>(
      enabled: members.isNotEmpty,
      tooltip: '筛选执勤成员',
      color: tokens.surfaceL4,
      onSelected: selectMember,
      itemBuilder: (_) => [
        for (final member in members)
          PopupMenuItem(
            value: member.botId,
            child: SizedBox(
              width: 186,
              child: memberLabel(member, tokens.surfaceL4),
            ),
          ),
      ],
      child: DecoratedBox(
        decoration: tokens.surfaceDecoration(DesktopElevation.l2, radius: 8),
        child: Container(
          height: 30,
          padding: const EdgeInsets.symmetric(horizontal: 8),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(8),
            color: focus == null
                ? null
                : tokens.brandDot.withValues(alpha: .11),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            spacing: 2,
            children: [
              for (var i = 0; i < math.min(6, members.length); i++)
                Container(
                  width: 3,
                  height: 12,
                  color: i < busy ? tokens.brandDot : tokens.muted,
                ),
              const SizedBox(width: 3),
              Text(
                '执勤 $busy/${members.length}',
                style: DesktopType.caption.copyWith(
                  fontFeatures: DesktopType.figures,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
