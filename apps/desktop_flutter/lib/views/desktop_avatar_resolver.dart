import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:rcodex_protocol/models/account_profile.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/models/taskbot_worklog.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_endpoint.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

/// 构造访问 Gateway 鉴权头像资源的 HTTP 请求头。
Map<String, String>? buildDesktopAvatarHeaders(AuthConfig endpoint) {
  final token = endpoint.token.trim();
  if (token.isEmpty) return null;
  return {'Authorization': 'Bearer $token'};
}

/// 将 Gateway 相对或绝对媒体路径统一解析为完整可加载 URL（AV-02 / AV-06）。
String? resolveDesktopGatewayMediaUrl(String? rawPath, AuthConfig endpoint) {
  final trimmed = rawPath?.trim() ?? '';
  if (trimmed.isEmpty) return null;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return GatewayEndpoint.buildHttpUri(endpoint, trimmed).toString();
}

bool _isVideoPath(String url) {
  final lower = url.toLowerCase().split('?').first;
  return lower.endsWith('.mp4') ||
      lower.endsWith('.webm') ||
      lower.endsWith('.mov');
}

/// 全仓唯一智能体/群成员头像解析器（AV-02 / AV-04）：
/// - 优先按 `stateKey` → `'idle'` → `mediaUrl/posterUrl` 级联解析静态图或视频封面；
/// - 统一经 `GatewayEndpoint.buildHttpUri` 拼接绝对 URL，杜绝相对路径触发 `ArgumentError`；
/// - 未显式指定 `mascot/accessory/palette` 时保留 `null`，由 `DesktopBotAvatar` 按 FNV-1a 确定性生成。
DesktopAvatarConfig? toDesktopAvatarConfig(
  TaskBotAvatarConfig? avatar,
  AuthConfig endpoint, {
  String? stateKey,
}) {
  if (avatar == null) return null;

  final stateMedia = (stateKey != null && stateKey.isNotEmpty)
      ? avatar.states[stateKey]
      : null;
  final idleMedia = avatar.states['idle'];

  final preferredPath = avatar.displayImagePathForState(stateKey);
  String? rawMedia = preferredPath;
  String? rawPoster;
  String? rawKind;

  if (preferredPath != null) {
    if (stateMedia != null && stateMedia.displayImagePath == preferredPath) {
      rawPoster = stateMedia.posterUrl;
      rawKind = _isVideoPath(preferredPath) ? stateMedia.mediaKind : 'image';
    } else if (idleMedia != null &&
        idleMedia.displayImagePath == preferredPath) {
      rawPoster = idleMedia.posterUrl;
      rawKind = _isVideoPath(preferredPath) ? idleMedia.mediaKind : 'image';
    } else {
      rawPoster = avatar.posterUrl;
      rawKind = _isVideoPath(preferredPath) ? avatar.mediaKind : 'image';
    }
  } else {
    // 兼容外链 HTTP(S) 媒体与任意 state 封面兜底
    final candidates = [
      stateMedia?.mediaUrl,
      stateMedia?.posterUrl,
      idleMedia?.mediaUrl,
      idleMedia?.posterUrl,
      avatar.mediaUrl,
      avatar.posterUrl,
    ];
    for (final c in candidates) {
      final t = c?.trim() ?? '';
      if (t.isNotEmpty && !_isVideoPath(t)) {
        rawMedia = t;
        rawKind = 'image';
        break;
      }
    }
    rawMedia ??= avatar.mediaUrl;
    rawPoster = stateMedia?.posterUrl ?? idleMedia?.posterUrl ?? avatar.posterUrl;
    rawKind ??= avatar.mediaKind;
  }

  return DesktopAvatarConfig(
    mascot: avatar.mascot,
    accessory: avatar.accessory,
    palette: avatar.palette,
    mediaUrl: resolveDesktopGatewayMediaUrl(rawMedia, endpoint),
    posterUrl: resolveDesktopGatewayMediaUrl(rawPoster, endpoint),
    mediaKind: rawKind,
  );
}

@immutable
final class DesktopResolvedAccountAvatar {
  const DesktopResolvedAccountAvatar({
    required this.displayName,
    this.imageUrl,
    this.presetAvatar,
    this.presetSeed = 'account',
    this.imageHeaders,
  });

  final String displayName;
  final String? imageUrl;
  final DesktopAvatarConfig? presetAvatar;
  final String presetSeed;
  final Map<String, String>? imageHeaders;
}

