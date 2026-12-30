import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/usage/leaderboard/ui/badge_sculpture.dart';
import 'package:remote_vibecoding_mobile/theme/warm_charcoal_theme.dart';
import 'package:remote_vibecoding_mobile/theme/warm_paper_theme.dart';

void main() {
  late LeaderboardBadgeCatalog catalog;
  late File assetFile;

  setUpAll(() {
    assetFile = File('assets/leaderboard/catalog.json');
    expect(assetFile.existsSync(), isTrue, reason: '离线徽章资产文件必须存在');
    catalog = LeaderboardBadgeCatalog.fromJsonString(
      assetFile.readAsStringSync(),
    );
  });

  test('catalog.json 同源校验：567 节点、21 套 47 帧、<= 64 KiB、双尺寸零悬空渐变', () async {
    final bytes = assetFile.lengthSync();
    expect(bytes, lessThanOrEqualTo(64 * 1024));
    expect(catalog.nodes.length, 567);
    expect(catalog.shapes.length, 21);
    expect(catalog.totalFrameCount, 47);

    final urlRefRe = RegExp(r'url\(#([^)]+)\)');
    final idDefRe = RegExp(r'id="([^"]+)"');
    final cache = LeaderboardPictureCache(maxEntries: 48);
    addTearDown(cache.clear);

    var renderedCount = 0;
    for (final shape in catalog.shapes.values) {
      for (var f = 0; f < shape.frames.length; f += 1) {
        final isDualFrame = shape.frames.length == 2;
        final stage = isDualFrame ? 1 : f + 1;
        final warning = isDualFrame && f == 1;

        for (final size in <double>[24, 25, 64]) {
          final svg = catalog.buildSvg(
            id: shape.id,
            stage: stage,
            warning: warning,
            size: size,
          );
          expect(svg, isNotNull);
          expect(svg, contains('viewBox="0 0 120 120"'));
          expect(svg, isNot(contains('@')));

          // 校验每个 url(#...) 都在同幅 SVG 中存在对应 id 定义
          final definedIds = idDefRe
              .allMatches(svg!)
              .map((m) => m.group(1)!)
              .toSet();
          for (final match in urlRefRe.allMatches(svg)) {
            expect(
              definedIds.contains(match.group(1)),
              isTrue,
              reason:
                  '${shape.id} frame $f size $size 存在悬空渐变引用 ${match.group(1)}',
            );
          }

          if (size == 24 || size == 64) {
            final key = catalog.cacheKey(
              id: shape.id,
              frameIndex: f,
              smallMode: size <= 24,
            );
            final info = await cache.getOrLoad(key, svg);
            expect(info.size.width, greaterThan(0));
            renderedCount += 1;
          }
        }
      }
    }

    expect(renderedCount, 94);
    // 验证 48 项有界 LRU 淘汰生效
    expect(cache.length, lessThanOrEqualTo(48));

    // 24dp 与 25dp 边界：24dp 递归跳过 rcb-detail-lg，25dp 保留
    final svg24 = catalog.buildSvg(id: 'tier_origin', size: 24)!;
    final svg25 = catalog.buildSvg(id: 'tier_origin', size: 25)!;
    expect(svg24.length, lessThan(svg25.length));

    // 未知 id 返回 null
    expect(catalog.buildSvg(id: 'unknown_badge_id', size: 32), isNull);
  });

  testWidgets('多尺寸（18/24/25/36/64dp）、锁定/警告、非法 id 与亮暗双主题渲染正常', (tester) async {
    final cache = LeaderboardPictureCache(maxEntries: 16);
    addTearDown(cache.clear);

    for (final brightness in <Brightness>[Brightness.light, Brightness.dark]) {
      final theme = brightness == Brightness.light
          ? WarmPaperTheme.apply(ThemeData.light())
          : WarmCharcoalTheme.apply(ThemeData.dark());
      await tester.pumpWidget(
        MaterialApp(
          theme: theme,
          home: Scaffold(
            body: Wrap(
              spacing: 8,
              runSpacing: 8,
              children: <Widget>[
                LeaderboardBadgeSculpture(
                  id: 'tier_singularity_gold',
                  size: 18,
                  catalog: catalog,
                  pictureCache: cache,
                ),
                LeaderboardBadgeSculpture(
                  id: 'tier_origin',
                  size: 24,
                  warning: true,
                  catalog: catalog,
                  pictureCache: cache,
                ),
                LeaderboardBadgeSculpture(
                  id: 'tier_origin',
                  size: 25,
                  catalog: catalog,
                  pictureCache: cache,
                ),
                LeaderboardBadgeSculpture(
                  id: 'crown_daily_sovereign',
                  size: 36,
                  catalog: catalog,
                  pictureCache: cache,
                ),
                LeaderboardBadgeSculpture(
                  id: 'mastery_forge',
                  size: 64,
                  stage: 5,
                  catalog: catalog,
                  pictureCache: cache,
                ),
                LeaderboardBadgeSculpture(
                  id: 'challenge_high_steady',
                  size: 64,
                  stage: 0,
                  locked: true,
                  catalog: catalog,
                  pictureCache: cache,
                ),
                LeaderboardBadgeSculpture(
                  id: 'unknown_future_badge',
                  name: '神秘勋章',
                  size: 36,
                  catalog: catalog,
                  pictureCache: cache,
                ),
              ],
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.bySemanticsLabel('神秘勋章'), findsOneWidget);
      expect(find.bySemanticsLabel('算力熔炉'), findsOneWidget);
      expect(tester.takeException(), isNull);
    }
  });

  test('品牌资源按尺寸与保级状态路由', () {
    expect(
      leaderboardHonorAsset('tier_origin', 32, warning: true),
      endsWith('tier_origin-warning-sm.svg'),
    );
    expect(
      leaderboardHonorAsset('tier_origin', 33, warning: true),
      endsWith('tier_origin-warning.svg'),
    );
    expect(
      leaderboardHonorAsset('crown_daily_sovereign', 26),
      endsWith('sovereign-sm.svg'),
    );
    for (final stage in [-1, 0, 1, 6]) {
      expect(
        leaderboardHonorAsset('mastery_forge', 84, stage: stage),
        endsWith('mastery_forge-1.svg'),
      );
    }
    expect(leaderboardHonorAsset('mastery_future', 26), isNull);
    expect(leaderboardHonorAsset('challenge_../forge', 84), isNull);
  });

  testWidgets('精通与挑战 62 份素材在亮暗主题均可加载，32dp 显式切换小图', (tester) async {
    final images = <LeaderboardBadgeSculpture>[];
    final paths = <String>[];
    for (final shape in catalog.shapes.values) {
      final mastery = shape.id.startsWith('mastery_');
      if (!mastery && !shape.id.startsWith('challenge_')) continue;
      for (var stage = 1; stage <= shape.frames.length; stage++) {
        final frame = mastery ? '-$stage' : '';
        for (final size in [32.0, 33.0]) {
          final suffix = size <= 32 ? '-sm' : '';
          paths.add('assets/leaderboard/honors/${shape.id}$frame$suffix.svg');
          images.add(
            LeaderboardBadgeSculpture(
              id: shape.id,
              size: size,
              stage: stage,
              catalog: catalog,
            ),
          );
        }
      }
    }
    expect(paths.toSet(), hasLength(62));
    for (final theme in [
      WarmPaperTheme.apply(ThemeData.light()),
      WarmCharcoalTheme.apply(ThemeData.dark()),
    ]) {
      await tester.pumpWidget(
        MaterialApp(
          theme: theme,
          home: Scaffold(body: Wrap(children: images)),
        ),
      );
      await tester.pumpAndSettle();
      final assets = tester
          .widgetList<SvgPicture>(find.byType(SvgPicture))
          .map((w) => (w.bytesLoader as SvgAssetLoader).assetName);
      expect(assets, orderedEquals(paths));
      expect(tester.takeException(), isNull);
    }
  });

  testWidgets('零阶精通使用首帧灰态，解锁后同一组件切换五阶原色', (tester) async {
    for (var stage = 0; stage <= 5; stage++) {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: LeaderboardBadgeSculpture(
              id: 'mastery_forge',
              size: 120,
              stage: stage,
              catalog: catalog,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final svg = find.byType(SvgPicture);
      final loader =
          tester.widget<SvgPicture>(svg).bytesLoader as SvgAssetLoader;
      expect(
        loader.assetName,
        endsWith('mastery_forge-${stage == 0 ? 1 : stage}.svg'),
      );
      expect(
        find.ancestor(of: svg, matching: find.byType(ColorFiltered)),
        stage == 0 ? findsOneWidget : findsNothing,
      );
    }
  });

  testWidgets('P0-1 引用计数 LRU 淘汰：在屏组件安全重绘不 UAF，卸载归零后立即释放', (tester) async {
    // 用仅存在于旧目录的 ID 保留挂载、淘汰和释放路径。
    final legacy = LeaderboardBadgeCatalog.fromJsonString(
      assetFile.readAsStringSync().replaceAll('mastery_forge', 'legacy_forge'),
    );
    final cache = LeaderboardPictureCache(maxEntries: 2);
    final keyA = legacy.cacheKey(
      id: 'legacy_forge',
      frameIndex: 0,
      smallMode: false,
    );
    final svgA = legacy.buildSvg(id: 'legacy_forge', size: 36)!;
    final keyB = legacy.cacheKey(
      id: 'crown_daily_sovereign',
      frameIndex: 0,
      smallMode: false,
    );
    final svgB = legacy.buildSvg(id: 'crown_daily_sovereign', size: 36)!;
    final keyC = legacy.cacheKey(
      id: 'legacy_forge',
      frameIndex: 4,
      smallMode: false,
    );
    final svgC = legacy.buildSvg(id: 'legacy_forge', stage: 5, size: 36)!;

    // 预加载并持有 1 份测试句柄以观察 keyA 生命周期
    final observerA = await cache.acquireOrLoad(keyA, svgA);
    expect(observerA.refCount, 1);

    await tester.pumpWidget(
      MaterialApp(
        theme: WarmPaperTheme.apply(ThemeData.light()),
        home: Scaffold(
          body: LeaderboardBadgeSculpture(
            id: 'legacy_forge',
            size: 36,
            catalog: legacy,
            pictureCache: cache,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    // 此时 observerA + 挂载组件共持有 2 份引用
    expect(observerA.refCount, 2);

    // 加载 B 与 C 触发 LRU 淘汰 A（maxEntries == 2）
    final hB = await cache.acquireOrLoad(keyB, svgB);
    final hC = await cache.acquireOrLoad(keyC, svgC);
    hB.release();
    hC.release();
    expect(cache.length, 2);
    expect(observerA.isEvicted, isTrue);
    expect(observerA.isDisposed, isFalse);

    // 释放观察者句柄，仅剩在屏组件持有 1 份引用，强制重绘绝不抛 Picture disposed 崩溃
    observerA.release();
    expect(observerA.refCount, 1);
    expect(observerA.isDisposed, isFalse);

    await tester.pumpWidget(
      MaterialApp(
        theme: WarmCharcoalTheme.apply(ThemeData.dark()),
        home: Scaffold(
          body: LeaderboardBadgeSculpture(
            id: 'legacy_forge',
            size: 36,
            catalog: legacy,
            pictureCache: cache,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(observerA.isDisposed, isFalse);

    // 卸载在屏组件 -> 引用归零 -> 已淘汰 Picture 立即 dispose
    await tester.pumpWidget(const MaterialApp(home: SizedBox.shrink()));
    await tester.pumpAndSettle();
    expect(observerA.refCount, 0);
    expect(observerA.isDisposed, isTrue);
  });
}
