/// 本地文件浏览器分页目录页与常用快捷目录模型。
library;

import 'directory_entry.dart';

class FilesystemPlaceModel {
  const FilesystemPlaceModel({
    required this.id,
    required this.label,
    required this.path,
    this.kind = 'shortcut',
  });

  final String id;
  final String label;
  final String path;
  final String kind;

  factory FilesystemPlaceModel.fromJson(Map<String, dynamic> json) {
    final rawPath = json['path']?.toString().trim() ?? '';
    final rawLabel = json['label']?.toString().trim() ??
        json['name']?.toString().trim() ??
        '';
    return FilesystemPlaceModel(
      id: json['id']?.toString().trim().isNotEmpty == true
          ? json['id'].toString().trim()
          : rawPath,
      label: rawLabel.isNotEmpty ? rawLabel : rawPath,
      path: rawPath,
      kind: json['kind']?.toString().trim().isNotEmpty == true
          ? json['kind'].toString().trim()
          : 'shortcut',
    );
  }
}

class WorkspaceDirectoryPageModel {
  const WorkspaceDirectoryPageModel({
    required this.path,
    this.parentPath,
    required this.entries,
    required this.total,
    required this.offset,
    required this.limit,
    required this.hasMore,
    this.nextOffset,
    this.sort = 'name',
  });

  final String path;
  final String? parentPath;
  final List<DirectoryEntryModel> entries;
  final int total;
  final int offset;
  final int limit;
  final bool hasMore;
  final int? nextOffset;
  final String sort;

  factory WorkspaceDirectoryPageModel.fromJson(
    Map<String, dynamic> json, {
    String fallbackPath = '',
    int fallbackOffset = 0,
    int fallbackLimit = 200,
    String fallbackSort = 'name',
  }) {
    final rawEntries = json['entries'] as List? ?? const [];
    final entries = rawEntries
        .whereType<Map>()
        .map(
          (item) => DirectoryEntryModel.fromJson(item.cast<String, dynamic>()),
        )
        .toList(growable: false);
    final offset = _readInt(json['offset'], fallback: fallbackOffset);
    final limit = _readInt(json['limit'], fallback: fallbackLimit);
    final total = _readInt(json['total'], fallback: offset + entries.length);
    final hasMore = json['hasMore'] is bool
        ? json['hasMore'] as bool
        : (offset + entries.length < total);
    final rawNext = json['nextOffset'];
    final nextOffset = rawNext is num
        ? rawNext.toInt()
        : (hasMore ? offset + entries.length : null);
    return WorkspaceDirectoryPageModel(
      path: json['path']?.toString() ?? fallbackPath,
      parentPath: json['parentPath']?.toString(),
      entries: entries,
      total: total,
      offset: offset,
      limit: limit,
      hasMore: hasMore,
      nextOffset: nextOffset,
      sort: json['sort']?.toString().trim().isNotEmpty == true
          ? json['sort'].toString().trim()
          : fallbackSort,
    );
  }
}

int _readInt(Object? value, {int fallback = 0}) {
  if (value is int) return value;
  if (value is num && value.isFinite) return value.toInt();
  if (value is String) return int.tryParse(value.trim()) ?? fallback;
  return fallback;
}
