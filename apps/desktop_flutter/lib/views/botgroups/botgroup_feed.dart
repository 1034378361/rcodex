/// 协作群消息流渲染（BG-03：四类消息分型、MessageHeader、内联 @ 胶囊、投递微胶囊、乐观发送行与 1.5s 聚光灯定位）。
library;

import 'dart:async';

import 'package:flutter/foundation.dart' show precisionErrorTolerance;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/models/group_generated_image.dart';
import 'package:rcodex_protocol/models/session_attachment.dart';
import 'package:rcodex_protocol/services/gateway_endpoint.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'package:url_launcher/url_launcher.dart';

import '../desktop_file_preview.dart';
import '../desktop_media_preview.dart';
import '../desktop_view_parts.dart' show desktopToast;
import '../shared/message_quote_widgets.dart';
import 'botgroup_ask_user_card.dart';
import 'botgroup_delegation_cards.dart';
import 'botgroup_git_changes_capsule.dart';
import 'botgroup_plan.dart';
import 'botgroup_ui_helpers.dart';

import 'botgroup_stream_text.dart';
part 'botgroup_message_row.dart';
part 'botgroup_message_artifacts.dart';
part 'botgroup_streaming_row.dart';

final class BotGroupPendingUserMessage {
  const BotGroupPendingUserMessage({
    required this.id,
    required this.content,
    required this.createdAt,
    this.attachments = const [],
    this.uploading = false,
    this.errorMessage,
  });

  final String id;
  final String content;
  final DateTime createdAt;
  final List<PendingSessionAttachmentModel> attachments;
  final bool uploading;
  final String? errorMessage;
}

final class DesktopBotGroupFeed extends StatelessWidget {
  const DesktopBotGroupFeed({
    super.key,
    required this.scrollController,
    required this.group,
    required this.messages,
    required this.pendingMessages,
    required this.liveActivities,
    required this.endpoint,
    required this.processExpanded,
    required this.hasMoreOlder,
    required this.loadingOlder,
    required this.showJumpToLatest,
    required this.spotlightSeq,
    required this.seqKeys,
    this.gitCapsule,
    this.streams = const [],
    required this.onLoadOlder,
    required this.onJumpToLatest,
    required this.onJumpToSeq,
    required this.onOpenSessionsForBot,
    required this.onSendDecision,
    this.onDecision,
    this.onDismissAsk,
    this.onMention,
    required this.onPrefillInput,
    required this.onRetryPending,
    required this.onEditPending,
    required this.onRemovePending,
    required this.onRememberMessage,
    required this.onOpenFileLink,
    required this.onOpenHtmlPreview,
    this.onOpenHtmlAttachment,
    this.onDownloadAttachment,
    this.onOpenLiveBot,
    this.onQuoteMessage,
    this.onReeditMessage,
    this.onTransferMessage,
    this.onViewGitDiff,
    this.onOpenGitFile,
  });

  final List<GroupStreamText> streams;
  final ScrollController scrollController;
  final BotGroupModel group;
  final List<BotGroupMessageModel> messages;
  final List<BotGroupPendingUserMessage> pendingMessages;
  final List<BotGroupLiveActivityModel> liveActivities;
  final AuthConfig endpoint;
  final bool processExpanded;
  final bool hasMoreOlder;
  final bool loadingOlder;
  final bool showJumpToLatest;
  final int? spotlightSeq;
  final Map<int, GlobalKey> seqKeys;
  final Widget? Function(int seq)? gitCapsule;
  final VoidCallback onLoadOlder;
  final VoidCallback onJumpToLatest;
  final ValueChanged<int> onJumpToSeq;
  final ValueChanged<String?> onOpenSessionsForBot;
  final Future<bool> Function(String text) onSendDecision;
  final Future<bool> Function(BotGroupMessageModel, String)? onDecision;
  final Future<void> Function(BotGroupMessageModel)? onDismissAsk;
  final ValueChanged<BotGroupMemberModel>? onMention;
  final ValueChanged<String> onPrefillInput;
  final ValueChanged<BotGroupPendingUserMessage> onRetryPending;
  final ValueChanged<BotGroupPendingUserMessage> onEditPending;
  final ValueChanged<String> onRemovePending;
  final ValueChanged<BotGroupMessageModel> onRememberMessage;
  final void Function(String href, String label) onOpenFileLink;
  final void Function(String url, String title) onOpenHtmlPreview;
  final ValueChanged<SessionAttachmentModel>? onOpenHtmlAttachment;
  final Future<void> Function(SessionAttachmentModel attachment)?
  onDownloadAttachment;
  final ValueChanged<String>? onOpenLiveBot;
  final ValueChanged<BotGroupMessageModel>? onQuoteMessage;
  final ValueChanged<BotGroupMessageModel>? onReeditMessage;
  final ValueChanged<BotGroupMessageModel>? onTransferMessage;
  final VoidCallback? onViewGitDiff;
  final ValueChanged<String>? onOpenGitFile;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final mentionTargets = buildDesktopMentionTargets(group.members, endpoint);
    final headers = buildGatewayImageHeaders(endpoint);
    final lastUserSeq = _findLastUserSeq(messages);

