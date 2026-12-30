import 'dart:collection';
import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_svg/flutter_svg.dart';

import '../../../../theme/app_theme_tokens.dart';

part 'badge_catalog.dart';

// 只允许已打包的品牌资源，未知 ID 仍走原有目录与占位逻辑。
String? leaderboardHonorAsset(
  String id,
  double size, {
  int stage = 1,
  bool warning = false,
}) {
  const ids = <String>{
    'mastery_forge',
    'mastery_burst',
    'mastery_stellar_streak',
    'mastery_cache_alchemy',
    'mastery_multicore_cmd',
    'challenge_high_steady',
    'challenge_efficiency_prodigy',
    'challenge_triple_crown',
    'challenge_weekly_sovereign',
    'challenge_full_day_pulse',
    'challenge_tri_core_resonance',
    'crown_daily_sovereign',
    'crown_efficiency_apex',
    'crown_eternal_torch',
    'crown_weekly_consul',
    'tier_artisan_bronze',
    'tier_chief_obsidian',
    'tier_craftsman_ti',
    'tier_grandmaster_vermilion',
    'tier_origin',
    'tier_singularity_gold',
  };
  if (!ids.contains(id)) return null;
  // 未解锁和越界阶位使用第一帧，灰态仍由组件统一处理。
  final frame = id.startsWith('mastery_')
      ? '-${stage >= 1 && stage <= 5 ? stage : 1}'
      : warning && id.startsWith('tier_')
      ? '-warning'
      : '';
  final variant = size <= 32 ? '-sm' : '';
  return 'assets/leaderboard/honors/$id$frame$variant.svg';
}

/// 灰阶 + 50% 对比度滤镜（对齐 Console `grayscale contrast-50`）。
const List<double> _kLockedColorMatrix = <double>[
  0.1063,
  0.3576,
  0.0361,
  0,
  63.75,
  0.1063,
  0.3576,
  0.0361,
  0,
  63.75,
  0.1063,
  0.3576,
  0.0361,
  0,
  63.75,
  0,
  0,
  0,
  1,
  0,
];

/// V3 金属雕塑荣誉徽章渲染组件（支持段位/王冠/主章/挑战与 <=24dp 细节降载）。
class LeaderboardBadgeSculpture extends StatefulWidget {
  const LeaderboardBadgeSculpture({
    super.key,
    required this.id,
    this.name,
    this.size = 18,
    this.stage = 1,
    this.warning = false,
    this.locked = false,
    this.catalog,
    this.pictureCache,
  });

  final String id;
  final String? name;
  final double size;
  final int stage;
  final bool warning;
  final bool locked;
  final LeaderboardBadgeCatalog? catalog;
  final LeaderboardPictureCache? pictureCache;

  @override
  State<LeaderboardBadgeSculpture> createState() =>
      _LeaderboardBadgeSculptureState();
}

class _LeaderboardBadgeSculptureState extends State<LeaderboardBadgeSculpture> {
  LeaderboardBadgeCatalog? _catalog;
  LeaderboardPictureHandle? _handle;
  String? _loadedKey;
  int _resolveSeq = 0;

  LeaderboardPictureCache get _cache =>
      widget.pictureCache ?? defaultLeaderboardPictureCache;

  void _replaceHandle(LeaderboardPictureHandle? next, String? key) {
    final prev = _handle;
    _handle = next;
    _loadedKey = key;
    if (!identical(prev, next)) {
      prev?.release();
    }
  }

  @override
  void initState() {
    super.initState();
    _catalog = widget.catalog ?? LeaderboardBadgeCatalog.loaded;
    _resolvePicture();
  }

