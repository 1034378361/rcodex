part of 'botgroup_schedules.dart';

class _GroupScheduleForm extends StatefulWidget {
  const _GroupScheduleForm({
    required this.sheet,
    required this.item,
    required this.busy,
    required this.error,
    required this.onSave,
    required this.onCancel,
  });
  final DesktopBotGroupSchedulesSheet sheet;
  final ScheduleItemModel? item;
  final bool busy;
  final String? error;
  final ValueChanged<ScheduleMutationInput> onSave;
  final VoidCallback onCancel;
  @override
  State<_GroupScheduleForm> createState() => _GroupScheduleFormState();
}

class _GroupScheduleFormState extends State<_GroupScheduleForm> {
  String? _ruleError;
  late String _name = widget.item?.name ?? '';
  late String _prompt = widget.item?.prompt ?? '';
  late final _mentions = {...?widget.item?.targetMentions};
  late final _channels = {...?widget.item?.notificationChannelIds};
  late final _choices = widget.sheet.api.fetchNotificationChannels(
    widget.sheet.endpoint,
  );
  late final _trigger = widget.item?.trigger;
  late String _type = _trigger?.type ?? 'cron';
  late final _values = {
    'cron': _trigger?.expression ?? '0 9 * * *',
    'interval': '${(_trigger?.intervalSeconds ?? 3600) ~/ 60}',
    'once':
        (DateTime.tryParse(_trigger?.runAt ?? '')?.toLocal() ??
                DateTime.now().add(const Duration(hours: 1)))
            .toString()
            .split('.')
            .first,
  };

  void _save() {
    final rule = _values[_type]!;
    if (_type == 'interval') {
      final minutes = int.tryParse(rule) ?? 0;
      if (minutes < 5 || minutes > 10080) {
        setState(() => _ruleError = '间隔须为 5 至 10080 分钟');
        return;
      }
    }
    if (_type == 'once' &&
        DateTime.tryParse(rule)?.isAfter(DateTime.now()) != true) {
      setState(() => _ruleError = '请填写未来时间');
      return;
    }
    widget.onSave(
      ScheduleMutationInput(
        name: _name,
        prompt: _prompt,
        description: widget.item?.description,
        executionMode: 'botgroup',
        targetGroupId: widget.sheet.group.id,
        targetMentions: _mentions.toList(),
        notificationChannelIds: _channels.toList(),
        triggerType: _type,
        timezone: _trigger?.timezone ?? 'Asia/Shanghai',
        expression: _type == 'cron' ? _values['cron'] : null,
        intervalSeconds: _type == 'interval'
            ? int.parse(_values['interval']!) * 60
            : null,
        runAt: _type == 'once'
            ? DateTime.parse(_values['once']!).toUtc().toIso8601String()
            : null,
      ),
    );
  }