    if (messages.isEmpty && pendingMessages.isEmpty && streams.isEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            DesktopIcon(DesktopGlyph.group, size: 32, color: tokens.textMuted),
            const SizedBox(height: 10),
            Text(
              '在「${group.name}」发起协作',
              style: DesktopType.title.copyWith(fontSize: 15),
            ),
            const SizedBox(height: 4),
            Text(
              '直接描述任务，或输入 @ 精确点名成员并行/接力推进',
              style: DesktopType.caption.copyWith(color: tokens.textMuted),
            ),
          ],
        ),
      );
    }

    final headerOffset = hasMoreOlder ? 1 : 0;
    final totalCount =
        headerOffset +
        messages.length +
        pendingMessages.length +
        streams.length;

    return Stack(
      children: [
        Scrollbar(
          controller: scrollController,
          child: CustomScrollView(
            controller: scrollController,
            slivers: [
              SliverPadding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 20,
                  vertical: 16,
                ),
                sliver: _HistoryAnchor(
                  key: ValueKey(group.id),
                  messages: messages,
                  headerOffset: headerOffset,
                  child: SliverList.builder(
                    itemCount: totalCount,
                    itemBuilder: (context, index) {
                      Widget child;
                      if (hasMoreOlder && index == 0) {
                        child = Center(
                          child: Padding(
                            padding: const EdgeInsets.only(bottom: 12),
                            child: DesktopButton(
                              kind: DesktopButtonKind.ghost,
                              onPressed: loadingOlder ? null : onLoadOlder,
                              child: Text(loadingOlder ? '加载更早消息…' : '加载更早消息'),
                            ),
                          ),
                        );
                      } else if (index < headerOffset + messages.length) {
                        final msgIndex = index - headerOffset;
                        final msg = messages[msgIndex];
                        child = Padding(
                          padding: EdgeInsets.only(
                            bottom: msgIndex + 1 < messages.length ? 20 : 0,
                          ),
                          child: RepaintBoundary(
                            key: ValueKey('msg-${msg.seq}'),
                            child: _BotGroupMessageRow(
                              key: seqKeys.putIfAbsent(msg.seq, GlobalKey.new),
                              message: msg,
                              gitCapsule:
                                  msg.senderType == 'bot' &&
                                      msg.kind != 'bot_progress'
                                  ? gitCapsule?.call(msg.seq)
                                  : null,
                              group: group,
                              allMessages: messages,
                              liveActivities: liveActivities,
                              endpoint: endpoint,
                              imageHeaders: headers,
                              mentionTargets: mentionTargets,
                              processExpanded: processExpanded,
                              spotlighted: spotlightSeq == msg.seq,
                              lastUserSeq: lastUserSeq,
                              matchedAskReply: msg.askUser
                                  ? _findNextUserReplyContent(
                                      messages,
                                      msgIndex,
                                    )
                                  : null,
                              onJumpToSeq: onJumpToSeq,
                              onOpenSessionsForBot: onOpenSessionsForBot,
                              onSendDecision: onSendDecision,
                              onDecision: onDecision,
                              onDismissAsk: onDismissAsk,
                              onMention: onMention,
                              onPrefillInput: onPrefillInput,
                              onRemember: () => onRememberMessage(msg),
                              onOpenFileLink: onOpenFileLink,
                              onOpenHtmlPreview: onOpenHtmlPreview,
                              onOpenHtmlAttachment: onOpenHtmlAttachment,
                              onDownloadAttachment: onDownloadAttachment,
                              onOpenLiveBot: onOpenLiveBot,
                              onQuoteMessage: onQuoteMessage,
                              onReeditMessage: onReeditMessage,
                              onTransferMessage: onTransferMessage,
                              onViewGitDiff: onViewGitDiff,
                              onOpenGitFile: onOpenGitFile,
                            ),
                          ),
                        );
                      } else if (index >= totalCount - streams.length) {
                        final stream =
                            streams[index - totalCount + streams.length];
                        child = GroupStreamingRow(
                          key: ValueKey(stream.id),
                          stream: stream,
                          group: group,
                          endpoint: endpoint,
                          onMention: onMention,
                        );
                      } else {
                        final pendingIndex =
                            index - headerOffset - messages.length;
                        final pending = pendingMessages[pendingIndex];
                        final needsTopGap =
                            messages.isNotEmpty || pendingIndex > 0;
                        child = Padding(
                          padding: EdgeInsets.only(top: needsTopGap ? 20 : 0),
                          child: RepaintBoundary(
                            key: ValueKey('pending-${pending.id}'),
                            child: _BotGroupPendingUserMessageRow(
                              pending: pending,
                              endpoint: endpoint,
                              imageHeaders: headers,
                              onRetry: () => onRetryPending(pending),
                              onEdit: () => onEditPending(pending),
                              onRemove: () => onRemovePending(pending.id),
                            ),
                          ),
                        );
                      }
                      return Center(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 720),
                          child: child,
                        ),
                      );
                    },
                  ),
                ),
              ),
            ],
          ),
        ),
        if (showJumpToLatest)
          Positioned(
            right: 24,
            bottom: 12,
            child: DesktopSurface(
              elevation: DesktopElevation.l4,
              radius: DesktopRadius.pill,
              child: InkWell(
                onTap: onJumpToLatest,
                borderRadius: BorderRadius.circular(999),
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 6,
                  ),

                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      DesktopIcon(
                        DesktopGlyph.arrowDown,
                        size: 14,
                        color: tokens.primary,
                      ),
                      const SizedBox(width: 4),
                      Text(
                        '回到底部',
                        style: DesktopType.caption.copyWith(
                          color: tokens.primary,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }

  static int _findLastUserSeq(List<BotGroupMessageModel> messages) {
    var maxSeq = 0;
    for (final m in messages) {
      if (m.senderType == 'user' && m.kind == 'chat' && m.seq > maxSeq) {
        maxSeq = m.seq;
      }
    }
    return maxSeq;
  }

  static String? _findNextUserReplyContent(
    List<BotGroupMessageModel> messages,
    int index,
  ) {
    final askSeq = messages[index].seq;
    for (var j = index + 1; j < messages.length; j++) {
      final m = messages[j];
      if (m.senderType == 'user' &&
          m.kind == 'chat' &&
          m.seq > askSeq &&
          m.content.trim().isNotEmpty) {
        return m.content;
      }
    }
    return null;
  }
}

// 变高列表的 maxScrollExtent 是估算值。前插一页时按同一条消息的实际布局偏移
// 在绘制前修正滚动位置，避免估算误差以及帧后 jumpTo 造成的闪动。
class _HistoryAnchor extends SingleChildRenderObjectWidget {
  const _HistoryAnchor({
    required super.key,
    required super.child,
    required this.messages,
    required this.headerOffset,
  });

  final List<BotGroupMessageModel> messages;
  final int headerOffset;

  @override
  _RenderHistoryAnchor createRenderObject(BuildContext context) =>
      _RenderHistoryAnchor(messages, headerOffset);

  @override
  void updateRenderObject(
    BuildContext context,
    _RenderHistoryAnchor renderObject,
  ) {
    renderObject.update(messages, headerOffset);
  }
}

class _RenderHistoryAnchor extends RenderProxySliver {
  _RenderHistoryAnchor(this._messages, this._headerOffset);

  List<BotGroupMessageModel> _messages;
  int _headerOffset;
  ({int index, double offset})? _anchor;

  void update(List<BotGroupMessageModel> messages, int headerOffset) {
    if (_messages.isNotEmpty &&
        messages.isNotEmpty &&
        messages.first.seq < _messages.first.seq) {
      final list = child! as RenderSliverList;
      for (var row = list.firstChild; row != null; row = list.childAfter(row)) {
        final oldIndex = list.indexOf(row) - _headerOffset;
        final offset = list.childScrollOffset(row);
        if (oldIndex < 0 || oldIndex >= _messages.length || offset == null) {
          continue;
        }
        final seq = _messages[oldIndex].seq;
        final index = messages.indexWhere((message) => message.seq == seq);
        if (index >= 0) {
          _anchor = (index: index + headerOffset, offset: offset);
          markNeedsLayout();
        }
        break;
      }
    }
    _messages = messages;
    _headerOffset = headerOffset;
  }

  @override
  void performLayout() {
    final anchor = _anchor;
    _anchor = null;
    if (anchor == null) return super.performLayout();
    final list = child! as RenderSliverList;
    // 只在前插的布局轮次临时扩展缓存至旧锚点，正常滚动仍使用视口默认缓存。
    var extent = constraints.remainingCacheExtent;
    for (var pass = 0; pass < 12 && extent > 0 && extent.isFinite; pass++) {
      list.layout(
        constraints.copyWith(remainingCacheExtent: extent),
        parentUsesSize: true,
      );
      final last = list.lastChild;
      if (last == null || list.geometry!.scrollOffsetCorrection != null) break;
      if (list.indexOf(last) >= anchor.index) {
        for (RenderBox? row = last; row != null; row = list.childBefore(row)) {
          if (list.indexOf(row) == anchor.index) {
            final delta = list.childScrollOffset(row)! - anchor.offset;
            if (delta.abs() > precisionErrorTolerance) {
              geometry = SliverGeometry(scrollOffsetCorrection: delta);
              return;
            }
            break;
          }
        }
        break;
      }
      extent *= 2;
    }
    super.performLayout();
  }
}

class _BotGroupPendingUserMessageRow extends StatelessWidget {
  const _BotGroupPendingUserMessageRow({
    required this.pending,
    required this.endpoint,
    required this.imageHeaders,
    required this.onRetry,
    required this.onEdit,
    required this.onRemove,
  });

  final BotGroupPendingUserMessage pending;
  final AuthConfig endpoint;
  final Map<String, String>? imageHeaders;
  final VoidCallback onRetry;
  final VoidCallback onEdit;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final failed = pending.errorMessage != null;
    return Row(
      mainAxisAlignment: MainAxisAlignment.end,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Flexible(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    '刚刚',
                    style: DesktopType.caption.copyWith(
                      fontSize: 11,
                      color: tokens.textMuted,
                    ),
                  ),
                  const SizedBox(width: 6),
                  Text(
                    '你',
                    style: DesktopType.caption.copyWith(
                      fontSize: 12,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 12,
                ),
                decoration: BoxDecoration(
                  color: failed
                      ? tokens.semantic(DesktopTone.danger).soft
                      : tokens.userBubble,
                  borderRadius: BorderRadius.circular(DesktopRadius.xl),
                  border: failed
                      ? Border.all(
                          color: tokens.semantic(DesktopTone.danger).border,
                        )
                      : null,
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    if (pending.content.isNotEmpty)
                      Text(
                        pending.content,
                        style: DesktopType.body.copyWith(fontSize: 13.5),
                      ),
                    if (pending.attachments.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(
                        pending.attachments.map((a) => a.name).join(' · '),
                        style: DesktopType.caption.copyWith(
                          color: tokens.textMuted,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 4),
              if (failed)
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  alignment: WrapAlignment.end,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(
                      pending.errorMessage!,
                      style: DesktopType.caption.copyWith(
                        color: tokens.semantic(DesktopTone.danger).foreground,
                      ),
                    ),
                    TextButton(onPressed: onRetry, child: const Text('重试')),
                    TextButton(onPressed: onEdit, child: const Text('编辑')),
                    TextButton(onPressed: onRemove, child: const Text('× 移除')),
                  ],
                )
              else
                Text(
                  pending.uploading ? '正在上传附件…' : '发送中…',
                  style: DesktopType.caption.copyWith(
                    fontSize: 11,
                    color: tokens.textMuted,
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(width: 10),
        ValueListenableBuilder<int>(
          valueListenable: DesktopAccountProfileCache.revision,
          builder: (context, _, _) {
            final cached = DesktopAccountProfileCache.peek(endpoint);
            return DesktopAccountAvatar(
              imageUrl: cached?.imageUrl,
              presetAvatar: cached?.presetAvatar,
              presetSeed: cached?.presetSeed ?? '你',
              size: DesktopAvatarSize.md,
              imageHeaders: cached?.imageHeaders ?? imageHeaders,
            );
          },
        ),
      ],
    );
  }
}
