import '../../di/app_scope.dart';
import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../l10n/domains/usage_text.dart';
import '../../models/runtime_model_catalog.dart';
import '../../models/session_provider_model_selection.dart';
import '../../theme/app_theme_tokens.dart';
import '../../utils/app_haptics.dart';
import '../../widgets/app_toast.dart';
import '../../widgets/provider_icon.dart';
import '../../widgets/session_runtime_control_panel.dart';
import '../taskbots/ui/taskbot_model_selector.dart';
import 'session.dart';

/// 只共享目录与选模视图，旁聊覆写不经过智能体的配置保存流程。
class SideModelPicker extends StatefulWidget {
  const SideModelPicker({
    super.key,
    required this.session,
    required this.waiting,
  });
  final SideSession session;
  final bool waiting;

  @override
  State<SideModelPicker> createState() => _SideModelPickerState();
}

class _SideModelPickerState extends State<SideModelPicker> {
  final menu = MenuController();
  final selection = ValueNotifier<SessionProviderModelSelection?>(null);
  RuntimeModelCatalogModel? catalog;
  bool loading = false, visible = false;
  int request = 0;
  SideSession get session => widget.session;
  bool get available =>
      mounted &&
      !session.closed &&
      !widget.waiting &&
      !session.busy &&
      session.active == null;

  @override
  void didUpdateWidget(SideModelPicker oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.waiting && !oldWidget.waiting) {
      request++;
      loading = false;
      AppScope.read(context).binding.addPostFrameCallback((_) {
        if (mounted && menu.isOpen) menu.close();
      });
    }
  }

  @override
  void dispose() {
    selection.dispose();
    super.dispose();
  }

  SessionProviderModelSelection? resolve(RuntimeModelCatalogModel data) {
    final current = session.model;
    if (current.isEmpty) return null;
    for (final p in data.providers) {
      if (p.providerConfigId != current['providerConfigId']) continue;
      for (final m in p.models) {
        if (m.id == current['model']) {
          return SessionProviderModelSelection(
            provider: p,
            model: m,
            reasoningEffort: current['reasoningEffort'],
          );
        }
      }
    }
    return null;
  }

  Future<void> load({bool refresh = false}) async {
    if (!available || loading) return;
    if (!refresh && menu.isOpen) {
      menu.close();
      return;
    }
    final ticket = ++request;
    final route = ModalRoute.of(context);
    setState(() => loading = true);
    try {
      final data = await session.net.api.fetchRuntimeModels(session.net.config);
      if (!mounted ||
          !available ||
          ticket != request ||
          route?.isCurrent == false) {
        return;
      }
      // 旁聊只能覆写真实模型 ID，排除仅表示运行时默认值的空占位项。
      final next = RuntimeModelCatalogModel(
        providers: [
          for (final p in data.providers)
            if (p.enabled && p.models.isNotEmpty) p,
        ],
      );
      selection.value = resolve(next);
      setState(() => catalog = next);
      if (!refresh) {
        AppScope.read(context).binding.addPostFrameCallback((_) {
          if (available && request == ticket && route?.isCurrent != false) {
            menu.open();
          }
        });
      }
    } catch (_) {
      if (mounted &&
          available &&
          request == ticket &&
          route?.isCurrent != false) {
        AppToast.show(context, context.tr('暂时无法加载模型'));
      }
    } finally {
      if (mounted && request == ticket) setState(() => loading = false);
    }
  }

  void choose(
    SessionProviderModelSelection? next, {
    required bool closeAfterSelection,
  }) {
    if (!available || !menu.isOpen) return;
    final effort = next?.reasoningEffort;
    setState(() {
      session.model = next == null
          ? {}
          : {
              'providerConfigId': ?next.provider.providerConfigId,
              'model': next.model.id,
              if (effort != null && effort.isNotEmpty)
                'reasoningEffort': effort,
            };
      selection.value = next;
    });
    AppHaptics.tick();
    if (closeAfterSelection) menu.close();
  }

  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final current = session.model;
    final effort = current['reasoningEffort'];
    final selected = selection.value;
    final title = selected?.model.label ?? current['model'] ?? '';
    final brand = ProviderIcon.resolveProviderKey(
      provider: selected?.provider.provider ?? '',
      modelLabel: current.isEmpty
          ? session.effective
          : '${current["model"]} $title',
      providerLabel: selected?.provider.label,
    );
    return PopScope(
      canPop: !visible,
      onPopInvokedWithResult: (popped, _) {
        if (!popped && menu.isOpen) menu.close();
      },
      child: TaskBotModelSelector(
        menuKey: const ValueKey('side-model-menu'),
        menuController: menu,
        menuHorizontalAlignment: AlignmentDirectional.bottomStart,
        follow: (
          label: session.effective,
          selected: current.isEmpty,
          onTap: () => choose(null, closeAfterSelection: true),
        ),
        catalog: catalog,
        selection: selection,
        providerKey: current['providerConfigId'] ?? '',
        initialEffort: effort,
        modelTitle: title.isEmpty ? current['model'] ?? '' : title,
        brandKey: brand,
        effortToken: effort == null || effort.isEmpty
            ? null
            : UsageText.reasoningEffortToken(effort),
        effortColor: effort?.toLowerCase() == 'ultra'
            ? SessionRuntimeControlPanel.resolveUltraAccent(t)
            : t.primary,
        enabled: available && !loading,
        busy: loading && !visible,
        refreshing: loading && visible,
        onTriggerTap: load,
        onRefresh: () => load(refresh: true),
        onSelected: choose,
        onMenuOpenChanged: (open) {
          if (mounted) setState(() => visible = open);
        },
      ),
    );
  }
}
