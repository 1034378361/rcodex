/// 团队配置包备份协议模型（对齐 Gateway `/office/pack/export|inspect|apply`）。
library;

const int kSettingsPackMinPassphraseLength = 6;

class OfficePackDiffSummaryModel {
  const OfficePackDiffSummaryModel({
    this.hotwordsAdded = const [],
    this.hotwordsKept = const [],
    this.templatesAdded = const [],
    this.templatesUpdated = const [],
    this.botsAffected = const [],
    this.masterTemplates = const [],
  });

  final List<String> hotwordsAdded;
  final List<String> hotwordsKept;
  final List<String> templatesAdded;
  final List<String> templatesUpdated;
  final List<String> botsAffected;
  final List<String> masterTemplates;

  factory OfficePackDiffSummaryModel.fromJson(Map<String, dynamic> json) {
    List<String> list(String key) => json[key] is List
        ? (json[key] as List)
              .map((e) => e.toString().trim())
              .where((e) => e.isNotEmpty)
              .toList(growable: false)
        : const [];
    return OfficePackDiffSummaryModel(
      hotwordsAdded: list('hotwordsAdded'),
      hotwordsKept: list('hotwordsKept'),
      templatesAdded: list('templatesAdded'),
      templatesUpdated: list('templatesUpdated'),
      botsAffected: list('botsAffected'),
      masterTemplates: list('masterTemplates'),
    );
  }
}

class OfficePackExportResultModel {
  const OfficePackExportResultModel({
    required this.packType,
    required this.encrypted,
    required this.fileName,
    required this.sha256,
    required this.sizeBytes,
    required this.packData,
  });

  final String packType;
  final bool encrypted;
  final String fileName;
  final String sha256;
  final int sizeBytes;
  final String packData;

  factory OfficePackExportResultModel.fromJson(Map<String, dynamic> json) =>
      OfficePackExportResultModel(
        packType: json['packType']?.toString().trim() ?? 'assets_only',
        encrypted: json['encrypted'] == true,
        fileName: json['fileName']?.toString().trim() ?? 'rcodex-backup.rcodex-pack',
        sha256: json['sha256']?.toString().trim() ?? '',
        sizeBytes: json['sizeBytes'] is num
            ? (json['sizeBytes'] as num).round()
            : 0,
        packData: json['packData']?.toString() ?? '',
      );
}

class OfficePackCredentialImpactModel {
  const OfficePackCredentialImpactModel({
    this.included = false,
    this.willOverwriteExisting = false,
    this.maskedTargets = const [],
  });

  final bool included;
  final bool willOverwriteExisting;
  final List<String> maskedTargets;

  factory OfficePackCredentialImpactModel.fromJson(Map<String, dynamic> json) =>
      OfficePackCredentialImpactModel(
        included: json['included'] == true,
        willOverwriteExisting: json['willOverwriteExisting'] == true,
        maskedTargets: json['maskedTargets'] is List
            ? (json['maskedTargets'] as List)
                  .map((e) => e.toString().trim())
                  .where((e) => e.isNotEmpty)
                  .toList(growable: false)
            : const [],
      );
}

class OfficePackInspectResultModel {
  const OfficePackInspectResultModel({
    required this.previewToken,
    required this.packType,
    required this.encrypted,
    required this.diff,
    required this.credentialImpact,
    this.warnings = const [],
    this.expiresAt = '',
  });

  final String previewToken;
  final String packType;
  final bool encrypted;
  final OfficePackDiffSummaryModel diff;
  final OfficePackCredentialImpactModel credentialImpact;
  final List<String> warnings;
  final String expiresAt;

  factory OfficePackInspectResultModel.fromJson(Map<String, dynamic> json) =>
      OfficePackInspectResultModel(
        previewToken: json['previewToken']?.toString().trim() ?? '',
        packType: json['packType']?.toString().trim() ?? 'assets_only',
        encrypted: json['encrypted'] == true,
        diff: json['diff'] is Map
            ? OfficePackDiffSummaryModel.fromJson(
                Map<String, dynamic>.from(json['diff'] as Map),
              )
            : const OfficePackDiffSummaryModel(),
        credentialImpact: json['credentialImpact'] is Map
            ? OfficePackCredentialImpactModel.fromJson(
                Map<String, dynamic>.from(json['credentialImpact'] as Map),
              )
            : const OfficePackCredentialImpactModel(),
        warnings: json['warnings'] is List
            ? (json['warnings'] as List)
                  .map((e) => e.toString().trim())
                  .where((e) => e.isNotEmpty)
                  .toList(growable: false)
            : const [],
        expiresAt: json['expiresAt']?.toString().trim() ?? '',
      );
}

class OfficePackApplyResultModel {
  const OfficePackApplyResultModel({
    required this.packType,
    this.credentialsApplied = false,
    this.credentialsPreserved = true,
    required this.diff,
  });

  final String packType;
  final bool credentialsApplied;
  final bool credentialsPreserved;
  final OfficePackDiffSummaryModel diff;

  factory OfficePackApplyResultModel.fromJson(Map<String, dynamic> json) =>
      OfficePackApplyResultModel(
        packType: json['packType']?.toString().trim() ?? 'assets_only',
        credentialsApplied: json['credentialsApplied'] == true,
        credentialsPreserved: json['credentialsPreserved'] != false,
        diff: json['diff'] is Map
            ? OfficePackDiffSummaryModel.fromJson(
                Map<String, dynamic>.from(json['diff'] as Map),
              )
            : const OfficePackDiffSummaryModel(),
      );
}

/// 导出配置包口令校验：换机完整备份（full）强制 ≥6 位口令。
String? validateSettingsPackExportPassphrase({
  required String mode,
  required String passphrase,
}) {
  if (mode != 'full') return null;
  if (passphrase.length < kSettingsPackMinPassphraseLength) {
    return '换机完整备份包含密钥，请设置至少 $kSettingsPackMinPassphraseLength 位加密口令';
  }
  return null;
}
