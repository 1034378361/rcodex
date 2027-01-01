import 'dart:async';
import 'dart:collection';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/memory_center.dart';
import 'package:rcodex_protocol/models/session_attachment.dart';
import 'package:rcodex_protocol/models/session_change.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_endpoint.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'package:url_launcher/url_launcher.dart';

import '../gateway/desktop_chat_models.dart';
import '../gateway/desktop_data.dart';
import 'desktop_avatar_resolver.dart';
import 'desktop_conversation_support.dart';
import 'desktop_file_preview.dart';
import 'desktop_media_preview.dart';
import 'desktop_memory_widgets.dart';
import 'desktop_view_parts.dart';
import 'shared/message_quote_widgets.dart';

/// 聊天消息气泡（CR-01~06）：
/// - 用户消息与助手消息均走统一富文本 `DesktopRichMarkdown`；
/// - 区分 `session` / `taskBot` / `botGroup` 三域消息头、宽度与头像；
/// - 挂载附件图库、HTML/文件制品卡、Turn 文件改动卡、结构化错误卡、记忆召回/沉淀条、悬浮复制与「记住此结论」。
final class DesktopConversationMessage extends StatefulWidget {
  const DesktopConversationMessage({
    super.key,
    required this.message,
    this.turnProcess,
    this.endpoint,
    this.data,
    this.ownerId,
    this.onOpenFile,
    this.onOpenTurnFile,
    this.onReviewTurnFiles,
    this.onRetryPrompt,
    this.onPrefillPrompt,
    this.onRemember,
    this.onQuoteMessage,
    this.onReeditMessage,
    this.onTapQuote,
    this.running = false,
    this.highlighted = false,
    this.mentionMembers = const [],
    this.recalledMemories = const [],
    this.capturedMemories = const [],
    this.onForgetMemory,
  });

  final DesktopRichMessage message;
  final Widget? turnProcess;
  final AuthConfig? endpoint;
  final DesktopData? data;
  final String? ownerId;
  final void Function(String href, String label)? onOpenFile;
  final ValueChanged<DesktopSessionTurnFileItem>? onOpenTurnFile;
  final VoidCallback? onReviewTurnFiles;
  final ValueChanged<String>? onRetryPrompt;
  final ValueChanged<String>? onPrefillPrompt;
  final ValueChanged<DesktopRichMessage>? onRemember;
  final ValueChanged<DesktopRichMessage>? onQuoteMessage;
  final ValueChanged<DesktopRichMessage>? onReeditMessage;
  final ValueChanged<DesktopRichMessage>? onTapQuote;
  final bool running;
  final bool highlighted;
  final List<DesktopMentionTarget> mentionMembers;
  final List<MemoryEntrySummaryModel> recalledMemories;
  final List<MemoryEntrySummaryModel> capturedMemories;
  final Future<void> Function(MemoryEntrySummaryModel entry)? onForgetMemory;

  @override
  State<DesktopConversationMessage> createState() =>
      _DesktopConversationMessageState();
}

