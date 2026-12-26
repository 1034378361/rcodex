import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../state/experience_preferences_controller.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';

/// 设置页「桌宠角色」双分组直铺组件：
/// - Q版（4 列单行 1:1）+ 立绘（3 列单行 3:4，maxHeight 86dp），窄屏/大字号自动 2 列折行；
/// - 单活解码：最多仅当前选中 1 卡播放 待机动画，其余 6 卡固定静态单帧 睡眠图，减弱动效全静帧；
/// - 严格遵循 Zero-Border-Default 与暖纸浅色 / 暖炭深色双主题选中态 Token。
class OverlayCharacterPickerSection extends StatelessWidget {
  const OverlayCharacterPickerSection({
    super.key,
    required this.selected,
    required this.controller,
    required this.onSelect,
  });

  final AndroidOverlayCharacter selected;
  final ExperiencePreferencesController controller;
  final ValueChanged<AndroidOverlayCharacter> onSelect;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final compact = MediaQuery.sizeOf(context).width <= 380;
    final reduceMotion = AppMotion.disabled(context);

    return Padding(
      padding: EdgeInsets.fromLTRB(
        compact ? 12 : 14,
        compact ? 8 : 10,
        compact ? 12 : 14,
        compact ? 10 : 12,
      ),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final textScale = MediaQuery.textScalerOf(context).scale(1);
          final wrapToTwoColumns =
              constraints.maxWidth < 320 || textScale > 1.25;
          final qColumns = wrapToTwoColumns ? 2 : 4;
          final portraitColumns = wrapToTwoColumns ? 2 : 3;

          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(
                    Icons.pets_outlined,
                    color: Theme.of(context).colorScheme.primary,
                    size: compact ? 18 : 20,
                  ),
                  const SizedBox(width: 10),
                  Text(
                    context.tr('桌宠角色'),
                    style: textTheme.bodyMedium?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
              ),
              ValueListenableBuilder<String?>(
                valueListenable: controller.assetIssue,
                builder: (context, issue, _) {
                  if (issue == null) return const SizedBox.shrink();
                  return Semantics(
                    liveRegion: true,
                    child: Text(
                      issue == 'PLUGIN'
                          ? context.tr('请在 Gateway 插件管理中安装或更新「小牛娘桌宠」并启用，再点选角色重试。')
                          : context.tr('桌宠下载失败，请检查网络和插件后重试。'),
                    ),
                  );
                },
              ),
              const SizedBox(height: 10),
              Text(
                context.tr('Q版'),
                style: textTheme.labelSmall?.copyWith(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: tokens.textMuted,
                ),
              ),
              const SizedBox(height: 6),
              _buildGroupGrid(
                context: context,
                items: AndroidOverlayCharacter.qCharacters,
                columns: qColumns,
                reduceMotion: reduceMotion,
              ),
              const SizedBox(height: 12),
              Text(
                context.tr('立绘'),
                style: textTheme.labelSmall?.copyWith(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: tokens.textMuted,
                ),
              ),
              const SizedBox(height: 6),
              _buildGroupGrid(
                context: context,
                items: AndroidOverlayCharacter.portraitCharacters,
                columns: portraitColumns,
                reduceMotion: reduceMotion,
              ),
            ],
          );
        },
      ),
    );
  }

  Widget _buildGroupGrid({
    required BuildContext context,
    required List<AndroidOverlayCharacter> items,
    required int columns,
    required bool reduceMotion,
  }) {
    final rows = <Widget>[];
    for (var i = 0; i < items.length; i += columns) {
      final slice = items.sublist(
        i,
        (i + columns) > items.length ? items.length : (i + columns),
      );
      if (rows.isNotEmpty) {
        rows.add(const SizedBox(height: 8));
      }
      rows.add(
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (var col = 0; col < columns; col++) ...[
              if (col > 0) const SizedBox(width: 8),
              Expanded(
                child: col < slice.length
                    ? _OverlayCharacterCard(
                        character: slice[col],
                        isSelected: slice[col] == selected,
                        playAnimated:
                            slice[col] == selected && !reduceMotion,
                        controller: controller,
                        onTap: () => onSelect(slice[col]),
                      )
                    : const SizedBox.shrink(),
              ),
            ],
          ],
        ),
      );
    }
    return Column(children: rows);
  }
}

class _OverlayCharacterCard extends StatelessWidget {
  const _OverlayCharacterCard({
    required this.character,
    required this.isSelected,
    required this.playAnimated,
    required this.controller,
    required this.onTap,
  });

