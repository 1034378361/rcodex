/// 协作群右侧待拍板抽屉（460px，对齐 Wave 2 UI 3.2 与 SSOT/L3 铁律）。
/// - 严格订阅 Wave 1 `DesktopNeedsInputStore` SSOT，严禁另建独立轮询计数；
/// - 凡 `NeedsInputPolicy.isL3Risk(item)` 或不可内联项，**严禁渲染内联提交与自定义回复按钮**，
///   仅提供「前往原群上下文核对 ↗」；
/// - 全清成功态非减弱动效 `1.8s` 自动收起，减弱动效静驻并给「返回」钮。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/needs_input.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_needs_input_store.dart';
import '../needs_input/needs_input_policy.dart';

final class BotGroupPendingAsksDrawer extends StatefulWidget {
  const BotGroupPendingAsksDrawer({
    super.key,
    required this.store,
    this.initialGroupId,
    required this.onJumpToGroupSeq,
    required this.onClose,
  });

  final DesktopNeedsInputStore store;
  final String? initialGroupId;
  final void Function(String groupId, int seq) onJumpToGroupSeq;
  final VoidCallback onClose;

  @override
  State<BotGroupPendingAsksDrawer> createState() =>
      _BotGroupPendingAsksDrawerState();
}

final class _BotGroupPendingAsksDrawerState
    extends State<BotGroupPendingAsksDrawer> {
  String _selectedGroupId = '';
  int _cursor = 0;
  String? _notice;
  Timer? _autoCloseTimer;
  bool _disableAnimations = false;

  @override
  void initState() {
    super.initState();
    _selectedGroupId = widget.initialGroupId?.trim() ?? '';
    widget.store.addListener(_onStoreChanged);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _disableAnimations = MediaQuery.disableAnimationsOf(context);
  }

  @override
  void dispose() {
    _autoCloseTimer?.cancel();
    widget.store.removeListener(_onStoreChanged);
    super.dispose();
  }

  void _onStoreChanged() {
    if (!mounted) return;
    setState(() {});
    final remaining = _botGroupItems();
    if (remaining.isEmpty) {
      if (!_disableAnimations) {
        _autoCloseTimer ??= Timer(const Duration(milliseconds: 1800), () {
          if (mounted) widget.onClose();
        });
      }
    } else {
      _autoCloseTimer?.cancel();
      _autoCloseTimer = null;
    }
  }

  List<NeedsInputItemModel> _botGroupItems() => widget.store.items
      .where((item) => item.domain == 'botgroup')
      .toList(growable: false);

  Future<void> _submitOption(NeedsInputItemModel item, int index) async {
    if (!NeedsInputPolicy.canInlineResolve(item, optionIndex: index)) return;
    final res = await widget.store.resolve(item, index: index);
    if (!mounted) return;
    if (res.alreadyResolved) {
      setState(() => _notice = '该项已在其他端处理，已自动同步');
    } else if (!res.ok && res.error != null) {
      setState(() => _notice = res.error);
    } else {
      setState(() => _notice = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    final success = tokens.semantic(DesktopTone.success);
    final all = _botGroupItems();
    final groupIds = <String>{
      for (final item in all)
        if ((item.target.groupId ?? '').isNotEmpty) item.target.groupId!,
    }.toList(growable: false);

    final activeGroupId =
        _selectedGroupId.isNotEmpty && groupIds.contains(_selectedGroupId)
        ? _selectedGroupId
        : (groupIds.length == 1 ? groupIds.first : '');
    final visible = activeGroupId.isEmpty
        ? all
        : all
              .where((item) => item.target.groupId == activeGroupId)
              .toList(growable: false);
    final isSubmitting = widget.store.resolvingIds.isNotEmpty;

    return DesktopSheetOverlay(
      dismissible: !isSubmitting,
      onClose: widget.onClose,
      child: DesktopSheetShell(
        width: 460,
        onClose: isSubmitting ? () {} : widget.onClose,
        showHeaderDivider: true,
        header: Row(
          children: [
            Expanded(
              child: Text(
                visible.isEmpty
                    ? '待拍板'
                    : '待拍板 ${(_cursor.clamp(0, visible.length - 1)) + 1}/${visible.length}',
                style: DesktopType.title.copyWith(
                  color: tokens.textPrimary,
                  fontFeatures: DesktopType.figures,
                ),
              ),
            ),
            if (visible.length >= 2)
              DesktopButton(
                height: 26,
                kind: DesktopButtonKind.ghost,
                onPressed: isSubmitting
                    ? null
                    : () => setState(
                        () => _cursor = (_cursor + 1) % visible.length,
                      ),
                child: const Text('跳过'),
              ),
          ],
        ),
        body: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (groupIds.length == 2)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
                child: DesktopSegmentedControl<String>(
                  value: activeGroupId.isEmpty ? groupIds.first : activeGroupId,
                  height: 30,
                  onChanged: (next) => setState(() {
                    _selectedGroupId = next;
                    _cursor = 0;
                  }),
                  options: [
                    for (final gid in groupIds)
                      (
                        value: gid,
                        label:
                            '$gid (${all.where((i) => i.target.groupId == gid).length})',
                        icon: null,
                      ),
                  ],
                ),
              ),
            if (_notice != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
                child: Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: warning.soft,
                    borderRadius: BorderRadius.circular(DesktopRadius.md),
                  ),
                  child: Text(
                    _notice!,
                    style: DesktopType.caption.copyWith(
                      color: warning.foreground,
                    ),
                  ),
                ),
              ),
            Expanded(
              child: visible.isEmpty
                  ? Center(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          DesktopIcon(
                            DesktopGlyph.checkCircle2,
                            size: 36,
                            color: success.foreground,
                          ),
                          const SizedBox(height: 10),
                          Text(
                            '已全部处理',
                            style: DesktopType.title.copyWith(
                              color: tokens.textPrimary,
                            ),
                          ),
                          const SizedBox(height: 14),
                          DesktopButton(
                            kind: DesktopButtonKind.secondary,
                            onPressed: widget.onClose,
                            child: const Text('返回'),
                          ),
                        ],
                      ),
                    )
                  : _buildAskCard(
                      tokens,
                      visible[_cursor.clamp(0, visible.length - 1)],
                      isSubmitting,
                    ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildAskCard(
    RcodexDesktopTokens tokens,
    NeedsInputItemModel item,
    bool busy,
  ) {
    final warning = tokens.semantic(DesktopTone.warning);
    final isL3 = NeedsInputPolicy.isL3Risk(item);
    final canInline =
        NeedsInputPolicy.canInlineResolve(item) && widget.store.connected;
    final options = item.inlinePayload.options;
    final groupId = item.target.groupId ?? '';
    final seq = item.target.seq ?? 0;

    return SingleChildScrollView(
      padding: const EdgeInsets.all(16),
      child: DesktopSurface(
        elevation: DesktopElevation.l2,
        radius: DesktopRadius.xl,
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                if (isL3)
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 7,
                      vertical: 2,
                    ),
                    decoration: BoxDecoration(
                      color: warning.soft,
                      borderRadius: BorderRadius.circular(DesktopRadius.pill),
                    ),
                    child: Text(
                      '高危操作确认',
                      style: DesktopType.micro.copyWith(
                        color: warning.foreground,
                      ),
                    ),
                  ),
                const Spacer(),
                if (groupId.isNotEmpty)
                  DesktopButton(
                    height: 24,
                    kind: DesktopButtonKind.ghost,
                    onPressed: () => widget.onJumpToGroupSeq(groupId, seq),
                    child: const Text('原群上下文 ↗'),
                  ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              item.title.isNotEmpty ? item.title : item.sourceTitle,
              style: DesktopType.ui.copyWith(
                fontWeight: FontWeight.w600,
                color: tokens.textPrimary,
              ),
            ),
            if (item.summary.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(
                item.summary,
                style: DesktopType.body.copyWith(
                  fontSize: 13.5,
                  color: tokens.textSecondary,
                ),
              ),
            ],
            const SizedBox(height: 14),
            if (isL3 || !canInline)
              DesktopButton(
                height: 36,
                kind: DesktopButtonKind.secondary,
                onPressed: groupId.isEmpty
                    ? null
                    : () => widget.onJumpToGroupSeq(groupId, seq),
                child: const Text('前往原群上下文核对 ↗'),
              )
            else
              Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (var i = 0; i < options.length; i++) ...[
                    DesktopButton(
                      height: 38,
                      kind: i == 0
                          ? DesktopButtonKind.primary
                          : DesktopButtonKind.secondary,
                      onPressed: busy ? null : () => _submitOption(item, i),
                      child: Text(
                        options[i],
                        maxLines: 3,
                        overflow: TextOverflow.ellipsis,
                        textAlign: TextAlign.left,
                      ),
                    ),
                    if (i < options.length - 1) const SizedBox(height: 8),
                  ],
                ],
              ),
          ],
        ),
      ),
    );
  }
}
