import 'dart:async';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/account_profile.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/taskbot_worklog.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_avatar_resolver.dart';
import '../desktop_view_parts.dart';

/// 1:1 复刻 Console `AccountProfileCard` + `AccountAvatarPickerDialog`。
final class AccountProfilePanel extends StatefulWidget {
  const AccountProfilePanel({
    super.key,
    required this.api,
    required this.endpoint,
    this.onLogout,
  });

  final GatewayApi api;
  final AuthConfig endpoint;
  final VoidCallback? onLogout;

  @override
  State<AccountProfilePanel> createState() => _AccountProfilePanelState();
}

class _AccountProfilePanelState extends State<AccountProfilePanel> {
  AccountProfileModel? _profile;
  bool _loading = true;
  bool _unsupported = false;
  bool _editingName = false;
  bool _savingName = false;
  String? _nameError;
  final _nameController = TextEditingController();

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void dispose() {
    _nameController.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _unsupported = false;
    });
    try {
      final profile = await widget.api.fetchAccountProfile(widget.endpoint);
      if (!mounted) return;
      setState(() {
        _profile = profile;
        _loading = false;
      });
    } on GatewayApiException catch (err) {
      if (!mounted) return;
      setState(() {
        _unsupported = err.statusCode == 404 ||
            err.code == 'account_profile_unsupported';
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _loading = false);
    }
  }

  Future<void> _saveName() async {
    final raw = _nameController.text;
    if (raw.contains('\n') || raw.contains('\r')) {
      setState(() => _nameError = '昵称仅支持单行文本');
      return;
    }
    final trimmed = raw.trim();
    if (trimmed.isEmpty) {
      setState(() => _nameError = '昵称不能为空');
      return;
    }
    if (trimmed.length > 24) {
      setState(() => _nameError = '昵称最多 24 个字符');
      return;
    }
    setState(() {
      _savingName = true;
      _nameError = null;
    });
    try {
      final updated = await widget.api.updateAccountProfile(
        widget.endpoint,
        displayName: trimmed,
      );
      await DesktopAccountProfileCache.fetch(
        widget.api,
        widget.endpoint,
        force: true,
      ).catchError((Object _) => resolveDesktopAccountAvatar(
        profile: updated,
        endpoint: widget.endpoint,
      ));
      if (!mounted) return;
      setState(() {
        _profile = updated;
        _editingName = false;
        _savingName = false;
      });
      desktopToast(context, '已更新个人昵称', tone: DesktopTone.success);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _savingName = false;
        _nameError = '$error';
      });
    }
  }

  Future<void> _openAvatarDialog() async {
    if (_unsupported) return;
    final updated = await showDialog<AccountProfileModel>(
      context: context,
      builder: (ctx) => _AccountAvatarPickerDialog(
        api: widget.api,
        endpoint: widget.endpoint,
      ),
    );
    if (updated != null && mounted) {
      setState(() => _profile = updated);
      await DesktopAccountProfileCache.fetch(
        widget.api,
        widget.endpoint,
        force: true,
      ).catchError((Object _) => resolveDesktopAccountAvatar(
        profile: updated,
        endpoint: widget.endpoint,
      ));
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final profile = _profile;
    final username = profile?.username.isNotEmpty == true
        ? profile!.username
        : (widget.endpoint.username.isNotEmpty
              ? widget.endpoint.username
              : 'admin');
    final displayName =
        profile?.effectiveDisplayName ?? username;
    final resolvedAvatar = resolveDesktopAccountAvatar(
      profile: profile,
      endpoint: widget.endpoint,
    );

    return DesktopCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              InkWell(
                borderRadius: BorderRadius.circular(24),
                onTap: _unsupported ? null : _openAvatarDialog,
                child: Tooltip(
                  message: _unsupported ? '当前节点不支持修改头像' : '更换个人头像',
                  child: DesktopAccountAvatar(
                    size: DesktopAvatarSize.lg,
                    customDimension: 44,
                    imageUrl: resolvedAvatar.imageUrl,
                    imageHeaders: resolvedAvatar.imageHeaders,
                    presetAvatar: resolvedAvatar.presetAvatar,
                    presetSeed: resolvedAvatar.presetSeed,
                    tooltip: displayName,
                  ),
                ),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (_editingName)
                      Row(
                        children: [
                          SizedBox(
                            width: 180,
                            height: 30,
                            child: TextField(
                              controller: _nameController,
                              maxLength: 24,
                              readOnly: _savingName,
                              decoration: const InputDecoration(
                                hintText: '输入显示昵称',
                                counterText: '',
                                contentPadding: EdgeInsets.symmetric(
                                  horizontal: 8,
                                  vertical: 4,
                                ),
                              ),
                              onSubmitted: (_) => _saveName(),
                            ),
                          ),
                          const SizedBox(width: 6),
                          DesktopButton(
                            height: 28,
                            kind: DesktopButtonKind.primary,
                            onPressed: _savingName ? null : _saveName,
                            child: const Text('保存'),
                          ),
                          const SizedBox(width: 4),
                          DesktopButton(
                            height: 28,
                            onPressed: _savingName
                                ? null
                                : () => setState(() {
                                    _editingName = false;
                                    _nameError = null;
                                  }),
                            child: const Text('取消'),
                          ),
                        ],
                      )
                    else
                      Row(
                        children: [
                          Text(
                            displayName,
                            style: DesktopType.title,
                          ),
                          const SizedBox(width: 6),
                          if (!_unsupported)
                            DesktopIconAction(
                              DesktopGlyph.pencil,
                              '编辑个人昵称',
                              () {
                                _nameController.text = displayName;
                                setState(() {
                                  _editingName = true;
                                  _nameError = null;
                                });
                              },
                            ),
                        ],
                      ),
                    const SizedBox(height: 2),
                    Wrap(
                      spacing: 8,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(
                          '@$username',
                          style: DesktopType.code.copyWith(
                            fontSize: 12,
                            color: tokens.textMuted,
                          ),
                        ),
                        const DesktopBadge('登录账号', tone: DesktopTone.neutral),
                        if (_unsupported)
                          Text(
                            '当前服务暂不支持在线修改资料',
                            style: DesktopType.micro.copyWith(
                              color: tokens.textMuted,
                            ),
                          ),
                      ],
                    ),
                  ],
                ),
              ),
              if (!_loading && !_unsupported)
                DesktopButton(
                  height: 28,
                  kind: DesktopButtonKind.secondary,
                  onPressed: _openAvatarDialog,
                  child: const Text('更换头像'),
                ),
              if (widget.onLogout != null) ...[
                const SizedBox(width: 8),
                DesktopButton(
                  height: 28,
                  onPressed: widget.onLogout,
                  child: const Text('断开连接'),
                ),
              ],
            ],
          ),
          if (_nameError != null)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                _nameError!,
                style: DesktopType.caption.copyWith(
                  color: tokens.semantic(DesktopTone.danger).foreground,
                ),
              ),
            ),
        ],
      ),
    );
  }
}

