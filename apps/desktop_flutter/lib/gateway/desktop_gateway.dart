import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/remote_node.dart';
import 'package:rcodex_protocol/services/gateway_endpoint.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'desktop_data.dart';

enum DesktopWorkerPhase {
  healthy,
  starting,
  degraded,
  attention,
  stopped,
  crashed,
}

final class DesktopWorkerState {
  const DesktopWorkerState(this.snapshot);

  final GatewayWorkerSnapshot snapshot;

  bool get attached => snapshot.mode == GatewayWorkerMode.attached;
  bool get managed => snapshot.mode == GatewayWorkerMode.managed;
  bool get isRemote => snapshot.isRemote;
  bool get lanShareEnabled => snapshot.lanShareEnabled;
  bool get isLocalTelemetryEnabled => !isRemote;
  bool get allowLocalFileDirectRead => !isRemote;
  String get remoteHostLabel {
    final uri = address;
    if (uri == null) return '';
    return uri.hasPort ? '${uri.host}:${uri.port}' : uri.host;
  }

  bool get usesBuiltinWorker => managed && (connected || busy || recovering);
  String get modeSummary => switch (snapshot.mode) {
    GatewayWorkerMode.attached => '直连外部已有服务（未启动内置 Worker）',
    GatewayWorkerMode.managed =>
      usesBuiltinWorker ? '本机内置 Worker 托管中' : '本机内置 Worker 未运行',
    null => '未启动内置 Worker',
  };
  bool get stopping => snapshot.status.name == 'stopping';
  bool get busy => stopping || phase == DesktopWorkerPhase.starting;
  bool get recovering => snapshot.retryIn != null;
  bool get hasActiveConnection =>
      connected || recovering || (attached && address != null);
  String get startStopLabel => recovering
      ? '取消自动重连'
      : hasActiveConnection
      ? attached
            ? '断开连接'
            : '停用本机工作区'
      : '激活本机工作区';
  String get trayStartStopLabel => recovering
      ? '取消自动重连'
      : hasActiveConnection
      ? attached
            ? '断开连接'
            : '停用本机工作区'
      : '激活本机工作区';
  bool get connected => switch (phase) {
    DesktopWorkerPhase.healthy ||
    DesktopWorkerPhase.attention => address != null,
    _ => false,
  };

  // 托盘、顶栏和系统页共享映射；新宿主状态不需要在三处各自适配。
  DesktopWorkerPhase get phase => switch (snapshot.status.name) {
    'running' || 'healthy' => DesktopWorkerPhase.healthy,
    'starting' || 'stopping' => DesktopWorkerPhase.starting,
    'degraded' => DesktopWorkerPhase.degraded,
    'attention' => DesktopWorkerPhase.attention,
    'failed' || 'crashed' =>
      recovering || (attached && address != null)
          ? DesktopWorkerPhase.degraded
          : DesktopWorkerPhase.crashed,
    _ => DesktopWorkerPhase.stopped,
  };

  String get space => attached
      ? (isRemote ? '远程 Gateway' : '外部服务')
      : '本机工作区';
  String get label => stopping
      ? (attached ? '正在断开' : '正在停止')
      : switch (phase) {
          DesktopWorkerPhase.healthy => attached ? '已连接' : '运行正常',
          DesktopWorkerPhase.starting => attached ? '正在连接' : '正在启动',
          DesktopWorkerPhase.degraded => recovering ? '等待重新启动' : '等待重新连接',
          DesktopWorkerPhase.attention => '有待审批事项',
          DesktopWorkerPhase.stopped => '未连接',
          DesktopWorkerPhase.crashed =>
            isRemote ? '远程连接不可用' : '本机工作区不可用',
        };

  DesktopTone get tone => switch (phase) {
    DesktopWorkerPhase.healthy => DesktopTone.success,
    DesktopWorkerPhase.attention => DesktopTone.warning,
    DesktopWorkerPhase.starting => DesktopTone.info,
    DesktopWorkerPhase.degraded => DesktopTone.warning,
    DesktopWorkerPhase.crashed => DesktopTone.danger,
    DesktopWorkerPhase.stopped => DesktopTone.neutral,
  };

  Uri? get address {
    final uri = snapshot.address;
    if (uri == null || !uri.hasAuthority) return null;
    return Uri(
      scheme: uri.scheme,
      host: uri.host,
      port: uri.hasPort ? uri.port : null,
    );
  }
}

typedef DesktopConnectionRecord = ({
  DateTime time,
  String label,
  String? address,
});

/// 远程 Gateway 节点配置（多节点列表上限 20 条）。
@immutable
final class DesktopRemoteGatewayProfile {
  const DesktopRemoteGatewayProfile({
    required this.id,
    required this.name,
    required this.baseUrl,
    this.username = '',
    this.token = '',
    required this.updatedAt,
  });

  final String id;
  final String name;
  final String baseUrl;
  final String username;
  final String token;
  final DateTime updatedAt;

  DesktopRemoteGatewayProfile copyWith({
    String? name,
    String? baseUrl,
    String? username,
    String? token,
    DateTime? updatedAt,
  }) => DesktopRemoteGatewayProfile(
    id: id,
    name: name ?? this.name,
    baseUrl: baseUrl ?? this.baseUrl,
    username: username ?? this.username,
    token: token ?? this.token,
    updatedAt: updatedAt ?? this.updatedAt,
  );

