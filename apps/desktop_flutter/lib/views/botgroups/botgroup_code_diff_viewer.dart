import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

typedef GroupDiffTarget = ({
  String path,
  String? originalPath,
  String? commit,
  String? group,
});
const gitSections = {'staged': '已暂存', 'unstaged': '未暂存', 'untracked': '未跟踪'};

class BotGroupCodeDiffViewer extends StatefulWidget {
  const BotGroupCodeDiffViewer({
    super.key,
    required this.api,
    required this.endpoint,
    required this.groupId,
    required this.target,
    this.split = false,
    this.wrapLines = false,
    this.onBack,
  });
  final GatewayApi api;
  final AuthConfig endpoint;
  final String groupId;
  final GroupDiffTarget target;
  final bool split, wrapLines;
  final VoidCallback? onBack;
  @override
  State<BotGroupCodeDiffViewer> createState() => _DiffState();
}

class _DiffState extends State<BotGroupCodeDiffViewer> {
  int epoch = 0;
  List<int> cursors = [0];
  String? snapshot, error;
  int? next, total;
  bool busy = false;
  List<_Line> lines = [];
  @override
  void initState() {
    super.initState();
    load([0]);
  }

  @override
  void didUpdateWidget(BotGroupCodeDiffViewer old) {
    super.didUpdateWidget(old);
    if (old.target != widget.target ||
        old.groupId != widget.groupId ||
        old.endpoint != widget.endpoint) {
      load([0]);
    }
  }

  Future<void> load(List<int> pages, {bool reset = true}) async {
    final ticket = ++epoch, target = widget.target;
    setState(() {
      busy = true;
      error = null;
      lines = [];
      next = null;
      total = null;
      if (reset) {
        snapshot = null;
        cursors = [0];
      }
    });
    try {
      final result = await widget.api.scheduleRequest(
        widget.endpoint,
        '/botgroups/${Uri.encodeComponent(widget.groupId)}/git/${target.commit == null ? 'diff' : 'commit-diff'}',
        query: {
          'path': target.path,
          'originalPath': ?target.originalPath,
          'commit': ?target.commit,
          if (target.commit == null) 'group': ?target.group,
          'cursor': '${pages.last}',
          'limit': '300',
          if (target.commit == null) 'snapshotId': ?snapshot,
        },
      );
      if (!mounted || ticket != epoch) return;
      cursors = pages;
      snapshot = result['snapshotId'] as String? ?? snapshot;
      total = result['totalLines'] as int?;
      final cursor = result['nextCursor'] as int?;
      if (cursor != null && cursor > pages.last) next = cursor;
      if (result['binary'] == true) {
        error = '二进制文件，不以文本方式渲染差异';
      } else {
        lines = _parse(
          result['diff'] as String? ?? '',
          result['oldLineStart'] as int?,
          result['newLineStart'] as int?,
        );
      }
    } catch (exception) {
      if (!mounted || ticket != epoch) return;
      error =
          exception is GatewayApiException &&
              (exception.statusCode == 409 ||
                  exception.code == 'workspace_git_changed')
          ? '文件差异已发生变化，请重新从第 1 页加载。'
          : '$exception';
    } finally {
      if (mounted && ticket == epoch) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final target = widget.target;
    final label =
        target.commit?.takeHash ?? gitSections[target.group] ?? '文件差异';
    final rows = widget.split
        ? _pair(lines)
        : lines.map((line) => (line, null)).toList();
    final tokens = RcodexDesktopTokens.of(context);
    return Column(
      children: [
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          decoration: BoxDecoration(
            color: tokens.surfaceL1,
            border: Border(bottom: BorderSide(color: tokens.drawerHairline)),
          ),
          child: Row(
            children: [
              if (widget.onBack != null)
                DesktopButton.icon(
                  tooltip: '返回文件列表',
                  onPressed: widget.onBack,
                  child: const DesktopIcon(DesktopGlyph.chevronLeft),
                ),
              Expanded(
                child: Text(
                  '$label · ${target.path}',
                  style: DesktopType.code,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (busy)
                const SizedBox.square(
                  dimension: 14,
                  child: DesktopSpinner(),
                ),
              if (lines.isNotEmpty)
                Text(
                  '${cursors.last + 1}–${cursors.last + lines.length}/${total ?? '…'} 行',
                  style: DesktopType.micro,
                ),
              if (error == null && (cursors.length > 1 || next != null)) ...[
                DesktopButton.icon(
                  size: 24,
                  tooltip: '上一页',
                  onPressed: busy || cursors.length == 1
                      ? null
                      : () => load(
                          cursors.sublist(0, cursors.length - 1),
                          reset: false,
                        ),
                  child: const DesktopIcon(DesktopGlyph.chevronLeft),
                ),
                DesktopButton.icon(
                  size: 24,
                  tooltip: '下一页',
                  onPressed: busy || next == null
                      ? null
                      : () => load([...cursors, next!], reset: false),
                  child: const DesktopIcon(DesktopGlyph.chevronRight),
                ),
              ],
            ],
          ),
        ),
        Expanded(
          child: busy
              ? const SizedBox.shrink()
              : lines.isEmpty
              ? Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(error ?? '暂无可显示的文本差异'),
                      if (error != null && !error!.startsWith('二进制'))
                        DesktopButton(
                          onPressed: () => load([0]),
                          child: const Text('重新加载'),
                        ),
                    ],
                  ),
                )
              : LayoutBuilder(
                  builder: (context, box) {
                    final style = DesktopType.code.copyWith(
                      fontSize: 12,
                      height: 1.6,
                    );
                    Widget side(_Line? line, bool right) {
                      final added = line?.text.startsWith('+') == true,
                          deleted = line?.text.startsWith('-') == true;
                      Widget number(int? value) => SizedBox(
                        width: widget.split ? 44 : 40,
                        child: Text(
                          '${value ?? ''}',
                          textAlign: TextAlign.right,
                          style: style.copyWith(color: tokens.textMuted),
                        ),
                      );
                      return Expanded(
                        child: Container(
                          decoration: BoxDecoration(
                            color: added
                                ? tokens.semantic(DesktopTone.success).soft
                                : deleted
                                ? tokens.semantic(DesktopTone.danger).soft
                                : null,
                            border: widget.split && !right
                                ? Border(
                                    right: BorderSide(
                                      color: tokens.drawerHairline,
                                    ),
                                  )
                                : null,
                          ),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              if (!right) number(line?.old),
                              if (right || !widget.split) number(line?.current),
                              Expanded(
                                child: Text(
                                  line?.text ?? '',
                                  style: style,
                                  softWrap: widget.wrapLines,
                                ),
                              ),
                            ],
                          ),
                        ),
                      );
                    }

                    final list = SelectionArea(
                      child: ListView.builder(
                        key: ValueKey(epoch),
                        primary: false,
                        itemCount: rows.length,
                        itemBuilder: (context, index) {
                          final (left, right) = rows[index];
                          if (left?.meta == true) {
                            return ColoredBox(
                              color: tokens.surfaceWell,
                              child: Text(left!.text, style: style),
                            );
                          }
                          return Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              side(left, false),
                              if (widget.split) side(right, true),
                            ],
                          );
                        },
                      ),
                    );
                    if (widget.wrapLines) return list;
                    final longest = lines.fold(
                      0,
                      (length, line) => math.max(length, line.text.length),
                    );
                    final width = math.max(
                      box.maxWidth,
                      (longest * MediaQuery.textScalerOf(context).scale(12) +
                              80) *
                          (widget.split ? 2 : 1),
                    );
                    return SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      primary: false,
                      child: SizedBox(width: width, child: list),
                    );
                  },
                ),
        ),
      ],
    );
  }
}

