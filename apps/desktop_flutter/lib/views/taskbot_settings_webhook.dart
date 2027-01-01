part of 'desktop_taskbot_settings.dart';

class _Webhook extends StatefulWidget {
  const _Webhook({required this.owner});
  final _SettingsState owner;
  @override
  State<_Webhook> createState() => _WebhookState();
}

class _WebhookState extends State<_Webhook> {
  _SettingsState get owner => widget.owner;
  BotSettings get settings => owner.current!;
  late final url = TextEditingController(text: settings.url);
  final secret = TextEditingController();
  late bool enabled = settings.enabled;
  late Set<String> events = settings.events;
  bool clear = false;
  BotJson? testResult;
  Future<List<BotJson>>? tasks;
  final details = <String, Future<BotJson>>{};
  final replays = <String, BotJson>{};

  @override
  void dispose() {
    url.dispose();
    secret.dispose();
    super.dispose();
  }

  bool get dirty =>
      url.text.trim() != settings.url ||
      enabled != settings.enabled ||
      !setEquals(events, settings.events) ||
      secret.text.trim().isNotEmpty ||
      clear;
  BotJson get patch => webhookPatch(
    enabled: enabled,
    url: url.text,
    events: events,
    secret: secret.text,
    clear: clear,
  );

  Future<void> save() async {
    final next = await owner.api.update(patch);
    if (!mounted) return;
    owner.accept(next);
    setState(() {
      secret.clear();
      clear = false;
      url.text = next.url;
      enabled = next.enabled;
      events = next.events;
    });
    desktopToast(context, 'Webhook 已保存');
  }

  Widget copy(String label, String value) => TextButton(
    onPressed: () async {
      await Clipboard.setData(ClipboardData(text: value));
      if (mounted) desktopToast(context, '已复制');
    },
    child: Text(label),
  );