final class _DesktopConversationMessageState
    extends State<DesktopConversationMessage> {
  var _copied = false;
  Timer? _copiedResetTimer;

  @override
  void initState() {
    super.initState();
    _syncAccountAvatar();
  }

  @override
  void didUpdateWidget(covariant DesktopConversationMessage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.endpoint, widget.endpoint) ||
        !identical(oldWidget.data, widget.data) ||
        oldWidget.message.domain != widget.message.domain ||
        oldWidget.message.isUser != widget.message.isUser) {
      _syncAccountAvatar();
    }
  }

  @override
  void dispose() {
    _copiedResetTimer?.cancel();
    super.dispose();
  }

  AuthConfig? get _effectiveEndpoint {
    final ep = widget.endpoint ?? widget.data?.endpoint;
    if (ep == null || ep.baseUrl.trim().isEmpty) return null;
    return ep;
  }

  void _syncAccountAvatar() {
    final ep = _effectiveEndpoint;
    final data = widget.data;
    if (ep == null || data == null) return;
    if (!widget.message.isUser ||
        widget.message.domain != DesktopChatViewDomain.botGroup) {
      return;
    }
    if (DesktopAccountProfileCache.peek(ep) != null) return;
    unawaited(
      DesktopAccountProfileCache.fetch(
        data.api,
        ep,
      ).then((_) {}, onError: (_) {}),
    );
  }

  Map<String, String>? get _authHeaders {
    final token = (_effectiveEndpoint ?? widget.endpoint)?.token.trim() ?? '';
    if (token.isEmpty) return null;
    return {'Authorization': 'Bearer $token'};
  }

  Future<void> _copyMessage() async {
    final text = widget.message.text;
    if (text.trim().isEmpty) return;
    await Clipboard.setData(ClipboardData(text: text));
    if (!mounted) return;
    _copiedResetTimer?.cancel();
    setState(() => _copied = true);
    _copiedResetTimer = Timer(const Duration(seconds: 2), () {
      if (mounted) setState(() => _copied = false);
    });
  }

  List<DesktopAttachmentItem> _buildAttachments() {
    final endpoint = _effectiveEndpoint;
    final ownerId = widget.ownerId?.trim() ?? '';
    final headers = _authHeaders;
    return widget.message.attachments
        .map((att) {
          var localExists = false;
          if (isDesktopLocalEndpoint(endpoint) && att.absolutePath.trim().isNotEmpty) {
            try {
              localExists = File(att.absolutePath).existsSync();
            } catch (_) {}
          }
          final ImageProvider? localProvider = localExists && att.isImage
              ? FileImage(File(att.absolutePath))
              : null;
          String? url;
          if (localProvider == null && endpoint != null && ownerId.isNotEmpty) {
            try {
              url = _resolveAttachmentUrl(
                endpoint,
                widget.message.domain,
                ownerId,
                att,
              );
            } catch (_) {}
          }
          return DesktopAttachmentItem(
            id: att.id,
            name: att.originalName,
            sizeBytes: att.size,
            isImage: att.isImage,
            imageProvider: localProvider,
            imageUrl: url,
            imageHeaders: headers,
            onPreviewFile: att.isImage
                ? null
                : () => widget.onOpenFile?.call(
                    att.relativePath.isNotEmpty
                        ? att.relativePath
                        : att.absolutePath,
                    att.originalName,
                  ),
            onDownload: isDesktopLocalEndpoint(endpoint)
                ? null
                : () => _saveAttachment(att),
            onSecondaryTapDown: (details) {
              final isLocal = isDesktopLocalEndpoint(endpoint);
              final targetPath = localExists
                  ? att.absolutePath
                  : (att.relativePath.isNotEmpty
                        ? att.relativePath
                        : att.originalName);
              unawaited(
                showDesktopLocalFileContextMenu(
                  context,
                  details.globalPosition,
                  filePath: targetPath,
                  allowLocalSystemActions: isLocal && localExists,
                  onPreview: att.isImage
                      ? null
                      : () => widget.onOpenFile?.call(
                          att.relativePath.isNotEmpty
                              ? att.relativePath
                              : att.absolutePath,
                          att.originalName,
                        ),
                ),
              );
            },
          );
        })
        .toList(growable: false);
  }

  static String? _resolveAttachmentUrl(
    AuthConfig endpoint,
    DesktopChatViewDomain domain,
    String ownerId,
    SessionAttachmentModel att,
  ) {
    final encodedOwner = Uri.encodeComponent(ownerId);
    final encodedId = Uri.encodeComponent(att.id);
    switch (domain) {
      case DesktopChatViewDomain.taskBot:
        return GatewayEndpoint.buildHttpUri(
          endpoint,
          '/taskbots/$encodedOwner/attachments/$encodedId',
        ).toString();
      case DesktopChatViewDomain.botGroup:
        return GatewayEndpoint.buildHttpUri(
          endpoint,
          '/botgroups/$encodedOwner/attachments/$encodedId',
        ).toString();
      case DesktopChatViewDomain.session:
        if (att.relativePath.trim().isEmpty) return null;
        return GatewayEndpoint.buildHttpUri(
          endpoint,
          '/sessions/$encodedOwner/files/download',
          queryParameters: {'path': att.relativePath},
        ).toString();
    }
  }

  Future<void> _saveAttachment(SessionAttachmentModel att) async {
    final data = widget.data;
    final ownerId = widget.ownerId?.trim() ?? '';
    if (data == null || ownerId.isEmpty) {
      await Clipboard.setData(ClipboardData(text: att.originalName));
      if (mounted) desktopToast(context, '已复制文件名：${att.originalName}');
      return;
    }
    try {
      final api = desktopSharedApi(data);
      final downloaded = switch (widget.message.domain) {
        DesktopChatViewDomain.taskBot => await api.downloadTaskBotAttachment(
          data.endpoint,
          botId: ownerId,
          attachmentId: att.id,
          fileName: att.originalName,
        ),
        DesktopChatViewDomain.botGroup => await api.downloadBotGroupAttachment(
          data.endpoint,
          groupId: ownerId,
          attachmentId: att.id,
          fileName: att.originalName,
        ),
        DesktopChatViewDomain.session =>
          att.relativePath.trim().isEmpty
              ? null
              : await api.downloadSessionFile(
                  data.endpoint,
                  sessionId: ownerId,
                  path: att.relativePath,
                ),
      };
      if (!mounted) return;
      if (downloaded == null) {
        desktopToast(context, '当前附件暂不支持直接下载。');
        return;
      }
      desktopToast(context, '已保存至 ${downloaded.file.path}');
    } catch (error) {
      if (mounted) desktopToast(context, '下载失败：$error');
    }
  }

  Future<void> _openHtmlArtifact(DesktopEmbeddedFileArtifact artifact) async {
    String? htmlContent;
    String? loadError;
    try {
      final file = File(artifact.path);
      if (file.existsSync()) {
        final len = file.lengthSync();
        if (len > 2 * 1024 * 1024) {
          loadError = 'HTML 文件超过 2 MB 预览上限，请使用本地应用打开。';
        } else {
          htmlContent = await file.readAsString();
        }
      } else if (widget.data != null &&
          (widget.ownerId?.trim().isNotEmpty ?? false)) {
        final doc = await desktopSharedApi(widget.data!).fetchSessionTextFile(
          widget.data!.endpoint,
          sessionId: widget.ownerId!,
          path: artifact.path,
        );
        htmlContent = doc.markdown;
      } else {
        final isLocal = isDesktopLocalEndpoint(
          _effectiveEndpoint ?? widget.endpoint ?? widget.data?.endpoint,
        );
        loadError = isLocal
            ? '无法读取该本地 HTML 文件，可尝试打开工作区文件或使用默认浏览器查看。'
            : '无法读取该 HTML 文件，请点击右上角下载或打开工作区文件。';
      }
    } catch (error) {
      loadError = '读取 HTML 失败：$error';
    }
    if (!mounted) return;
    final endpoint =
        _effectiveEndpoint ?? widget.endpoint ?? widget.data?.endpoint;
    final isLocal = isDesktopLocalEndpoint(endpoint);
    final localEntity = isLocal
        ? resolveDesktopLocalEntity(artifact.path)
        : null;
    final localHtmlPath = localEntity?.kind == DesktopLocalEntityKind.file
        ? localEntity!.resolvedPath
        : null;
    await DesktopHtmlPreviewDialog.show(
      context,
      fileName: artifact.name,
      pathLabel: artifact.path,
      htmlContent: htmlContent,
      error: loadError,
      onOpenInBrowser:
          localHtmlPath != null || (htmlContent?.isNotEmpty ?? false)
          ? () => unawaited(
              desktopOpenHtmlInDefaultBrowser(
                localFilePath: localHtmlPath,
                htmlContent: htmlContent,
                fileName: artifact.name,
              ),
            )
          : null,
      onDownload: isLocal
          ? null
          : () => widget.onOpenFile?.call(artifact.path, artifact.name),
    );
  }

  Future<void> _launchExternalUrl(String rawUrl) async {
    final uri = Uri.tryParse(rawUrl);
    if (uri == null || (uri.scheme != 'http' && uri.scheme != 'https')) return;
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final msg = widget.message;
    final attachments = _buildAttachments();
    final embeddedFiles = extractEmbeddedFileArtifacts(msg.text);
    final turnFiles = msg.turnFileChanges;
    final timeLabel = formatMessageClockTime(msg.createdAt);

    final maxFactor = switch ((msg.domain, msg.isUser)) {
      (DesktopChatViewDomain.taskBot, true) => 0.80,
      (DesktopChatViewDomain.taskBot, false) => 1.0,
      (DesktopChatViewDomain.botGroup, _) => 0.82,
      (DesktopChatViewDomain.session, true) => 0.80,
      (DesktopChatViewDomain.session, false) => 1.0,
    };

    return LayoutBuilder(
      builder: (context, constraints) {
        final maxWidth = constraints.maxWidth.isFinite
            ? constraints.maxWidth * maxFactor
            : 768.0;
        final isTaskBotAssistant =
            !msg.isUser && msg.domain == DesktopChatViewDomain.taskBot;

        final model = [
          if (msg.model?.trim().isNotEmpty == true) msg.model!.trim(),
          if (msg.reasoningEffort?.trim().isNotEmpty == true)
            msg.reasoningEffort!.trim(),
        ].join(' · ');
        final source = msg.sourceLabel?.trim().isNotEmpty == true
            ? msg.sourceLabel
            : msg.taskBotMessage?.sourceLabel;
        final tps = msg.tokensPerSecond;
        final group = msg.domain == DesktopChatViewDomain.botGroup;
        final messageContent = DesktopMessageKit(
          sender: msg.author.trim().isEmpty
              ? (msg.isUser ? '我' : '助手')
              : msg.author,
          user: msg.isUser,
          time: timeLabel,
          model: !msg.isUser ? model : null,
          modelIcon: !msg.isUser && model.isNotEmpty
              ? DesktopModelBrandIcon(
                  modelId: msg.model,
                  provider: msg.provider,
                  size: 12,
                )
              : null,
          metrics: !msg.streaming && tps != null && tps.isFinite && tps > 0
              ? '${tps.toStringAsFixed(1)} tok/s'
              : null,
          badges: [
            if (group && msg.isUser)
              ValueListenableBuilder<int>(
                valueListenable: DesktopAccountProfileCache.revision,
                builder: (context, _, _) {
                  final ep = _effectiveEndpoint;
                  final profile = ep == null
                      ? null
                      : DesktopAccountProfileCache.peek(ep);
                  return DesktopAccountAvatar(
                    size: DesktopAvatarSize.md,
                    imageUrl: profile?.imageUrl,
                    presetAvatar: profile?.presetAvatar,
                    presetSeed: profile?.presetSeed ?? msg.author,
                    imageHeaders: profile?.imageHeaders ?? _authHeaders,
                    tooltip: profile?.displayName,
                  );
                },
              ),
            if (group && !msg.isUser)
              DesktopBotAvatar(
                seed: msg.botGroupMessage?.senderBotId ?? msg.author,
                avatar: _resolveMessageAvatar(msg.avatar, _effectiveEndpoint),
                size: DesktopAvatarSize.sm,
                imageHeaders: _authHeaders,
              ),
            if (msg.botGroupMessage?.senderIsLead == true)
              const DesktopBadge('负责人', tone: DesktopTone.info),
            if (isTaskBotAssistant && source != null && source.isNotEmpty)
              DesktopBadge(source),
            if (msg.streaming) const DesktopSpinner(size: 12),
          ],
          actions: [
            if (msg.text.trim().isNotEmpty) ...[
              (
                label: _copied ? '已复制' : '复制',
                icon: _copied ? DesktopGlyph.check : DesktopGlyph.copy,
                onPressed: _copyMessage,
              ),
              if (widget.onQuoteMessage != null && !msg.isTrace)
                (
                  label: '引用',
                  icon: DesktopGlyph.messageSquareText,
                  onPressed: () => widget.onQuoteMessage!(msg),
                ),
              if (msg.isUser && widget.onReeditMessage != null)
                (
                  label: widget.running ? '中止并重编' : '编辑重发',
                  icon: DesktopGlyph.pencilLine,
                  onPressed: () => widget.onReeditMessage!(msg),
                ),
              if (!msg.isUser && widget.onRemember != null)
                (
                  label: '记住此结论',
                  icon: DesktopGlyph.brain,
                  onPressed: () => widget.onRemember!(msg),
                ),
            ],
          ],
          child: Column(
            crossAxisAlignment: msg.isUser
                ? CrossAxisAlignment.end
                : CrossAxisAlignment.start,
            children: [
              if (!msg.isUser && widget.turnProcess != null)
                widget.turnProcess!,
              if (!msg.isUser && msg.traceSteps.isNotEmpty) ...[
                DesktopTraceBlock(
                  key: ValueKey((widget.ownerId, msg.turnId ?? msg.id)),
                  steps: desktopTraceStepsToUiData(msg.traceSteps),
                  startedAt: msg.createdAt ?? msg.traceSteps.first.timestamp,
                  endedAt: msg.hasRunningTrace
                      ? null
                      : msg.traceSteps.last.timestamp,
                  traceFailed: msg.traceFailed,
                  codeSpanBuilder: (src, base, brightness) =>
                      DesktopCodeSyntaxHighlighter(
                        base,
                        brightness: brightness,
                      ).format(src),
                ),
                const SizedBox(height: 6),
              ],
              if (widget.recalledMemories.isNotEmpty) ...[
                DesktopMemoryRecallTraceBar(
                  entries: widget.recalledMemories,
                  onForget: widget.onForgetMemory,
                ),
                const SizedBox(height: 6),
              ],
              if (msg.errorCard != null) ...[
                DesktopSessionErrorCard(
                  message: msg.errorCard!.summary,
                  code: msg.errorCard!.errorCode,
                  detail: msg.errorCard!.detail,
                  promptText: msg.errorCard!.promptText,
                  onRetry: widget.onRetryPrompt,
                  onPrefill: widget.onPrefillPrompt,
                  codeSpanBuilder: (src, base, brightness) =>
                      DesktopCodeSyntaxHighlighter(
                        base,
                        brightness: brightness,
                      ).format(src),
                ),
                const SizedBox(height: 6),
              ],
              if (msg.text.trim().isNotEmpty ||
                  msg.quote != null ||
                  attachments.isNotEmpty ||
                  embeddedFiles.isNotEmpty)
                AnimatedContainer(
                  duration: DesktopMotion.resolve(
                    context,
                    const Duration(milliseconds: 300),
                  ),
                  padding: (widget.highlighted
                      ? const EdgeInsets.symmetric(horizontal: 8, vertical: 4)
                      : EdgeInsets.zero),
                  decoration: BoxDecoration(
                    color: widget.highlighted
                        ? tokens.primary.withValues(alpha: 0.12)
                        : null,
                    borderRadius: BorderRadius.circular(DesktopRadius.xl),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (msg.quote != null)
                        MessageQuoteBubbleBlock(
                          quote: msg.quote!,
                          deleted: msg.quoteDeleted,
                          variant: msg.isUser
                              ? MessageQuoteBubbleVariant.userBubble
                              : MessageQuoteBubbleVariant.surface,
                          onTap: widget.onTapQuote == null
                              ? null
                              : () => widget.onTapQuote!(msg),
                        ),
                      if (msg.text.trim().isNotEmpty)
                        DesktopRichMarkdown(
                          content: msg.text,
                          imageHeaders: _authHeaders,
                          mentionMembers: widget.mentionMembers,
                          onOpenFileLink: (href, label) =>
                              widget.onOpenFile?.call(href, label),
                          onOpenExternalLink: (url) =>
                              unawaited(_launchExternalUrl(url)),
                        ),
                      if (attachments.isNotEmpty) ...[
                        if (msg.text.trim().isNotEmpty)
                          const SizedBox(height: 8),
                        DesktopMessageAttachments(
                          attachments: attachments,
                          alignEnd: msg.isUser,
                        ),
                      ],
                      if (embeddedFiles.isNotEmpty) ...[
                        const SizedBox(height: 8),
                        Builder(
                          builder: (context) {
                            final endpoint =
                                _effectiveEndpoint ??
                                widget.endpoint ??
                                widget.data?.endpoint;
                            final isLocal = isDesktopLocalEndpoint(endpoint);
                            return Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: [
                                for (final item in embeddedFiles)
                                  if (item.name.toLowerCase().endsWith(
                                        '.html',
                                      ) ||
                                      item.name.toLowerCase().endsWith('.htm'))
                                    DesktopHtmlArtifactCard(
                                      fileName: item.name,
                                      pathLabel: item.path,
                                      onPreview: () =>
                                          unawaited(_openHtmlArtifact(item)),
                                      onDownload: isLocal
                                          ? null
                                          : () => widget.onOpenFile?.call(
                                              item.path,
                                              item.name,
                                            ),
                                      onSecondaryTapDown: (details) {
                                        final entity = isLocal
                                            ? resolveDesktopLocalEntity(
                                                item.path,
                                              )
                                            : null;
                                        unawaited(
                                          showDesktopLocalFileContextMenu(
                                            context,
                                            details.globalPosition,
                                            filePath:
                                                entity?.resolvedPath ??
                                                item.path,
                                            isDirectory:
                                                entity?.kind ==
                                                DesktopLocalEntityKind
                                                    .directory,
                                            isHtml: true,
                                            allowLocalSystemActions:
                                                isLocal && entity != null,
                                            onPreview: () => unawaited(
                                              _openHtmlArtifact(item),
                                            ),
                                          ),
                                        );
                                      },
                                    )
                                  else
                                    DesktopFileArtifactCard(
                                      fileName: item.name,
                                      displayPath: item.path,
                                      onPreview: () => widget.onOpenFile?.call(
                                        item.path,
                                        item.name,
                                      ),
                                      onDownload: isLocal
                                          ? null
                                          : () => widget.onOpenFile?.call(
                                              item.path,
                                              item.name,
                                            ),
                                      onSecondaryTapDown: (details) {
                                        final entity = isLocal
                                            ? resolveDesktopLocalEntity(
                                                item.path,
                                              )
                                            : null;
                                        unawaited(
                                          showDesktopLocalFileContextMenu(
                                            context,
                                            details.globalPosition,
                                            filePath:
                                                entity?.resolvedPath ??
                                                item.path,
                                            isDirectory:
                                                entity?.kind ==
                                                DesktopLocalEntityKind
                                                    .directory,
                                            allowLocalSystemActions:
                                                isLocal && entity != null,
                                            onPreview: () => widget.onOpenFile
                                                ?.call(item.path, item.name),
                                          ),
                                        );
                                      },
                                    ),
                              ],
                            );
                          },
                        ),
                      ],
                    ],
                  ),
                ),
              if (turnFiles != null && turnFiles.files.isNotEmpty) ...[
                const SizedBox(height: 6),
                DesktopSessionTurnFilesCard(
                  files: turnFiles.files
                      .map(
                        (f) => DesktopSessionTurnFileItem(
                          path: f.path,
                          status: f.status,
                          insertions: f.insertions,
                          deletions: f.deletions,
                        ),
                      )
                      .toList(growable: false),
                  totalCount: turnFiles.totalCount,
                  onOpenFile: (item) => widget.onOpenTurnFile?.call(item),
                  onReviewAll: () => widget.onReviewTurnFiles?.call(),
                ),
              ],
              if (msg.isUser && widget.turnProcess != null) widget.turnProcess!,
              if (widget.capturedMemories.isNotEmpty &&
                  widget.data != null) ...[
                const SizedBox(height: 6),
                DesktopChatMemoryCaptureCapsule(
                  data: widget.data!,
                  entries: widget.capturedMemories,
                ),
              ],
            ],
          ),
        );
        return Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: Align(
            alignment: msg.isUser
                ? Alignment.centerRight
                : Alignment.centerLeft,
            child: ConstrainedBox(
              constraints: BoxConstraints(maxWidth: maxWidth),
              child: isTaskBotAssistant
                  ? Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Padding(
                          padding: const EdgeInsets.only(top: 2),
                          child: DesktopBotAvatar(
                            seed: widget.ownerId ?? msg.author,
                            avatar: _resolveMessageAvatar(
                              msg.avatar,
                              _effectiveEndpoint,
                            ),
                            size: DesktopAvatarSize.sm,
                            imageHeaders: _authHeaders,
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(child: messageContent),
                      ],
                    )
                  : messageContent,
            ),
          ),
        );
      },
    );
  }
}

