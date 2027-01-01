part of 'botgroup_audit.dart';

typedef _AuditRow = ({
  String id,
  String kind,
  String title,
  String text,
  DateTime? at,
  String type,
  String status,
});

final _recallBlock = RegExp(
  r'<memory_context>[\s\S]*?</memory_context>|(?:^|\n)##\s*(?:记忆与项目索引|记忆召回|记忆检索|记忆上下文|Memory)[\s\S]*?(?=\n##\s|$)',
  caseSensitive: false,
);

List<_AuditRow> _auditRows(List events) {
  final rows = <String, _AuditRow>{};
  for (final entry in events.whereType<Map>().take(200)) {
    final message = entry['message'];
    if (message is! Map) continue;
    final at = DateTime.tryParse('${message['timestamp'] ?? entry['at']}');
    final payload = message['payload'] as Map? ?? const {};
    final json = payload['jsonPayload'] as Map?;
    final event = payload['eventType'];
    final delta =
        event == 'item/agentMessage/delta' ||
        event == 'item/reasoning/textDelta' ||
        event == 'item/reasoning/summaryTextDelta';
    if (delta) {
      final kind = event == 'item/agentMessage/delta' ? '回复' : '过程';
      final id = '${json?['itemId'] ?? json?['turnId'] ?? entry['seq']}:$kind';
      final text =
          '${rows[id]?.text ?? ''}${payload['chunk'] ?? json?['delta'] ?? payload['text'] ?? ''}';
      rows[id] = (
        id: id,
        kind: kind,
        at: at,
        type: 'reasoning',
        status: '',
        title: text.split('\n').first,
        text: text,
      );
      continue;
    }
    final items =
        payload['items'] as List? ??
        payload['entries'] as List? ??
        [json?['item'] ?? payload];
    for (final (index, item) in items.whereType<Map>().take(100).indexed) {
      final type =
          '${item['kind'] ?? item['type'] ?? item['role'] ?? event ?? message['type']}';
      final kind = switch (type) {
        'session-memory-citation' ||
        'session-memory-capture' ||
        'memory-capture' => '记忆',
        'system' || 'notice' || 'session-notice' || 'system-notice' => '系统提示',
        'error' || 'session-error' || 'turn/failed' => '错误',
        'user' ||
        'user-message' ||
        'userMessage' ||
        'session-user-input' ||
        'user-input' ||
        'session-input' => 'Prompt',
        'assistant' ||
        'assistant-message' ||
        'agentMessage' ||
        'assistantMessage' ||
        'message' ||
        'item/agentMessage/completed' ||
        'assistant_message' => '回复',
        _ => '过程',
      };
      final content = item['content'];
      final text =
          (item['text'] ??
                  item['note'] ??
                  item['error'] ??
                  item['prompt'] ??
                  message['text'] ??
                  message['prompt'] ??
                  item['message'] ??
                  item['summary'] ??
                  item['command'] ??
                  item['output'] ??
                  json?['text'] ??
                  item['chunk'] ??
                  (content is List
                      ? content
                            .map((part) => part is Map ? part['text'] : part)
                            .join('\n')
                      : content) ??
                  item['detail'] ??
                  item['title'] ??
                  '')
              .toString()
              .trim();
      if (text.isEmpty) continue;
      final eventId = entry['seq'] ?? entry['sequence'] ?? rows.length;
      final id =
          '${item['itemId'] ?? item['id'] ?? json?['itemId'] ?? '$eventId:$index'}:$kind';
      rows[id] = (
        id: id,
        kind: kind,
        at: at,
        type: type,
        status: '${item['status'] ?? ''}',
        title: '${item['title'] ?? item['name'] ?? text.split('\n').first}',
        text: text,
      );
    }
  }
  return rows.values.toList();
}
