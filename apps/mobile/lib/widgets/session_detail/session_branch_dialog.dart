import '../app_modal_bottom_sheet.dart';
import '../mobile_sheet_controls.dart';
import '../sheet_decisions.dart';
import '../provider_icon.dart';
import '../session_runtime_control_panel.dart';
import '../../theme/app_theme_tokens.dart';
import 'package:flutter/material.dart';

import '../../features/sessions/state/branch_access.dart';
import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/remote_session.dart';
import '../../models/runtime_model_catalog.dart';

/// 详情、消息和侧栏使用同一份选择及降级确认；关闭任一弹窗都不发起请求。
Future<RemoteSessionModel?> branchWithProviderChoice({
  required BuildContext context,
  required RemoteSessionModel source,
  required String namespaceId,
  required AuthConfig config,
  required SessionDrawerBranchController controller,
  required bool allowNative,
  required bool allowHandoff,
  required Future<RuntimeModelCatalogModel> Function() loadCatalog,
  required bool Function() isCurrent,
  String? lastTurnId,
}) async {
  Future<RemoteSessionModel?> create(
    String? turn, {
    String? target,
    String? model,
    bool excerpt = false,
  }) => controller.branch(
    namespaceId: namespaceId,
    config: config,
    sessionId: source.id,
    lastTurnId: turn,
    targetProviderConfigId: target,
    model: model,
    useExcerpt: excerpt,
  );
  if (!allowHandoff) return allowNative ? create(lastTurnId) : null;
  final catalog = await loadCatalog();
  if (!context.mounted || !isCurrent()) return null;
  final targets = catalog.providers
      .where(
        (p) =>
            p.enabled &&
            p.providerConfigId != null &&
            p.providerConfigId != source.providerConfigId &&
            p.capabilities.actions.canHandoff &&
            p.capabilities.supportsSessionType('development') &&
            p.models.isNotEmpty,
      )
      .toList(growable: false);
  if (targets.isEmpty && allowNative) return create(lastTurnId);
  if (targets.isEmpty) {
    throw Exception(context.tr('没有可接手的 Provider，请先配置并启用模型。'));
  }
  final chosen = await showAppModalBottomSheet<({String? id, String? model})>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    maxHeightRatio: .85,
    builder: (_) => _BranchSheet(targets: targets, allowNative: allowNative),
  );
  if (chosen == null || !context.mounted || !isCurrent()) return null;
  if (chosen.id == null) return create(lastTurnId);
  final cutoff = lastTurnId ?? source.lastCompletedTurnId;
  try {
    return await create(cutoff, target: chosen.id, model: chosen.model);
  } on GatewayApiException catch (e) {
    final fixed = e.lastTurnId ?? cutoff;
    if (e.code != 'handoff_summary_unavailable' || fixed == null) rethrow;
    if (!context.mounted || !isCurrent()) return null;
    final approved = await confirmSheet(
      context,
      title: context.tr('使用对话摘录？'),
      detail: context.tr('原 Provider 未能整理上下文。可以把截至这条回复的对话摘录交给所选模型。'),
      confirm: context.tr('使用对话摘录'),
    );
    if (approved != true || !context.mounted || !isCurrent()) return null;
    return create(fixed, target: chosen.id, model: chosen.model, excerpt: true);
  }
}

class _BranchSheet extends StatefulWidget {
  const _BranchSheet({required this.targets, required this.allowNative});
  final List<RuntimeModelProviderModel> targets;
  final bool allowNative;
  @override
  State<_BranchSheet> createState() => _BranchSheetState();
}

class _BranchSheetState extends State<_BranchSheet> {
  RuntimeModelProviderModel? provider;
  String? model;

  void select(RuntimeModelProviderModel? p) {
    provider = p;
    model = p?.defaultModelOption?.id ?? p?.models.first.id;
  }

  @override
  void initState() {
    super.initState();
    select(widget.allowNative ? null : widget.targets.first);
  }

  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final options = [
      for (final p in widget.targets)
        for (final m in p.models) (p, m),
    ];
    Widget option(String title, bool active, VoidCallback tap, {Widget? icon}) {
      return SheetRow(
        height: 48,
        title: Text(title),
        leading: icon,
        onTap: tap,
        selected: active,
        selectedColor: SessionRuntimeControlPanel.selectedFill(t),
      );
    }

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          sheetHeading(context, context.tr('分支到新聊天')),
          const SizedBox(height: 4),
          Text(
            context.tr('新聊天会带上截至这条回复的摘要，等你发言再继续。'),
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 12.5,
              height: 1.4,
              color: t.textSecondary,
            ),
          ),
          const SizedBox(height: 12),
          Flexible(
            child: softBox(
              t.surfaceSoft,
              ListView.separated(
                shrinkWrap: true,
                primary: false,
                itemCount: options.length + (widget.allowNative ? 1 : 0),
                separatorBuilder: (_, _) => divided(context, indent: 12),
                itemBuilder: (_, i) {
                  if (widget.allowNative && i == 0) {
                    return option(
                      context.tr('沿用当前 Provider'),
                      provider == null,
                      () => setState(() => select(null)),
                    );
                  }
                  final index = i - (widget.allowNative ? 1 : 0);
                  final (p, m) = options[index];
                  final first = index == 0 || options[index - 1].$1 != p;
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (first)
                        Padding(
                          padding: const EdgeInsets.fromLTRB(12, 12, 12, 4),
                          child: Row(
                            children: [
                              ProviderBrandMark(
                                brandKey: p.providerType ?? p.provider,
                                size: 15,
                              ),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  p.label,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 12,
                                    color: t.textSecondary,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      option(
                        m.label,
                        provider == p && model == m.id,
                        () => setState(() {
                          provider = p;
                          model = m.id;
                        }),
                      ),
                    ],
                  );
                },
              ),
            ),
          ),
          SheetDecisionButtons(
            label: context.tr('创建分支'),
            confirm: () => Navigator.pop(context, (
              id: provider?.providerConfigId,
              model: model,
            )),
          ),
        ],
      ),
    );
  }
}