  @override
  void didUpdateWidget(covariant LeaderboardBadgeSculpture oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.catalog != oldWidget.catalog) {
      _catalog = widget.catalog ?? LeaderboardBadgeCatalog.loaded;
    }
    if (widget.id != oldWidget.id ||
        widget.stage != oldWidget.stage ||
        widget.warning != oldWidget.warning ||
        (widget.size <= 24) != (oldWidget.size <= 24) ||
        widget.catalog != oldWidget.catalog ||
        widget.pictureCache != oldWidget.pictureCache) {
      _resolvePicture();
    }
  }

  @override
  void dispose() {
    _resolveSeq += 1;
    _replaceHandle(null, null);
    super.dispose();
  }

  String? get _honorAsset => leaderboardHonorAsset(
    widget.id,
    widget.size,
    stage: widget.stage,
    warning: widget.warning,
  );

  void _resolvePicture() {
    final seq = ++_resolveSeq;
    if (_honorAsset != null) {
      _replaceHandle(null, null);
      return;
    }
    final catalog = _catalog;
    if (catalog == null) {
      LeaderboardBadgeCatalog.loadShared()
          .then((loaded) {
            if (!mounted || seq != _resolveSeq) return;
            setState(() => _catalog = loaded);
            _resolvePicture();
          })
          .catchError((_) {});
      return;
    }

    if (!catalog.shapes.containsKey(widget.id)) {
      if (_handle != null || _loadedKey != null) {
        setState(() => _replaceHandle(null, null));
      }
      return;
    }

    final frameIndex = catalog.resolveFrameIndex(
      id: widget.id,
      stage: widget.stage,
      warning: widget.warning,
    );
    final key = catalog.cacheKey(
      id: widget.id,
      frameIndex: frameIndex,
      smallMode: widget.size <= 24,
    );
    if (key == _loadedKey && _handle != null && !_handle!.isDisposed) return;

    final syncHit = _cache.acquireSync(key);
    if (syncHit != null) {
      setState(() => _replaceHandle(syncHit, key));
      return;
    }

    final svg = catalog.buildSvg(
      id: widget.id,
      stage: widget.stage,
      warning: widget.warning,
      size: widget.size,
    );
    if (svg == null) return;

    _cache
        .acquireOrLoad(key, svg)
        .then((handle) {
          if (!mounted || seq != _resolveSeq) {
            handle.release();
            return;
          }
          final currentCatalog = _catalog;
          if (currentCatalog == null) {
            handle.release();
            return;
          }
          final latestKey = currentCatalog.cacheKey(
            id: widget.id,
            frameIndex: currentCatalog.resolveFrameIndex(
              id: widget.id,
              stage: widget.stage,
              warning: widget.warning,
            ),
            smallMode: widget.size <= 24,
          );
          if (latestKey != key) {
            handle.release();
            return;
          }
          setState(() => _replaceHandle(handle, key));
        })
        .catchError((_) {});
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final label = widget.name?.trim().isNotEmpty == true
        ? widget.name!.trim()
        : (_catalog?.shapes[widget.id]?.name ?? widget.id);
    final isMuted = widget.locked || widget.stage == 0;

    Widget visual;
    final handle = _handle;
    final asset = _honorAsset;
    if (asset != null) {
      visual = SvgPicture.asset(
        asset,
        fit: BoxFit.contain,
        clipBehavior: Clip.none,
        excludeFromSemantics: true,
      );
    } else if (handle != null && !handle.isDisposed) {
      visual = CustomPaint(
        size: Size.square(widget.size),
        painter: _SvgPicturePainter(handle),
      );
    } else {
      visual = Container(
        width: widget.size,
        height: widget.size,
        decoration: BoxDecoration(
          color: tokens.surfaceSoft,
          shape: BoxShape.circle,
        ),
        alignment: Alignment.center,
        child: Icon(
          Icons.workspace_premium_rounded,
          size: (widget.size * 0.56).clamp(10, 32),
          color: tokens.textMuted,
        ),
      );
    }

    if (isMuted) {
      visual = Opacity(
        opacity: 0.34,
        child: ColorFiltered(
          colorFilter: const ColorFilter.matrix(_kLockedColorMatrix),
          child: visual,
        ),
      );
    } else {
      final size = widget.size;
      final blur = size <= 32
          ? 3.0
          : size <= 64
          ? 8.0
          : size <= 104
          ? 14.0
          : 20.0;
      visual = Stack(
        clipBehavior: Clip.none,
        fit: StackFit.expand,
        children: [
          Positioned(
            left: size * .19,
            right: size * .19,
            bottom: size * .07,
            height: size * .07,
            child: DecoratedBox(
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(size),
                color: tokens.textPrimary.withValues(alpha: isDark ? .06 : .04),
                boxShadow: [
                  BoxShadow(
                    color: tokens.shadow.withValues(alpha: isDark ? .55 : .22),
                    blurRadius: blur,
                    offset: Offset(0, blur * .24),
                  ),
                ],
              ),
            ),
          ),
          visual,
        ],
      );
    }
    return Semantics(
      label: label,
      image: true,
      child: RepaintBoundary(
        child: SizedBox.square(dimension: widget.size, child: visual),
      ),
    );
  }
}

class _SvgPicturePainter extends CustomPainter {
  const _SvgPicturePainter(this.handle);

  final LeaderboardPictureHandle handle;

  @override
  void paint(Canvas canvas, Size size) {
    if (handle.isDisposed) return;
    final src = handle.info.size;
    if (src.width <= 0 || src.height <= 0) return;
    canvas.save();
    canvas.scale(size.width / src.width, size.height / src.height);
    canvas.drawPicture(handle.info.picture);
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _SvgPicturePainter oldDelegate) =>
      !identical(oldDelegate.handle, handle);
}

String _escapeXmlAttr(String value) {
  return value
      .replaceAll('&', '&amp;')
      .replaceAll('"', '&quot;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
}