  final AndroidOverlayCharacter character;
  final bool isSelected;
  final bool playAnimated;
  final ExperiencePreferencesController controller;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final bgColor = isSelected
        ? (isDark ? tokens.surfaceRaised : tokens.surface)
        : tokens.surfaceSoft;
    final borderColor = isDark ? tokens.primary : tokens.textPrimary;
    final checkFg = isDark ? const Color(0xFF181816) : const Color(0xFFFFFFFF);
    final labelColor = isSelected ? tokens.textPrimary : tokens.textSecondary;

    return Semantics(
      button: true,
      selected: isSelected,
      label: '${context.tr(character.label)}，${context.tr(character.groupLabel)}',
      child: GestureDetector(
        key: ValueKey('overlay-character-${character.storageValue}'),
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48),
          child: AnimatedContainer(
            duration: AppMotion.resolveCrossFade(
              context,
              normal: AppMotion.fast,
            ),
            curve: AppMotion.snappyCurve,
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
            decoration: BoxDecoration(
              color: bgColor,
              borderRadius: BorderRadius.circular(14),
              border: isSelected
                  ? Border.all(color: borderColor, width: 1.5)
                  : null,
            ),
            child: Stack(
              clipBehavior: Clip.none,
              children: [
                Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Center(
                      child: ValueListenableBuilder<int>(
                        valueListenable: controller.previewRevision,
                        builder: (_, revision, _) => KeyedSubtree(
                          key: ValueKey(revision),
                          child: _CharacterPreviewBox(
                            key: ValueKey(
                              'overlay-char-preview-${character.storageValue}-${playAnimated ? 'anim' : 'static'}',
                            ),
                            character: character,
                            animated: playAnimated,
                            controller: controller,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      context.tr(character.label),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        fontSize: 11.5,
                        fontWeight: isSelected
                            ? FontWeight.w600
                            : FontWeight.w500,
                        color: labelColor,
                      ),
                    ),
                  ],
                ),
                if (controller.downloadingCharacter == character)
                  const Positioned(
                    top: 0,
                    right: 0,
                    child: SizedBox.square(
                      dimension: 16,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    ),
                  )
                else if (isSelected)
                  Positioned(
                    top: -2,
                    right: -2,
                    child: Container(
                      width: 16,
                      height: 16,
                      decoration: BoxDecoration(
                        color: borderColor,
                        shape: BoxShape.circle,
                      ),
                      alignment: Alignment.center,
                      child: Icon(
                        Icons.check_rounded,
                        size: 10,
                        color: checkFg,
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _CharacterPreviewBox extends StatefulWidget {
  const _CharacterPreviewBox({
    super.key,
    required this.character,
    required this.animated,
    required this.controller,
  });

  final AndroidOverlayCharacter character;
  final bool animated;
  final ExperiencePreferencesController controller;

  @override
  State<_CharacterPreviewBox> createState() => _CharacterPreviewBoxState();
}

class _CharacterPreviewBoxState extends State<_CharacterPreviewBox> {
  late Future<Uint8List?> _previewFuture;

  @override
  void initState() {
    super.initState();
    _previewFuture = widget.controller.loadCharacterPreview(
      widget.character,
      animated: widget.animated,
    );
  }

  @override
  void didUpdateWidget(covariant _CharacterPreviewBox oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.character != widget.character ||
        oldWidget.animated != widget.animated) {
      _previewFuture = widget.controller.loadCharacterPreview(
        widget.character,
        animated: widget.animated,
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final previewContent = FutureBuilder<Uint8List?>(
      future: _previewFuture,
      builder: (context, snapshot) {
        final bytes = snapshot.data;
        if (bytes == null || bytes.isEmpty) {
          return Icon(
            Icons.cloud_download_outlined,
            size: 24,
            color: context.appThemeTokens.textMuted,
          );
        }
        return Image.memory(
          bytes,
          fit: BoxFit.contain,
          gaplessPlayback: true,
          filterQuality: FilterQuality.medium,
          errorBuilder: (_, _, _) => Icon(
            Icons.cloud_download_outlined,
            size: 24,
            color: context.appThemeTokens.textMuted,
          ),
        );
      },
    );

    if (widget.character.isPortrait) {
      return ConstrainedBox(
        constraints: const BoxConstraints(maxHeight: 86),
        child: AspectRatio(aspectRatio: 3 / 4, child: previewContent),
      );
    }
    return SizedBox(width: 54, height: 54, child: previewContent);
  }
}
