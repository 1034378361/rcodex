/// 隔离浏览器沙箱与网站凭据协议模型（对齐 Gateway `/computer-use/settings|sandbox/*|secrets`）。
/// - 安全红线：公开凭据模型严禁包含明文密码字段。
library;

class ComputerUseDockerSettingsModel {
  const ComputerUseDockerSettingsModel({
    this.mode = 'shared-pool',
    this.image = '',
    this.networkName = '',
    this.runtime = '',
    this.enforcePrivateNetBlock = true,
    this.memoryMiB = 2048,
    this.cpus = 2.0,
    this.idlePauseSec = 300,
    this.idleStopSec = 1800,
    this.outboundProxyUrl,
    this.manifestUrl,
  });

  final String mode;
  final String image;
  final String networkName;
  final String runtime;
  final bool enforcePrivateNetBlock;
  final int memoryMiB;
  final double cpus;
  final int idlePauseSec;
  final int idleStopSec;
  final String? outboundProxyUrl;
  final String? manifestUrl;

  factory ComputerUseDockerSettingsModel.fromJson(Map<String, dynamic> json) {
    return ComputerUseDockerSettingsModel(
      mode: json['mode']?.toString().trim().isNotEmpty == true
          ? json['mode'].toString().trim()
          : 'shared-pool',
      image: json['image']?.toString().trim() ?? '',
      networkName: json['networkName']?.toString().trim() ?? '',
      runtime: json['runtime']?.toString().trim() ?? '',
      enforcePrivateNetBlock: json['enforcePrivateNetBlock'] != false,
      memoryMiB: _asInt(json['memoryMiB'], fallback: 2048),
      cpus: _asDouble(json['cpus'], fallback: 2.0),
      idlePauseSec: _asInt(json['idlePauseSec'], fallback: 300),
      idleStopSec: _asInt(json['idleStopSec'], fallback: 1800),
      outboundProxyUrl: json['outboundProxyUrl']?.toString().trim(),
      manifestUrl: json['manifestUrl']?.toString().trim(),
    );
  }
}

class ComputerUseSettingsModel {
  const ComputerUseSettingsModel({
    this.enabled = false,
    this.lockedByEnv = false,
    this.provider = 'docker',
    this.docker = const ComputerUseDockerSettingsModel(),
  });

  final bool enabled;
  final bool lockedByEnv;
  final String provider;
  final ComputerUseDockerSettingsModel docker;

  factory ComputerUseSettingsModel.fromJson(Map<String, dynamic> json) {
    final dockerRaw = json['docker'];
    return ComputerUseSettingsModel(
      enabled: json['enabled'] == true,
      lockedByEnv: json['lockedByEnv'] == true,
      provider: json['provider']?.toString().trim().isNotEmpty == true
          ? json['provider'].toString().trim()
          : 'docker',
      docker: dockerRaw is Map
          ? ComputerUseDockerSettingsModel.fromJson(
              Map<String, dynamic>.from(dockerRaw),
            )
          : const ComputerUseDockerSettingsModel(),
    );
  }
}

class SandboxCheckItemModel {
  const SandboxCheckItemModel({
    this.ok = false,
    this.reason,
    this.detail,
  });

  final bool ok;
  final String? reason;
  final String? detail;

  factory SandboxCheckItemModel.fromJson(Map<String, dynamic> json) =>
      SandboxCheckItemModel(
        ok: json['ok'] == true,
        reason: json['reason']?.toString().trim(),
        detail: json['detail']?.toString().trim(),
      );
}

class SandboxPullSnapshotModel {
  const SandboxPullSnapshotModel({
    this.status = 'idle',
    this.phase = '',
    this.progressPercent = 0,
    this.message = '',
    this.error,
  });

  final String status;
  final String phase;
  final int progressPercent;
  final String message;
  final String? error;

  bool get isRunning =>
      status == 'running' ||
      status == 'pulling' ||
      status == 'downloading' ||
      status == 'verifying' ||
      status == 'loading';

  factory SandboxPullSnapshotModel.fromJson(Map<String, dynamic> json) {
    final rawPercent = json['progressPercent'] ?? json['percent'] ?? 0;
    return SandboxPullSnapshotModel(
      status: json['status']?.toString().trim().isNotEmpty == true
          ? json['status'].toString().trim()
          : 'idle',
      phase: json['phase']?.toString().trim() ?? '',
      progressPercent: _asInt(rawPercent, fallback: 0).clamp(0, 100),
      message: json['message']?.toString().trim() ?? '',
      error: json['error']?.toString().trim(),
    );
  }
}

class SandboxStatusViewModel {
  const SandboxStatusViewModel({
    this.enabled = false,
    this.lockedByEnv = false,
    this.provider = 'docker',
    this.ready = false,
    this.activeSessionCount = 0,
    this.isolationLevel,
    this.dockerDaemon = const SandboxCheckItemModel(),
    this.network = const SandboxCheckItemModel(),
    this.image = const SandboxCheckItemModel(),
    this.guestBundle = const SandboxCheckItemModel(),
    this.pull = const SandboxPullSnapshotModel(),
  });

  final bool enabled;
  final bool lockedByEnv;
  final String provider;
  final bool ready;
  final int activeSessionCount;
  final String? isolationLevel;
  final SandboxCheckItemModel dockerDaemon;
  final SandboxCheckItemModel network;
  final SandboxCheckItemModel image;
  final SandboxCheckItemModel guestBundle;
  final SandboxPullSnapshotModel pull;

