import 'dart:async';

import 'package:flutter/material.dart';

import 'package:rcodex_protocol/models/automation.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../gateway/desktop_data.dart';
import 'automation/automation_channels_panel.dart';
import 'automation/automation_detail_panel.dart';
import 'automation/automation_editor_dialog.dart';
import 'automation/automation_run_detail_drawer.dart';
import 'automation/automation_sidebar.dart';
import 'desktop_view_parts.dart';

/// 1:1 复刻 Console `AutomationView`：定时任务、执行历史、672px 详情抽屉与通知渠道插件中心。
final class DesktopAutomation extends StatefulWidget {
  const DesktopAutomation({super.key, required this.data});

  final DesktopData? data;

  @override
  State<DesktopAutomation> createState() => _DesktopAutomationState();
}

final class _DesktopAutomationState extends State<DesktopAutomation> {
  List<ScheduleItemModel> _schedules = const [];
  List<NotificationChannelModel> _channels = const [];
  List<ChannelPluginModel> _plugins = const [];
  ScheduleOptionsFullModel _options = const ScheduleOptionsFullModel();
  List<ScheduleRunItemModel> _runs = const [];

  AutomationSelection _selection = const AutomationSelectionChannels();
  bool _loading = true;
  bool _loadFailed = false;
  bool _actionBusy = false;
  String _channelBusyId = '';
  String _pluginBusyId = '';

  // 672px 执行记录详情抽屉
  bool _runDetailOpen = false;
  bool _runDetailLoading = false;
  ScheduleRunItemModel? _runDetailItem;
  String _runDetailOutput = '';
  String _runDetailError = '';

  Timer? _pollTimer;
  int _loadEpoch = 0;
  int _runsEpoch = 0;

  @override
  void initState() {
    super.initState();
    unawaited(_loadAll());
  }