  Map<String, dynamic> toPublicJson() => <String, dynamic>{
    'id': id,
    'name': name,
    'baseUrl': baseUrl,
    if (username.isNotEmpty) 'username': username,
    'updatedAt': updatedAt.toUtc().toIso8601String(),
  };

  factory DesktopRemoteGatewayProfile.fromJson(
    Map<String, dynamic> json, {
    String token = '',
  }) {
    final id = json['id']?.toString().trim() ?? '';
    final name = json['name']?.toString().trim() ?? '';
    final baseUrl = json['baseUrl']?.toString().trim() ?? '';
    final username = json['username']?.toString().trim() ?? '';
    final updatedAt =
        DateTime.tryParse(json['updatedAt']?.toString() ?? '')?.toUtc() ??
        DateTime.fromMillisecondsSinceEpoch(0, isUtc: true);
    return DesktopRemoteGatewayProfile(
      id: id,
      name: name.isEmpty ? baseUrl : name,
      baseUrl: baseUrl,
      username: username,
      token: token,
      updatedAt: updatedAt,
    );
  }
}

final class DesktopGateway extends ChangeNotifier {
  DesktopGateway(
    this._supervisor, {
    this.connectionStorage,
    this.remoteCredentialsStorage,
  }) : _state = DesktopWorkerState(_supervisor.snapshot) {
    _subscription = _supervisor.changes.listen((snapshot) {
      _pendingSnapshot = _onSnapshot(snapshot);
    });
  }

  static const int maxRemoteProfiles = 20;
  static const String _localTokenCredentialKey = '__local_worker_token__';
  static const String _localPasswordCredentialKey = '__local_worker_password__';

  /// 生成适用于 frp / 局域网固定鉴权的高强度随机 Token。
  static String generateSecretToken() {
    final random = Random.secure();
    return base64Url
        .encode(List.generate(32, (_) => random.nextInt(256)))
        .replaceAll('=', '');
  }

  final GatewaySupervisor _supervisor;
  final File? connectionStorage;
  final File? remoteCredentialsStorage;
  late final StreamSubscription<GatewayWorkerSnapshot> _subscription;
  final _history = <DesktopConnectionRecord>[];
  final _remoteProfiles = <DesktopRemoteGatewayProfile>[];
  DesktopWorkerState _state;
  AuthConfig? _endpoint;
  DesktopData? _data;
  Future<void>? _shutdown;
  Future<void> _pendingSnapshot = Future<void>.value();
  Future<void> _connWriteQueue = Future<void>.value();
  Future<void> _credWriteQueue = Future<void>.value();
  bool _operating = false;
  bool _disposed = false;
  bool _dataInUse = false;
  int? _portInUse;
  bool _allowLanShare = false;
  int _fixedPort = 0;
  String _localSharedToken = '';
  String _localAuthUsername = '';
  String _localAuthPassword = '';
  String? _localSpaceName;
  String? _activeRemoteProfileId;
  String? _activeRemoteNodeId;
  String _activeRemoteNodeName = '';
  RemoteNodeStatus _activeRemoteNodeStatus = RemoteNodeStatus.disconnected;
  int? _latencyMs;
  String _gatewayVersion = '';
  bool _foreground = true;
  bool _latencyInFlight = false;
  Timer? _latencyTimer;
  String? _lastConnectionError;
  Uri? _conflictAddress;
  int _generation = 0;

  DesktopWorkerState get state => _state;
  DesktopData? get data => _data;
  bool get busy => _operating || state.busy || _shutdown != null;
  bool get dataInUse => _dataInUse;
  int? get portInUse => _portInUse;
  bool get allowLanShare => _allowLanShare;
  int get fixedPort => _fixedPort;
  int get lanSharePort => _fixedPort;
  String get localSharedToken => _localSharedToken;
  String get localAuthUsername => _localAuthUsername;
  String get localAuthPassword => _localAuthPassword;
  String? get activeEndpointToken => _endpoint?.token;
  String get localSpaceDisplayName {
    final custom = _localSpaceName?.trim() ?? '';
    return custom.isNotEmpty ? custom : '本机工作区';
  }

  String? get activeRemoteProfileId => _activeRemoteProfileId;
  String? get activeRemoteNodeId => _activeRemoteNodeId;
  String get activeRemoteNodeName => _activeRemoteNodeName;
  RemoteNodeStatus get activeRemoteNodeStatus => _activeRemoteNodeStatus;
  bool get isUsingRemoteNode => _activeRemoteNodeId != null;
  int? get latencyMs => _latencyMs;
  String get gatewayVersion => _gatewayVersion;
  String? get lastConnectionError => _lastConnectionError;
  Uri? get conflictAddress => _conflictAddress;
  List<DesktopConnectionRecord> get history => List.unmodifiable(_history);
  List<DesktopRemoteGatewayProfile> get remoteProfiles =>
      List.unmodifiable(_remoteProfiles);
  DesktopRemoteGatewayProfile? get activeRemoteProfile {
    final targetId = _activeRemoteProfileId;
    if (targetId == null) return null;
    for (final profile in _remoteProfiles) {
      if (profile.id == targetId) return profile;
    }
    return null;
  }

