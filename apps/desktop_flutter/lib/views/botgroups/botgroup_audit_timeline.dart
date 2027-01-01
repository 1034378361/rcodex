part of 'botgroup_audit.dart';

class _Timeline extends StatelessWidget {
  const _Timeline({
    super.key,
    required this.session,
    required this.summary,
    required this.rows,
    required this.filter,
    required this.onFilter,
  });
  final _Session session, summary;
  final List<_AuditRow> rows;
  final String filter;
  final ValueChanged<String> onFilter;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final id = session['sessionId'] as String;
    final trend = (summary['turnCacheTrend'] as List? ?? const [])
        .whereType<Map>()
        .take(200);
    final blocks = <List<_AuditRow>>[];
    for (final row in rows) {
      if (row.kind == '过程' &&
          blocks.isNotEmpty &&
          blocks.last.first.kind == '过程') {
        blocks.last.add(row);
      } else {
        blocks.add([row]);
      }
    }
    final visible = blocks
        .where(
          (block) =>
              filter == '全部' ||
              filter ==
                  switch (block.first.kind) {
                    'Prompt' || '记忆' => 'Prompt/记忆',
                    '过程' => '思考/工具',
                    '回复' => '输出',
                    _ => '',
                  },
        )
        .toList();
    final prompts = {
      for (final (index, row)
          in rows.where((row) => row.kind == 'Prompt').indexed)
        row.id: index + 1,
    };
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.sizeOf(context).height * .4,
          ),
          child: SingleChildScrollView(
            primary: false,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
              decoration: BoxDecoration(
                color: tokens.surfaceL1,
                border: Border(bottom: BorderSide(color: tokens.drawerHairline)),
              ),
              child: DefaultTextStyle(
                style: TextStyle(
                  fontSize: 11,
                  fontFeatures: DesktopType.figures,
                  color: tokens.textMuted,
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  spacing: 8,
                  children: [
                    Wrap(
                      spacing: 8,
                      runSpacing: 6,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      alignment: WrapAlignment.spaceBetween,
                      children: [
                        Wrap(
                          spacing: 6,
                          runSpacing: 4,
                          children: [
                            Text(
                              '${session['botName'] ?? '成员会话'}',
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: tokens.textPrimary,
                              ),
                            ),
                            if (session['model'] != null)
                              _tag('${session['model']}'),
                            Text(
                              id.substring(0, min(id.length, 14)),
                              style: const TextStyle(fontFamily: 'monospace'),
                            ),
                            ..._badges(session),
                          ],
                        ),
                        SingleChildScrollView(
                          scrollDirection: Axis.horizontal,
                          child: DesktopSegmentedControl<String>(
                            height: 24,
                            value: filter,
                            onChanged: onFilter,
                            options: [
                              for (final label in [
                                '全部',
                                'Prompt/记忆',
                                '思考/工具',
                                '输出',
                              ])
                                (value: label, label: label, icon: null),
                            ],
                          ),
                        ),
                      ],
                    ),
                    if (summary.isNotEmpty)
                      Wrap(
                        spacing: 12,
                        runSpacing: 4,
                        children: [
                          Text('回合 ${summary['turnCount'] ?? 0}'),
                          Text(
                            'Prompt 总量 ${_compact(summary['totalPromptChars'] ?? 0)} 字 (~${_compact(summary['estimatedPromptTokens'] ?? 0)} tok)',
                          ),
                          Text(
                            '记忆召回 ${summary['memoryBlocksCount'] ?? 0} 块 (${summary['memoryChars'] ?? 0} 字)',
                          ),
                          Text('工具调用 ${summary['toolCallCount'] ?? 0} 次'),
                          if (summary['cacheHitRate'] case final num rate)
                            _rate(rate, '缓存命中 ', digits: 1),
                          if (summary['truncated'] == true)
                            _tag('仅展示最近 200 条事件', DesktopTone.warning),
                        ],
                      ),
                    if (trend.isNotEmpty)
                      Row(
                        spacing: 8,
                        children: [
                          const Text('逐轮缓存'),
                          Expanded(
                            child: SingleChildScrollView(
                              scrollDirection: Axis.horizontal,
                              child: Row(
                                spacing: 4,
                                children: [
                                  for (final point in trend)
                                    if (point['hitRate'] case final num rate)
                                      Tooltip(
                                        message:
                                            '${point['cachedInputTokens'] ?? 0} / ${point['inputTokens'] ?? 0} tok ${point['at'] ?? ''}',
                                        child: _rate(
                                          rate,
                                          'R${point['turn']} ',
                                        ),
                                      ),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
        Expanded(
          child: visible.isEmpty
              ? const Center(child: Text('当前筛选条件下暂无事件记录。'))
              : ListView.separated(
                  key: PageStorageKey('$id:$filter'),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 16,
                    vertical: 12,
                  ),
                  itemCount: visible.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 12),
                  itemBuilder: (context, index) {
                    final block = visible[index];
                    final row = block.first;
                    final key = ValueKey(row.id);
                    if (row.kind == 'Prompt') {
                      return _PromptCard(
                        key: key,
                        row: row,
                        number: prompts[row.id]!,
                      );
                    }
                    if (row.kind == '过程') {
                      return DesktopTraceBlock(
                        key: key,
                        startedAt: row.at,
                        endedAt: block.last.at,
                        traceFailed: block.any(
                          (step) => step.status == 'failed',
                        ),
                        steps: [
                          for (final step in block)
                            DesktopTraceStepData(
                              id: step.id,
                              kind: switch (step.type) {
                                'command' || 'commandExecution' =>
                                  DesktopTraceStepKind.command,
                                'reasoning' ||
                                'thinking' => DesktopTraceStepKind.reasoning,
                                _ => DesktopTraceStepKind.tool,
                              },
                              title: step.title,
                              detail: step.text,
                              timestamp: step.at,
                              status: switch (step.status) {
                                'failed' ||
                                'error' => DesktopTraceStepStatus.error,
                                'running' ||
                                'inProgress' => DesktopTraceStepStatus.running,
                                _ => DesktopTraceStepStatus.done,
                              },
                            ),
                        ],
                      );
                    }
                    if (row.kind == '错误') {
                      return DesktopSessionErrorCard(
                        message: row.text,
                        compact: true,
                      );
                    }
                    if (row.kind == '记忆') {
                      return _Disclosure(
                        label: row.type.contains('capture') ? '记忆沉淀' : '记忆召回',
                        content: row.text,
                        key: key,
                      );
                    }
                    if (row.kind == '系统提示') {
                      return Text(
                        row.text,
                        style: TextStyle(color: tokens.textMuted, fontSize: 12),
                      );
                    }
                    return DesktopSurface(
                      key: key,
                      elevation: DesktopElevation.l2,
                      radius: DesktopRadius.xl,
                      padding: const EdgeInsets.all(12),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        spacing: 8,
                        children: [
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              const Text('模型输出'),
                              DesktopMetaText(formatTraceClockTime(row.at)),
                            ],
                          ),
                          DesktopRichMarkdown(content: row.text),
                        ],
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }
}

class _PromptCard extends StatefulWidget {
  const _PromptCard({super.key, required this.row, required this.number});
  final _AuditRow row;
  final int number;
  @override
  State<_PromptCard> createState() => _PromptState();
}

class _PromptState extends State<_PromptCard>
    with AutomaticKeepAliveClientMixin {
  bool? _expanded;
  Timer? _copied;
  @override
  bool get wantKeepAlive => true;
  @override
  void dispose() {
    _copied?.cancel();
    super.dispose();
  }

  Future<void> _copy() async {
    await Clipboard.setData(ClipboardData(text: widget.row.text));
    if (!mounted) return;
    _copied?.cancel();
    setState(() {
      _copied = Timer(
        const Duration(milliseconds: 1500),
        () => setState(() => _copied = null),
      );
    });
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final text = widget.row.text;
    final expanded = _expanded ?? text.length <= 500;
    final recall = _recallBlock
        .allMatches(text)
        .map((match) => match[0])
        .join('\n')
        .trim();
    final capsule =
        RegExp(r'## 上轮工作现场交接[\s\S]*?(?=\n## |$)').firstMatch(text)?[0] ?? '';
    final background =
        RegExp(r'## 近期群消息背景[\s\S]*?(?=\n## |$)').firstMatch(text)?[0] ?? '';
    final task = text.split('## 本轮').last;
    return DesktopSurface(
      elevation: DesktopElevation.l2,
      radius: DesktopRadius.xl,
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: 8,
        children: [
          Wrap(
            spacing: 6,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              _tag('Prompt #${widget.number}'),
              DesktopMetaText(
                '${text.length} 字 · ~${(utf8.encode(text).length / 3).ceil()} tok',
              ),
              if (recall.isNotEmpty) _tag('记忆注入 ${recall.length} 字'),
              if (capsule.isNotEmpty)
                _tag('现场胶囊 ${capsule.length} 字', DesktopTone.info),
              if (background.isNotEmpty) _tag('群背景 ${background.length} 字'),
              if (text.length >= 12000) _tag('上下文偏大', DesktopTone.warning),
              DesktopButton(
                height: 24,
                onPressed: _copy,
                child: Text(_copied == null ? '复制' : '已复制'),
              ),
              DesktopButton(
                height: 24,
                onPressed: () => setState(() => _expanded = !expanded),
                child: Text(expanded ? '收起全文' : '展开完整 Prompt'),
              ),
            ],
          ),
          if (capsule.isNotEmpty)
            _Disclosure(label: '上轮工作现场交接', content: capsule, highlight: true),
          if (recall.isNotEmpty)
            _Disclosure(label: '记忆召回注入内容', content: recall),
          if (expanded)
            _code(text, 384)
          else
            Text(task, maxLines: 3, overflow: TextOverflow.ellipsis),
        ],
      ),
    );
  }
}

Widget _code(String text, double height) => ConstrainedBox(
  constraints: BoxConstraints(maxHeight: height),
  child: SingleChildScrollView(
    primary: false,
    child: SelectableText(
      text,
      style: const TextStyle(fontFamily: 'monospace', fontSize: 12),
    ),
  ),
);

class _Disclosure extends StatefulWidget {
  const _Disclosure({
    super.key,
    required this.label,
    required this.content,
    this.highlight = false,
  });
  final String label, content;
  final bool highlight;
  @override
  State<_Disclosure> createState() => _DisclosureState();
}

class _DisclosureState extends State<_Disclosure> {
  bool _open = false;
  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return DesktopSurface(
      elevation: DesktopElevation.well,
      radius: DesktopRadius.lg,
      color: widget.highlight
          ? tokens.primary.withValues(alpha: .06)
          : tokens.surfaceWell,
      padding: const EdgeInsets.all(8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: 6,
        children: [
          InkWell(
            onTap: () => setState(() => _open = !_open),
            child: Row(
              spacing: 4,
              children: [
                DesktopIcon(
                  widget.highlight ? DesktopGlyph.layers : DesktopGlyph.sparkles,
                  size: 13,
                ),
                Expanded(child: Text(widget.label)),
                DesktopIcon(_open ? DesktopGlyph.chevronUp : DesktopGlyph.chevronDown, size: 14),
              ],
            ),
          ),
          if (_open) _code(widget.content, 240),
        ],
      ),
    );
  }
}
