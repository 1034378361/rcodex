part of '../../../screens/sessions_screen.dart';

extension _NeedsEntry on _SessionsScreenState {
  void _clearNeedsToast() {
    if (_needsToast != null) AppToast.dismiss(notificationId: _needsToast);
    _needsToast = null;
  }

  void _syncNeedsToast() {
    if (!mounted) return;
    final state = _shell.needs;
    if (state.alerts.isEmpty ||
        state.opened ||
        _binding.lifecycleState != AppLifecycleState.resumed) {
      _clearNeedsToast();
      return;
    }
    final key = 'needs:${widget.namespaceId}:${state.alerts.join('|')}';
    if (key == _needsToast) return;
    final alert = state.items
        .where((n) => state.alerts.contains(n['id']))
        .firstOrNull;
    if (alert == null) return;
    _needsToast = key;
    AppToast.show(
      context,
      state.alerts.length > 1
          ? '${context.tr('有新的待处理事项')} · ${state.alerts.length}'
          : alert['title'] as String,
      notificationId: key,
      duration: const Duration(milliseconds: 2500),
      actionLabel: context.tr('查看'),
      onAction: () {
        if (mounted && !state.closed) unawaited(_openNeeds(state));
      },
    );
  }

  Widget _needsEntry(bool floating) {
    final state = _shell.needs;
    return ListenableBuilder(
      listenable: state,
      builder: (context, _) {
        final tokens = context.appThemeTokens;
        if (floating && state.total == 0) return const SizedBox.shrink();
        final label = context.tr('待我处理');
        final surface = state.total > 0
            ? Color.alphaBlend(tokens.warningSoft, tokens.surface)
            : tokens.surface;
        return Padding(
          padding: EdgeInsets.symmetric(
            horizontal: floating ? 0 : 14,
            vertical: floating ? 0 : 4,
          ),
          child: Semantics(
            button: true,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => _openNeeds(state),
              child: SizedBox(
                height: 44,
                child: Center(
                  widthFactor: floating ? 1 : null,
                  child: Container(
                    height: floating ? 36 : 44,
                    padding: const EdgeInsets.symmetric(horizontal: 14),
                    decoration: floating
                        ? AppFloatingStyle.surface(
                            tokens,
                          ).copyWith(color: surface)
                        : BoxDecoration(
                            color: surface,
                            borderRadius: BorderRadius.circular(14),
                          ),
                    child: Row(
                      mainAxisSize: floating
                          ? MainAxisSize.min
                          : MainAxisSize.max,
                      children: [
                        Icon(
                          Icons.inbox_outlined,
                          size: 18,
                          color: tokens.textPrimary,
                        ),
                        const SizedBox(width: 7),
                        Flexible(
                          fit: floating ? FlexFit.loose : FlexFit.tight,
                          child: Text(
                            label,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontWeight: FontWeight.w600,
                              color: tokens.textPrimary,
                            ),
                          ),
                        ),
                        Text(
                          '  ${state.total}',
                          style: TextStyle(
                            color: tokens.textPrimary,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                        if (!floating && state.running > 0) ...[
                          const SizedBox(width: 10),
                          const RunningDot(),
                          Text(
                            ' ${context.tr('运行中')} ${state.running}',
                            style: TextStyle(
                              color: tokens.textSecondary,
                              fontSize: 12,
                              fontFeatures: const [
                                FontFeature.tabularFigures(),
                              ],
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }

  Future<void> _openNeeds(NeedsInput state) async {
    if (state.opened || state.closed) return;
    state.opened = true;
    state.info = '';
    state.alerts.clear();
    state.emit();
    unawaited(state.refresh());
    final target = await showAppModalBottomSheet<Need>(
      context: context,
      isScrollControlled: true,
      maxHeightRatio: .85,
      enableDrag: false,
      builder: (_) => NeedsSheet(state: state),
    );
    state.opened = false;
    if (target == null || !mounted || state.closed) return;
    final t = target['target'] as Need;
    closeDrawer();
    if (target['domain'] == 'botgroup' && t['groupId'] != null) {
      if (!_shell.catalog.groups.any((g) => g.id == t['groupId'])) {
        await _shell.catalog.loadGroups();
      }
      if (!mounted || state.closed) return;
      final group = _shell.catalog.groups
          .where((g) => g.id == t['groupId'])
          .firstOrNull;
      if (group != null) {
        final seq = t['seq'] as int?;
        if (seq != null && seq > 0) {
          _locateGroupMessage(group.id, seq);
        }
        await _shell.openBotGroupDetail(group);
        return;
      }
    } else if (target['domain'] == 'taskbot' && t['botId'] != null) {
      if (!_shell.catalog.bots.any((b) => b.id == t['botId'])) {
        await _shell.catalog.loadBots();
      }
      if (!mounted || state.closed) return;
      final bot = _shell.catalog.bots
          .where((b) => b.id == t['botId'])
          .firstOrNull;
      if (bot != null) {
        await _shell.openTaskBotDetail(bot);
        return;
      }
    } else if (t['sessionId'] != null) {
      await _shell.openSessionById(t['sessionId']);
      return;
    }
    if (mounted) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(context.tr('无法打开，请重试'))));
    }
  }
}
