import '../sheet_decisions.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';

import '../../l10n/app_text.dart';
import '../../utils/app_haptics.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_modal_bottom_sheet.dart';
import '../app_toast.dart';

Future<BotGroupTransferResult?> showBotGroupTransferSheet(
  BuildContext context, {
  required AuthConfig config,
  required GatewayApi gatewayApi,
  required BotGroupModel sourceGroup,
  required BotGroupMessageModel message,
  List<BotGroupModel> initialGroups = const [],
  VoidCallback? onCreateGroup,
}) {
  return showAppModalBottomSheet<BotGroupTransferResult>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: 0.85,
    enableDrag: false,
    showDragHandle: true,
    builder: (_) => _BotGroupTransferSheet(
      config: config,
      gatewayApi: gatewayApi,
      sourceGroup: sourceGroup,
      message: message,
      initialGroups: initialGroups,
      onCreateGroup: onCreateGroup,
    ),
  );
}

class _BotGroupTransferSheet extends StatefulWidget {
  const _BotGroupTransferSheet({
    required this.config,
    required this.gatewayApi,
    required this.sourceGroup,
    required this.message,
    required this.initialGroups,
    this.onCreateGroup,
  });

  final AuthConfig config;
  final GatewayApi gatewayApi;
  final BotGroupModel sourceGroup;
  final BotGroupMessageModel message;
  final List<BotGroupModel> initialGroups;
  final VoidCallback? onCreateGroup;

  @override
  State<_BotGroupTransferSheet> createState() => _BotGroupTransferSheetState();
}