  int get _managedPreferredPort =>
      _fixedPort > 0 ? _fixedPort : GatewaySupervisor.ephemeralPort;

  static const int _maxAccountsJsonBytes = 1024 * 1024;

  /// 未显式配置本地账号名时，仅读取内置 Gateway 数据目录的 `account/accounts.json`（<=1MiB），
  /// 若存在唯一主账号（多账号时优先唯一非默认头像账号），仅用于本次运行态对齐，不回写持久化配置。
  Future<String?> _resolvePersistedAccountUsername() async {
    try {
      final resolvedPaths = await _supervisor.paths.resolveData();
      final accountsFile = File(
        '${resolvedPaths.data.path}${Platform.pathSeparator}account${Platform.pathSeparator}accounts.json',
      );
      if (!await accountsFile.exists()) return null;
      final stat = await accountsFile.stat();
      if (stat.size <= 0 || stat.size > _maxAccountsJsonBytes) return null;
      final decoded = jsonDecode(await accountsFile.readAsString());
      if (decoded is! Map) return null;
      final accounts = decoded['accounts'];
      if (accounts is! Map || accounts.isEmpty) return null;
      final allCandidates = <String>[];
      final nonDefaultAvatarCandidates = <String>[];
      for (final entry in accounts.entries) {
        final rawValue = entry.value;
        final rawUsername = rawValue is Map
            ? rawValue['username']?.toString().trim() ?? ''
            : '';
        final username = rawUsername.isNotEmpty
            ? rawUsername
            : entry.key.toString().trim();
        if (username.isEmpty) continue;
        allCandidates.add(username);
        if (rawValue is Map) {
          final mode = rawValue['avatarMode']?.toString().trim().toLowerCase();
          if (mode == 'custom' || mode == 'preset') {
            nonDefaultAvatarCandidates.add(username);
          }
        }
      }
      if (allCandidates.length == 1) {
        return allCandidates.first;
      }
      if (nonDefaultAvatarCandidates.length == 1) {
        return nonDefaultAvatarCandidates.first;
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  Future<AuthConfig> _startManagedWithLocalConfig() async {
    var effectiveUsername = _localAuthUsername;
    if (effectiveUsername.isEmpty) {
      effectiveUsername = await _resolvePersistedAccountUsername() ?? '';
    }
    return _supervisor.startManaged(
      preferredPort: _managedPreferredPort,
      allowLanShare: _allowLanShare,
      sharedToken: _localSharedToken.isEmpty ? null : _localSharedToken,
      authUsername: effectiveUsername.isEmpty ? null : effectiveUsername,
      authPassword: _localAuthPassword.isEmpty ? null : _localAuthPassword,
    );
  }

  File? get _effectiveCredentialsFile {
    if (remoteCredentialsStorage != null) return remoteCredentialsStorage;
    final storage = connectionStorage;
    if (storage == null) return null;
    return File('${storage.path}.credentials.json');
  }

  AuthConfig _effectiveEndpoint(AuthConfig base) {
    final nodeId = _activeRemoteNodeId?.trim();
    if (nodeId == null || nodeId.isEmpty || nodeId == 'local') {
      return base.activeRemoteNodeId == null
          ? base
          : base.copyWith(activeRemoteNodeId: null);
    }
    return base.copyWith(activeRemoteNodeId: nodeId);
  }

  /// 更新窗口前台状态：仅窗口可见/前台时维持 30s RTT 探针，节省后台开销。
  void setForeground(bool foreground) {
    if (_disposed || _foreground == foreground) return;
    _foreground = foreground;
    if (foreground && state.connected) {
      unawaited(probeLatencyOnce());
      _ensureLatencyTimer();
    } else if (!foreground) {
      _latencyTimer?.cancel();
      _latencyTimer = null;
    }
  }

  /// 在当前 Gateway 空间内切换或重置 SSH 远程主机上下文（仅改写协议代理层，不切换顶层空间）。
  void setActiveRemoteNode(
    String? id, {
    String? name,
    RemoteNodeStatus? status,
  }) {
    if (_disposed) return;
    final trimmed = id?.trim();
    final nextId = (trimmed == null || trimmed.isEmpty || trimmed == 'local')
        ? null
        : trimmed;
    final nextName = nextId == null ? '' : (name?.trim() ?? nextId);
    final nextStatus = nextId == null
        ? RemoteNodeStatus.disconnected
        : (status ?? RemoteNodeStatus.connected);
    if (_activeRemoteNodeId == nextId &&
        _activeRemoteNodeName == nextName &&
        _activeRemoteNodeStatus == nextStatus) {
      return;
    }
    _activeRemoteNodeId = nextId;
    _activeRemoteNodeName = nextName;
    _activeRemoteNodeStatus = nextStatus;
    if (_endpoint != null) {
      _data = DesktopData(_effectiveEndpoint(_endpoint!));
    }
    notifyListeners();
  }

  void _clearActiveRemoteNodeState() {
    _activeRemoteNodeId = null;
    _activeRemoteNodeName = '';
    _activeRemoteNodeStatus = RemoteNodeStatus.disconnected;
  }

  void _ensureLatencyTimer() {
    if (_disposed || !_foreground || !state.connected) return;
    _latencyTimer ??= Timer.periodic(
      const Duration(seconds: 30),
      (_) => unawaited(probeLatencyOnce()),
    );
  }

  void _stopLatencyProbe({bool clearValue = false}) {
    _latencyTimer?.cancel();
    _latencyTimer = null;
    if (clearValue && _latencyMs != null) {
      _latencyMs = null;
    }
  }

  /// 单飞探测当前所连 Gateway `/healthz` RTT（3s 超时，不并发叠加）。
  Future<void> probeLatencyOnce() async {
    if (_disposed || _latencyInFlight) return;
    final endpoint = _endpoint;
    if (endpoint == null || !state.connected) return;
    _latencyInFlight = true;
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 3);
    final sw = Stopwatch()..start();
    try {
      final uri = GatewayEndpoint.healthUri(endpoint.baseUrl);
      final req = await client.getUrl(uri).timeout(const Duration(seconds: 3));
      if (endpoint.token.trim().isNotEmpty) {
        req.headers.set('Authorization', 'Bearer ${endpoint.token.trim()}');
      }
      final res = await req.close().timeout(const Duration(seconds: 3));
      final body = await res
          .transform(utf8.decoder)
          .join()
          .timeout(const Duration(seconds: 3));
      sw.stop();
      if (_disposed || !identical(_endpoint, endpoint)) return;
      String nextVersion = _gatewayVersion;
      if (body.trim().isNotEmpty) {
        try {
          final parsed = jsonDecode(body);
          if (parsed is Map && parsed['gatewayVersion'] is String) {
            final v = (parsed['gatewayVersion'] as String).trim();
            if (v.isNotEmpty) nextVersion = v;
          }
        } catch (_) {}
      }
      if (res.statusCode >= 200 && res.statusCode < 500) {
        final nextMs = sw.elapsedMilliseconds.clamp(1, 99999);
        final changed = nextMs != _latencyMs || nextVersion != _gatewayVersion;
        _latencyMs = nextMs;
        _gatewayVersion = nextVersion;
        if (changed) notifyListeners();
      }
    } catch (_) {
      // 探测超时或暂不可达时不覆盖主状态，由下一次健康检查更新
    } finally {
      _latencyInFlight = false;
      client.close(force: true);
    }
  }

  Future<void> _onSnapshot(GatewayWorkerSnapshot snapshot) {
    final generation = ++_generation;
    return _pendingSnapshot = _pendingSnapshot
        .catchError((Object _, StackTrace _) {})
        .then((_) async {
          if (_disposed || generation != _generation) return;
          // 以宿主的最新快照为准，避免异步 broadcast 流里积压的旧状态覆盖已就绪终态。
          final effectiveSnapshot = _supervisor.snapshot;
          final next = DesktopWorkerState(effectiveSnapshot);
          final config = next.connected
              ? await _supervisor.resolveEndpoint()
              : null;
          if (_disposed || generation != _generation) return;
          if (!identical(config, _endpoint)) {
            _endpoint = config;
            if (config == null) _clearActiveRemoteNodeState();
            _data = config == null ? null : DesktopData(_effectiveEndpoint(config));
          }
          if (next.connected && _foreground) {
            if (_latencyTimer == null) {
              unawaited(probeLatencyOnce());
              _ensureLatencyTimer();
            }
          } else {
            _stopLatencyProbe(clearValue: !next.connected);
          }
          if (state.label != next.label ||
              state.space != next.space ||
              state.address != next.address) {
            if (_history.length == 120) _history.removeAt(0);
            _history.add((
              time: DateTime.now(),
              label: '${next.space} · ${next.label}',
              address: next.address?.toString(),
            ));
          }
          if (next.connected && effectiveSnapshot.mode != null) {
            final mode = effectiveSnapshot.mode!;
            if (mode == GatewayWorkerMode.managed || next.address != null) {
              await _persistConnection(
                mode,
                next.address,
                isRemote: next.isRemote,
              );
            }
          }
          _state = next;
          notifyListeners();
        });
  }

  Future<void> connectOnLaunch() async {
    final saved = await _loadPersistedState();
    final url = Platform.environment['RCODEX_DESKTOP_ATTACH_URL'];
    if (url != null && url.isNotEmpty) {
      final envUri = GatewayEndpoint.normalizeBaseUri(url);
      final envToken = Platform.environment['RCODEX_DESKTOP_ATTACH_TOKEN'] ?? '';
      if (InternetAddress.tryParse(envUri.host)?.isLoopback == true) {
        await attach(url, envToken);
      } else {
        await connectRemote(url, envToken);
      }
      return;
    }
    if (saved != null &&
        saved.mode == GatewayWorkerMode.attached &&
        saved.address != null) {
      // 上次明确直连外部/远程 Gateway 时不自动拉起内置 Worker，避免端口或数据冲突。
      if (saved.isRemote) {
        final matched = _findProfileByIdOrUrl(
          id: saved.activeRemoteProfileId,
          url: saved.address!.toString(),
        );
        await connectRemote(
          saved.address!.toString(),
          matched?.token ??
              (Platform.environment['RCODEX_DESKTOP_ATTACH_TOKEN'] ?? ''),
          profileId: matched?.id,
          username: matched?.username ?? '',
        );
      } else {
        await attach(
          saved.address!.toString(),
          Platform.environment['RCODEX_DESKTOP_ATTACH_TOKEN'] ?? '',
        );
      }
      return;
    }
    await start();
  }

  DesktopRemoteGatewayProfile? _findProfileByIdOrUrl({
    String? id,
    String? url,
  }) {
    if (id != null && id.isNotEmpty) {
      for (final item in _remoteProfiles) {
        if (item.id == id) return item;
      }
    }
    if (url != null && url.isNotEmpty) {
      for (final item in _remoteProfiles) {
        if (item.baseUrl == url) return item;
      }
    }
    return null;
  }

  Future<
    ({
      GatewayWorkerMode mode,
      Uri? address,
      bool isRemote,
      String? activeRemoteProfileId,
    })?
  >
  _loadPersistedState() async {
    final file = connectionStorage;
    if (file == null) return null;
    try {
      if (!await file.exists()) return null;
      final decoded = jsonDecode(await file.readAsString());
      if (decoded is! Map<String, dynamic>) return null;

      final localConfig = decoded['localWorker'];
      if (localConfig is Map) {
        _allowLanShare = localConfig['allowLanShare'] == true;
        final portVal = localConfig['fixedPort'] ?? localConfig['preferredPort'];
        if (portVal is int && portVal >= 0 && portVal <= 65535) {
          _fixedPort = portVal;
        }
        final customName = localConfig['displayName']?.toString().trim() ?? '';
        _localSpaceName = customName.isEmpty ? null : customName;
        _localAuthUsername =
            localConfig['authUsername']?.toString().trim() ?? '';
      }

      final tokensById = await _readCredentialMap();
      _localSharedToken = tokensById[_localTokenCredentialKey]?.trim() ?? '';
      _localAuthPassword =
          tokensById[_localPasswordCredentialKey]?.trim() ?? '';
      final rawProfiles = decoded['remoteProfiles'];
      if (rawProfiles is List) {
        _remoteProfiles.clear();
        for (final entry in rawProfiles.whereType<Map>()) {
          final map = entry.cast<String, dynamic>();
          final id = map['id']?.toString().trim() ?? '';
          final rawBase = map['baseUrl']?.toString().trim() ?? '';
          if (id.isEmpty || rawBase.isEmpty) continue;
          final profile = DesktopRemoteGatewayProfile.fromJson(
            map,
            token: tokensById[id] ?? '',
          );
          _remoteProfiles.add(profile);
          if (_remoteProfiles.length >= maxRemoteProfiles) break;
        }
      }
      final savedActiveId = decoded['activeRemoteProfileId']
          ?.toString()
          .trim();
      _activeRemoteProfileId =
          savedActiveId != null && savedActiveId.isNotEmpty
          ? savedActiveId
          : null;

      final rawMode = decoded['mode'];
      final isRemote = decoded['isRemote'] == true;
      final mode = switch (rawMode) {
        'attached' => GatewayWorkerMode.attached,
        'remote' => GatewayWorkerMode.attached,
        'managed' => GatewayWorkerMode.managed,
        _ => null,
      };
      if (mode == null) return null;
      final rawAddress = decoded['address'];
      final Uri? address;
      if (rawAddress is String) {
        address = (isRemote || rawMode == 'remote')
            ? _normalizeRemoteRoot(rawAddress)
            : _normalizeLoopbackRoot(rawAddress);
      } else {
        address = null;
      }
      if (mode == GatewayWorkerMode.attached && address == null) {
        return null;
      }
      return (
        mode: mode,
        address: address,
        isRemote: isRemote || rawMode == 'remote',
        activeRemoteProfileId: _activeRemoteProfileId,
      );
    } catch (_) {
      return null;
    }
  }

  Future<Map<String, String>> _readCredentialMap() async {
    final credFile = _effectiveCredentialsFile;
    if (credFile == null) return const {};
    try {
      if (!await credFile.exists()) return const {};
      final decoded = jsonDecode(await credFile.readAsString());
      if (decoded is! Map) return const {};
      return {
        for (final entry in decoded.entries)
          if (entry.key is String && entry.value is String)
            entry.key as String: entry.value as String,
      };
    } catch (_) {
      return const {};
    }
  }

  Future<void> _persistCredentials() {
    final credFile = _effectiveCredentialsFile;
    if (credFile == null || _disposed) return Future<void>.value();
    final map = <String, String>{
      for (final profile in _remoteProfiles)
        if (profile.token.isNotEmpty) profile.id: profile.token,
      if (_localSharedToken.isNotEmpty)
        _localTokenCredentialKey: _localSharedToken,
      if (_localAuthPassword.isNotEmpty)
        _localPasswordCredentialKey: _localAuthPassword,
    };
    return _credWriteQueue = _credWriteQueue.then((_) async {
      await credFile.parent.create(recursive: true);
      await credFile.writeAsString(jsonEncode(map));
      if (!Platform.isWindows) {
        await Process.run('chmod', ['600', credFile.path]);
      }
    }).catchError((Object _, StackTrace _) {});
  }

  Future<void> _persistConnection(
    GatewayWorkerMode mode,
    Uri? address, {
    bool isRemote = false,
  }) {
    final file = connectionStorage;
    if (file == null || _disposed) return Future<void>.value();
    final Uri? safeAddress;
    if (address == null) {
      safeAddress = null;
    } else if (isRemote) {
      safeAddress = _normalizeRemoteRoot(address.toString());
    } else {
      safeAddress = _normalizeLoopbackRoot(address.toString());
    }
    if (mode == GatewayWorkerMode.attached && safeAddress == null) {
      return Future<void>.value();
    }
    // 仅持久化连接模式、节点元数据与地址，严禁将 token 明文写入 connectionStorage。
    final payload = jsonEncode(<String, Object?>{
      'mode': mode.name,
      if (isRemote) 'isRemote': true,
      if (safeAddress != null) 'address': safeAddress.toString(),
      if (_activeRemoteProfileId != null)
        'activeRemoteProfileId': _activeRemoteProfileId,
      if (_allowLanShare ||
          _fixedPort > 0 ||
          _localSpaceName != null ||
          _localAuthUsername.isNotEmpty)
        'localWorker': {
          'allowLanShare': _allowLanShare,
          'fixedPort': _fixedPort,
          'preferredPort': _fixedPort,
          if (_localSpaceName != null) 'displayName': _localSpaceName,
          if (_localAuthUsername.isNotEmpty)
            'authUsername': _localAuthUsername,
        },
      if (_remoteProfiles.isNotEmpty)
        'remoteProfiles': [
          for (final profile in _remoteProfiles) profile.toPublicJson(),
        ],
    });
    return _connWriteQueue = _connWriteQueue.then((_) async {
      await file.parent.create(recursive: true);
      await file.writeAsString(payload);
    }).catchError((Object _, StackTrace _) {});
  }

  static Uri? _normalizeRemoteRoot(String raw) {
    try {
      return GatewayEndpoint.normalizeBaseUri(raw);
    } catch (_) {
      return null;
    }
  }

  static Uri? _normalizeLoopbackRoot(String raw) {
    final uri = Uri.tryParse(raw.trim());
    if (uri == null ||
        (uri.scheme != 'http' && uri.scheme != 'https') ||
        !uri.hasAuthority ||
        uri.userInfo.isNotEmpty ||
        uri.path.isNotEmpty ||
        uri.hasQuery ||
        uri.hasFragment) {
      return null;
    }
    if (InternetAddress.tryParse(uri.host)?.isLoopback != true) {
      return null;
    }
    return Uri(
      scheme: uri.scheme,
      host: uri.host,
      port: uri.hasPort ? uri.port : null,
    );
  }

  /// 设置或重置本机空间显示名称（留空则恢复「本机工作区」）。
  Future<void> setLocalSpaceName(String name) async {
    final trimmed = name.trim();
    final next = trimmed.isEmpty ? null : trimmed;
    if (next == _localSpaceName) return;
    _localSpaceName = next;
    await _persistConnection(
      state.attached ? GatewayWorkerMode.attached : GatewayWorkerMode.managed,
      state.address,
      isRemote: state.isRemote,
    );
    if (!_disposed) notifyListeners();
  }

  Future<bool> start() => _run(() async {
    _activeRemoteProfileId = null;
    _clearActiveRemoteNodeState();
    _stopLatencyProbe(clearValue: true);
    final config = await _startManagedWithLocalConfig();
    await _persistConnection(
      GatewayWorkerMode.managed,
      _normalizeLoopbackRoot(config.baseUrl),
    );
  });
  Future<bool> stop() => _run(() async {
    _clearActiveRemoteNodeState();
    _stopLatencyProbe(clearValue: true);
    await _supervisor.stop();
  });
  Future<bool> restart() => _run(() async {
    if (!state.managed || !state.connected) return;
    _clearActiveRemoteNodeState();
    _stopLatencyProbe(clearValue: true);
    await _supervisor.stop();
    final config = await _startManagedWithLocalConfig();
    await _persistConnection(
      GatewayWorkerMode.managed,
      _normalizeLoopbackRoot(config.baseUrl),
    );
  });
  Future<bool> attach(String url, String token) => _run(() async {
    _activeRemoteProfileId = null;
    _clearActiveRemoteNodeState();
    _stopLatencyProbe(clearValue: true);
    final config = await _supervisor.attach(
      AuthConfig(baseUrl: url, username: '', token: token),
    );
    await _persistConnection(
      GatewayWorkerMode.attached,
      _normalizeLoopbackRoot(config.baseUrl),
    );
  });

  /// 探测远端 Gateway 地址连通性（不改变当前活跃连接）。
  Future<bool> testRemoteConnection(String baseUrl) =>
      _supervisor.probeHealth(baseUrl);

  /// 保存或更新远程 Gateway 节点配置（上限 20 条，按更新时间淘汰最旧记录）。
  Future<DesktopRemoteGatewayProfile> saveRemoteProfile({
    String? id,
    required String name,
    required String baseUrl,
    String username = '',
    String token = '',
  }) async {
    final normalizedUrl = GatewayEndpoint.normalizeBaseUrl(baseUrl);
    final profileId = (id != null && id.trim().isNotEmpty)
        ? id.trim()
        : 'remote-${DateTime.now().microsecondsSinceEpoch}';
    final displayName = name.trim().isEmpty ? normalizedUrl : name.trim();
    final profile = DesktopRemoteGatewayProfile(
      id: profileId,
      name: displayName,
      baseUrl: normalizedUrl,
      username: username.trim(),
      token: token,
      updatedAt: DateTime.now().toUtc(),
    );
    _remoteProfiles.removeWhere((item) => item.id == profileId);
    _remoteProfiles.insert(0, profile);
    if (_remoteProfiles.length > maxRemoteProfiles) {
      _remoteProfiles.removeRange(maxRemoteProfiles, _remoteProfiles.length);
    }
    await Future.wait([
      _persistCredentials(),
      _persistConnection(
        state.attached ? GatewayWorkerMode.attached : GatewayWorkerMode.managed,
        state.address,
        isRemote: state.isRemote,
      ),
    ]);
    if (!_disposed) notifyListeners();
    return profile;
  }

  /// 删除远程 Gateway 节点配置与凭据。
  Future<bool> removeRemoteProfile(String id) async {
    final before = _remoteProfiles.length;
    _remoteProfiles.removeWhere((item) => item.id == id);
    if (_remoteProfiles.length == before) return false;
    if (_activeRemoteProfileId == id) _activeRemoteProfileId = null;
    await Future.wait([
      _persistCredentials(),
      _persistConnection(
        state.attached ? GatewayWorkerMode.attached : GatewayWorkerMode.managed,
        state.address,
        isRemote: state.isRemote,
      ),
    ]);
    if (!_disposed) notifyListeners();
    return true;
  }

  /// 配置本地内置 Worker 局域网共享开关（与固定端口及 frp 凭据完全解耦）。
  Future<bool> setLocalLanShare({
    required bool enabled,
    int? port,
  }) => updateLocalWorkerAccess(
    allowLanShare: enabled,
    fixedPort: port,
  );

  /// 更新本机内置 Worker 固定端口（0 为随机）、持久化凭据（Token/账号密码）与局域网监听开关，并按需平滑重启。
  /// 若新端口或配置启动失败，自动回滚旧配置并恢复原有工作区连接，同时保留可读错误原因。
  Future<bool> updateLocalWorkerAccess({
    int? fixedPort,
    bool? allowLanShare,
    String? sharedToken,
    String? authUsername,
    String? authPassword,
  }) => _run(() async {
    if (fixedPort != null && (fixedPort < 0 || fixedPort > 65535)) {
      throw ArgumentError.value(fixedPort, 'fixedPort', '端口号须在 0~65535 之间');
    }
    final prevAllowLan = _allowLanShare;
    final prevFixedPort = _fixedPort;
    final prevToken = _localSharedToken;
    final prevUsername = _localAuthUsername;
    final prevPassword = _localAuthPassword;

    if (allowLanShare != null) _allowLanShare = allowLanShare;
    if (fixedPort != null) _fixedPort = fixedPort;
    if (sharedToken != null) _localSharedToken = sharedToken.trim();
    if (authUsername != null) _localAuthUsername = authUsername.trim();
    if (authPassword != null) _localAuthPassword = authPassword.trim();

    if (state.managed && state.connected) {
      await _supervisor.stop();
      try {
        final config = await _startManagedWithLocalConfig();
        await Future.wait([
          _persistCredentials(),
          _persistConnection(
            GatewayWorkerMode.managed,
            _normalizeLoopbackRoot(config.baseUrl),
          ),
        ]);
      } catch (_) {
        _allowLanShare = prevAllowLan;
        _fixedPort = prevFixedPort;
        _localSharedToken = prevToken;
        _localAuthUsername = prevUsername;
        _localAuthPassword = prevPassword;
        try {
          await _startManagedWithLocalConfig();
        } catch (_) {
          // 回滚启动失败时由外层错误态暴露。
        }
        rethrow;
      }
    } else {
      await Future.wait([
        _persistCredentials(),
        _persistConnection(
          state.attached
              ? GatewayWorkerMode.attached
              : GatewayWorkerMode.managed,
          state.address,
          isRemote: state.isRemote,
        ),
      ]);
    }
  });

  /// 切换到远程 Gateway（先停止当前本机 Worker / 连接；失败时自动回滚至上一可用连接）。
  Future<bool> connectRemote(
    String url,
    String token, {
    String? profileId,
    String? profileName,
    String username = '',
  }) => _run(() async {
    final normalizedUrl = GatewayEndpoint.normalizeBaseUrl(url);
    final prevManaged =
        state.managed && (state.connected || state.usesBuiltinWorker);
    final prevAttached =
        state.attached && (state.connected || _endpoint != null);
    final prevEndpoint = _endpoint;
    final prevIsRemote = state.isRemote;
    final prevProfileId = _activeRemoteProfileId;
    _clearActiveRemoteNodeState();
    _stopLatencyProbe(clearValue: true);

    if (state.hasActiveConnection || state.managed || state.attached) {
      await _supervisor.stop();
    }

    try {
      final config = await _supervisor.connectRemote(
        AuthConfig(
          baseUrl: normalizedUrl,
          username: username.trim(),
          token: token,
        ),
      );
      String? effectiveProfileId = profileId?.trim().isNotEmpty == true
          ? profileId!.trim()
          : null;
      if (profileName != null && profileName.trim().isNotEmpty ||
          effectiveProfileId != null) {
        final saved = await saveRemoteProfile(
          id: effectiveProfileId,
          name: profileName ?? normalizedUrl,
          baseUrl: normalizedUrl,
          username: username,
          token: token,
        );
        effectiveProfileId = saved.id;
      }
      _activeRemoteProfileId = effectiveProfileId;
      await _persistConnection(
        GatewayWorkerMode.attached,
        Uri.parse(config.baseUrl),
        isRemote: InternetAddress.tryParse(Uri.parse(config.baseUrl).host)
                ?.isLoopback !=
            true,
      );
    } catch (error) {
      _lastConnectionError = '$error';
      _activeRemoteProfileId = prevProfileId;
      await _rollbackConnection(
        prevManaged: prevManaged,
        prevAttached: prevAttached,
        prevEndpoint: prevEndpoint,
        prevIsRemote: prevIsRemote,
      );
      rethrow;
    }
  });

  /// 通过已保存的远程节点 ID 建立连接。
  Future<bool> connectRemoteProfile(String profileId) async {
    final matched = _findProfileByIdOrUrl(id: profileId);
    if (matched == null) return false;
    return connectRemote(
      matched.baseUrl,
      matched.token,
      profileId: matched.id,
      profileName: matched.name,
      username: matched.username,
    );
  }

  /// 从远程或外接模式切回本机内置 Worker；若本机启动失败则自动回滚上一可用连接。
  Future<bool> switchToLocalWorker() => _run(() async {
    final prevAttached =
        state.attached && (state.connected || _endpoint != null);
    final prevEndpoint = _endpoint;
    final prevIsRemote = state.isRemote;
    final prevProfileId = _activeRemoteProfileId;
    _clearActiveRemoteNodeState();
    _stopLatencyProbe(clearValue: true);

    if (state.hasActiveConnection || state.managed || state.attached) {
      await _supervisor.stop();
    }

    try {
      _activeRemoteProfileId = null;
      final config = await _startManagedWithLocalConfig();
      await _persistConnection(
        GatewayWorkerMode.managed,
        _normalizeLoopbackRoot(config.baseUrl),
      );
    } catch (error) {
      _lastConnectionError = '$error';
      _activeRemoteProfileId = prevProfileId;
      if (prevAttached && prevEndpoint != null) {
        await _rollbackConnection(
          prevManaged: false,
          prevAttached: true,
          prevEndpoint: prevEndpoint,
          prevIsRemote: prevIsRemote,
        );
      }
      rethrow;
    }
  });

  Future<void> _rollbackConnection({
    required bool prevManaged,
    required bool prevAttached,
    required AuthConfig? prevEndpoint,
    required bool prevIsRemote,
  }) async {
    try {
      if (_supervisor.snapshot.status != GatewayWorkerStatus.stopped) {
        await _supervisor.stop();
      }
      if (prevManaged) {
        await _startManagedWithLocalConfig();
      } else if (prevAttached && prevEndpoint != null) {
        if (prevIsRemote) {
          await _supervisor.connectRemote(prevEndpoint);
        } else {
          await _supervisor.attach(prevEndpoint);
        }
      }
    } catch (_) {
      // 回滚失败时保留当前安全停止状态并由外层返回 false。
    }
  }

  Future<bool> _run(Future<void> Function() action) async {
    if (busy || _disposed) return false;
    _operating = true;
    _dataInUse = false;
    _portInUse = null;
    _conflictAddress = null;
    _lastConnectionError = null;
    notifyListeners();
    try {
      await action();
      return true;
    } on GatewayDataInUse catch (error) {
      _dataInUse = true;
      _conflictAddress = error.address;
      _lastConnectionError = error.address != null
          ? '已有外部 Gateway 正在使用同一数据目录（${error.address}），请先连接或停止该服务。'
          : '已有另一个 Gateway 进程正在使用当前数据目录。';
      return false;
    } on GatewayPortInUse catch (error) {
      _portInUse = error.port;
      _conflictAddress = error.address;
      _lastConnectionError = error.address != null
          ? '固定端口 ${error.port} 已被外部 Gateway（${error.address}）占用，请更换端口或直连该服务。'
          : '固定端口 ${error.port} 已被其他程序占用，请更换端口后重试。';
      return false;
    } on ArgumentError catch (error) {
      _lastConnectionError = error.message?.toString() ?? '$error';
      return false;
    } catch (error) {
      _lastConnectionError ??= '$error';
      return false;
    } finally {
      var synced = _onSnapshot(_supervisor.snapshot);
      await synced.catchError((Object _, StackTrace _) {});
      while (!identical(synced, _pendingSnapshot)) {
        synced = _pendingSnapshot;
        await synced.catchError((Object _, StackTrace _) {});
      }
      _operating = false;
      if (!_disposed) notifyListeners();
    }
  }

  Future<void> shutdown() => _shutdown ??= (() async {
    _stopLatencyProbe(clearValue: true);
    await _pendingSnapshot.catchError((Object _, StackTrace _) {});
    await Future.wait([
      _connWriteQueue,
      _credWriteQueue,
      _supervisor.dispose(),
    ]);
  })().catchError((Object _) {
    // 正常停止失败时，宿主仍会通过 stdin 哨兵或 Job Object 回收 Worker。
  });

  @override
  void dispose() {
    _disposed = true;
    unawaited(_subscription.cancel());
    unawaited(shutdown());
    super.dispose();
  }
}
