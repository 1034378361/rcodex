import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';

import '../../l10n/app_text.dart';
import '../../utils/app_haptics.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_modal_bottom_sheet.dart';
import '../stale_cache_banner.dart';

typedef PendingAskJumpCallback = void Function(String groupId, int seq);

Future<void> showBotGroupPendingAsksInboxSheet(
  BuildContext context, {
  required AuthConfig config,
  required GatewayApi gatewayApi,
  required PendingAskJumpCallback onJumpToAsk,
  VoidCallback? onMutated,
}) {
  return showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: 0.85,
    enableDrag: false,
    showDragHandle: true,
    builder: (_) => _BotGroupPendingAsksInboxSheet(
      config: config,
      gatewayApi: gatewayApi,
      onJumpToAsk: onJumpToAsk,
      onMutated: onMutated,
    ),
  );
}

class _BotGroupPendingAsksInboxSheet extends StatefulWidget {
  const _BotGroupPendingAsksInboxSheet({
    required this.config,
    required this.gatewayApi,
    required this.onJumpToAsk,
    this.onMutated,
  });

  final AuthConfig config;
  final GatewayApi gatewayApi;
  final PendingAskJumpCallback onJumpToAsk;
  final VoidCallback? onMutated;

  @override
  State<_BotGroupPendingAsksInboxSheet> createState() =>
      _BotGroupPendingAsksInboxSheetState();
}