extension on String {
  String get takeHash => substring(0, math.min(8, length));
}

typedef _Line = ({String text, int? old, int? current, bool meta});
List<_Line> _parse(String diff, int? old, int? current) {
  if (diff.isEmpty) return [];
  final header = RegExp(r'^@@ -(\d+)(?:,\d+)? \+(\d+)');
  final result = <_Line>[];
  final chunks = diff.split('\n');
  if (chunks.last.isEmpty) chunks.removeLast();
  for (final text in chunks.take(300)) {
    final match = header.firstMatch(text);
    if (match != null) {
      old = int.parse(match[1]!);
      current = int.parse(match[2]!);
    }
    final meta =
        match != null ||
        text.startsWith('\\') ||
        (!text.startsWith(' ') &&
            !text.startsWith('+') &&
            !text.startsWith('-')) ||
        old == null && (text.startsWith('+++ ') || text.startsWith('--- '));
    final before = !meta && !text.startsWith('+'),
        after = !meta && !text.startsWith('-');
    result.add((
      text: text,
      old: before ? old : null,
      current: after ? current : null,
      meta: meta,
    ));
    if (before && old != null) old++;
    if (after && current != null) current++;
  }
  return result;
}

List<(_Line?, _Line?)> _pair(List<_Line> lines) {
  final rows = <(_Line?, _Line?)>[];
  var index = 0;
  while (index < lines.length) {
    final line = lines[index];
    if (line.meta || line.text.startsWith(' ')) {
      rows.add((line, line));
      index++;
      continue;
    }
    final removed = <_Line>[], added = <_Line>[];
    while (index < lines.length &&
        !lines[index].meta &&
        lines[index].text.startsWith('-')) {
      removed.add(lines[index++]);
    }
    while (index < lines.length &&
        !lines[index].meta &&
        lines[index].text.startsWith('+')) {
      added.add(lines[index++]);
    }
    for (
      var offset = 0;
      offset < math.max(removed.length, added.length);
      offset++
    ) {
      rows.add((
        removed.elementAtOrNull(offset),
        added.elementAtOrNull(offset),
      ));
    }
  }
  return rows;
}