  factory SandboxStatusViewModel.fromJson(Map<String, dynamic> json) {
    final checks = json['checks'] is Map
        ? Map<String, dynamic>.from(json['checks'] as Map)
        : const <String, dynamic>{};
    SandboxCheckItemModel parseCheck(String key) => checks[key] is Map
        ? SandboxCheckItemModel.fromJson(
            Map<String, dynamic>.from(checks[key] as Map),
          )
        : const SandboxCheckItemModel();
    return SandboxStatusViewModel(
      enabled: json['enabled'] == true,
      lockedByEnv: json['lockedByEnv'] == true,
      provider: json['provider']?.toString().trim() ?? 'docker',
      ready: json['ready'] == true,
      activeSessionCount: _asInt(json['activeSessionCount'], fallback: 0),
      isolationLevel: json['isolationLevel']?.toString().trim(),
      dockerDaemon: parseCheck('dockerDaemon'),
      network: parseCheck('network'),
      image: parseCheck('image'),
      guestBundle: parseCheck('guestBundle'),
      pull: json['pull'] is Map
          ? SandboxPullSnapshotModel.fromJson(
              Map<String, dynamic>.from(json['pull'] as Map),
            )
          : const SandboxPullSnapshotModel(),
    );
  }
}

/// 严格脱敏的浏览器网站凭据公开视图（绝对不含明文密码字段）。
class BrowserSecretPublicItemModel {
  const BrowserSecretPublicItemModel({
    required this.id,
    required this.label,
    required this.allowedOrigins,
    this.usernameMasked = '',
    this.boundBotIds = const [],
    this.createdAt = '',
    this.updatedAt = '',
  });

  final String id;
  final String label;
  final List<String> allowedOrigins;
  final String usernameMasked;
  final List<String> boundBotIds;
  final String createdAt;
  final String updatedAt;

  String get scopeLabel =>
      boundBotIds.isEmpty ? '全部助手' : '${boundBotIds.length} 个指定助手';

  String get primaryOrigin =>
      allowedOrigins.isNotEmpty ? allowedOrigins.first : '';

  factory BrowserSecretPublicItemModel.fromJson(Map<String, dynamic> json) {
    final origins = json['allowedOrigins'] is List
        ? (json['allowedOrigins'] as List)
              .map((e) => e.toString().trim())
              .where((e) => e.isNotEmpty)
              .toList(growable: false)
        : const <String>[];
    final botIds = json['boundBotIds'] is List
        ? (json['boundBotIds'] as List)
              .map((e) => e.toString().trim())
              .where((e) => e.isNotEmpty)
              .toList(growable: false)
        : const <String>[];
    final rawUser = (json['usernameMasked'] ?? json['username'] ?? '')
        .toString()
        .trim();
    return BrowserSecretPublicItemModel(
      id: (json['secretId'] ?? json['id'])?.toString().trim() ?? '',
      label: json['label']?.toString().trim() ?? '',
      allowedOrigins: origins,
      usernameMasked: maskBrowserSecretUsername(rawUser),
      boundBotIds: botIds,
      createdAt: json['createdAt']?.toString().trim() ?? '',
      updatedAt: json['updatedAt']?.toString().trim() ?? '',
    );
  }
}

/// 409 活跃会话冲突异常（供 UI 展示确认停止活跃会话）。
class ComputerUseBusyException implements Exception {
  const ComputerUseBusyException({
    required this.message,
    required this.activeSessionCount,
  });

  final String message;
  final int activeSessionCount;

  @override
  String toString() => message;
}

/// 对用户名做保守脱敏展示（严禁用于密码回显）。
String maskBrowserSecretUsername(String raw) {
  final s = raw.trim();
  if (s.isEmpty) return '';
  if (s.contains('•') || s.contains('***')) return s;
  if (s.length <= 2) return '${s[0]}***';
  return '${s.substring(0, 2)}***${s[s.length - 1]}';
}

/// 校验新增浏览器网站凭据表单（严格 HTTPS Origin、禁止日志回显密码）。
String? validateBrowserSecretDraft({
  required String label,
  required String origin,
  required String password,
}) {
  if (label.trim().isEmpty) return '请填写凭据名称';
  final rawOrigin = origin.trim();
  final uri = Uri.tryParse(rawOrigin);
  if (uri == null ||
      uri.scheme != 'https' ||
      !uri.hasAuthority ||
      uri.host.isEmpty ||
      uri.userInfo.isNotEmpty ||
      uri.hasQuery ||
      uri.hasFragment ||
      (uri.path.isNotEmpty && uri.path != '/')) {
    return '适用网站域名必须是纯净的 https:// 地址（不含路径、参数或内嵌凭证）';
  }
  if (password.isEmpty) return '请填写登录密码或令牌';
  return null;
}

int _asInt(Object? raw, {required int fallback}) {
  if (raw is int) return raw;
  if (raw is num) return raw.round();
  return int.tryParse(raw?.toString() ?? '') ?? fallback;
}

double _asDouble(Object? raw, {required double fallback}) {
  if (raw is double) return raw;
  if (raw is num) return raw.toDouble();
  return double.tryParse(raw?.toString() ?? '') ?? fallback;
}
