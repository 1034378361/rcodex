/// 「引用到聊天（Quote to Chat）」目标选择浮层（置顶最近对话回车直达 + 搜索过滤 + 新建会话兜底）。
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'quote_to_chat_store.dart';

final class QuoteToChatPopoverContent extends StatefulWidget {
  const QuoteToChatPopoverContent({
    super.key,
    required this.quotedPath,
    required this.targets,
    required this.onSelectTarget,
    required this.onCreateSessionAndQuote,
    required this.onClose,
  });

  final String quotedPath;
  final List<RecentChatTarget> targets;
  final ValueChanged<RecentChatTarget> onSelectTarget;
  final VoidCallback onCreateSessionAndQuote;
  final VoidCallback onClose;

  @override
  State<QuoteToChatPopoverContent> createState() =>
      _QuoteToChatPopoverContentState();
}

final class _QuoteToChatPopoverContentState
    extends State<QuoteToChatPopoverContent> {
  final _searchController = TextEditingController();
  QuoteTargetDomain? _filterDomain;
  String _query = '';
  int _activeIndex = 0;

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  List<RecentChatTarget> _filtered() {
    final q = _query.trim().toLowerCase();
    return widget.targets
        .where((t) {
          if (_filterDomain != null && t.domain != _filterDomain) return false;
          if (q.isEmpty) return true;
          return t.title.toLowerCase().contains(q) ||
              t.domain.label.toLowerCase().contains(q);
        })
        .take(50)
        .toList(growable: false);
  }

  KeyEventResult _handleKey(FocusNode _, KeyEvent event) {
    if (event is! KeyDownEvent) return KeyEventResult.ignored;
    final list = _filtered();
    if (event.logicalKey == LogicalKeyboardKey.escape) {
      widget.onClose();
      return KeyEventResult.handled;
    }
    if (event.logicalKey == LogicalKeyboardKey.arrowDown && list.isNotEmpty) {
      setState(() => _activeIndex = (_activeIndex + 1) % list.length);
      return KeyEventResult.handled;
    }
    if (event.logicalKey == LogicalKeyboardKey.arrowUp && list.isNotEmpty) {
      setState(
        () => _activeIndex = (_activeIndex - 1 + list.length) % list.length,
      );
      return KeyEventResult.handled;
    }
    if (event.logicalKey == LogicalKeyboardKey.enter) {
      if (list.isNotEmpty) {
        widget.onSelectTarget(list[_activeIndex.clamp(0, list.length - 1)]);
      } else {
        widget.onCreateSessionAndQuote();
      }
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final list = _filtered();
    final latest = widget.targets.isNotEmpty ? widget.targets.first : null;

    return Focus(
      onKeyEvent: _handleKey,
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (latest != null) ...[
              InkWell(
                borderRadius: BorderRadius.circular(DesktopRadius.lg),
                onTap: () => widget.onSelectTarget(latest),
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 10,
                    vertical: 8,
                  ),
                  decoration: BoxDecoration(
                    color: tokens.primary.withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(DesktopRadius.lg),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          '发送到最近对话 · ${latest.title}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: DesktopType.caption.copyWith(
                            fontWeight: FontWeight.w500,
                            color: tokens.textPrimary,
                          ),
                        ),
                      ),
                      const SizedBox(width: 6),
                      Text(
                        '↵',
                        style: DesktopType.code.copyWith(
                          fontSize: 11,
                          color: tokens.textMuted,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 8),
            ],
            SizedBox(
              height: 32,
              child: TextField(
                controller: _searchController,
                autofocus: true,
                style: DesktopType.caption,
                onChanged: (v) => setState(() {
                  _query = v;
                  _activeIndex = 0;
                }),
                decoration: const InputDecoration(
                  hintText: '搜索会话、智能体或协作群…',
                  contentPadding: EdgeInsets.symmetric(horizontal: 10),
                ),
              ),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 6,
              runSpacing: 4,
              children: [
                _DomainFilterChip(
                  label: '全部',
                  selected: _filterDomain == null,
                  onTap: () => setState(() {
                    _filterDomain = null;
                    _activeIndex = 0;
                  }),
                ),
                for (final domain in QuoteTargetDomain.values)
                  _DomainFilterChip(
                    label: domain.label,
                    selected: _filterDomain == domain,
                    onTap: () => setState(() {
                      _filterDomain = domain;
                      _activeIndex = 0;
                    }),
                  ),
              ],
            ),
            const SizedBox(height: 8),
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 240),
              child: list.isEmpty
                  ? Padding(
                      padding: const EdgeInsets.symmetric(vertical: 20),
                      child: Center(
                        child: Text(
                          '未找到匹配对话',
                          style: DesktopType.caption.copyWith(
                            color: tokens.textMuted,
                          ),
                        ),
                      ),
                    )
                  : DesktopScrollEdgeFade(
                      child: ListView.builder(
                        shrinkWrap: true,
                        itemCount: list.length,
                        itemBuilder: (_, idx) {
                          final target = list[idx];
                          final active = idx == _activeIndex;
                          return InkWell(
                            borderRadius: BorderRadius.circular(
                              DesktopRadius.md,
                            ),
                            onTap: () => widget.onSelectTarget(target),
                            child: Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 10,
                                vertical: 7,
                              ),
                              decoration: BoxDecoration(
                                color: active
                                    ? tokens.surfaceWell
                                    : Colors.transparent,
                                borderRadius: BorderRadius.circular(
                                  DesktopRadius.md,
                                ),
                              ),
                              child: Row(
                                children: [
                                  Text(
                                    target.domain.label,
                                    style: DesktopType.micro.copyWith(
                                      color: tokens.textMuted,
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: Text(
                                      target.title,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: DesktopType.caption.copyWith(
                                        color: tokens.textPrimary,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          );
                        },
                      ),
                    ),
            ),
            const SizedBox(height: 8),
            const Divider(height: 1),
            const SizedBox(height: 6),
            DesktopButton(
              height: 30,
              kind: DesktopButtonKind.secondary,
              onPressed: widget.onCreateSessionAndQuote,
              child: const Text('＋ 新建会话并引用'),
            ),
          ],
        ),
      ),
    );
  }
}

final class _DomainFilterChip extends StatelessWidget {
  const _DomainFilterChip({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return InkWell(
      borderRadius: BorderRadius.circular(DesktopRadius.pill),
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
        decoration: BoxDecoration(
          color: selected ? tokens.primary : tokens.surfaceWell,
          borderRadius: BorderRadius.circular(DesktopRadius.pill),
        ),
        child: Text(
          label,
          style: DesktopType.micro.copyWith(
            color: selected ? tokens.onPrimary : tokens.textSecondary,
          ),
        ),
      ),
    );
  }
}