class _BotGroupTransferSheetState extends State<_BotGroupTransferSheet>
    with DraftDiscard<_BotGroupTransferSheet> {
  late final TextEditingController _contentController;
  late final TextEditingController _searchController;
  late final String _idempotencyKey;
  late final String _initialContent;
  late final List<String> _artifactNames;
  final Set<String> _includedArtifacts = <String>{};
  final Set<String> _selectedMentions = <String>{};

  List<BotGroupModel> _groups = const [];
  bool _loadingGroups = false;
  String? _targetGroupId;
  bool _autoCallback = false;
  bool _artifactsExpanded = false;
  bool _submitting = false;
  String? _errorText;

  @override
  void initState() {
    super.initState();
    _initialContent = widget.message.content;
    _contentController = TextEditingController(text: _initialContent);
    _searchController = TextEditingController();
    _idempotencyKey =
        'xfer-${DateTime.now().microsecondsSinceEpoch}-${widget.message.seq}';
    _artifactNames = widget.message.attachments
        .map((a) => a.originalName.trim().isNotEmpty ? a.originalName : a.id)
        .where((s) => s.trim().isNotEmpty)
        .toList(growable: false);
    _includedArtifacts.addAll(_artifactNames);
    _groups = widget.initialGroups
        .where((g) => g.id != widget.sourceGroup.id)
        .toList(growable: false);
    unawaited(_refreshGroups());
  }

  @override
  void dispose() {
    _contentController.dispose();
    _searchController.dispose();
    super.dispose();
  }

  Future<void> _refreshGroups() async {
    setState(() => _loadingGroups = true);
    try {
      final fetched = await widget.gatewayApi.fetchBotGroups(widget.config);
      if (!mounted) return;
      final filtered = fetched
          .where((g) => g.id != widget.sourceGroup.id)
          .toList(growable: false);
      setState(() {
        _groups = filtered;
        if (_targetGroupId != null &&
            !filtered.any((g) => g.id == _targetGroupId)) {
          _targetGroupId = null;
          _selectedMentions.clear();
        }
      });
    } catch (_) {
      // 保留已有缓存群列表
    } finally {
      if (mounted) setState(() => _loadingGroups = false);
    }
  }

  bool get _isDirty => _contentController.text != _initialContent;

  List<BotGroupModel> get _filteredGroups {
    final q = _searchController.text.trim().toLowerCase();
    if (q.isEmpty) return _groups;
    return _groups
        .where((g) => g.name.toLowerCase().contains(q))
        .toList(growable: false);
  }

  BotGroupModel? get _selectedGroup {
    final id = _targetGroupId;
    if (id == null) return null;
    for (final g in _groups) {
      if (g.id == id) return g;
    }
    return null;
  }

  List<BotGroupMemberModel> get _sortedMembers {
    final group = _selectedGroup;
    if (group == null) return const [];
    final list = [...group.members];
    list.sort((a, b) => (b.isLead ? 1 : 0).compareTo(a.isLead ? 1 : 0));
    return list;
  }

  Future<bool> _confirmDiscardIfNeeded() async {
    if (_submitting) {
      AppToast.show(context, context.tr('正在转交，关闭窗口不会中断已发出的请求'));
      return true;
    }
    if (deciding) return false;
    if (!_isDirty) return true;
    return askDiscard();
  }

  Future<void> _submit() async {
    if (_submitting || deciding) return;
    final targetId = _targetGroupId;
    if (targetId == null || targetId.isEmpty) {
      setState(() => _errorText = context.tr('请选择目标协作群'));
      return;
    }
    if (targetId == widget.sourceGroup.id) {
      setState(() => _errorText = context.tr('不能转交到当前所在群'));
      return;
    }
    final content = _contentController.text.trim();
    if (content.isEmpty) {
      setState(() => _errorText = context.tr('请输入要转交的内容'));
      return;
    }
    AppHaptics.action();
    setState(() {
      _submitting = true;
      _errorText = null;
    });
    try {
      final res = await widget.gatewayApi.transferBotGroupMessage(
        widget.config,
        widget.sourceGroup.id,
        targetGroupId: targetId,
        sourceSeq: widget.message.seq > 0 ? widget.message.seq : null,
        content: content,
        mentions: _selectedMentions.isEmpty
            ? null
            : _selectedMentions.toList(growable: false),
        autoCallback: _autoCallback,
        includeArtifacts: _includedArtifacts.isNotEmpty,
        clientTransferId: _idempotencyKey,
      );
      if (!mounted) return;
      Navigator.of(context).pop(res);
    } catch (error) {
      if (!mounted) return;
      final raw = error.toString();
      if (RegExp(r'404|not found|不存在', caseSensitive: false).hasMatch(raw)) {
        setState(() {
          _errorText = context.tr('所选协作群已不可用，请重新选择');
          _targetGroupId = null;
          _selectedMentions.clear();
        });
        unawaited(_refreshGroups());
      } else {
        setState(() => _errorText = context.tr('转交未能完成，请重试'));
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final safeBottom = MediaQuery.viewPaddingOf(context).bottom;
    final keyboardBottom = MediaQuery.viewInsetsOf(context).bottom;
    final selectedGroup = _selectedGroup;
    final canSubmit =
        !deciding &&
        !_submitting &&
        selectedGroup != null &&
        _contentController.text.trim().isNotEmpty;

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        final allow = await _confirmDiscardIfNeeded();
        if (allow && context.mounted) Navigator.of(context).pop();
      },
      child: AnimatedPadding(
        duration: const Duration(milliseconds: 160),
        padding: EdgeInsets.only(bottom: keyboardBottom),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // 顶栏
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 8, 8),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      context.tr('转交到其他协作群'),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontSize: 16,
                        fontWeight: FontWeight.w600,
                        color: tokens.textPrimary,
                      ),
                    ),
                  ),
                  SizedBox(
                    width: 44,
                    height: 44,
                    child: IconButton(
                      tooltip: context.tr('关闭'),
                      onPressed: () async {
                        final allow = await _confirmDiscardIfNeeded();
                        if (allow && context.mounted) {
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

            discardNotice(context.tr('放弃当前转交内容？')),
            // 可滚动表单主体
            Flexible(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (_errorText != null) ...[
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 10,
                        ),
                        decoration: BoxDecoration(
                          color: Color.alphaBlend(
                            tokens.dangerSoft,
                            tokens.surface,
                          ),
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Text(
                          _errorText!,
                          style: Theme.of(
                            context,
                          ).textTheme.bodySmall?.copyWith(color: tokens.danger),
                        ),
                      ),
                      const SizedBox(height: 12),
                    ],

                    // 目标群选择
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8, left: 2),
                      child: Text(
                        context.tr('目标协作群'),
                        style: Theme.of(context).textTheme.labelMedium
                            ?.copyWith(color: tokens.textSecondary),
                      ),
                    ),
                    if (_loadingGroups && _groups.isEmpty)
                      Column(
                        children: List.generate(
                          3,
                          (_) => Container(
                            height: 52,
                            margin: const EdgeInsets.only(bottom: 6),
                            decoration: BoxDecoration(
                              color: tokens.surfaceSoft,
                              borderRadius: BorderRadius.circular(12),
                            ),
                          ),
                        ),
                      )
                    else if (_groups.isEmpty)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 20),
                        child: Column(
                          children: [
                            Text(
                              context.tr('暂无其他可转交的协作群'),
                              style: Theme.of(context).textTheme.bodySmall
                                  ?.copyWith(color: tokens.textMuted),
                            ),
                            if (widget.onCreateGroup != null) ...[
                              const SizedBox(height: 10),
                              SizedBox(
                                height: 44,
                                child: TextButton(
                                  onPressed: () {
                                    Navigator.of(context).pop();
                                    widget.onCreateGroup?.call();
                                  },
                                  child: Text(context.tr('新建协作群')),
                                ),
                              ),
                            ],
                          ],
                        ),
                      )
                    else ...[
                      if (_groups.length > 5) ...[
                        TextField(
                          controller: _searchController,
                          onChanged: (_) => setState(() {}),
                          decoration: InputDecoration(
                            hintText: context.tr('搜索协作群'),
                            prefixIcon: const Icon(
                              Icons.search_rounded,
                              size: 18,
                            ),
                            filled: true,
                            fillColor: tokens.surfaceSoft,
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
                            isDense: true,
                            contentPadding: const EdgeInsets.symmetric(
                              horizontal: 12,
                              vertical: 10,
                            ),
                          ),
                        ),
                        const SizedBox(height: 8),
                      ],
                      for (final group in _filteredGroups)
                        _buildGroupTile(context, tokens, group),
                    ],

                    // 指定 @成员（可选）
                    if (selectedGroup != null && _sortedMembers.isNotEmpty) ...[
                      const SizedBox(height: 10),
                      Padding(
                        padding: const EdgeInsets.only(bottom: 6, left: 2),
                        child: Text(
                          context.tr('指定 @成员（可选）'),
                          style: Theme.of(context).textTheme.labelMedium
                              ?.copyWith(color: tokens.textSecondary),
                        ),
                      ),
                      Wrap(
                        spacing: 8,
                        runSpacing: 4,
                        children: _sortedMembers
                            .map((member) {
                              final key = member.handle.isNotEmpty
                                  ? member.handle
                                  : member.botId;
                              final picked = _selectedMentions.contains(key);
                              return ConstrainedBox(
                                constraints: const BoxConstraints(
                                  minHeight: 44,
                                ),
                                child: Center(
                                  widthFactor: 1,
                                  child: Material(
                                    color: picked
                                        ? tokens.primary
                                        : tokens.surfaceSoft,
                                    borderRadius: BorderRadius.circular(999),
                                    child: InkWell(
                                      borderRadius: BorderRadius.circular(999),
                                      onTap: () {
                                        AppHaptics.tick();
                                        setState(() {
                                          if (picked) {
                                            _selectedMentions.remove(key);
                                          } else {
                                            _selectedMentions.add(key);
                                          }
                                        });
                                      },
                                      child: Container(
                                        height: 36,
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 12,
                                        ),
                                        child: Row(
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            if (member.isLead) ...[
                                              Container(
                                                width: 6,
                                                height: 6,
                                                decoration: BoxDecoration(
                                                  shape: BoxShape.circle,
                                                  color: picked
                                                      ? tokens.onDarkAction
                                                      : tokens.primary,
                                                ),
                                              ),
                                              const SizedBox(width: 6),
                                            ],
                                            Text(
                                              member.name.isNotEmpty
                                                  ? member.name
                                                  : member.handle,
                                              style: Theme.of(context)
                                                  .textTheme
                                                  .bodySmall
                                                  ?.copyWith(
                                                    color: picked
                                                        ? tokens.onDarkAction
                                                        : tokens.textPrimary,
                                                    fontWeight: FontWeight.w500,
                                                  ),
                                            ),
                                          ],
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              );
                            })
                            .toList(growable: false),
                      ),
                    ],

                    const SizedBox(height: 12),

                    // 来源引用微条
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 10,
                      ),
                      decoration: BoxDecoration(
                        color: tokens.surfaceSoft,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  '${context.tr('来自')} ${widget.sourceGroup.name} · #${widget.message.seq}',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(context).textTheme.bodySmall
                                      ?.copyWith(
                                        color: tokens.textSecondary,
                                        fontFeatures: const [
                                          FontFeature.tabularFigures(),
                                        ],
                                      ),
                                ),
                              ),
                              if (_artifactNames.isNotEmpty)
                                ConstrainedBox(
                                  constraints: const BoxConstraints(
                                    minHeight: 44,
                                  ),
                                  child: TextButton(
                                    onPressed: () => setState(
                                      () => _artifactsExpanded =
                                          !_artifactsExpanded,
                                    ),
                                    child: Text(
                                      '${_includedArtifacts.length} ${context.tr('个文件')}',
                                      style: const TextStyle(
                                        fontFeatures: [
                                          FontFeature.tabularFigures(),
                                        ],
                                      ),
                                    ),
                                  ),
                                ),
                            ],
                          ),
                          if (_artifactsExpanded && _artifactNames.isNotEmpty)
                            ..._artifactNames.map(
                              (name) => CheckboxListTile(
                                dense: true,
                                contentPadding: EdgeInsets.zero,
                                value: _includedArtifacts.contains(name),
                                title: Text(
                                  name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(context).textTheme.bodySmall,
                                ),
                                onChanged: (checked) {
                                  setState(() {
                                    if (checked == true) {
                                      _includedArtifacts.add(name);
                                    } else {
                                      _includedArtifacts.remove(name);
                                    }
                                  });
                                },
                              ),
                            ),
                        ],
                      ),
                    ),

                    const SizedBox(height: 12),

                    // 编辑正文
                    TextField(
                      controller: _contentController,
                      minLines: 3,
                      maxLines: 5,
                      enabled: !_submitting,
                      onChanged: (_) => setState(() {}),
                      decoration: InputDecoration(
                        hintText: context.tr('编辑转交内容'),
                        filled: true,
                        fillColor: tokens.surfaceSoft,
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
                        contentPadding: const EdgeInsets.all(12),
                      ),
                    ),

                    const SizedBox(height: 6),

                    // 回传开关（自解释，无副标题）
                    SwitchListTile.adaptive(
                      contentPadding: EdgeInsets.zero,
                      title: Text(
                        context.tr('完成后回传摘要至源群'),
                        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                          fontSize: 14,
                          color: tokens.textPrimary,
                        ),
                      ),
                      value: _autoCallback,
                      onChanged: _submitting
                          ? null
                          : (v) => setState(() => _autoCallback = v),
                    ),
                  ],
                ),
              ),
            ),

            // 吸底通栏主按钮（48dp）
            Padding(
              padding: EdgeInsets.fromLTRB(16, 8, 16, safeBottom + 12),
              child: SizedBox(
                width: double.infinity,
                height: 48,
                child: FilledButton(
                  style: FilledButton.styleFrom(
                    backgroundColor: canSubmit
                        ? tokens.primary
                        : tokens.surfaceSoft,
                    foregroundColor: canSubmit
                        ? tokens.onDarkAction
                        : tokens.textMuted,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14),
                    ),
                  ),
                  onPressed: canSubmit ? _submit : null,
                  child: _submitting
                      ? SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: tokens.onDarkAction,
                          ),
                        )
                      : Text(
                          selectedGroup != null
                              ? '${context.tr('转交至')} ${selectedGroup.name}'
                              : context.tr('确认转交'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildGroupTile(
    BuildContext context,
    AppThemeTokens tokens,
    BotGroupModel group,
  ) {
    final active = _targetGroupId == group.id;
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Material(
        color: active ? tokens.primarySoft : tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(12),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: () {
            AppHaptics.tick();
            setState(() {
              _targetGroupId = group.id;
              _selectedMentions.clear();
              _errorText = null;
            });
          },
          child: Container(
            constraints: const BoxConstraints(minHeight: 52),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: active
                ? BoxDecoration(
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: tokens.primary.withValues(alpha: 0.45),
                      width: 1,
                    ),
                  )
                : null,
            child: Row(
              children: [
                CircleAvatar(
                  radius: 16,
                  backgroundColor: Color.alphaBlend(
                    tokens.primarySoft,
                    tokens.surface,
                  ),
                  child: Icon(
                    Icons.groups_rounded,
                    size: 16,
                    color: tokens.primary,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    group.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      fontSize: 14,
                      fontWeight: FontWeight.w500,
                      color: tokens.textPrimary,
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Text(
                  '${group.members.length}',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: tokens.textMuted,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
                if (active) ...[
                  const SizedBox(width: 6),
                  Icon(Icons.check_rounded, size: 20, color: tokens.primary),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