class _BotGroupPendingAsksInboxSheetState
    extends State<_BotGroupPendingAsksInboxSheet> {
  final TextEditingController _customController = TextEditingController();
  List<BotGroupCrossGroupPendingAskItem> _items = const [];
  bool _loading = true;
  Object? _loadError;
  int _activeIndex = 0;
  int? _selectedOption;
  bool _customMode = false;
  bool _submitting = false;
  String? _infoText;
  String? _errorText;
  bool _allCleared = false;
  Timer? _infoTimer;
  Timer? _closeTimer;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void dispose() {
    _infoTimer?.cancel();
    _closeTimer?.cancel();
    _customController.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _loadError = null;
    });
    try {
      final res = await widget.gatewayApi.fetchPendingBotGroupAsks(
        widget.config,
        sort: 'oldest',
      );
      if (!mounted) return;
      setState(() {
        _items = res.items;
        _activeIndex = 0;
        _allCleared = res.items.isEmpty;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _loadError = e);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  BotGroupCrossGroupPendingAskItem? get _current {
    if (_items.isEmpty) return null;
    final idx = _activeIndex.clamp(0, _items.length - 1);
    return _items[idx];
  }

  void _resetInputs() {
    _selectedOption = null;
    _customMode = false;
    _customController.clear();
    _errorText = null;
  }

  void _advanceAfterRemoved(String key) {
    final next = _items
        .where((i) => '${i.groupId}:${i.seq}' != key)
        .toList(growable: false);
    setState(() {
      _items = next;
      _resetInputs();
      if (next.isEmpty) {
        _allCleared = true;
        final reduced = MediaQuery.disableAnimationsOf(context);
        if (!reduced) {
          _closeTimer = Timer(const Duration(milliseconds: 1800), () {
            if (mounted) Navigator.of(context).pop();
          });
        }
      } else {
        _activeIndex = _activeIndex.clamp(0, next.length - 1);
      }
    });
    widget.onMutated?.call();
  }

  Future<bool> _confirmDiscardCustomIfNeeded() async {
    if (_submitting) return false;
    if (!_customMode || _customController.text.trim().isEmpty) return true;
    final ok = await showDialog<bool>(
      context: context,
      builder: (dialogCtx) => AlertDialog(
        title: Text(context.tr('放弃未发送的自定义回复？')),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogCtx).pop(false),
            child: Text(context.tr('继续编辑')),
          ),
          TextButton(
            onPressed: () => Navigator.of(dialogCtx).pop(true),
            child: Text(context.tr('放弃')),
          ),
        ],
      ),
    );
    return ok == true;
  }

  Future<void> _submit() async {
    final current = _current;
    if (current == null || _submitting) return;
    final reply = _customMode
        ? _customController.text.trim()
        : (_selectedOption == null
              ? ''
              : current.options[_selectedOption!].trim());
    if (reply.isEmpty) return;

    AppHaptics.action();
    setState(() {
      _submitting = true;
      _errorText = null;
    });
    final key = '${current.groupId}:${current.seq}';
    try {
      final res = await widget.gatewayApi.sendBotGroupMessage(
        widget.config,
        current.groupId,
        selection: _customMode
            ? null
            : current.review?.select(_selectedOption!, current.options),
        content: reply,
        replyToAskSeq: current.seq,
        replyToAskId: current.askId.isNotEmpty ? current.askId : null,
      );
      if (!mounted) return;
      if (res.alreadyResolved) {
        setState(() => _infoText = context.tr('该项已在其他端处理，已自动同步'));
        _infoTimer?.cancel();
        _infoTimer = Timer(const Duration(milliseconds: 2200), () {
          if (mounted) setState(() => _infoText = null);
        });
      }
      _advanceAfterRemoved(key);
    } catch (_) {
      if (!mounted) return;
      setState(() => _errorText = context.tr('提交未能送达，请重试'));
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _dismissCurrent() async {
    final current = _current;
    if (current == null || _submitting) return;
    setState(() {
      _submitting = true;
      _errorText = null;
    });
    final key = '${current.groupId}:${current.seq}';
    try {
      await widget.gatewayApi.dismissBotGroupAsk(
        widget.config,
        current.groupId,
        current.askId.isNotEmpty ? current.askId : '${current.seq}',
      );
      if (!mounted) return;
      _advanceAfterRemoved(key);
    } catch (_) {
      if (!mounted) return;
      setState(() => _errorText = context.tr('操作未能完成，请重试'));
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  String _formatWait(BuildContext context, int ms) {
    final mins = (ms / 60000).floor().clamp(0, 999999);
    if (mins < 1) return context.tr('刚刚');
    if (mins < 60) return '${context.tr('等待')} $mins ${context.tr('分钟')}';
    final hours = (mins / 60).floor();
    if (hours < 24) return '${context.tr('等待')} $hours ${context.tr('小时')}';
    final days = (hours / 24).floor();
    return '${context.tr('等待')} $days ${context.tr('天')}';
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final safeBottom = MediaQuery.viewPaddingOf(context).bottom;
    final keyboardBottom = MediaQuery.viewInsetsOf(context).bottom;
    final current = _current;
    final hasReply = _customMode
        ? _customController.text.trim().isNotEmpty
        : _selectedOption != null;
    final isLast = _items.length == 1;

    // 聚合群切换胶囊
    final buckets = <({String id, String name, int count, int firstIdx})>[];
    final indexById = <String, int>{};
    for (var i = 0; i < _items.length; i++) {
      final item = _items[i];
      final bIdx = indexById[item.groupId];
      if (bIdx == null) {
        indexById[item.groupId] = buckets.length;
        buckets.add((
          id: item.groupId,
          name: item.groupName,
          count: 1,
          firstIdx: i,
        ));
      } else {
        final prev = buckets[bIdx];
        buckets[bIdx] = (
          id: prev.id,
          name: prev.name,
          count: prev.count + 1,
          firstIdx: prev.firstIdx,
        );
      }
    }

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        final allow = await _confirmDiscardCustomIfNeeded();
        if (allow && context.mounted) Navigator.of(context).pop();
      },
      child: AnimatedPadding(
        duration: const Duration(milliseconds: 160),
        padding: EdgeInsets.only(bottom: keyboardBottom),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // 顶部进度与操作栏（高 >= 52dp，热区 >= 44dp）
            SizedBox(
              height: 52,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 8, 0),
                child: Row(
                  children: [
                    Text(
                      context.tr('待拍板'),
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontSize: 16,
                        fontWeight: FontWeight.w600,
                        color: tokens.textPrimary,
                      ),
                    ),
                    if (_items.isNotEmpty) ...[
                      const SizedBox(width: 8),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 2,
                        ),
                        decoration: BoxDecoration(
                          color: tokens.surfaceSoft,
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          '${(_activeIndex.clamp(0, _items.length - 1)) + 1} / ${_items.length}',
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                color: tokens.textSecondary,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                        ),
                      ),
                    ],
                    const Spacer(),
                    if (current != null && !_allCleared)
                      SizedBox(
                        width: 44,
                        height: 44,
                        child: IconButton(
                          tooltip: context.tr('忽略此项'),
                          onPressed: _submitting ? null : _dismissCurrent,
                          icon: Icon(
                            Icons.visibility_off_outlined,
                            size: 18,
                            color: tokens.textSecondary,
                          ),
                        ),
                      ),
                    if (_items.length > 1)
                      ConstrainedBox(
                        constraints: const BoxConstraints(
                          minWidth: 44,
                          minHeight: 44,
                        ),
                        child: TextButton(
                          onPressed: _submitting
                              ? null
                              : () async {
                                  final ok =
                                      await _confirmDiscardCustomIfNeeded();
                                  if (!ok || !mounted) return;
                                  setState(() {
                                    _resetInputs();
                                    _activeIndex =
                                        (_activeIndex + 1) % _items.length;
                                  });
                                },
                          child: Text(
                            context.tr('跳过'),
                            style: TextStyle(color: tokens.textSecondary),
                          ),
                        ),
                      ),
                    SizedBox(
                      width: 44,
                      height: 44,
                      child: IconButton(
                        tooltip: context.tr('关闭'),
                        onPressed: () async {
                          final ok = await _confirmDiscardCustomIfNeeded();
                          if (ok && context.mounted) {
                            Navigator.of(context).pop();
                          }
                        },
                        icon: Icon(
                          Icons.close_rounded,
                          size: 20,
                          color: tokens.textSecondary,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),

            // 群队列切换条
            if (buckets.length >= 2)
              SizedBox(
                height: 44,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  itemCount: buckets.length,
                  separatorBuilder: (_, _) => const SizedBox(width: 6),
                  itemBuilder: (ctx, i) {
                    final b = buckets[i];
                    final active = current?.groupId == b.id;
                    return Center(
                      child: Material(
                        color: active ? tokens.primary : tokens.surfaceSoft,
                        borderRadius: BorderRadius.circular(999),
                        child: InkWell(
                          borderRadius: BorderRadius.circular(999),
                          onTap: _submitting
                              ? null
                              : () async {
                                  final ok =
                                      await _confirmDiscardCustomIfNeeded();
                                  if (!ok || !mounted) return;
                                  setState(() {
                                    _resetInputs();
                                    _activeIndex = b.firstIdx;
                                  });
                                },
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(
                              maxWidth: 140,
                              minHeight: 36,
                            ),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 10,
                                vertical: 6,
                              ),
                              child: Text(
                                '${b.name} (${b.count})',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: Theme.of(context).textTheme.labelMedium
                                    ?.copyWith(
                                      color: active
                                          ? tokens.onDarkAction
                                          : tokens.textSecondary,
                                      fontFeatures: const [
                                        FontFeature.tabularFigures(),
                                      ],
                                    ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    );
                  },
                ),
              ),

            // 反馈条
            if (_infoText != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 9,
                  ),
                  decoration: BoxDecoration(
                    color: Color.alphaBlend(tokens.infoSoft, tokens.surface),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Row(
                    children: [
                      Icon(
                        Icons.info_outline_rounded,
                        size: 16,
                        color: tokens.info,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          _infoText!,
                          style: Theme.of(
                            context,
                          ).textTheme.bodySmall?.copyWith(color: tokens.info),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            if (_errorText != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 9,
                  ),
                  decoration: BoxDecoration(
                    color: Color.alphaBlend(tokens.dangerSoft, tokens.surface),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Text(
                    _errorText!,
                    style: Theme.of(
                      context,
                    ).textTheme.bodySmall?.copyWith(color: tokens.danger),
                  ),
                ),
              ),

            // 内容区
            Flexible(
              child: _loading && _items.isEmpty
                  ? const Padding(
                      padding: EdgeInsets.all(40),
                      child: Center(child: CircularProgressIndicator()),
                    )
                  : _loadError != null && _items.isEmpty
                  ? InitialLoadErrorCard(error: _loadError, onRetry: _load)
                  : _allCleared || current == null
                  ? Padding(
                      padding: const EdgeInsets.fromLTRB(24, 32, 24, 36),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Container(
                            width: 48,
                            height: 48,
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              color: Color.alphaBlend(
                                tokens.successSoft,
                                tokens.surface,
                              ),
                            ),
                            child: Icon(
                              Icons.check_rounded,
                              size: 24,
                              color: tokens.success,
                            ),
                          ),
                          const SizedBox(height: 12),
                          Text(
                            context.tr('全部待拍板已处理'),
                            style: Theme.of(context).textTheme.titleSmall
                                ?.copyWith(
                                  fontWeight: FontWeight.w600,
                                  color: tokens.textPrimary,
                                ),
                          ),
                          const SizedBox(height: 16),
                          SizedBox(
                            height: 44,
                            child: FilledButton.tonal(
                              onPressed: () => Navigator.of(context).pop(),
                              child: Text(context.tr('返回')),
                            ),
                          ),
                        ],
                      ),
                    )
                  : SingleChildScrollView(
                      padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          // 上下文定位条
                          Container(
                            padding: const EdgeInsets.fromLTRB(12, 6, 4, 6),
                            decoration: BoxDecoration(
                              color: tokens.surfaceSoft,
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        current.groupName,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: Theme.of(context)
                                            .textTheme
                                            .bodySmall
                                            ?.copyWith(
                                              fontWeight: FontWeight.w600,
                                              color: tokens.textPrimary,
                                            ),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        '${current.senderName} · ${_formatWait(context, current.waitingMs)}',
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: Theme.of(context)
                                            .textTheme
                                            .labelSmall
                                            ?.copyWith(
                                              color: tokens.textMuted,
                                              fontFeatures: const [
                                                FontFeature.tabularFigures(),
                                              ],
                                            ),
                                      ),
                                    ],
                                  ),
                                ),
                                ConstrainedBox(
                                  constraints: const BoxConstraints(
                                    minHeight: 44,
                                  ),
                                  child: TextButton.icon(
                                    onPressed: () {
                                      final gid = current.groupId;
                                      final seq = current.seq;
                                      Navigator.of(context).pop();
                                      widget.onJumpToAsk(gid, seq);
                                    },
                                    iconAlignment: IconAlignment.end,
                                    icon: const Icon(
                                      Icons.north_east_rounded,
                                      size: 14,
                                    ),
                                    label: Text(context.tr('原群')),
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 12),

                          // 问题正文
                          Text(
                            current.question,
                            style: Theme.of(context).textTheme.bodyMedium
                                ?.copyWith(
                                  fontSize: 14.5,
                                  height: 1.5,
                                  fontWeight: FontWeight.w500,
                                  color: tokens.textPrimary,
                                ),
                          ),
                          const SizedBox(height: 12),

                          // 候选选项（无默认边框，多行不截断）
                          if (!_customMode) ...[
                            for (final (index, opt) in current.options.indexed)
                              _buildOptionTile(context, tokens, opt, index),
                            Material(
                              color: tokens.surfaceSoft,
                              borderRadius: BorderRadius.circular(14),
                              child: InkWell(
                                borderRadius: BorderRadius.circular(14),
                                onTap: _submitting
                                    ? null
                                    : () => setState(() {
                                        _customMode = true;
                                        _selectedOption = null;
                                      }),
                                child: Container(
                                  constraints: const BoxConstraints(
                                    minHeight: 48,
                                  ),
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 14,
                                    vertical: 12,
                                  ),
                                  child: Row(
                                    children: [
                                      Icon(
                                        Icons.add_rounded,
                                        size: 18,
                                        color: tokens.textSecondary,
                                      ),
                                      const SizedBox(width: 8),
                                      Text(
                                        context.tr('自定义回复'),
                                        style: Theme.of(context)
                                            .textTheme
                                            .bodyMedium
                                            ?.copyWith(
                                              color: tokens.textSecondary,
                                            ),
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ] else ...[
                            Container(
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: tokens.surfaceSoft,
                                borderRadius: BorderRadius.circular(14),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  Row(
                                    children: [
                                      Text(
                                        context.tr('自定义回复'),
                                        style: Theme.of(context)
                                            .textTheme
                                            .labelMedium
                                            ?.copyWith(
                                              color: tokens.textPrimary,
                                              fontWeight: FontWeight.w600,
                                            ),
                                      ),
                                      const Spacer(),
                                      if (current.options.isNotEmpty)
                                        TextButton(
                                          onPressed: _submitting
                                              ? null
                                              : () => setState(() {
                                                  _customMode = false;
                                                  _customController.clear();
                                                }),
                                          child: Text(context.tr('返回选项')),
                                        ),
                                    ],
                                  ),
                                  TextField(
                                    controller: _customController,
                                    autofocus: true,
                                    minLines: 3,
                                    maxLines: 5,
                                    onChanged: (_) => setState(() {}),
                                    decoration: InputDecoration(
                                      hintText: context.tr('输入回复内容'),
                                      filled: true,
                                      fillColor: tokens.surface,
                                      border: OutlineInputBorder(
                                        borderRadius: BorderRadius.circular(12),
                                        borderSide: BorderSide.none,
                                      ),
                                      focusedBorder: OutlineInputBorder(
                                        borderRadius: BorderRadius.circular(12),
                                        borderSide: BorderSide(
                                          color: tokens.primary,
                                          width: 1.5,
                                        ),
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
            ),

            // 吸底确认按钮（单按钮 48dp，320px 零挤压）
            if (current != null && !_allCleared)
              Padding(
                padding: EdgeInsets.fromLTRB(16, 10, 16, safeBottom + 12),
                child: SizedBox(
                  width: double.infinity,
                  height: 48,
                  child: FilledButton(
                    style: FilledButton.styleFrom(
                      backgroundColor: hasReply && !_submitting
                          ? tokens.primary
                          : _submitting
                          ? tokens.primary
                          : tokens.surfaceSoft,
                      foregroundColor: hasReply || _submitting
                          ? tokens.onDarkAction
                          : tokens.textMuted,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(14),
                      ),
                    ),
                    onPressed: hasReply && !_submitting ? _submit : null,
                    child: _submitting
                        ? Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: tokens.onDarkAction,
                                ),
                              ),
                              const SizedBox(width: 8),
                              Text(context.tr('提交中…')),
                            ],
                          )
                        : Text(
                            !hasReply
                                ? context.tr('请选择方案')
                                : isLast
                                ? context.tr('确认并完成')
                                : context.tr('确认并下一条'),
                          ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildOptionTile(
    BuildContext context,
    AppThemeTokens tokens,
    String option,
    int index,
  ) {
    final active = _selectedOption == index;
    final recommended = RegExp(
      r'推荐|recommended',
      caseSensitive: false,
    ).hasMatch(option);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Material(
        color: active ? tokens.primarySoft : tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: _submitting
              ? null
              : () {
                  AppHaptics.tick();
                  setState(() => _selectedOption = index);
                },
          child: Container(
            constraints: const BoxConstraints(minHeight: 48),
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            decoration: active
                ? BoxDecoration(
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(
                      color: tokens.primary.withValues(alpha: 0.45),
                      width: 1,
                    ),
                  )
                : null,
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 18,
                  height: 18,
                  margin: const EdgeInsets.only(top: 2),
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: active ? tokens.primary : tokens.surface,
                  ),
                  child: active
                      ? Icon(
                          Icons.check_rounded,
                          size: 12,
                          color: tokens.onDarkAction,
                        )
                      : null,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    option,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      fontSize: 13.5,
                      height: 1.45,
                      color: tokens.textPrimary,
                    ),
                  ),
                ),
                if (recommended) ...[
                  const SizedBox(width: 8),
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 6,
                      vertical: 2,
                    ),
                    decoration: BoxDecoration(
                      color: Color.alphaBlend(
                        tokens.successSoft,
                        tokens.surface,
                      ),
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: Text(
                      context.tr('推荐'),
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        fontSize: 11,
                        fontWeight: FontWeight.w500,
                        color: tokens.success,
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
