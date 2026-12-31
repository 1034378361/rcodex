/// 平台通用声明式 UI 风格包模型（1:1 对齐 Gateway `ui-style-packs-store.ts`）。
library;

const int kUiStylePackMaxBytes = 16 * 1024;
const int kUiStylePackMaxCustomCount = 16;

const List<String> kOfficialUiStylePackIds = <String>[
  'default',
  'warm-paper',
  'geek-deep-space',
  'high-contrast',
];

class UiStylePackPalette {
  const UiStylePackPalette({
    required this.background,
    required this.surface,
    required this.surfaceMuted,
    required this.foreground,
    required this.foregroundMuted,
    required this.primary,
    required this.primaryForeground,
    required this.border,
  });

  final String background;
  final String surface;
  final String surfaceMuted;
  final String foreground;
  final String foregroundMuted;
  final String primary;
  final String primaryForeground;
  final String border;

  static const List<String> requiredColorKeys = <String>[
    'background',
    'surface',
    'surfaceMuted',
    'foreground',
    'foregroundMuted',
    'primary',
    'primaryForeground',
    'border',
  ];

  /// 严格校验并解析色板：缺任一必填色键或为空字符串显式抛 [FormatException] 拒收。
  factory UiStylePackPalette.fromJson(Map<String, dynamic> json) {
    String req(String key) {
      final raw = json[key];
      final val = raw is String ? raw.trim() : '';
      if (val.isEmpty) {
        throw FormatException('UI 风格包色板缺少必填键：$key');
      }
      return val;
    }

    return UiStylePackPalette(
      background: req('background'),
      surface: req('surface'),
      surfaceMuted: req('surfaceMuted'),
      foreground: req('foreground'),
      foregroundMuted: req('foregroundMuted'),
      primary: req('primary'),
      primaryForeground: req('primaryForeground'),
      border: req('border'),
    );
  }

  Map<String, dynamic> toJson() => {
    'background': background,
    'surface': surface,
    'surfaceMuted': surfaceMuted,
    'foreground': foreground,
    'foregroundMuted': foregroundMuted,
    'primary': primary,
    'primaryForeground': primaryForeground,
    'border': border,
  };
}

class UiStylePackModel {
  const UiStylePackModel({
    required this.schemaVersion,
    required this.id,
    required this.name,
    this.author,
    this.description,
    this.density = 'default',
    this.radius = 'default',
    this.fontPreset = 'system-cn',
    required this.light,
    required this.dark,
    this.builtin = false,
  });

  final int schemaVersion;
  final String id;
  final String name;
  final String? author;
  final String? description;
  final String density;
  final String radius;
  final String fontPreset;
  final UiStylePackPalette light;
  final UiStylePackPalette dark;
  final bool builtin;

  bool get isDefault => id == 'default';

  factory UiStylePackModel.fromJson(
    Map<String, dynamic> json, {
    bool builtin = false,
  }) {
    final tokens = json['tokens'] is Map
        ? (json['tokens'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final lightMap = tokens['light'] is Map
        ? (tokens['light'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final darkMap = tokens['dark'] is Map
        ? (tokens['dark'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final id = json['id']?.toString().trim() ?? '';
    return UiStylePackModel(
      schemaVersion: (json['schemaVersion'] as num?)?.toInt() ?? 1,
      id: id,
      name: json['name']?.toString().trim() ?? id,
      author: json['author']?.toString().trim(),
      description: json['description']?.toString().trim(),
      density: json['density']?.toString().trim() ?? 'default',
      radius: json['radius']?.toString().trim() ?? 'default',
      fontPreset: json['fontPreset']?.toString().trim() ?? 'system-cn',
      light: UiStylePackPalette.fromJson(lightMap),
      dark: UiStylePackPalette.fromJson(darkMap),
      builtin: builtin || kOfficialUiStylePackIds.contains(id),
    );
  }

  Map<String, dynamic> toJson() => {
    'schemaVersion': schemaVersion,
    'id': id,
    'name': name,
    if (author != null && author!.isNotEmpty) 'author': author,
    if (description != null && description!.isNotEmpty)
      'description': description,
    'density': density,
    'radius': radius,
    'fontPreset': fontPreset,
    'tokens': {
      'light': light.toJson(),
      'dark': dark.toJson(),
    },
  };
}

class UiStylePackListResponse {
  const UiStylePackListResponse({
    required this.activePackId,
    this.customPacks = const [],
    this.maxCustomPacks = kUiStylePackMaxCustomCount,
  });

  final String activePackId;
  final List<UiStylePackModel> customPacks;
  final int maxCustomPacks;

  factory UiStylePackListResponse.fromJson(Map<String, dynamic> json) {
    final raw = json['customPacks'];
    final custom = raw is List
        ? raw
              .whereType<Map>()
              .map(
                (e) => UiStylePackModel.fromJson(e.cast<String, dynamic>()),
              )
              .where((p) => p.id.isNotEmpty)
              .toList(growable: false)
        : const <UiStylePackModel>[];
    final active = json['activePackId']?.toString().trim() ?? 'default';
    return UiStylePackListResponse(
      activePackId: active.isEmpty ? 'default' : active,
      customPacks: List<UiStylePackModel>.unmodifiable(custom),
      maxCustomPacks:
          (json['maxCustomPacks'] as num?)?.toInt() ??
          kUiStylePackMaxCustomCount,
    );
  }
}

class UiStylePackImportResult {
  const UiStylePackImportResult({
    required this.pack,
    required this.activePackId,
    this.warnings = const [],
  });

  final UiStylePackModel pack;
  final String activePackId;
  final List<String> warnings;

  factory UiStylePackImportResult.fromJson(Map<String, dynamic> json) {
    final packMap = json['pack'] is Map
        ? (json['pack'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final rawWarnings = json['warnings'];
    return UiStylePackImportResult(
      pack: UiStylePackModel.fromJson(packMap),
      activePackId: json['activePackId']?.toString().trim() ?? 'default',
      warnings: rawWarnings is List
          ? rawWarnings.map((e) => e.toString()).toList(growable: false)
          : const [],
    );
  }
}