/// 将登录账号资料与预设头像目录解析为 `DesktopAccountAvatar` 可直接消费的视图模型（AV-06）。
DesktopResolvedAccountAvatar resolveDesktopAccountAvatar({
  AccountProfileModel? profile,
  List<TaskBotPresetAvatarModel> presets = const [],
  required AuthConfig endpoint,
}) {
  final headers = buildDesktopAvatarHeaders(endpoint);
  final displayName =
      profile?.effectiveDisplayName ??
      (endpoint.username.trim().isNotEmpty ? endpoint.username.trim() : '管理员');
  if (profile == null) {
    return DesktopResolvedAccountAvatar(
      displayName: displayName,
      imageHeaders: headers,
    );
  }

  final mediaUrl = resolveDesktopGatewayMediaUrl(
    profile.resolvedAvatarMediaPath,
    endpoint,
  );

  if (profile.avatarMode == AccountAvatarMode.preset) {
    final targetId = profile.avatarPresetId?.trim() ?? '';
    final matched = targetId.isEmpty
        ? null
        : presets.where((p) => p.id == targetId).firstOrNull;
    final resolvedPresetUrl =
        mediaUrl ?? resolveDesktopGatewayMediaUrl(matched?.mediaUrl, endpoint);
    if (matched != null || resolvedPresetUrl != null) {
      return DesktopResolvedAccountAvatar(
        displayName: displayName,
        imageHeaders: headers,
        presetSeed: 'account-${targetId.isNotEmpty ? targetId : profile.username}',
        presetAvatar: DesktopAvatarConfig(
          mascot: matched?.mascot ?? 'bot',
          accessory: matched?.accessory ?? 'none',
          palette: matched?.palette ?? 'ocean',
          mediaUrl: resolvedPresetUrl,
          mediaKind: 'image',
        ),
      );
    }
  }

  if (profile.avatarMode == AccountAvatarMode.custom && mediaUrl != null) {
    return DesktopResolvedAccountAvatar(
      displayName: displayName,
      imageUrl: mediaUrl,
      imageHeaders: headers,
    );
  }

  return DesktopResolvedAccountAvatar(
    displayName: displayName,
    imageHeaders: headers,
  );
}

/// 进程级账号资料与预设头像缓存（按 endpoint 有界缓存 8 项，避免多消息行重复请求）。
final class DesktopAccountProfileCache {
  DesktopAccountProfileCache._();

  static const int _maxEntries = 8;
  static final Map<String, DesktopResolvedAccountAvatar> _resolved = {};
  static final Map<String, Future<DesktopResolvedAccountAvatar>> _inFlight = {};
  static final ValueNotifier<int> revision = ValueNotifier<int>(0);

  static String _key(AuthConfig endpoint) =>
      '${endpoint.baseUrl.trim()}::${endpoint.username.trim()}';

  static DesktopResolvedAccountAvatar? peek(AuthConfig endpoint) =>
      _resolved[_key(endpoint)];

  static void put(AuthConfig endpoint, DesktopResolvedAccountAvatar value) {
    final k = _key(endpoint);
    _resolved.remove(k);
    _resolved[k] = value;
    while (_resolved.length > _maxEntries) {
      _resolved.remove(_resolved.keys.first);
    }
    revision.value += 1;
  }

  static Future<DesktopResolvedAccountAvatar> fetch(
    GatewayApi api,
    AuthConfig endpoint, {
    bool force = false,
  }) {
    final k = _key(endpoint);
    if (!force && _resolved.containsKey(k)) {
      return Future.value(_resolved[k]!);
    }
    if (!force && _inFlight.containsKey(k)) {
      return _inFlight[k]!;
    }
    final future = () async {
      try {
        final profile = await api.fetchAccountProfile(endpoint);
        List<TaskBotPresetAvatarModel> presets = const [];
        if (profile.avatarMode == AccountAvatarMode.preset) {
          try {
            presets = await api.fetchTaskBotPresetAvatars(endpoint);
          } catch (_) {}
        }
        final resolved = resolveDesktopAccountAvatar(
          profile: profile,
          presets: presets,
          endpoint: endpoint,
        );
        put(endpoint, resolved);
        return resolved;
      } finally {
        _inFlight.remove(k);
      }
    }();
    _inFlight[k] = future;
    return future;
  }

  static void clear() {
    _resolved.clear();
    _inFlight.clear();
    revision.value += 1;
  }
}
