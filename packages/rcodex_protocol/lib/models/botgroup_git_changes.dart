/// 协作群消息底部「本轮修改」元数据模型（对齐 Gateway `meta.gitChanges`，绝不含 Diff 正文）。
class BotGroupGitChangeFileModel {
  const BotGroupGitChangeFileModel({
    required this.path,
    this.status = 'M',
    this.additions = 0,
    this.deletions = 0,
    this.committed = false,
  });

  final String path;
  final String status;
  final int additions;
  final int deletions;
  final bool committed;

  factory BotGroupGitChangeFileModel.fromJson(Map<String, dynamic> json) {
    final rawStatus = json['status']?.toString().trim().toUpperCase() ?? 'M';
    return BotGroupGitChangeFileModel(
      path: json['path']?.toString().trim() ?? '',
      status: rawStatus.isEmpty ? 'M' : rawStatus,
      additions: (json['additions'] as num?)?.toInt() ?? 0,
      deletions: (json['deletions'] as num?)?.toInt() ?? 0,
      committed: json['committed'] == true,
    );
  }
}

class BotGroupGitChangesMeta {
  const BotGroupGitChangesMeta({
    this.totalFiles = 0,
    this.additions = 0,
    this.deletions = 0,
    this.commitState = '',
    this.uncommittedCount = 0,
    this.attribution = 'verified',
    this.branch,
    this.shortHash,
    this.files = const [],
  });

  final int totalFiles;
  final int additions;
  final int deletions;
  final String commitState;
  final int uncommittedCount;
  final String attribution;
  final String? branch;
  final String? shortHash;
  final List<BotGroupGitChangeFileModel> files;

  bool get isUnverified => attribution == 'unverified';
  bool get hasUncommitted =>
      commitState == 'uncommitted' ||
      commitState == 'partial' ||
      uncommittedCount > 0;

  static BotGroupGitChangesMeta? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final rawFiles = json['files'];
    final files = rawFiles is List
        ? rawFiles
              .whereType<Map>()
              .map(
                (f) => BotGroupGitChangeFileModel.fromJson(
                  f.cast<String, dynamic>(),
                ),
              )
              .where((f) => f.path.isNotEmpty)
              .toList(growable: false)
        : const <BotGroupGitChangeFileModel>[];
    String? shortHash;
    final rawCommits = json['commits'];
    if (rawCommits is List && rawCommits.isNotEmpty && rawCommits.first is Map) {
      final first = rawCommits.first as Map;
      final h = (first['shortHash'] ?? first['hash'])?.toString().trim() ?? '';
      if (h.isNotEmpty) shortHash = h.length > 7 ? h.substring(0, 7) : h;
    }
    if (shortHash == null) {
      final headSha = json['headSha']?.toString().trim() ?? '';
      if (headSha.isNotEmpty) {
        shortHash = headSha.length > 7 ? headSha.substring(0, 7) : headSha;
      }
    }
    final totalFiles = (json['totalFiles'] as num?)?.toInt() ?? files.length;
    if (totalFiles <= 0 && files.isEmpty) return null;
    final rawBranch = json['branch']?.toString().trim();
    return BotGroupGitChangesMeta(
      totalFiles: totalFiles,
      additions: (json['additions'] as num?)?.toInt() ?? 0,
      deletions: (json['deletions'] as num?)?.toInt() ?? 0,
      commitState: json['commitState']?.toString().trim() ?? '',
      uncommittedCount: (json['uncommittedCount'] as num?)?.toInt() ?? 0,
      attribution: json['attribution']?.toString().trim() ?? 'verified',
      branch: (rawBranch != null && rawBranch.isNotEmpty) ? rawBranch : null,
      shortHash: shortHash,
      files: List<BotGroupGitChangeFileModel>.unmodifiable(files),
    );
  }
}