DesktopAvatarConfig? _resolveMessageAvatar(
  TaskBotAvatarConfig? avatar,
  AuthConfig? endpoint,
) {
  if (avatar == null) return null;
  if (endpoint != null && endpoint.baseUrl.trim().isNotEmpty) {
    try {
      return toDesktopAvatarConfig(avatar, endpoint);
    } catch (_) {}
  }
  final path = avatar.displayImagePathForState(null);
  final absUrl =
      (path != null &&
          (path.startsWith('http://') || path.startsWith('https://')))
      ? path
      : null;
  return DesktopAvatarConfig(
    mascot: avatar.mascot,
    accessory: avatar.accessory,
    palette: avatar.palette,
    mediaUrl: absUrl,
    mediaKind: absUrl != null ? 'image' : avatar.mediaKind,
  );
}

typedef TaskBotProcessReader =
    Future<Map<String, dynamic>> Function(String turnId, int after);

class TaskBotProcessBook {
  TaskBotProcessBook(this.read);
  final TaskBotProcessReader read;
  final _turns = <String, TaskBotTurnProcess>{};
  final _states = <String, DesktopTraceExpansion>{};
  final _waiting = Queue<Completer<void>>();
  int _active = 0;
  bool _disposed = false;

  TaskBotTurnProcess turn(String id) {
    final state = _states.remove(id) ?? DesktopTraceExpansion();
    _states[id] = state;
    if (_states.length > 200) _states.remove(_states.keys.first);
    final turn = _turns.remove(id) ?? TaskBotTurnProcess._(this, id, state);
    _turns[id] = turn;
    if (_turns.length > 32) {
      final oldest = _turns.keys
          .where((key) => key != id && !_turns[key]!.visible)
          .firstOrNull;
      if (oldest != null) _turns.remove(oldest);
    }
    return turn;
  }