  Widget _field(String label, Widget input, {String? hint, String? error}) {
    final tokens = RcodexDesktopTokens.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: 6,
      children: [
        Text(
          label,
          style: TextStyle(
            fontSize: 13,
            fontWeight: FontWeight.w500,
            color: tokens.textPrimary,
          ),
        ),
        Semantics(label: label, child: input),
        if (error != null || hint != null)
          Text(
            error ?? hint!,
            style: TextStyle(
              fontSize: 12,
              color: error == null
                  ? tokens.textMuted
                  : tokens.semantic(DesktopTone.danger).foreground,
            ),
          ),
      ],
    );
  }

  static const _singleLine = InputDecoration(
    isDense: true,
    contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 9),
    constraints: BoxConstraints.tightFor(height: 36),
  );

  Widget _pills(
    String label,
    Map<String, String> options,
    Set<String> selected,
  ) => _field(
    label,
    Wrap(
      spacing: 4,
      runSpacing: 4,
      children: [
        for (final entry in options.entries)
          DesktopButton(
            height: 28,
            kind: selected.contains(entry.key)
                ? DesktopButtonKind.secondary
                : DesktopButtonKind.ghost,
            selected: selected.contains(entry.key),
            onPressed: () => setState(() {
              if (!selected.add(entry.key)) selected.remove(entry.key);
            }),
            child: Text(entry.value),
          ),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) {
    final group = widget.sheet.group;
    final creating = widget.item == null;
    final cancel = widget.busy ? null : widget.onCancel;
    final tokens = RcodexDesktopTokens.of(context);
    return DesktopSheetShell(
      width: _scheduleWidth(context),
      onClose: widget.sheet.onClose,
      headerPadding: _padding,
      header: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: 6,
        children: [
          Row(
            spacing: 8,
            children: [
              DesktopButton.icon(
                tooltip: '返回',
                size: 24,
                onPressed: cancel,
                child: const DesktopIcon(DesktopGlyph.chevronLeft, size: 14),
              ),
              Text(
                creating ? '新建定时任务' : '编辑定时任务',
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w500,
                ),
              ),
            ],
          ),
          Text(
            creating
                ? '为协作群「${group.name}」新建定时任务'
                : '修改「${widget.item!.name}」的调度与执行配置',
            style: TextStyle(fontSize: 12, color: tokens.textMuted),
          ),
        ],
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          spacing: 16,
          children: [
            _field(
              '任务名称',
              TextFormField(
                initialValue: _name,
                decoration: _singleLine.copyWith(hintText: '例如：每日 9 点团队巡检晨会'),
                onChanged: (value) => setState(() => _name = value.trim()),
              ),
            ),
            _field(
              '触发方式',
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: DesktopSegmentedControl<String>(
                  value: _type,
                  onChanged: (value) => setState(() {
                    _type = value;
                    _ruleError = null;
                  }),
                  options: const [
                    (value: 'cron', label: 'Cron 周期', icon: null),
                    (value: 'once', label: '一次性时间', icon: null),
                    (value: 'interval', label: '固定间隔', icon: null),
                  ],
                ),
              ),
            ),
            _field(
              switch (_type) {
                'once' => '计划执行时间',
                'interval' => '间隔分钟数（最小 5 分钟）',
                _ => 'Cron 表达式（${_trigger?.timezone ?? 'Asia/Shanghai'}）',
              },
              TextFormField(
                key: ValueKey(_type),
                initialValue: _values[_type],
                keyboardType: _type == 'interval'
                    ? TextInputType.number
                    : TextInputType.text,
                style: const TextStyle(fontFamily: 'monospace'),
                decoration: _singleLine,
                onChanged: (value) => setState(() {
                  _values[_type] = value.trim();
                  _ruleError = null;
                }),
              ),
              error: _ruleError,
              hint: _type == 'cron'
                  ? '例如 0 9 * * * 表示每天 09:00，0 9 * * 1-5 表示工作日 09:00。'
                  : null,
            ),
            _pills('指定唤醒成员（留空则由群路由自动分配）', {
              for (final member in group.members)
                member.botId: '@${member.handle}',
            }, _mentions),
            FutureBuilder(
              future: _choices,
              builder: (context, snapshot) {
                final choices = {
                  for (final channel
                      in snapshot.data ?? const <NotificationChannelModel>[])
                    if (channel.selectableForSchedule) channel.id: channel.name,
                };
                return choices.isEmpty
                    ? const SizedBox.shrink()
                    : _pills('通知渠道（可选）', choices, _channels);
              },
            ),
            _field(
              '任务指令',
              TextFormField(
                initialValue: _prompt,
                decoration: const InputDecoration(
                  isDense: true,
                  contentPadding: EdgeInsets.all(10),
                  hintText: '写清到期后需要自动完成的工作内容和输出要求',
                ),
                minLines: 4,
                maxLines: 8,
                onChanged: (value) => setState(() => _prompt = value.trim()),
              ),
            ),
          ],
        ),
      ),
      footer: Column(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          if (widget.error != null)
            Text(
              widget.error!,
              style: TextStyle(color: tokens.semantic(DesktopTone.danger).base),
            ),
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            spacing: 8,
            children: [
              DesktopButton(onPressed: cancel, child: const Text('取消')),
              DesktopButton(
                kind: DesktopButtonKind.primary,
                onPressed:
                    widget.busy ||
                        _name.isEmpty ||
                        _prompt.isEmpty ||
                        _values[_type]!.isEmpty
                    ? null
                    : _save,
                child: widget.busy
                    ? _spinner
                    : Text(creating ? '创建并生效' : '保存修改'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