  Future<void> rotate() async {
    if (!await owner.confirm('轮换 Token', '轮换后旧 Token 将立即失效，确认继续？', '确认轮换') ||
        !mounted) {
      return;
    }
    final (next, token) = await owner.api.rotate();
    if (!mounted) return;
    owner.accept(next);
    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (dialog) => AlertDialog(
        title: const Text('新 Hook Token（仅本次展示）'),
        content: SelectableText(token),
        actions: [
          copy('复制 Token', token),
          TextButton(
            onPressed: () => Navigator.pop(dialog),
            child: const Text('完成'),
          ),
        ],
      ),
    );
  }

  Future<void> test() async {
    final target = patch['webhook']['url'] as String;
    final result = await owner.api.test(target);
    if (mounted) setState(() => testResult = result);
  }

  void refresh() {
    setState(() {
      details.clear();
      replays.clear();
      tasks = owner.api.tasks();
    });
  }

  Future<void> replay(String id) async {
    final result = await owner.api.replay(id);
    if (!mounted) return;
    setState(() {
      replays[id] = result;
      if (details.containsKey(id)) details[id] = owner.api.detail(id);
    });
  }

  Widget delivery(BotJson result) => Text(
    [
      result['ok'] == true ? '回调成功' : '回调失败',
      if (result['statusCode'] != null) 'HTTP ${result['statusCode']}',
      if (result['durationMs'] != null) '${result['durationMs']} ms',
      if (result['attempts'] != null) '${result['attempts']} 次尝试',
      if (result['errorMessage'] != null) result['errorMessage'],
    ].join(' · '),
  );

  Widget taskRow(BotJson task) {
    final id = task['id'] as String;
    final canReplay =
        settings.url.isNotEmpty ||
        (task['callbackUrl'] as String? ?? '').trim().isNotEmpty;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                '${task['title'] ?? id} · ${task['status'] ?? ''}${task['trigger'] == 'hook' ? ' · Hook' : ''}',
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
              ),
            ),
            TextButton(
              onPressed: () => setState(() {
                if (details.remove(id) == null) {
                  details[id] = owner.api.detail(id);
                }
              }),
              child: Text(details.containsKey(id) ? '收起' : '详情'),
            ),
            if (canReplay)
              TextButton(
                onPressed: owner.busy
                    ? null
                    : () => owner.run(() => replay(id)),
                child: const Text('重放'),
              ),
          ],
        ),
        if (replays[id] != null) delivery(replays[id]!),
        if (details.containsKey(id))
          FutureBuilder<BotJson>(
            key: ValueKey(id),
            future: details[id],
            builder: (context, snapshot) {
              if (snapshot.hasError) return const Text('详情加载失败，请收起后重试');
              final detail = snapshot.data;
              if (detail == null) return const LinearProgressIndicator();
              final records = (detail['hookDeliveries'] as List? ?? []).reversed
                  .whereType<BotJson>()
                  .take(3);
              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (detail['callbackUrl'] != null)
                    SelectableText('回调地址：${detail['callbackUrl']}'),
                  if (records.isEmpty) const Text('暂无回调记录'),
                  for (final record in records) delivery(record),
                ],
              );
            },
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final endpoint = owner.api.hook.toString();
    final sample =
        'curl -X POST "$endpoint/tasks" -H "Authorization: Bearer <BOT_HOOK_TOKEN>" -H "Content-Type: application/json" -d \'{"prompt":"总结当前进度"}\'';
    return DesktopCard(
      child: Material(
        type: MaterialType.transparency,
        child: ExpansionTile(
          maintainState: true,
          title: const Text('开放 Hook 与 Webhook'),
          subtitle: Text(
            'Token：${settings.tokenPrefix} · Webhook ${settings.enabled ? '已启用' : '未启用'}',
          ),
          onExpansionChanged: (open) {
            if (open && tasks == null) refresh();
          },
          childrenPadding: const EdgeInsets.all(12),
          children: [
            Column(
              spacing: 12,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SelectableText('Bot ID：${settings.bot.id}\n$endpoint'),
                Wrap(
                  children: [
                    copy('复制地址', endpoint),
                    copy('复制 curl 示例', sample),
                    TextButton(
                      onPressed: owner.busy ? null : () => owner.run(rotate),
                      child: const Text('轮换 Token'),
                    ),
                  ],
                ),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('出站 Webhook'),
                  value: enabled,
                  onChanged: owner.busy
                      ? null
                      : (value) => setState(() => enabled = value),
                ),
                TextField(
                  controller: url,
                  enabled: !owner.busy,
                  onChanged: (_) => setState(() => testResult = null),
                  decoration: const InputDecoration(
                    labelText: '回调地址',
                    hintText: 'https://',
                    border: OutlineInputBorder(),
                  ),
                ),
                TextField(
                  controller: secret,
                  enabled: !owner.busy,
                  obscureText: true,
                  maxLength: 256,
                  onChanged: (_) => setState(() {
                    if (secret.text.isNotEmpty) clear = false;
                  }),
                  decoration: InputDecoration(
                    labelText: 'HMAC-SHA256 密钥',
                    hintText: settings.hasSecret ? '留空保留原密钥' : '可选',
                    border: const OutlineInputBorder(),
                  ),
                ),
                if (settings.hasSecret)
                  CheckboxListTile(
                    title: const Text('清空已有密钥'),
                    value: clear,
                    onChanged: owner.busy
                        ? null
                        : (value) => setState(() {
                            clear = value == true;
                            if (clear) secret.clear();
                          }),
                  ),
                const Text('订阅事件'),
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  children: [
                    for (final event in hookEvents.entries)
                      FilterChip(
                        label: Text(event.value),
                        selected: events.contains(event.key),
                        onSelected: owner.busy
                            ? null
                            : (value) => setState(() {
                                if (value) {
                                  events.add(event.key);
                                } else {
                                  events.remove(event.key);
                                }
                              }),
                      ),
                  ],
                ),
                Wrap(
                  spacing: 8,
                  children: [
                    DesktopButton(
                      kind: DesktopButtonKind.primary,
                      onPressed: owner.busy || !dirty
                          ? null
                          : () => owner.run(save),
                      child: const Text('保存 Webhook'),
                    ),
                    DesktopButton(
                      kind: DesktopButtonKind.secondary,
                      onPressed: owner.busy ? null : () => owner.run(test),
                      child: const Text('测试回调'),
                    ),
                  ],
                ),
                if (testResult != null) delivery(testResult!),
                const Divider(),
                Row(
                  children: [
                    const Expanded(
                      child: Text('任务回调重放', style: DesktopType.title),
                    ),
                    TextButton(
                      onPressed: owner.busy ? null : refresh,
                      child: const Text('刷新'),
                    ),
                  ],
                ),
                FutureBuilder<List<BotJson>>(
                  future: tasks,
                  builder: (context, snapshot) {
                    if (snapshot.hasError) return const Text('任务加载失败，请刷新');
                    if (!snapshot.hasData) {
                      return const LinearProgressIndicator();
                    }
                    if (snapshot.data!.isEmpty) return const Text('暂无任务');
                    return Column(
                      children: snapshot.data!.map(taskRow).toList(),
                    );
                  },
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