  Future<Map<String, dynamic>> _page(TaskBotTurnProcess turn) async {
    if (_active >= 3) {
      final slot = Completer<void>();
      _waiting.add(slot);
      await slot.future;
    } else {
      _active++;
    }
    try {
      if (_disposed || _turns[turn.id] != turn) throw StateError('轮次已失效');
      return await read(turn.id, turn.cursor);
    } finally {
      if (_waiting.isEmpty) {
        _active--;
      } else {
        _waiting.removeFirst().complete();
      }
    }
  }

  void dispose() {
    _disposed = true;
    _turns.clear();
    _states.clear();
  }
}

class TaskBotTurnProcess extends ChangeNotifier {
  TaskBotTurnProcess._(this.book, this.id, this.expansion);
  final TaskBotProcessBook book;
  final String id;
  final DesktopTraceExpansion expansion;
  final _items = <String, Map<String, dynamic>>{};
  int cursor = 0;
  bool failed = false;
  bool _busy = false;
  bool _again = false;
  bool get visible => hasListeners;

  Future<void> refresh() async {
    if (_busy) {
      _again = true;
      return;
    }
    _busy = true;
    try {
      do {
        _again = false;
        final page = await book._page(this);
        if (book._disposed || book._turns[id] != this) return;
        if (page['turnId'] != id) throw const FormatException();
        var seq = cursor;
        final updates = <String, Map<String, dynamic>>{};
        for (final event
            in (page['events'] as List).cast<Map<String, dynamic>>()) {
          final next = event['seq'] as int;
          if (next <= seq) continue;
          final key = event['itemId'] as String;
          if (next != seq + 1 || key.isEmpty) throw const FormatException();
          seq = next;
          final previous = updates[key] ?? _items[key];
          final kind = event['kind'];
          if (!const {'text', 'command', 'tool', 'file'}.contains(kind)) {
            continue;
          }
          updates[key] = {
            ...event,
            'at': previous?['at'] ?? event['at'],
            if (kind == 'text' &&
                event['op'] == 'append' &&
                previous?['kind'] == 'text')
              'text': '${previous?['text'] ?? ''}${event['text'] ?? ''}',
            if (kind != 'text' &&
                (event['detail'] as String? ?? '').trim().isEmpty)
              'detail': previous?['detail'],
          };
        }
        final more = page['hasMore'] == true;
        if (page['nextCursor'] != seq || (more && seq == cursor)) {
          throw const FormatException();
        }
        final changed = failed || updates.isNotEmpty;
        failed = false;
        cursor = seq;
        _items.addAll(updates);
        if (changed) notifyListeners();
        _again = _again || more;
      } while (_again && !book._disposed);
    } catch (_) {
      if (!book._disposed) {
        failed = true;
        notifyListeners();
      }
    } finally {
      _busy = false;
    }
  }

