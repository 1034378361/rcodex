/// 「待你拍板」交互卡片（BG-04：1 键拍板、原地编辑保护、自定义回复、已拍板归档高亮）。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_view_parts.dart' show desktopToast;
import 'botgroup_ask_user_parser.dart';

part 'botgroup_ask_option.dart';

final class BotGroupAskUserCard extends StatefulWidget {
  const BotGroupAskUserCard({
    super.key,
    required this.message,
    required this.archived,
    this.matchedReply,
    this.onDismiss,
    required this.onSendDecision,
    required this.onPrefillInput,
  });

  final BotGroupMessageModel message;
  final bool archived;
  final String? matchedReply;
  final Future<void> Function()? onDismiss;
  final Future<bool> Function(String text) onSendDecision;
  final ValueChanged<String> onPrefillInput;

  @override
  State<BotGroupAskUserCard> createState() => _BotGroupAskUserCardState();
}

class _BotGroupAskUserCardState extends State<BotGroupAskUserCard> {
  final _editorController = TextEditingController();
  final _editorFocus = FocusNode();
  bool _editing = false;
  bool _sending = false;
  String? _sendingKey;
  String _baseTemplate = '';
  bool _escArmed = false;
  String? _pendingSwitchBase;
  ParsedAskUserOption? _pendingSwitchOption;

  @override
  void dispose() {
    _editorController.dispose();
    _editorFocus.dispose();
    super.dispose();
  }

  Future<void> _submitText(String text, {String? key}) async {
    final trimmed = text.trim();
    if (trimmed.isEmpty || _sending) return;
    setState(() {
      _sending = true;
      _sendingKey = key;
    });
    var ok = false;
    try {
      ok = await widget.onSendDecision(trimmed);
    } catch (_) {
      if (mounted) {
        desktopToast(
          context,
          '拍板回复发送失败，请重试',
          tone: DesktopTone.danger,
          atTop: true,
        );
      }
    }
    if (!mounted) return;
    setState(() {
      _sending = false;
      _sendingKey = null;
      if (ok) {
        _editing = false;
        _escArmed = false;
        _pendingSwitchBase = null;
        _pendingSwitchOption = null;
        _editorController.clear();
      }
    });
  }

  void _openEditorForOption(ParsedAskUserOption option) {
    final nextTemplate = buildAskOptionReplyText(option);
    if (!_editing) {
      setState(() {
        _editing = true;
        _baseTemplate = nextTemplate;
        _editorController.text = nextTemplate;
        _escArmed = false;
        _pendingSwitchBase = null;
        _pendingSwitchOption = null;
      });
      _editorFocus.requestFocus();
      return;
    }

    final result = switchAskOptionDraft(
      currentDraft: _editorController.text,
      currentBaseTemplate: _baseTemplate,
      nextOption: option,
    );
    if (result.status == SwitchAskOptionDraftStatus.switched &&
        result.nextDraft != null) {
      setState(() {
        _baseTemplate = result.nextBaseTemplate;
        _editorController.text = result.nextDraft!;
        _escArmed = false;
        _pendingSwitchBase = null;
        _pendingSwitchOption = null;
      });
      _editorFocus.requestFocus();
    } else {
      setState(() {
        _pendingSwitchBase = result.nextBaseTemplate;
        _pendingSwitchOption = option;
      });
    }
  }

  void _openCustomEditor() {
    setState(() {
      _editing = true;
      _baseTemplate = '';
      _escArmed = false;
      _pendingSwitchBase = null;
      _pendingSwitchOption = null;
    });
    _editorFocus.requestFocus();
  }

