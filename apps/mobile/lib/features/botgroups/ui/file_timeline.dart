import 'dart:async';
import 'package:flutter/rendering.dart' show ScrollCacheExtent;
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../routing/app_router.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../state/curated_files.dart';
import 'file_filters.dart';
import 'file_reader.dart';
import 'file_shortcuts.dart';
import 'file_thumbnail.dart';

class FileTimeline extends StatefulWidget {
  const FileTimeline({
    super.key,
    required this.api,
    required this.toggle,
    this.onQuote,
  });
  final CuratedFilesApi api;
  final VoidCallback toggle;
  final ValueChanged<String>? onQuote;
  @override
  State<FileTimeline> createState() => _Timeline();
}

class _Timeline extends State<FileTimeline> {
  late final c = CuratedFiles(widget.api.page);
  final scroll = ScrollController();
  final search = TextEditingController();
  final queue = ThumbnailQueue();
  bool searching = false, reading = false;
  String? flash;
  Timer? timer;
  List<CuratedFile>? previous;
  final periods = <String>[];
  final offsets = <double>[];
  DateTime? today;
  bool first(int i) => i == 0 || periods[i] != periods[i - 1];
  double extent(int i) =>
      i >= c.items.length ? 68 : 72 + (first(i) ? 40.0 : 0.0);
  // 每页只计算一次时间分组和行高前缀，跨页返回也能直接定位未挂载行。
  void indexRows() {
    final now = DateTime.now();
    if (identical(previous, c.items) && DateUtils.isSameDay(today, now)) return;
    previous = c.items;
    today = now;
    periods.clear();
    offsets.clear();
    double y = 0;
    for (final f in c.items) {
      periods.add(filePeriod(f.date, now));
      offsets.add(y);
      y += extent(offsets.length - 1);
    }
  }

  @override
  void initState() {
    super.initState();
    scroll.addListener(maybeMore);
    c.addListener(changed);
    c.refresh();
  }

