import 'dart:io';
import 'package:flutter/material.dart';
import '../di/app_scope.dart';
import '../services/chat_background_settings_service.dart';
import '../theme/app_theme_tokens.dart';

class DrawerCanvas extends StatelessWidget {
  const DrawerCanvas({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) {
    final settings = AppScope.of(context).chatBackgroundSettings;
    return ListenableBuilder(
      listenable: settings,
      child: Material(type: MaterialType.transparency, child: child),
      builder: (context, content) {
        final tokens = context.appThemeTokens;
        final config = settings.configFor(Theme.of(context).brightness);
        final asset = config.resolveBuiltinWallpaper()?.assetPath;
        final photo = config.kind == ChatBackgroundKind.customPhoto
            ? config.customPhotoPath
            : null;
        final glow = config
            .resolveDynamicGlowPreset()
            ?.paletteFor(isDark: tokens.night)
            .topAccent
            .color;
        // 只取一像素色调，不绘制照片细节或执行实时模糊。
        final ImageProvider? image = asset != null
            ? AssetImage(asset)
            : photo != null && photo.isNotEmpty
            ? FileImage(File(photo))
            : null;
        return tokens.drawerCanvas(
          Stack(
            fit: StackFit.expand,
            children: [
              if (image != null)
                IgnorePointer(
                  child: Image(
                    image: ResizeImage(image, width: 1, height: 1),
                    fit: BoxFit.fill,
                    opacity: const AlwaysStoppedAnimation(.09),
                    errorBuilder: (_, _, _) => const SizedBox.shrink(),
                  ),
                )
              else if (glow != null)
                IgnorePointer(
                  child: ColoredBox(color: glow.withValues(alpha: .09)),
                ),
              content!,
            ],
          ),
        );
      },
    );
  }
}
