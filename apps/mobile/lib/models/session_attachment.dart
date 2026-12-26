export 'package:rcodex_protocol/models/session_attachment.dart';

/// 单轮会话附件数量上限（与 Console / Gateway 统一对齐为 20）。
const int kMaxSessionAttachments = 20;

/// 单轮工作区文件引用上限（保持 5 个不变）。
const int kMaxWorkspaceFileRefs = 5;

/// 单个附件体积上限（20 MB）。
const int kMaxSingleAttachmentBytes = 20 * 1024 * 1024;

/// 单轮附件累计体积上限（100 MB，防移动端多附件选图/上传 OOM）。
const int kMaxTotalTurnAttachmentBytes = 100 * 1024 * 1024;

enum SessionAddAction { workspaceReference, album, camera, files }