  List<DesktopTraceStepData> steps(String? answer) {
    final lastText = _items.values
        .where((row) => row['kind'] == 'text')
        .lastOrNull;
    final result = <DesktopTraceStepData>[];
    for (final row in _items.values) {
      final text = row['kind'] == 'text';
      final raw = (row[text ? 'text' : 'title'] ?? '').toString().trim();
      if (identical(row, lastText) &&
          row['phase'] != 'commentary' &&
          raw.isNotEmpty &&
          raw == answer?.trim()) {
        continue;
      }
      final detail = row['detail']?.toString().trim() ?? '';
      result.add(
        DesktopTraceStepData(
          id: row['itemId'] as String,
          kind: switch (row['kind']) {
            'text' => DesktopTraceStepKind.reasoning,
            'file' => DesktopTraceStepKind.file,
            'command' => DesktopTraceStepKind.command,
            _ => DesktopTraceStepKind.tool,
          },
          title: raw.split('\n').first.trim(),
          detail: detail.isNotEmpty
              ? '$raw\n$detail'
              : raw.contains('\n') || raw.length > 48
              ? raw
              : null,
          status: switch (row['status']) {
            'running' => DesktopTraceStepStatus.running,
            'error' ||
            'failed' ||
            'declined' ||
            'cancelled' => DesktopTraceStepStatus.error,
            _ => DesktopTraceStepStatus.done,
          },
          timestamp: DateTime.tryParse('${row['at']}'),
        ),
      );
    }
    return result;
  }
}

