import '../native_form_controls.dart';
import 'package:rcodex_protocol/models/session_returned_attachment.dart';
import 'dart:async';

import 'package:flutter/material.dart';

import '../../features/botgroups/state/group_access.dart';
import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/taskbot.dart';
import '../../theme/app_motion.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_dialog.dart';
import '../app_modal_bottom_sheet.dart';
import '../app_toast.dart';
import '../motion/neon_shimmer_text.dart';
import 'dispatch_common.dart';

part 'dispatch_sheet_sections.dart';

List<TaskBotGroupDispatchAttachmentSource> manualDispatchFiles(
  TaskBotChatMessage message,
) {
  final refs = <String, TaskBotGroupDispatchAttachmentSource>{};
  for (final att in message.attachments) {
    final id = att.id.trim();
    if (id.isNotEmpty) {
      refs['chat:$id'] = TaskBotGroupDispatchAttachmentSource(
        'chat_attachment',
        attachmentId: id,
      );
    }
  }
  if (message.role == 'assistant') {
    for (final att in message.returnedAttachments) {
      final file = att.fileSource;
      if (file == null) continue;
      refs['${file.source}:${file.path}'] =
          TaskBotGroupDispatchAttachmentSource(file.source, path: file.path);
    }
  }
  return refs.values.toList();
}

class DispatchSession {
  DispatchSession(this.api, this.config, this.botId, this.threadId);
  final GatewayApi api;
  final AuthConfig config;
  final String botId, threadId;
  Future<List<BotGroupDispatchTargetSummary>>? _targets;
  List<BotGroupDispatchTargetSummary>? _cachedTargets;

  // 同一会话所有提案共享一次成员查询，网络失败允许重新拉取。
  Future<List<BotGroupDispatchTargetSummary>> targets({
    bool forceRefresh = false,
  }) {
    if (forceRefresh) _targets = null;
    return _targets ??= api
        .listTaskBotDispatchGroups(config, botId)
        .then((list) {
          _cachedTargets = list;
          return list;
        })
        .catchError((Object e) {
          _targets = null;
          throw e;
        });
  }

  Future<TaskBotGroupDispatchProposal?> send(
    TaskBotChatMessage message,
    TaskBotGroupDispatchProposal? p,
    String group,
    String content,
    List<String> mentions,
    List<TaskBotGroupDispatchAttachmentSource> files,
    bool auto,
    bool wake,
    String key,
  ) async {
    final result = await api.dispatchTaskBotChatToGroup(
      config,
      botId,
      threadId: threadId,
      proposalId: p?.id,
      sourceMessageId: message.id,
      content: content,
      groupId: group,
      mentions: mentions,
      attachments: files,
      deliveryMode: p?.deliveryMode == 'queue' ? 'queue' : 'auto',
      idempotencyKey: key,
      autoCallback: auto,
      wakeSourceBot: wake,
    );
    return result.proposal;
  }

  Future<bool> edit(
    BuildContext context,
    TaskBotChatMessage msg, {
    TaskBotGroupDispatchProposal? proposal,
    String? preset,
    bool auto = true,
    bool initialExpandAdjust = false,
    ValueChanged<TaskBotGroupDispatchProposal>? onSuccess,
  }) async {
    final p = proposal;
    final key = p == null
        ? 'mobile:${msg.id}:${DateTime.now().microsecondsSinceEpoch}'
        : dispatchKey(msg, p);
    return await showAppModalBottomSheet<bool>(
          context: context,
          isScrollControlled: true,
          maxHeightRatio: 0.85,
          enableDrag: true,
          showDragHandle: true,
          isDismissible: true,
          builder: (_) => _DispatchQuickForwardSheet(
            session: this,
            message: msg,
            proposal: p,
            presetGroupId: preset ?? p?.groupId ?? '',
            initialAutoCallback: p?.autoCallback ?? auto,
            initialWakeSourceBot: p?.wakeSourceBot ?? true,
            initialExpandAdjust: initialExpandAdjust,
            idempotencyKey: key,
            cachedGroups: _cachedTargets,
            onSuccess: onSuccess,
          ),
        ) ??
        false;
  }
}

String dispatchKey(TaskBotChatMessage msg, TaskBotGroupDispatchProposal p) =>
    p.idempotencyKey.isNotEmpty ? p.idempotencyKey : 'mobile:${msg.id}:${p.id}';

