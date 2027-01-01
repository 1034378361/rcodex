part of '../desktop_providers.dart';

final class _ProviderCard extends StatelessWidget {
  const _ProviderCard({
    required this.provider,
    required this.extCategoryCount,
    required this.testing,
    required this.mutating,
    this.highlighted = false,
    required this.feedback,
    required this.onTap,
    required this.onOpenExtensions,
    required this.onToggle,
    required this.onTest,
    required this.onRefreshModels,
    required this.onDelete,
  });

  final AgentProviderConfigModel provider;
  final int extCategoryCount;
  final bool testing;
  final bool mutating;
  final bool highlighted;
  final ({bool ok, String message})? feedback;
  final VoidCallback onTap;
  final VoidCallback onOpenExtensions;
  final ValueChanged<bool> onToggle;
  final VoidCallback onTest;
  final VoidCallback onRefreshModels;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final success = tokens.semantic(DesktopTone.success);
    final name = provider.displayName.isEmpty
        ? provider.id
        : provider.displayName;
    final subText = provider.type.usesCliDefaults
        ? providerTypeDisplayLabel(provider.type)
        : '${providerTypeDisplayLabel(provider.type)} · ${provider.models.length} 模型';

    return Opacity(
      opacity: provider.enabled ? 1.0 : 0.75,
      child: DesktopSurface(
        animate: true,
        borderColor: highlighted
            ? tokens.primary.withValues(alpha: tokens.dark ? 0.55 : 0.35)
            : null,
        padding: const EdgeInsets.all(12),
        onTap: onTap,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                DesktopModelBrandIcon(
                  modelId: provider.defaultModel,
                  provider: provider.type.wireValue,
                  providerLabel: name,
                  size: 26,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        name,
                        style: DesktopType.ui.copyWith(
                          fontSize: 13,
                          fontWeight: FontWeight.w500,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      Text(
                        subText,
                        style: DesktopType.micro.copyWith(
                          color: tokens.textMuted,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ),
                ),
                DesktopSwitch(
                  value: provider.enabled,
                  onChanged: mutating ? null : onToggle,
                ),
              ],
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(
                    color: provider.enabled
                        ? success.foreground
                        : tokens.textMuted,
                    shape: BoxShape.circle,
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    provider.defaultModel?.isNotEmpty == true
                        ? provider.defaultModel!
                        : '未设默认模型',
                    style: DesktopType.code.copyWith(fontSize: 11.5),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                if (extCategoryCount > 0)
                  Padding(
                    padding: const EdgeInsets.only(right: 4),
                    child: DesktopButton(
                      height: 24,
                      padding: const EdgeInsets.symmetric(horizontal: 6),
                      onPressed: onOpenExtensions,
                      child: Text('扩展($extCategoryCount)'),
                    ),
                  ),
                DesktopButton(
                  height: 24,
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  onPressed: testing || mutating ? null : onTest,
                  child: Text(testing ? '测试中' : '测试'),
                ),
                PopupMenuButton<String>(
                  tooltip: '更多',
                  padding: EdgeInsets.zero,
                  iconSize: 14,
                  icon: DesktopIcon(
                    DesktopGlyph.moreHorizontal,
                    size: 14,
                    color: tokens.textMuted,
                  ),
                  onSelected: (action) {
                    if (action == 'refresh') onRefreshModels();
                    if (action == 'extensions') onOpenExtensions();
                    if (action == 'edit') onTap();
                    if (action == 'delete') onDelete();
                  },
                  itemBuilder: (_) => [
                    if (!provider.type.usesCliDefaults)
                      const PopupMenuItem(
                        value: 'refresh',
                        child: Text('刷新模型列表'),
                      ),
                    if (extCategoryCount > 0)
                      const PopupMenuItem(
                        value: 'extensions',
                        child: Text('查看扩展'),
                      ),
                    const PopupMenuItem(value: 'edit', child: Text('编辑配置')),
                    const PopupMenuItem(value: 'delete', child: Text('删除模型源')),
                  ],
                ),
              ],
            ),
            if (feedback != null) ...[
              const SizedBox(height: 6),
              Text(
                feedback!.message,
                style: DesktopType.micro.copyWith(
                  color: tokens
                      .semantic(
                        feedback!.ok ? DesktopTone.success : DesktopTone.danger,
                      )
                      .foreground,
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

final class _PresetCard extends StatelessWidget {
  const _PresetCard({
    required this.preset,
    required this.connectedProviders,
    required this.onQuickConnect,
    required this.onManage,
  });

  final ProviderPresetItem preset;
  final List<AgentProviderConfigModel> connectedProviders;
  final VoidCallback onQuickConnect;
  final ValueChanged<AgentProviderConfigModel> onManage;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final isConnected = connectedProviders.isNotEmpty;
    return DesktopCard(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              DesktopModelBrandIcon(
                provider: preset.brandKey,
                providerLabel: preset.name,
                size: 20,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  preset.name,
                  style: DesktopType.ui.copyWith(fontWeight: FontWeight.w600),
                ),
              ),
              if (isConnected)
                const DesktopBadge('已接入', tone: DesktopTone.success)
              else
                DesktopBadge(preset.group.label),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            preset.desc,
            style: DesktopType.caption.copyWith(color: tokens.textMuted),
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              DesktopButton(
                height: 26,
                onPressed: () => launchUrl(
                  Uri.parse(preset.keyUrl),
                  mode: LaunchMode.externalApplication,
                ),
                child: const Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text('获取 Key'),
                    SizedBox(width: 4),
                    DesktopIcon(DesktopGlyph.open, size: 11),
                  ],
                ),
              ),
              const Spacer(),
              if (isConnected) ...[
                DesktopButton(
                  height: 26,
                  kind: DesktopButtonKind.secondary,
                  onPressed: () => onManage(connectedProviders.first),
                  child: const Text('管理'),
                ),
                const SizedBox(width: 6),
                DesktopButton(
                  height: 26,
                  tooltip: '再添一个',
                  onPressed: onQuickConnect,
                  child: const DesktopIcon(DesktopGlyph.plus, size: 12),
                ),
              ] else
                DesktopButton(
                  height: 26,
                  kind: DesktopButtonKind.primary,
                  onPressed: onQuickConnect,
                  child: const Text('填 Key'),
                ),
            ],
          ),
        ],
      ),
    );
  }
}
