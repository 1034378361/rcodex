import 'package:rcodex_protocol/models/botgroup.dart';

typedef GroupStreamText = ({
  String id,
  String botId,
  String name,
  String text,
  String model,
  int seq,
  bool lead,
  bool truncated,
});

/// 每群一个缓冲，按首次可见顺序展示；正式消息结算后拒绝迟到增量。
class GroupStreamBuffer {
  final _active = <String, GroupStreamText>{};
  final _settled = <String>{};
  List<GroupStreamText> get rows =>
      _active.values.where((s) => s.text.trim().isNotEmpty).toList();
  void reset() {
    _active.clear();
    _settled.clear();
  }

  void settle(Iterable<BotGroupMessageModel> messages) {
    for (final m in messages) {
      final id = m.liveTurnId;
      if (id == null || id.isEmpty) continue;
      _active.remove(id);
      _settled.add(id);
      if (_settled.length > 64) _settled.remove(_settled.first);
    }
  }

  bool apply(Map<String, dynamic> data) {
    final id = data['turnId'], seq = data['seq'];
    if (id is! String || id.isEmpty || seq is! int || _settled.contains(id)) {
      return false;
    }
    final old = _active[id];
    if (data['mode'] == 'clear') {
      if (old != null && seq < old.seq) return false;
      return _active.remove(id) != null;
    }
    if (old != null && seq <= old.seq) return false;
    String field(String key, String? fallback) =>
        data[key] is String && (data[key] as String).isNotEmpty
        ? data[key] as String
        : fallback ?? '';
    final text = data['mode'] == 'append'
        ? (old?.text ?? '') + field('delta', null)
        : field('text', null);
    if (old?.text.trim().isEmpty == true && text.trim().isNotEmpty) {
      _active.remove(id);
    }
    // 与 Gateway 单轮可见正文缓冲上限保持一致，正式消息仍按原文渲染。
    const maxChars = 65536;
    _active[id] = (
      id: id,
      seq: seq,
      text: text.length > maxChars ? text.substring(0, maxChars) : text,
      truncated: data['truncated'] == true || text.length > maxChars,
      botId: field('botId', old?.botId),
      name: field('botName', old?.name),
      model: field('model', old?.model),
      lead: data['isLead'] == true || old?.lead == true,
    );
    return true;
  }
}