  void _handleEscape() {
    final dirty = isAskOptionDraftDirty(_editorController.text, _baseTemplate);
    if (!dirty || _escArmed) {
      setState(() {
        _editing = false;
        _escArmed = false;
        _pendingSwitchBase = null;
        _pendingSwitchOption = null;
        _editorController.clear();
      });
    } else {
      setState(() => _escArmed = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final parsed = parseAskUserDecision(
      widget.message.askUserQuestion ?? widget.message.content,
      widget.message.askUserOptions.isNotEmpty
          ? widget.message.askUserOptions
          : null,
    );
    final dismissed =
        widget.message.askUserStatus == BotGroupAskUserStatus.dismissed;
    final archivedSummary = widget.archived && !dismissed
        ? resolveAskMatchedDecisionSummary(
            options: parsed.options,
            matchedReply: widget.matchedReply,
          )
        : null;

    final cardInner = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        _buildHeader(context, tokens, parsed, archivedSummary),
        Padding(
          padding: const EdgeInsets.fromLTRB(10, 4, 10, 10),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              if (parsed.prompt.isNotEmpty) ...[
                Text(
                  parsed.prompt,
                  style: DesktopType.body.copyWith(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w600,
                    color: tokens.textPrimary,
                    height: 1.5,
                  ),
                ),
                const SizedBox(height: 12),
              ],
              if (parsed.options.isNotEmpty)
                for (var i = 0; i < parsed.options.length; i++) ...[
                  _buildOptionRow(
                    context,
                    tokens,
                    parsed.options[i],
                    interactive: !widget.archived && parsed.interactiveChoices,
                    archivedSummary: archivedSummary,
                  ),
                  if (i + 1 < parsed.options.length) const SizedBox(height: 6),
                ],
              if (!widget.archived && _editing) ...[
                const SizedBox(height: 10),
                _buildInlineEditor(tokens),
              ],
              if (!widget.archived && !_editing) ...[
                const SizedBox(height: 10),
                _buildCustomButton(tokens),
              ],
              if (widget.archived &&
                  archivedSummary != null &&
                  archivedSummary.summaryText.isNotEmpty &&
                  (archivedSummary.kind ==
                          AskMatchedDecisionKind.supplemented ||
                      archivedSummary.kind ==
                          AskMatchedDecisionKind.custom)) ...[
                const SizedBox(height: 8),
                Tooltip(
                  message: widget.matchedReply ?? archivedSummary.summaryText,
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 6,
                    ),
                    decoration: BoxDecoration(
                      color: tokens.surfaceL2,
                      borderRadius: BorderRadius.circular(DesktopRadius.md),
                    ),
                    child: Text(
                      archivedSummary.kind ==
                              AskMatchedDecisionKind.supplemented
                          ? '补充内容：${archivedSummary.summaryText}'
                          : '回复内容：${archivedSummary.summaryText}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: DesktopType.caption.copyWith(
                        color: tokens.textSecondary,
                      ),
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      ],
    );

    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 720),
      child: Padding(
        padding: const EdgeInsets.only(top: 10),
        child: widget.archived
            ? DesktopSurface(
                elevation: DesktopElevation.well,
                radius: DesktopRadius.xl,
                child: cardInner,
              )
            : DesktopSurface(
                elevation: DesktopElevation.l3,
                radius: DesktopRadius.xxl,
                clipBehavior: Clip.antiAlias,
                child: Focus(
                  onKeyEvent: (_, event) {
                    final keys = HardwareKeyboard.instance;
                    if (event is! KeyDownEvent ||
                        _sending ||
                        _editing ||
                        !parsed.interactiveChoices ||
                        keys.isControlPressed ||
                        keys.isAltPressed ||
                        keys.isMetaPressed ||
                        keys.isShiftPressed) {
                      return KeyEventResult.ignored;
                    }
                    final digit =
                        event.logicalKey.keyId -
                        LogicalKeyboardKey.numpad1.keyId +
                        1;
                    final key = digit >= 1 && digit <= 9
                        ? '$digit'
                        : event.logicalKey.keyLabel;
                    if (!RegExp(r'^[1-9]$').hasMatch(key)) {
                      return KeyEventResult.ignored;
                    }
                    final option = parsed.options
                        .where((o) => o.key == key)
                        .firstOrNull;
                    if (option == null) return KeyEventResult.ignored;
                    _choose(option);
                    return KeyEventResult.handled;
                  },
                  child: Stack(
                    children: [
                      Positioned.fill(
                        child: IgnorePointer(
                          child: DecoratedBox(
                            decoration: BoxDecoration(
                              gradient: RadialGradient(
                                center: Alignment.topLeft,
                                radius: 1.4,
                                colors: [
                                  tokens.brandDot.withValues(
                                    alpha: tokens.dark ? .10 : .05,
                                  ),
                                  tokens.brandDot.withValues(alpha: 0),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                      Positioned(
                        top: 0,
                        right: 0,
                        width: 200,
                        height: 74,
                        child: IgnorePointer(
                          child: CustomPaint(
                            painter: _AskDots(tokens.warmNotice),
                          ),
                        ),
                      ),
                      cardInner,
                    ],
                  ),
                ),
              ),
      ),
    );
  }

  void _choose(ParsedAskUserOption option) {
    if (_editing &&
        isAskOptionDraftDirty(_editorController.text, _baseTemplate)) {
      _openEditorForOption(option);
      return;
    }
    unawaited(_submitText(buildAskOptionReplyText(option), key: option.key));
  }

  Future<void> _dismiss() async {
    if (_sending || _editing) return;
    setState(() => _sending = true);
    try {
      await widget.onDismiss!();
    } catch (_) {
      if (mounted) {
        desktopToast(
          context,
          '忽略拍板失败，请重试',
          tone: DesktopTone.danger,
          atTop: true,
        );
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Widget _buildHeader(
    BuildContext context,
    RcodexDesktopTokens tokens,
    ParsedAskUserDecision parsed,
    AskMatchedDecisionSummary? archivedSummary,
  ) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 6, 8, 4),
      child: Row(
        children: [
          if (widget.archived) ...[
            DesktopStatusDot(
              widget.message.askUserStatus == BotGroupAskUserStatus.dismissed
                  ? '已忽略'
                  : '已拍板回复',
              tone: DesktopTone.neutral,
            ),
            if (archivedSummary?.kind == AskMatchedDecisionKind.custom) ...[
              const SizedBox(width: 8),
              const DesktopBadge('自定义回复'),
            ],
          ] else ...[
            Expanded(
              child: Align(
                alignment: Alignment.centerLeft,
                child: DesktopStatusDot(
                  '待你拍板 · ${widget.message.senderName}',
                  tone: DesktopTone.warning,
                  pulse: true,
                ),
              ),
            ),
          ],
          if (!widget.archived && widget.onDismiss != null)
            TextButton(
              style: TextButton.styleFrom(
                minimumSize: const Size(40, 28),
                padding: EdgeInsets.zero,
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              ),
              onPressed: _sending || _editing ? null : _dismiss,
              child: const Text('忽略'),
            ),
          if (!widget.archived &&
              !parsed.interactiveChoices &&
              parsed.options.isNotEmpty)
            DesktopButton(
              kind: DesktopButtonKind.ghost,
              onPressed: () {
                final template = [
                  for (var i = 0; i < parsed.options.length; i++) '${i + 1}. ',
                ].join('\n');
                widget.onPrefillInput(template);
              },
              child: const Text('去输入框回复'),
            ),
        ],
      ),
    );
  }

  Widget _buildOptionRow(
    BuildContext context,
    RcodexDesktopTokens tokens,
    ParsedAskUserOption option, {
    required bool interactive,
    AskMatchedDecisionSummary? archivedSummary,
  }) {
    final isSelected =
        widget.archived && archivedSummary?.selectedKey == option.key;
    final recommended =
        option.label.contains('推荐') ||
        option.label.toLowerCase().contains('recommended');
    final displayLabel = option.label
        .replaceAll(
          RegExp(
            r'^[\[【(（]?\s*(推荐方案|推荐|Recommended)\s*[\]】)）:：\-]*',
            caseSensitive: false,
          ),
          '',
        )
        .replaceAll(
          RegExp(
            r'[\[【(（]\s*(推荐方案|推荐|Recommended)\s*[\]】)）]$',
            caseSensitive: false,
          ),
          '',
        )
        .trim();

    return _AskOptionRow(
      option: option,
      label: displayLabel.isNotEmpty ? displayLabel : option.label,
      interactive: interactive,
      archived: widget.archived,
      isSelected: isSelected,
      recommended: recommended,
      sending: _sending,
      sendingThis: _sendingKey == option.key,
      supplemented:
          archivedSummary?.kind == AskMatchedDecisionKind.supplemented,
      onTap: !interactive || _sending ? null : () => _choose(option),
      onEdit: _sending ? null : () => _openEditorForOption(option),
    );
  }

  Widget _buildCustomButton(RcodexDesktopTokens tokens) {
    return InkWell(
      onTap: _sending ? null : _openCustomEditor,
      borderRadius: BorderRadius.circular(DesktopRadius.lg),
      hoverColor: tokens.hover,
      child: Container(
        height: 36,
        decoration: BoxDecoration(
          color: tokens.surfaceWell,
          borderRadius: BorderRadius.circular(DesktopRadius.lg),
        ),
        alignment: Alignment.center,
        child: Row(
          children: [
            const SizedBox(width: 12),
            const DesktopIcon(DesktopGlyph.pencil, size: 14),
            const SizedBox(width: 8),
            Text(
              '自定义输入',
              style: DesktopType.caption.copyWith(
                color: tokens.textSecondary,
                fontWeight: FontWeight.w500,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildInlineEditor(RcodexDesktopTokens tokens) {
    return Focus(
      onKeyEvent: (_, event) {
        if (event is! KeyDownEvent) return KeyEventResult.ignored;
        if (event.logicalKey == LogicalKeyboardKey.escape) {
          _handleEscape();
          return KeyEventResult.handled;
        }
        final isMetaOrCtrl =
            HardwareKeyboard.instance.isMetaPressed ||
            HardwareKeyboard.instance.isControlPressed;
        if (isMetaOrCtrl && event.logicalKey == LogicalKeyboardKey.enter) {
          unawaited(_submitText(_editorController.text));
          return KeyEventResult.handled;
        }
        return KeyEventResult.ignored;
      },
      child: Container(
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: tokens.surfaceWell,
          borderRadius: BorderRadius.circular(DesktopRadius.lg),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (_pendingSwitchOption != null && _pendingSwitchBase != null)
              Container(
                margin: const EdgeInsets.only(bottom: 8),
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                decoration: BoxDecoration(
                  color: tokens.semantic(DesktopTone.warning).soft,
                  borderRadius: BorderRadius.circular(6),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        '当前草稿已有自定义修改，是否替换为新方案？',
                        style: DesktopType.caption.copyWith(
                          color: tokens
                              .semantic(DesktopTone.warning)
                              .foreground,
                        ),
                      ),
                    ),
                    TextButton(
                      onPressed: () => setState(() {
                        _pendingSwitchBase = null;
                        _pendingSwitchOption = null;
                      }),
                      child: const Text('保留草稿'),
                    ),
                    TextButton(
                      onPressed: () => setState(() {
                        _baseTemplate = _pendingSwitchBase!;
                        _editorController.text = _pendingSwitchBase!;
                        _pendingSwitchBase = null;
                        _pendingSwitchOption = null;
                      }),
                      child: const Text('替换'),
                    ),
                  ],
                ),
              ),
            TextField(
              controller: _editorController,
              focusNode: _editorFocus,
              minLines: 2,
              maxLines: 5,
              onChanged: (_) {
                if (_escArmed) setState(() => _escArmed = false);
              },
              style: DesktopType.body.copyWith(fontSize: 13),
              decoration: const InputDecoration(
                isDense: true,
                border: InputBorder.none,
                hintText: '输入你的拍板决定或补充要求…',
              ),
            ),
            if (_escArmed)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(
                  '草稿有未发送修改，再按一次 Esc 将放弃编辑',
                  style: DesktopType.caption.copyWith(
                    color: tokens.semantic(DesktopTone.warning).foreground,
                  ),
                ),
              ),
            const SizedBox(height: 8),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                Text(
                  'Cmd/Ctrl+Enter 发送',
                  style: DesktopType.caption.copyWith(color: tokens.textMuted),
                ),
                const SizedBox(width: 4),
                DesktopButton(
                  kind: DesktopButtonKind.ghost,
                  onPressed: _sending
                      ? null
                      : () => setState(() {
                          _editing = false;
                          _escArmed = false;
                          _editorController.clear();
                        }),
                  child: const Text('取消'),
                ),
                const SizedBox(width: 6),
                DesktopButton(
                  onPressed: _sending
                      ? null
                      : () => _submitText(_editorController.text),
                  child: Text(_sending ? '发送中…' : '发送拍板'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
