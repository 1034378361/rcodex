import 'package:flutter/material.dart';
import '../theme/app_theme_tokens.dart';
import 'mobile_sheet_controls.dart';

class MessageActionSheet extends StatelessWidget {
  const MessageActionSheet({
    super.key,
    this.metadata,
    this.excerpt,
    required this.actions,
  });
  final String? metadata, excerpt;
  final List<Widget> actions;
  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final text = excerpt;
    final meta = metadata;
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (text != null || meta != null && meta.isNotEmpty) ...[
            softBox(
              t.surfaceWell,
              text != null
                  ? ConstrainedBox(
                      constraints: BoxConstraints(
                        maxHeight: MediaQuery.sizeOf(context).height * .18,
                      ),
                      child: SingleChildScrollView(
                        primary: false,
                        child: SelectableText(
                          text,
                          style: TextStyle(
                            fontSize: 13.5,
                            height: 1.45,
                            color: t.textPrimary,
                          ),
                        ),
                      ),
                    )
                  : Text(
                      meta!,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 12,
                        color: t.textMuted,
                        fontFeatures: figures,
                      ),
                    ),
              radius: 14,
              padding: const EdgeInsets.all(12),
            ),
            if (actions.isNotEmpty) const SizedBox(height: 10),
          ],
          if (actions.isNotEmpty)
            softBox(
              t.surfaceWell,
              Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  for (final (i, row) in actions.indexed) ...[
                    if (i > 0) divided(context, indent: 46),
                    row,
                  ],
                ],
              ),
            ),
        ],
      ),
    );
  }
}

Widget messageAction({
  required Widget leading,
  required Widget title,
  required VoidCallback onTap,
}) => SheetRow(
  height: 50,
  title: title,
  onTap: onTap,
  leading: Padding(
    padding: const EdgeInsets.only(right: 2),
    child: SizedBox.square(
      dimension: 20,
      child: Center(
        child: IconTheme.merge(
          data: const IconThemeData(size: 20),
          child: leading,
        ),
      ),
    ),
  ),
);
