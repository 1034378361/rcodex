import '../theme/app_floating_style.dart';
import 'app_floating_surface.dart';
import 'session_window_shell.dart';
import '../theme/app_layout_tokens.dart';
import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import 'app_ambient_background.dart';

/// 发送前的本地会话页，沿用流水页的导航与输入位置，不持有远端会话身份。
class SessionCreationPane extends StatelessWidget {
  const SessionCreationPane({
    super.key,
    required this.revision,
    required this.builder,
    required this.onOpenSessionList,
  });

  final Listenable revision;
  final WidgetBuilder builder;
  final VoidCallback onOpenSessionList;

  @override
  Widget build(BuildContext context) {
    final top =
        MediaQuery.paddingOf(context).top + AppFloatingStyle.toolbarHeight + 8;
    return Stack(
      fit: StackFit.expand,
      children: [
        // 氛围背景独立铺满全屏，键盘弹出时背景尺寸不变、零重绘。
        const AppAmbientBackground(),
        Scaffold(
          key: const ValueKey('session-creation-pane'),
          backgroundColor: Colors.transparent,
          extendBodyBehindAppBar: true,
          appBar: AppBar(
            toolbarHeight: AppFloatingStyle.toolbarHeight,
            backgroundColor: Colors.transparent,
            surfaceTintColor: Colors.transparent,
            elevation: 0,
            scrolledUnderElevation: 0,
            flexibleSpace: const AppFloatingEdgeFade(),
            leadingWidth: 72,
            leading: Center(
              child: AppFloatingSurface(
                circular: true,
                child: IconButton(
                  tooltip: sessionMenuLabel(context),
                  onPressed: onOpenSessionList,
                  icon: const SessionMenuIcon(),
                ),
              ),
            ),
            titleSpacing: 0,
            centerTitle: true,
            title: AppFloatingSurface(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                child: Center(
                  widthFactor: 1,
                  child: Text(
                    context.tr('新建会话'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 14.5,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ),
            ),
          ),
          body: SafeArea(
            top: false,
            child: LayoutBuilder(
              builder: (context, constraints) => SingleChildScrollView(
                key: const ValueKey('session-creation-pane-scroll'),
                padding: EdgeInsets.only(top: top),
                keyboardDismissBehavior:
                    ScrollViewKeyboardDismissBehavior.onDrag,
                child: ConstrainedBox(
                  constraints: BoxConstraints(
                    minHeight: (constraints.maxHeight - top).clamp(
                      0.0,
                      double.infinity,
                    ),
                  ),
                  child: Align(
                    alignment: Alignment.bottomCenter,
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(
                        maxWidth: AppLayoutTokens.conversationMaxWidth,
                      ),
                      child: ListenableBuilder(
                        listenable: revision,
                        builder: (context, _) => builder(context),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}