final class _AccountAvatarPickerDialog extends StatefulWidget {
  const _AccountAvatarPickerDialog({
    required this.api,
    required this.endpoint,
  });

  final GatewayApi api;
  final AuthConfig endpoint;

  @override
  State<_AccountAvatarPickerDialog> createState() =>
      _AccountAvatarPickerDialogState();
}

class _AccountAvatarPickerDialogState
    extends State<_AccountAvatarPickerDialog> {
  static const _maxUploadBytes = 2 * 1024 * 1024;
  static const double _cropBoxSize = 180;
  Future<List<TaskBotPresetAvatarModel>>? _presetsFuture;
  bool _saving = false;
  String? _error;

  Uint8List? _pendingBytes;
  String? _pendingFileName;
  ui.Image? _decodedImage;
  double _cropZoom = 1.0;
  Offset _cropOffset = Offset.zero;

  @override
  void initState() {
    super.initState();
    _presetsFuture = widget.api.fetchTaskBotPresetAvatars(widget.endpoint);
  }

  @override
  void dispose() {
    _decodedImage?.dispose();
    super.dispose();
  }

  Future<void> _pickAndPreviewImage() async {
    if (_saving) return;
    final picked = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: const ['png', 'jpg', 'jpeg', 'webp'],
    );
    final filePath = picked?.files.singleOrNull?.path;
    if (filePath == null || filePath.isEmpty) return;
    final file = File(filePath);
    final bytes = await file.readAsBytes();
    if (bytes.isEmpty || bytes.length > _maxUploadBytes) {
      if (mounted) setState(() => _error = '请选择不超过 2 MB 的 PNG / JPG / WebP 图片');
      return;
    }
    try {
      final codec = await ui.instantiateImageCodec(bytes);
      final frame = await codec.getNextFrame();
      codec.dispose();
      if (!mounted) {
        frame.image.dispose();
        return;
      }
      _decodedImage?.dispose();
      setState(() {
        _pendingBytes = bytes;
        _pendingFileName = filePath.split(Platform.pathSeparator).last;
        _decodedImage = frame.image;
        _cropZoom = 1.0;
        _cropOffset = Offset.zero;
        _error = null;
      });
    } catch (_) {
      if (mounted) setState(() => _error = '无法解析该图片文件，请换用标准 PNG / JPG / WebP');
    }
  }

  Offset _clampCropOffset(Offset raw, ui.Image image, double zoom) {
    final w = image.width.toDouble();
    final h = image.height.toDouble();
    final baseScale = math.max(_cropBoxSize / w, _cropBoxSize / h);
    final drawW = w * baseScale * zoom;
    final drawH = h * baseScale * zoom;
    final maxDx = math.max(0.0, (drawW - _cropBoxSize) / 2);
    final maxDy = math.max(0.0, (drawH - _cropBoxSize) / 2);
    return Offset(
      raw.dx.clamp(-maxDx, maxDx),
      raw.dy.clamp(-maxDy, maxDy),
    );
  }

  Future<Uint8List> _renderCroppedPng(ui.Image image) async {
    const outSize = 256.0;
    final scaleFactor = outSize / _cropBoxSize;
    final w = image.width.toDouble();
    final h = image.height.toDouble();
    final baseScale = math.max(_cropBoxSize / w, _cropBoxSize / h);
    final drawW = w * baseScale * _cropZoom * scaleFactor;
    final drawH = h * baseScale * _cropZoom * scaleFactor;
    final clamped = _clampCropOffset(_cropOffset, image, _cropZoom);
    final left = (outSize - drawW) / 2 + clamped.dx * scaleFactor;
    final top = (outSize - drawH) / 2 + clamped.dy * scaleFactor;

    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder);
    canvas.clipRect(const Rect.fromLTWH(0, 0, outSize, outSize));
    canvas.drawImageRect(
      image,
      Rect.fromLTWH(0, 0, w, h),
      Rect.fromLTWH(left, top, drawW, drawH),
      Paint()..filterQuality = FilterQuality.high,
    );
    final picture = recorder.endRecording();
    final outImage = await picture.toImage(outSize.toInt(), outSize.toInt());
    try {
      final data = await outImage.toByteData(format: ui.ImageByteFormat.png);
      return data!.buffer.asUint8List();
    } finally {
      outImage.dispose();
    }
  }

  Future<void> _confirmCropAndUpload() async {
    final decoded = _decodedImage;
    final raw = _pendingBytes;
    if (_saving || decoded == null || raw == null) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final pngBytes = await _renderCroppedPng(decoded);
      final updated = await widget.api.uploadAccountAvatar(
        widget.endpoint,
        bytes: pngBytes,
        fileName: 'avatar.png',
      );
      if (mounted) Navigator.pop(context, updated);
    } catch (err) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = '$err';
        });
      }
    }
  }

  Future<void> _selectPreset(TaskBotPresetAvatarModel preset) async {
    if (_saving) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final updated = await widget.api.updateAccountProfile(
        widget.endpoint,
        avatarPresetId: preset.id,
      );
      if (mounted) Navigator.pop(context, updated);
    } catch (err) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = '$err';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return AlertDialog(
      title: const Text('更换个人头像'),
      content: SizedBox(
        width: 500,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'PNG / JPG / WebP，不超过 2 MB',
                style: DesktopType.caption.copyWith(color: tokens.textMuted),
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  DesktopButton(
                    kind: DesktopButtonKind.secondary,
                    onPressed: _saving ? null : _pickAndPreviewImage,
                    child: Text(
                      _decodedImage == null ? '选择图片并裁剪' : '重新选择图片',
                    ),
                  ),
                  if (_pendingFileName != null) ...[
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        _pendingFileName!,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.micro.copyWith(
                          color: tokens.textMuted,
                        ),
                      ),
                    ),
                  ],
                ],
              ),
              if (_decodedImage != null && _pendingBytes != null) ...[
                const SizedBox(height: 12),
                Center(
                  child: Column(
                    children: [
                      GestureDetector(
                        onPanUpdate: (details) {
                          final img = _decodedImage;
                          if (img == null || _saving) return;
                          setState(() {
                            _cropOffset = _clampCropOffset(
                              _cropOffset + details.delta,
                              img,
                              _cropZoom,
                            );
                          });
                        },
                        child: Container(
                          width: _cropBoxSize,
                          height: _cropBoxSize,
                          decoration: BoxDecoration(
                            color: tokens.muted,
                            borderRadius: BorderRadius.circular(
                              DesktopRadius.md,
                            ),
                          ),
                          clipBehavior: Clip.antiAlias,
                          child: Stack(
                            fit: StackFit.expand,
                            children: [
                              Transform.translate(
                                offset: _cropOffset,
                                child: Transform.scale(
                                  scale: _cropZoom,
                                  child: Image.memory(
                                    _pendingBytes!,
                                    fit: BoxFit.cover,
                                  ),
                                ),
                              ),
                              IgnorePointer(
                                child: DecoratedBox(
                                  decoration: BoxDecoration(
                                    shape: BoxShape.circle,
                                    border: Border.all(
                                      color: Colors.white.withValues(
                                        alpha: 0.85,
                                      ),
                                      width: 1.5,
                                    ),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                      const SizedBox(height: 8),
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            '缩放 ${_cropZoom.toStringAsFixed(1)}×',
                            style: DesktopType.micro.copyWith(
                              color: tokens.textMuted,
                            ),
                          ),
                          SizedBox(
                            width: 180,
                            child: Slider(
                              value: _cropZoom,
                              min: 1.0,
                              max: 3.0,
                              onChanged: _saving
                                  ? null
                                  : (value) {
                                      final img = _decodedImage;
                                      if (img == null) return;
                                      setState(() {
                                        _cropZoom = value;
                                        _cropOffset = _clampCropOffset(
                                          _cropOffset,
                                          img,
                                          value,
                                        );
                                      });
                                    },
                            ),
                          ),
                          DesktopButton(
                            kind: DesktopButtonKind.primary,
                            height: 28,
                            onPressed: _saving ? null : _confirmCropAndUpload,
                            child: Text(_saving ? '上传中…' : '上传头像'),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
              const SizedBox(height: 14),
              const Text('内置拟人头像', style: DesktopType.micro),
              const SizedBox(height: 8),
              FutureBuilder<List<TaskBotPresetAvatarModel>>(
                future: _presetsFuture,
                builder: (context, snap) {
                  if (snap.connectionState != ConnectionState.done) {
                    return const DesktopLoading(rows: 2);
                  }
                  final items = snap.data ?? const <TaskBotPresetAvatarModel>[];
                  if (items.isEmpty) {
                    return const Text('暂无预设头像', style: DesktopType.caption);
                  }
                  return Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      for (final item in items.take(24))
                        DesktopCard(
                          padding: const EdgeInsets.all(8),
                          onTap: _saving ? null : () => _selectPreset(item),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              DesktopBotAvatar(
                                size: DesktopAvatarSize.md,
                                seed: item.id,
                                imageHeaders: buildDesktopAvatarHeaders(
                                  widget.endpoint,
                                ),
                                avatar: DesktopAvatarConfig(
                                  mascot: item.mascot,
                                  accessory: item.accessory,
                                  palette: item.palette,
                                  mediaUrl: resolveDesktopGatewayMediaUrl(
                                    item.mediaUrl,
                                    widget.endpoint,
                                  ),
                                  mediaKind: 'image',
                                ),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                item.name,
                                style: DesktopType.micro,
                              ),
                            ],
                          ),
                        ),
                    ],
                  );
                },
              ),
              if (_error != null) ...[
                const SizedBox(height: 10),
                Text(
                  _error!,
                  style: DesktopType.caption.copyWith(
                    color: tokens.semantic(DesktopTone.danger).foreground,
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
      actions: [
        DesktopButton(
          onPressed: _saving ? null : () => Navigator.pop(context),
          child: const Text('关闭'),
        ),
      ],
    );
  }
}