  @override
  void didUpdateWidget(covariant DesktopAutomation oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      _pollTimer?.cancel();
      _pollTimer = null;
      _selection = const AutomationSelectionChannels();
      _runs = const [];
      _runDetailOpen = false;
      unawaited(_loadAll());
    }
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    super.dispose();
  }

  ScheduleItemModel? get _selectedSchedule {
    final sel = _selection;
    if (sel is! AutomationSelectionSchedule) return null;
    for (final item in _schedules) {
      if (item.id == sel.id) return item;
    }
    return null;
  }

  void _syncPollingTimer() {
    final hasRunning = _schedules.any((s) => s.isRunning);
    if (hasRunning && _pollTimer == null) {
      _pollTimer = Timer.periodic(const Duration(seconds: 4), (_) {
        unawaited(_loadAll(silent: true));
        final selected = _selectedSchedule;
        if (selected != null) {
          unawaited(_loadRuns(selected.id));
        }
      });
    } else if (!hasRunning && _pollTimer != null) {
      _pollTimer?.cancel();
      _pollTimer = null;
    }
  }

  Future<void> _loadAll({bool silent = false}) async {
    final data = widget.data;
    if (data == null) {
      if (mounted) {
        setState(() {
          _schedules = const [];
          _channels = const [];
          _plugins = const [];
          _options = const ScheduleOptionsFullModel();
          _runs = const [];
          _loading = false;
          _loadFailed = false;
        });
      }
      return;
    }

    final epoch = ++_loadEpoch;
    if (!silent && mounted) {
      setState(() {
        _loading = true;
        _loadFailed = false;
      });
    }

    final api = desktopSharedApi(data);
    try {
      final results = await Future.wait([
        api.fetchSchedules(data.endpoint),
        api
            .fetchNotificationChannels(data.endpoint)
            .catchError((Object _) => const <NotificationChannelModel>[]),
        api
            .fetchChannelPlugins(data.endpoint)
            .catchError((Object _) => const <ChannelPluginModel>[]),
        api
            .fetchScheduleOptionsFull(data.endpoint)
            .catchError((Object _) => const ScheduleOptionsFullModel()),
      ]);
      if (!mounted || epoch != _loadEpoch) return;

      final nextScheds = results[0] as List<ScheduleItemModel>;
      final nextChannels = results[1] as List<NotificationChannelModel>;
      final nextPlugins = results[2] as List<ChannelPluginModel>;
      final nextOptions = results[3] as ScheduleOptionsFullModel;

      var nextSelection = _selection;
      if (nextSelection is AutomationSelectionSchedule) {
        final targetId = nextSelection.id;
        final exists = nextScheds.any((s) => s.id == targetId);
        if (!exists) {
          nextSelection = nextScheds.isNotEmpty
              ? AutomationSelectionSchedule(nextScheds.first.id)
              : const AutomationSelectionChannels();
        }
      } else if (nextScheds.isNotEmpty && _loading) {
        nextSelection = AutomationSelectionSchedule(nextScheds.first.id);
      }

      setState(() {
        _schedules = nextScheds;
        _channels = nextChannels;
        _plugins = nextPlugins;
        _options = nextOptions;
        _selection = nextSelection;
        _loading = false;
        _loadFailed = false;
      });

      _syncPollingTimer();
      final currentId = nextSelection is AutomationSelectionSchedule
          ? nextSelection.id
          : null;
      if (currentId != null && !silent) {
        unawaited(_loadRuns(currentId));
      } else if (currentId == null) {
        setState(() => _runs = const []);
      }
    } catch (err) {
      if (!mounted || epoch != _loadEpoch) return;
      if (!silent) {
        setState(() {
          _loading = false;
          _loadFailed = _schedules.isEmpty;
        });
        desktopToast(context, '加载自动化配置失败：$err', tone: DesktopTone.danger);
      }
    }
  }

  Future<void> _loadRuns(String scheduleId) async {
    final data = widget.data;
    if (data == null) return;
    final epoch = ++_runsEpoch;
    try {
      final list = await desktopSharedApi(
        data,
      ).fetchScheduleRuns(data.endpoint, scheduleId: scheduleId);
      if (!mounted || epoch != _runsEpoch) return;
      if (_selectedSchedule?.id != scheduleId) return;
      setState(() => _runs = list);
    } catch (_) {
      if (!mounted || epoch != _runsEpoch) return;
      setState(() => _runs = const []);
    }
  }

  void _selectSchedule(String id) {
    setState(() {
      _selection = AutomationSelectionSchedule(id);
      _runs = const [];
    });
    unawaited(_loadRuns(id));
  }

  Future<void> _handleScheduleAction(
    ScheduleItemModel schedule,
    String action,
  ) async {
    final data = widget.data;
    if (data == null || _actionBusy) return;
    setState(() => _actionBusy = true);
    try {
      await desktopSharedApi(data).triggerScheduleAction(
        data.endpoint,
        scheduleId: schedule.id,
        action: action,
        expectedVersion: schedule.version,
      );
      if (!mounted) return;
      final label = switch (action) {
        'run-once' => '已触发立即执行',
        'pause' => '已暂停定时任务',
        _ => '已恢复定时任务',
      };
      desktopToast(context, label, tone: DesktopTone.success);
      await _loadAll(silent: true);
      if (mounted) await _loadRuns(schedule.id);
    } catch (err) {
      if (mounted) {
        desktopToast(context, '操作失败：$err', tone: DesktopTone.danger);
      }
    } finally {
      if (mounted) setState(() => _actionBusy = false);
    }
  }

  Future<void> _openEditor([ScheduleItemModel? editing]) async {
    final data = widget.data;
    if (data == null || _actionBusy) return;
    ScheduleItemModel? createdItem;
    final saved = await showAutomationEditorDialog(
      context,
      data: data,
      options: _options,
      channels: _channels,
      editing: editing,
      onSubmit: (input) async {
        final api = desktopSharedApi(data);
        if (editing != null) {
          await api.updateSchedule(
            data.endpoint,
            scheduleId: editing.id,
            expectedVersion: editing.version,
            input: input,
          );
        } else {
          createdItem = await api.createSchedule(data.endpoint, input);
        }
      },
    );
    if (!saved || !mounted) return;
    desktopToast(
      context,
      editing != null ? '定时任务已更新' : '定时任务已创建',
      tone: DesktopTone.success,
    );
    if (createdItem != null && createdItem!.id.isNotEmpty) {
      setState(() => _selection = AutomationSelectionSchedule(createdItem!.id));
    }
    await _loadAll();
  }

  Future<void> _confirmDeleteSchedule(ScheduleItemModel schedule) async {
    final data = widget.data;
    if (data == null || _actionBusy) return;
    final confirmed = await desktopConfirm(
      context,
      '确认删除定时任务？',
      '确定删除定时任务「${schedule.name}」吗？此操作不可撤销。',
      '确认删除',
    );
    if (!confirmed || !mounted) return;
    setState(() => _actionBusy = true);
    try {
      await desktopSharedApi(data).deleteSchedule(
        data.endpoint,
        scheduleId: schedule.id,
        expectedVersion: schedule.version,
      );
      if (!mounted) return;
      desktopToast(context, '已删除定时任务');
      await _loadAll();
    } catch (err) {
      if (mounted) {
        desktopToast(context, '删除失败：$err', tone: DesktopTone.danger);
      }
    } finally {
      if (mounted) setState(() => _actionBusy = false);
    }
  }

  Future<void> _openRunDetails(ScheduleRunItemModel run) async {
    final data = widget.data;
    setState(() {
      _runDetailOpen = true;
      _runDetailLoading = data != null;
      _runDetailItem = run;
      _runDetailOutput = run.summary ?? run.resultSummary ?? '';
      _runDetailError = run.resolvedError ?? '';
    });
    if (data == null) return;
    try {
      final details = await desktopSharedApi(
        data,
      ).fetchScheduleRunDetails(data.endpoint, run.id);
      if (!mounted || !_runDetailOpen || _runDetailItem?.id != run.id) return;
      final resolvedRun = details.run ?? run;
      final out =
          _nonEmptyText([
            details.output,
            details.summary,
            resolvedRun.summary,
            resolvedRun.resultSummary,
          ]) ??
          '';
      final errText =
          _nonEmptyText([details.error, resolvedRun.resolvedError]) ?? '';
      setState(() {
        _runDetailLoading = false;
        _runDetailItem = resolvedRun;
        _runDetailOutput = out;
        _runDetailError = errText;
      });
    } catch (err) {
      if (!mounted || !_runDetailOpen || _runDetailItem?.id != run.id) return;
      setState(() {
        _runDetailLoading = false;
        _runDetailError = _runDetailError.isNotEmpty
            ? _runDetailError
            : '读取详情失败：$err';
      });
    }
  }

  String? _nonEmptyText(Iterable<String?> candidates) {
    for (final candidate in candidates) {
      final trimmed = candidate?.trim() ?? '';
      if (trimmed.isNotEmpty) return candidate;
    }
    return null;
  }

  Future<void> _handleChannelAction(
    NotificationChannelModel channel,
    String action,
  ) async {
    final data = widget.data;
    if (data == null || _channelBusyId.isNotEmpty) return;
    setState(() => _channelBusyId = channel.id);
    try {
      await desktopSharedApi(data).triggerNotificationChannelAction(
        data.endpoint,
        channelId: channel.id,
        action: action,
      );
      if (!mounted) return;
      final label = switch (action) {
        'test' => '渠道「${channel.name}」测试发送成功',
        'enable' => '渠道已启用',
        _ => '渠道已停用',
      };
      desktopToast(context, label, tone: DesktopTone.success);
      await _loadAll(silent: true);
    } catch (err) {
      if (mounted) {
        desktopToast(
          context,
          action == 'test' ? '测试发送失败：$err' : '更新渠道状态失败：$err',
          tone: DesktopTone.danger,
        );
      }
    } finally {
      if (mounted) setState(() => _channelBusyId = '');
    }
  }

  Future<void> _confirmDeleteChannel(NotificationChannelModel channel) async {
    final data = widget.data;
    if (data == null || _channelBusyId.isNotEmpty) return;
    final confirmed = await desktopConfirm(
      context,
      '删除通知渠道',
      '确定删除通知渠道「${channel.name}」吗？删除后将无法继续通过该渠道投递通知。',
      '确认删除',
    );
    if (!confirmed || !mounted) return;
    setState(() => _channelBusyId = channel.id);
    try {
      await desktopSharedApi(
        data,
      ).deleteNotificationChannel(data.endpoint, channel.id);
      if (!mounted) return;
      desktopToast(context, '已删除通知渠道');
      await _loadAll(silent: true);
    } catch (err) {
      if (mounted) {
        desktopToast(context, '删除渠道失败：$err', tone: DesktopTone.danger);
      }
    } finally {
      if (mounted) setState(() => _channelBusyId = '');
    }
  }

  Future<void> _handlePluginAction(
    ChannelPluginModel plugin,
    String action,
  ) async {
    final data = widget.data;
    if (data == null || _pluginBusyId.isNotEmpty) return;
    setState(() => _pluginBusyId = plugin.id);
    try {
      await desktopSharedApi(data).triggerChannelPluginAction(
        data.endpoint,
        pluginId: plugin.id,
        action: action,
      );
      if (!mounted) return;
      desktopToast(
        context,
        '插件「${plugin.name}」操作已完成',
        tone: DesktopTone.success,
      );
      await _loadAll(silent: true);
    } catch (err) {
      if (mounted) {
        desktopToast(context, '插件操作失败：$err', tone: DesktopTone.danger);
      }
    } finally {
      if (mounted) setState(() => _pluginBusyId = '');
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (widget.data == null) {
      return const DesktopEmpty('连接工作区后管理定时任务');
    }

    final selected = _selectedSchedule;
    final Widget detailPane;
    if (_loadFailed && _schedules.isEmpty) {
      detailPane = DesktopEmpty(
        '无法加载定时任务',
        action: DesktopButton(
          onPressed: () => unawaited(_loadAll()),
          child: const Text('重试'),
        ),
      );
    } else if (selected != null) {
      detailPane = AutomationDetailPanel(
        schedule: selected,
        runs: _runs,
        busy: _actionBusy,
        onRunOnce: () => unawaited(_handleScheduleAction(selected, 'run-once')),
        onEdit: () => unawaited(_openEditor(selected)),
        onTogglePause: () => unawaited(
          _handleScheduleAction(
            selected,
            selected.isActive ? 'pause' : 'resume',
          ),
        ),
        onDelete: () => unawaited(_confirmDeleteSchedule(selected)),
        onOpenRunDetails: (run) => unawaited(_openRunDetails(run)),
      );
    } else {
      detailPane = AutomationChannelsPanel(
        channels: _channels,
        plugins: _plugins,
        channelBusyId: _channelBusyId,
        pluginBusyId: _pluginBusyId,
        onChannelAction: (ch, act) => unawaited(_handleChannelAction(ch, act)),
        onDeleteChannel: (ch) => unawaited(_confirmDeleteChannel(ch)),
        onPluginAction: (pl, act) => unawaited(_handlePluginAction(pl, act)),
      );
    }

    return Stack(
      fit: StackFit.expand,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            AutomationSidebar(
              schedules: _schedules,
              channelsCount: _channels.length,
              loading: _loading,
              selection: _selection,
              onSelectSchedule: _selectSchedule,
              onSelectChannels: () => setState(
                () => _selection = const AutomationSelectionChannels(),
              ),
              onCreate: () => unawaited(_openEditor()),
              onRefresh: () => unawaited(_loadAll()),
            ),
            Expanded(
              child: ColoredBox(color: tokens.canvas, child: detailPane),
            ),
          ],
        ),
        if (_runDetailOpen)
          DesktopSheetOverlay(
            onClose: () => setState(() => _runDetailOpen = false),
            child: AutomationRunDetailDrawer(
              loading: _runDetailLoading,
              run: _runDetailItem,
              output: _runDetailOutput,
              error: _runDetailError,
              onClose: () => setState(() => _runDetailOpen = false),
            ),
          ),
      ],
    );
  }
}