class _DispatchQuickForwardSheet extends StatefulWidget {
  const _DispatchQuickForwardSheet({
    required this.session,
    required this.message,
    required this.proposal,
    required this.presetGroupId,
    required this.initialAutoCallback,
    required this.initialWakeSourceBot,
    required this.initialExpandAdjust,
    required this.idempotencyKey,
    required this.cachedGroups,
    required this.onSuccess,
  });

  final DispatchSession session;
  final TaskBotChatMessage message;
  final TaskBotGroupDispatchProposal? proposal;
  final String presetGroupId;
  final bool initialAutoCallback;
  final bool initialWakeSourceBot;
  final bool initialExpandAdjust;
  final String idempotencyKey;
  final List<BotGroupDispatchTargetSummary>? cachedGroups;
  final ValueChanged<TaskBotGroupDispatchProposal>? onSuccess;

  @override
  State<_DispatchQuickForwardSheet> createState() =>
      _DispatchQuickForwardSheetState();
}

class _DispatchQuickForwardSheetState
    extends State<_DispatchQuickForwardSheet> {
  final TextEditingController _searchController = TextEditingController();
  late final TextEditingController _contentController;

  List<BotGroupDispatchTargetSummary> _groups = const [];
  bool _loadingGroups = true;
  String? _loadError;

  String _query = '';
  late bool _autoCallback = widget.initialAutoCallback;
  late bool _wakeSourceBot =
      widget.initialAutoCallback && widget.initialWakeSourceBot;
  late bool _adjustExpanded = widget.initialExpandAdjust;

  late String _selectedGroupId = widget.presetGroupId;
  late final String _initialContent =
      widget.proposal?.content ?? widget.message.content;
  late final Set<String> _mentions = {...?widget.proposal?.mentions};
  late final List<TaskBotGroupDispatchAttachmentSource> _files =
      widget.proposal?.attachments.toList() ??
      manualDispatchFiles(widget.message);

  bool _dirty = false;
  bool _sending = false;
  String? _sendingGroupId;
  String? _sendError;

  void _updateState(VoidCallback fn) => setState(fn);

  @override
  void initState() {
    super.initState();
    _contentController = TextEditingController(text: _initialContent);
    if (widget.cachedGroups != null) {
      _groups = widget.cachedGroups!;
      _loadingGroups = false;
    }
    unawaited(_loadGroups(forceRefresh: true));
  }

  @override
  void dispose() {
    _searchController.dispose();
    _contentController.dispose();
    super.dispose();
  }

  Future<void> _loadGroups({bool forceRefresh = false}) async {
    if (mounted && _groups.isEmpty) {
      setState(() {
        _loadingGroups = true;
        _loadError = null;
      });
    } else if (mounted && _loadError != null) {
      setState(() => _loadError = null);
    }
    try {
      final list = await widget.session.targets(forceRefresh: forceRefresh);
      if (!mounted) return;
      setState(() {
        _groups = list;
        _loadingGroups = false;
        _loadError = null;
        if (_selectedGroupId.isEmpty && _adjustExpanded && list.isNotEmpty) {
          _selectedGroupId = _sortedGroups(list).first.groupId;
        }
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loadingGroups = false;
        _loadError = dispatchError(e);
      });
    }
  }

  bool _isRecommended(BotGroupDispatchTargetSummary g) =>
      widget.proposal?.candidateGroupIds.contains(g.groupId) == true;

  List<BotGroupDispatchTargetSummary> _sortedGroups(
    List<BotGroupDispatchTargetSummary> source,
  ) {
    return [
      ...source.where(_isRecommended),
      ...source.where((g) => !_isRecommended(g)),
    ];
  }

  String _compactHeaderSummary(BuildContext context) {
    final text = _contentController.text.replaceAll(RegExp(r'\s+'), ' ').trim();
    if (text.isNotEmpty) return text;
    return context.tr('附件消息');
  }

  bool get _hasPayload =>
      _contentController.text.trim().isNotEmpty || _files.isNotEmpty;

  Future<void> _handleAttemptClose() async {
    if (_sending) return;
    if (_dirty) {
      final discard = await showAppConfirmDialog(
        context,
        title: context.tr('放弃已微调的内容？'),
        cancelLabel: context.tr('继续编辑'),
        confirmLabel: context.tr('放弃'),
        destructive: true,
      );
      if (!discard || !mounted) return;
    }
    if (mounted) Navigator.of(context).pop(false);
  }

  Future<void> _dispatchToGroup(BotGroupDispatchTargetSummary target) async {
    if (_sending || !_hasPayload) return;
    setState(() {
      _sending = true;
      _sendingGroupId = target.groupId;
      _selectedGroupId = target.groupId;
      _sendError = null;
    });
    try {
      final validMentions = _mentions
          .where(target.members.containsKey)
          .toList(growable: false);
      final result = await widget.session.send(
        widget.message,
        widget.proposal,
        target.groupId,
        _contentController.text.trim(),
        validMentions,
        List<TaskBotGroupDispatchAttachmentSource>.unmodifiable(_files),
        _autoCallback,
        _autoCallback && _wakeSourceBot,
        widget.idempotencyKey,
      );
      if (result != null) widget.onSuccess?.call(result);
      if (!mounted) return;
      AppToast.showSuccess(context, '${context.tr('已转发至')} ${target.name}');
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _sending = false;
        _sendingGroupId = null;
        _sendError = dispatchError(e);
      });
    }
  }

  void _handleTapGroup(BotGroupDispatchTargetSummary target) {
    if (_sending) return;
    if (!_adjustExpanded) {
      unawaited(_dispatchToGroup(target));
      return;
    }
    setState(() {
      if (_selectedGroupId != target.groupId) {
        _mentions.removeWhere((handle) => !target.members.containsKey(handle));
      }
      _selectedGroupId = target.groupId;
      _sendError = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final viewInsetsBottom = MediaQuery.viewInsetsOf(context).bottom;
    final hairlineColor = tokens.border.withValues(alpha: isDark ? 0.55 : 0.75);

    final normalizedQuery = _query.trim().toLowerCase();
    final filtered = _groups
        .where((g) {
          if (normalizedQuery.isEmpty) return true;
          return g.name.toLowerCase().contains(normalizedQuery) ||
              g.description.toLowerCase().contains(normalizedQuery);
        })
        .toList(growable: false);
    final recommendedList = filtered
        .where(_isRecommended)
        .toList(growable: false);
    final otherList = filtered
        .where((g) => !_isRecommended(g))
        .toList(growable: false);
    final currentTarget = _groups
        .where((g) => g.groupId == _selectedGroupId)
        .firstOrNull;
    final isEmptyAll = !_loadingGroups && _loadError == null && _groups.isEmpty;

    return PopScope(
      canPop: !_sending && !_dirty,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) unawaited(_handleAttemptClose());
      },
      child: Padding(
        padding: EdgeInsets.only(bottom: viewInsetsBottom),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _buildHeaderRow(context),
              Divider(height: 1, thickness: 0.5, color: hairlineColor),
              if (_loadError != null || _sendError != null)
                _buildErrorBanner(context),
              if (!isEmptyAll) _buildSearchField(context),
              if (!isEmptyAll) _buildToggleRow(context),
              _buildGroupListArea(
                context,
                isEmptyAll: isEmptyAll,
                filtered: filtered,
                recommendedList: recommendedList,
                otherList: otherList,
              ),
              if (!isEmptyAll)
                _buildAdjustSection(
                  context,
                  hairlineColor: hairlineColor,
                  filtered: filtered,
                  currentTarget: currentTarget,
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildHeaderRow(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 2, 16, 8),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          Text(
            context.tr('转发：'),
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              fontSize: 12.5,
              fontWeight: FontWeight.w500,
              color: tokens.textMuted,
            ),
          ),
          Expanded(
            child: Text(
              _compactHeaderSummary(context),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                fontSize: 13,
                fontWeight: FontWeight.w600,
                color: tokens.textPrimary,
              ),
            ),
          ),
          if (_files.isNotEmpty)
            Container(
              margin: const EdgeInsets.only(left: 8),
              padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2.5),
              decoration: BoxDecoration(
                color: tokens.surfaceSoft,
                borderRadius: BorderRadius.circular(999),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    Icons.attach_file_rounded,
                    size: 12,
                    color: tokens.textSecondary,
                  ),
                  const SizedBox(width: 2),
                  Text(
                    '${_files.length}',
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                      color: tokens.textSecondary,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildErrorBanner(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(
          color: tokens.dangerSoft,
          borderRadius: BorderRadius.circular(12),
        ),
        child: Row(
          children: [
            Icon(Icons.error_outline_rounded, size: 16, color: tokens.danger),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                context.tr(_sendError ?? _loadError!),
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w600,
                  color: tokens.danger,
                ),
              ),
            ),
            if (_loadError != null && _sendError == null)
              TextButton(
                style: TextButton.styleFrom(
                  minimumSize: const Size(48, 44),
                  foregroundColor: tokens.danger,
                ),
                onPressed: () => unawaited(_loadGroups(forceRefresh: true)),
                child: Text(context.tr('重试')),
              ),
          ],
        ),
      ),
    );
  }
}