class DesktopTurnProcess extends StatefulWidget {
  const DesktopTurnProcess({
    super.key,
    required this.turn,
    this.answer,
    this.fallback = const SizedBox.shrink(),
  });
  final TaskBotTurnProcess turn;
  final String? answer;
  final Widget fallback;
  @override
  State<DesktopTurnProcess> createState() => _TurnProcessState();
}

class _TurnProcessState extends State<DesktopTurnProcess> {
  @override
  void initState() {
    super.initState();
    unawaited(widget.turn.refresh());
  }

  @override
  void didUpdateWidget(DesktopTurnProcess oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.turn != widget.turn || oldWidget.answer != widget.answer) {
      unawaited(widget.turn.refresh());
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.turn,
    builder: (context, _) {
      final turn = widget.turn;
      final steps = turn.steps(widget.answer);
      return Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (steps.isNotEmpty)
            DesktopTraceBlock(
              expansion: turn.expansion,
              steps: steps,
              startedAt: steps.first.timestamp,
              endedAt: steps.last.timestamp,
              traceFailed: turn.failed,
            )
          else
            widget.fallback,
          if (turn.failed)
            TextButton(onPressed: turn.refresh, child: const Text('加载失败，点击重试')),
        ],
      );
    },
  );
}

/// 过程轨迹分组条（CR-03）：直接委托 `rcodex_ui_kit` 的 `DesktopTraceBlock`，并兼容末轮文件改动挂载。
final class DesktopTracePillGroup extends StatelessWidget {
  const DesktopTracePillGroup({
    super.key,
    required this.steps,
    this.running = false,
    this.traceFailed = false,
    this.startedAt,
    this.endedAt,
    this.turnFileChanges,
    this.onOpenTurnFile,
    this.onReviewTurnFiles,
  });