  void changed() {
    if (!c.loading && !c.more && !c.failed) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) maybeMore();
      });
    }
  }

  void maybeMore() {
    if (reading || c.failed || c.more || c.loading || c.cursor == null) return;
    if (c.items.isEmpty ||
        (scroll.hasClients && scroll.position.extentAfter < 240)) {
      unawaited(c.next());
    }
  }

  @override
  void dispose() {
    timer?.cancel();
    scroll.dispose();
    search.dispose();
    c.dispose();
    super.dispose();
  }

  void selectSource(String origin) {
    if (c.source != origin) c.filter(origin: origin);
  }

  void reset() {
    search.clear();
    c.filter(origin: 'deliverables', type: 'all', search: '');
  }

  Future<void> open(int i) async {
    if (reading || c.loading || c.disposed || c.failed && c.cursor == null) {
      return;
    }
    reading = true;
    int last = i;
    String? quote;
    await AppRouter.pushPage<void>(
      context,
      (_) => FileReader(
        api: widget.api,
        files: c,
        start: i,
        onIndex: (idx) => last = idx,
        onQuote: widget.onQuote == null ? null : (ref) => quote = ref,
      ),
    );
    if (!mounted) return;
    reading = false;
    if (quote != null) {
      Navigator.pop(context);
      widget.onQuote?.call(quote!);
      return;
    }
    if (last >= c.items.length || !scroll.hasClients) return;
    indexRows();
    scroll.jumpTo(
      (offsets[last] - scroll.position.viewportDimension / 3).clamp(
        0.0,
        scroll.position.maxScrollExtent,
      ),
    );
    timer?.cancel();
    setState(() => flash = c.items[last].id);
    timer = Timer(const Duration(milliseconds: 900), () {
      if (mounted) setState(() => flash = null);
    });
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: c,
    builder: (context, _) {
      indexRows();
      final t = context.appThemeTokens;
      return Column(
        children: [
          FilesBar(
            tree: false,
            summary: c.loading && c.items.isEmpty
                ? null
                : '${context.tr(sources[c.source]!)} · ${fileCount(c.total, truncated: c.truncated)}',
            actions: [
              fileButton(
                searching ? Icons.close : Icons.search,
                context.tr('搜索'),
                () => setState(() {
                  searching = !searching;
                  if (!searching) {
                    search.clear();
                    c.filter(search: '');
                  }
                }),
              ),
              Stack(
                children: [
                  fileButton(
                    Icons.tune_rounded,
                    context.tr('筛选'),
                    () => fileFilters(context, c, reset),
                  ),
                  if (c.category != 'all')
                    Positioned(
                      top: 7,
                      right: 7,
                      child: CircleAvatar(
                        radius: 3,
                        backgroundColor: t.brandAccent,
                      ),
                    ),
                ],
              ),
            ],
          ),
          if (searching)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
              child: TextField(
                controller: search,
                autofocus: true,
                maxLength: 120,
                decoration: InputDecoration(
                  counterText: '',
                  hintText: context.tr('搜索文件'),
                  filled: true,
                  fillColor: t.surfaceSoft,
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(22),
                    borderSide: BorderSide.none,
                  ),
                  suffixIcon: fileButton(Icons.clear, context.tr('清空'), () {
                    search.clear();
                    c.filter(search: '');
                  }),
                ),
                onChanged: (value) => c.filter(search: value, delay: true),
              ),
            ),
          FileSegments<String>(
            labels: sources,
            selected: c.source,
            onChanged: selectSource,
            counts: c.sourceCounts,
            toggle: widget.toggle,
          ),
          if (c.category != 'all')
            Align(
              alignment: Alignment.centerLeft,
              child: Padding(
                padding: const EdgeInsets.only(left: 16, top: 4),
                child: fileChip(
                  context,
                  '${context.tr(categories[c.category]!)}  ×',
                  true,
                  () => c.filter(type: 'all'),
                ),
              ),
            ),
          SizedBox(
            height: 2,
            child: c.loading && c.items.isNotEmpty
                ? const LinearProgressIndicator()
                : null,
          ),
          const SizedBox(height: 6),
          Expanded(child: body(context)),
        ],
      );
    },
  );

  Widget body(BuildContext context) {
    final t = context.appThemeTokens;
    if (c.items.isEmpty && c.loading) {
      return ListView.builder(
        itemCount: 6,
        itemBuilder: (_, i) => ListTile(
          leading: Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(
              color: t.surfaceSoft,
              borderRadius: BorderRadius.circular(11),
            ),
          ),
          title: ColoredBox(
            color: t.surfaceSoft,
            child: const SizedBox(height: 14),
          ),
          subtitle: Align(
            alignment: Alignment.centerLeft,
            child: Container(width: 120, height: 10, color: t.surfaceSoft),
          ),
        ),
      );
    }
    if (c.items.isEmpty || c.failed && c.cursor == null) {
      final filtered = c.q.isNotEmpty || c.category != 'all';
      final empty = c.sourceCounts['all'] == 0 || c.source == 'all';
      return Center(
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.folder_open_rounded, size: 40, color: t.textMuted),
              Text(
                context.tr(
                  c.failed
                      ? '文件加载失败'
                      : filtered
                      ? '没有匹配的文件'
                      : empty
                      ? '暂无群文件'
                      : c.source == 'attachments'
                      ? '暂无群附件'
                      : '暂无交付物',
                ),
              ),
              if (c.failed)
                fileButton(
                  Icons.refresh_rounded,
                  context.tr('重新加载'),
                  c.cursor == null ? c.refresh : c.next,
                )
              else if (filtered)
                fileButton(Icons.restart_alt_rounded, context.tr('重置筛选'), reset)
              else ...[
                if (!empty)
                  TextButton(
                    onPressed: () => c.filter(origin: 'all'),
                    child: Text(sourceTitle(context, c, 'all')),
                  ),
                TextButton(
                  onPressed: widget.toggle,
                  child: Text(context.tr('打开目录树')),
                ),
              ],
              if (c.more) const CircularProgressIndicator(),
            ],
          ),
        ),
      );
    }
    return RefreshIndicator(
      onRefresh: c.refresh,
      child: ListView.builder(
        controller: scroll,
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.symmetric(horizontal: 16),
        scrollCacheExtent: const ScrollCacheExtent.pixels(0),
        itemCount: c.items.length + 1,
        itemExtentBuilder: (i, _) => i > c.items.length ? null : extent(i),
        itemBuilder: (context, i) {
          if (i == c.items.length) {
            return Center(
              child: c.failed
                  ? TextButton(
                      onPressed: c.cursor == null ? c.refresh : c.next,
                      child: Text(context.tr('点击重试')),
                    )
                  : c.more
                  ? const CircularProgressIndicator()
                  : c.cursor != null
                  ? const SizedBox.shrink()
                  : Text(
                      c.truncated
                          ? context.tr('仅展示近期文件，可在目录树查找更早内容')
                          : '${context.tr("已展示全部")} · ${fileCount(c.items.length)}',
                      style: fileNumbers.copyWith(color: t.textMuted),
                    ),
            );
          }
          final f = c.items[i];
          final last = i == periods.length - 1 || first(i + 1);
          const corner = Radius.circular(18);
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (first(i))
                SizedBox(
                  height: 40,
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: Text(
                      periods[i].contains('-')
                          ? MaterialLocalizations.of(
                              context,
                            ).formatMonthYear(f.date)
                          : context.tr(periods[i]),
                      style: fileNumbers.copyWith(
                        color: t.textSecondary,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ),
              Expanded(
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => open(i),
                  onLongPress: c.loading
                      ? null
                      : () => fileShortcuts(
                          context,
                          widget.api,
                          f,
                          widget.onQuote,
                        ),
                  child: AnimatedContainer(
                    duration: AppMotion.isTestBinding
                        ? Duration.zero
                        : AppMotion.resolve(context, AppMotion.standard),
                    decoration: BoxDecoration(
                      color: flash == f.id ? t.primarySoft : t.surface,
                      borderRadius: BorderRadius.vertical(
                        top: first(i) ? corner : Radius.zero,
                        bottom: last ? corner : Radius.zero,
                      ),
                    ),
                    child: Column(
                      children: [
                        Expanded(
                          child: Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 14),
                            child: Row(
                              children: [
                                FileThumbnail(
                                  key: ValueKey((f.id, f.date)),
                                  api: widget.api,
                                  queue: queue,
                                  file: f,
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    mainAxisAlignment: MainAxisAlignment.center,
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Flexible(
                                        child: Text(
                                          f.name,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: TextStyle(
                                            fontSize: 14.2,
                                            fontWeight: FontWeight.w600,
                                            color: t.textPrimary,
                                          ),
                                        ),
                                      ),
                                      const SizedBox(height: 4),
                                      Flexible(
                                        child: Text(
                                          [
                                            f.stamp.substring(
                                              periods[i] == '今天' ? 11 : 5,
                                            ),
                                            f.size,
                                            if (f.owner.isNotEmpty) f.owner,
                                            if (c.source == 'all')
                                              context.tr(
                                                f.attachment ? '群附件' : '交付物',
                                              ),
                                          ].join(' · '),
                                          style: fileNumbers.copyWith(
                                            color: t.textMuted,
                                          ),
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                        if (!last)
                          Divider(
                            height: .5,
                            thickness: .5,
                            indent: 68,
                            endIndent: 14,
                            color: t.border,
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}
