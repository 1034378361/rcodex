/// 项目结构索引面板（1:1 对齐 Console memory-repo-map-panel.tsx）。
/// - 头部展示对齐状态徽标、仓库路径、短 SHA、同步冷却倒计时与强制全量同步；
/// - 点击任意模块卡片可按需懒加载并展开阅读完整 Markdown 摘要详情。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'memory_domain_badge.dart';
import 'memory_v2_models.dart';

final class MemoryRepoMapPanel extends StatefulWidget {
  const MemoryRepoMapPanel({
    super.key,
    required this.client,
    required this.projectId,
  });

  final MemoryV2Client client;
  final String projectId;

  @override
  State<MemoryRepoMapPanel> createState() => _MemoryRepoMapPanelState();
}

class _MemoryRepoMapPanelState extends State<MemoryRepoMapPanel> {
  MemoryRepoMapModel? _map;
  bool _loading = true;
  bool _syncing = false;
  bool _collapsed = false;
  String? _error;

  String? _selectedSlug;
  final Map<String, String> _moduleContentCache = {};
  bool _loadingModule = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant MemoryRepoMapPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.projectId != widget.projectId) {
      _selectedSlug = null;
      _moduleContentCache.clear();
      _load();
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.client.fetchRepoMap(widget.projectId);
      if (!mounted) return;
      setState(() {
        _map = res;
        _loading = false;
      });
    } catch (err) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = '$err';
      });
    }
  }

  Future<void> _sync({bool forceFull = false}) async {
    setState(() {
      _syncing = true;
      _error = null;
    });
    try {
      await widget.client.syncRepoMap(widget.projectId, forceFull: forceFull);
      if (!mounted) return;
      _moduleContentCache.clear();
      await _load();
      if (mounted) setState(() => _syncing = false);
    } catch (err) {
      if (!mounted) return;
      setState(() {
        _syncing = false;
        _error = '同步失败：$err';
      });
    }
  }

  Future<void> _openModule(MemoryRepoMapModule mod) async {
    if (_selectedSlug == mod.slug) {
      setState(() => _selectedSlug = null);
      return;
    }
    setState(() => _selectedSlug = mod.slug);
    if (_moduleContentCache.containsKey(mod.slug)) return;
    setState(() => _loadingModule = true);
    try {
      final res = await widget.client.fetchRepoMapModule(
        widget.projectId,
        mod.slug,
      );
      if (!mounted) return;
      setState(() {
        _moduleContentCache[mod.slug] = res.content.isNotEmpty
            ? res.content
            : mod.summary;
        _loadingModule = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _moduleContentCache[mod.slug] = mod.summary.isNotEmpty
            ? mod.summary
            : '暂无详细说明';
        _loadingModule = false;
      });
    }
  }

  String _shortSha(String sha) {
    final s = sha.trim();
    if (s.isEmpty) return '—';
    return s.length > 8 ? s.substring(0, 8) : s;
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final map = _map;
    final cooldownSec = ((map?.cooldownRemainingMs ?? 0) / 1000).ceil();

    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: tokens.card,
        borderRadius: BorderRadius.circular(DesktopRadius.xl),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 10,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            alignment: WrapAlignment.spaceBetween,
            children: [
              InkWell(
                onTap: () => setState(() => _collapsed = !_collapsed),
                borderRadius: BorderRadius.circular(DesktopRadius.sm),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    DesktopIcon(
                      _collapsed
                          ? DesktopGlyph.chevronRight
                          : DesktopGlyph.chevronDown,
                      size: 14,
                      color: tokens.textMuted,
                    ),
                    const SizedBox(width: 6),
                    Text(
                      '项目结构索引',
                      style: DesktopType.body.copyWith(
                        fontSize: 13.5,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(width: 8),
                    if (map != null)
                      DesktopBadge(
                        map.behindHead ? '待同步' : '已对齐最新提交',
                        tone: map.behindHead
                            ? DesktopTone.warning
                            : DesktopTone.success,
                        outlined: true,
                      ),
                  ],
                ),
              ),
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  DesktopButton(
                    kind: DesktopButtonKind.ghost,
                    height: 26,
                    onPressed: _syncing ? null : () => _sync(forceFull: true),
                    child: const Text('全量重建'),
                  ),
                  const SizedBox(width: 4),
                  DesktopButton(
                    kind: DesktopButtonKind.secondary,
                    height: 26,
                    onPressed: (_syncing || cooldownSec > 0)
                        ? null
                        : () => _sync(),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (_syncing) ...[
                          const DesktopSpinner(size: 12),
                          const SizedBox(width: 5),
                        ],
                        Text(
                          _syncing
                              ? '同步中…'
                              : (cooldownSec > 0
                                    ? '冷却 ${cooldownSec}s'
                                    : '增量同步'),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ],
          ),
          if (!_collapsed) ...[
            if (_error != null) ...[
              const SizedBox(height: 8),
              Text(
                _error!,
                style: DesktopType.caption.copyWith(color: danger.foreground),
              ),
            ],
            if (_loading && map == null)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 16),
                child: Center(child: DesktopSpinner()),
              )
            else if (map != null) ...[
              const SizedBox(height: 8),
              Wrap(
                spacing: 12,
                runSpacing: 4,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  if (map.canonicalRepoRoot.isNotEmpty)
                    Text(
                      map.canonicalRepoRoot,
                      style: DesktopType.code.copyWith(
                        fontSize: 11,
                        color: tokens.textMuted,
                      ),
                    ),
                  Text(
                    '基线 ${_shortSha(map.lastSyncedCommit)} / 当前 ${_shortSha(map.currentHeadCommit)}',
                    style: DesktopType.code.copyWith(
                      fontSize: 11,
                      color: tokens.textMuted,
                    ),
                  ),
                  if (map.syncedAt.isNotEmpty)
                    Text(
                      '同步于 ${formatMemoryRelativeTime(map.syncedAt)}',
                      style: DesktopType.caption.copyWith(
                        fontSize: 11,
                        color: tokens.textMuted,
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 10),
              if (map.moduleItems.isEmpty)
                Text(
                  '暂无已索引模块，点击「增量同步」构建结构索引。',
                  style: DesktopType.caption.copyWith(color: tokens.textMuted),
                )
              else
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final mod in map.moduleItems)
                      InkWell(
                        onTap: () => _openModule(mod),
                        borderRadius: BorderRadius.circular(DesktopRadius.md),
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 6,
                          ),
                          decoration: BoxDecoration(
                            color: _selectedSlug == mod.slug
                                ? tokens.primary.withValues(alpha: 0.1)
                                : tokens.muted.withValues(alpha: 0.25),
                            borderRadius: BorderRadius.circular(
                              DesktopRadius.md,
                            ),
                            border: Border.all(
                              color: _selectedSlug == mod.slug
                                  ? tokens.primary
                                  : tokens.drawerHairline,
                            ),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              DesktopIcon(
                                DesktopGlyph.folder,
                                size: 12,
                                color: _selectedSlug == mod.slug
                                    ? tokens.primary
                                    : tokens.textMuted,
                              ),
                              const SizedBox(width: 6),
                              Text(
                                mod.moduleKey,
                                style: DesktopType.code.copyWith(
                                  fontSize: 11.5,
                                  color: tokens.textPrimary,
                                ),
                              ),
                              const SizedBox(width: 6),
                              Text(
                                '${mod.fileCount}',
                                style: DesktopType.caption.copyWith(
                                  fontSize: 10.5,
                                  color: tokens.textMuted,
                                  fontFeatures: const [
                                    FontFeature.tabularFigures(),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                  ],
                ),
              if (_selectedSlug != null) ...[
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: tokens.canvas,
                    borderRadius: BorderRadius.circular(DesktopRadius.lg),
                  ),
                  child: _loadingModule
                      ? const Center(
                          child: Padding(
                            padding: EdgeInsets.symmetric(vertical: 10),
                            child: DesktopSpinner(size: 14),
                          ),
                        )
                      : Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Row(
                              children: [
                                Text(
                                  _selectedSlug!,
                                  style: DesktopType.code.copyWith(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                                const Spacer(),
                                IconButton(
                                  padding: EdgeInsets.zero,
                                  constraints: const BoxConstraints(
                                    minWidth: 24,
                                    minHeight: 24,
                                  ),
                                  onPressed: () =>
                                      setState(() => _selectedSlug = null),
                                  icon: DesktopIcon(
                                    DesktopGlyph.close,
                                    size: 12,
                                    color: tokens.textMuted,
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 6),
                            SelectableText(
                              _moduleContentCache[_selectedSlug!] ?? '暂无模块说明',
                              style: DesktopType.caption.copyWith(
                                fontSize: 12,
                                color: tokens.textPrimary,
                                height: 1.55,
                              ),
                            ),
                          ],
                        ),
                ),
              ],
            ],
          ],
        ],
      ),
    );
  }
}