  final List<DesktopTraceStep> steps;
  final bool running;
  final bool traceFailed;
  final DateTime? startedAt;
  final DateTime? endedAt;
  final SessionTurnFileChangesModel? turnFileChanges;
  final ValueChanged<DesktopSessionTurnFileItem>? onOpenTurnFile;
  final VoidCallback? onReviewTurnFiles;

  @override
  Widget build(BuildContext context) {
    if (steps.isEmpty &&
        (turnFileChanges == null || turnFileChanges!.files.isEmpty)) {
      return const SizedBox.shrink();
    }
    final uiSteps = desktopTraceStepsToUiData(steps);
    final effectiveSteps =
        running &&
            uiSteps.isNotEmpty &&
            uiSteps.every((s) => s.status != DesktopTraceStepStatus.running)
        ? [
            ...uiSteps.take(uiSteps.length - 1),
            DesktopTraceStepData(
              id: uiSteps.last.id,
              kind: uiSteps.last.kind,
              title: uiSteps.last.title,
              detail: uiSteps.last.detail,
              status: DesktopTraceStepStatus.running,
              timestamp: uiSteps.last.timestamp,
            ),
          ]
        : uiSteps;

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (effectiveSteps.isNotEmpty)
            DesktopTraceBlock(
              key: ValueKey('trace-pill-${steps.first.id}'),
              steps: effectiveSteps,
              startedAt: startedAt ?? steps.first.timestamp,
              endedAt: running ? null : (endedAt ?? steps.last.timestamp),
              traceFailed: traceFailed,
              codeSpanBuilder: (src, base, brightness) =>
                  DesktopCodeSyntaxHighlighter(
                    base,
                    brightness: brightness,
                  ).format(src),
            ),
          if (turnFileChanges != null && turnFileChanges!.files.isNotEmpty) ...[
            if (effectiveSteps.isNotEmpty) const SizedBox(height: 6),
            DesktopSessionTurnFilesCard(
              files: turnFileChanges!.files
                  .map(
                    (f) => DesktopSessionTurnFileItem(
                      path: f.path,
                      status: f.status,
                      insertions: f.insertions,
                      deletions: f.deletions,
                    ),
                  )
                  .toList(growable: false),
              totalCount: turnFileChanges!.totalCount,
              onOpenFile: (item) => onOpenTurnFile?.call(item),
              onReviewAll: () => onReviewTurnFiles?.call(),
            ),
          ],
        ],
      ),
    );
  }
}
