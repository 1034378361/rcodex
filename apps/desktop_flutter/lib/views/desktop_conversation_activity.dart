import 'dart:convert';

import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/services/gateway_endpoint.dart';

import '../gateway/desktop_data.dart';

typedef DesktopActivityCount = ({int pending, bool running});

Future<Map<String, dynamic>> desktopConversationRequest(
  DesktopData data,
  String path, {
  Map<String, String>? query,
  Map<String, dynamic>? body,
}) async {
  final uri = GatewayEndpoint.buildHttpUri(
    data.endpoint,
    path,
    queryParameters: query,
  );
  final client = data.api.environment.httpClient;
  final headers = {
    'Authorization': 'Bearer ${data.endpoint.token}',
    'Content-Type': 'application/json',
  };
  final response =
      await (body == null
              ? client.get(uri, headers: headers)
              : client.post(uri, headers: headers, body: jsonEncode(body)))
          .timeout(const Duration(seconds: 12));
  if (response.statusCode != 200) {
    throw StateError('请求失败（${response.statusCode}）');
  }
  return jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
}

// 导航与智能体列表共用在途请求；旧协议模型未保留主对话审批数，须在转换前读取。
final _botLoads = Expando<Future<List<TaskBotModel>>>();
Future<List<TaskBotModel>> desktopActivityBots(DesktopData data) {
  return _botLoads[data] ??= desktopConversationRequest(data, '/taskbots')
      .then((result) {
        final rows = result['bots'] as List;
        return sortTaskBotsLikeConsole([
          for (final row in rows.whereType<Map<String, dynamic>>())
            TaskBotModel.fromJson({...row, 'stats': _botStats(row)}),
        ]);
      })
      .whenComplete(() => _botLoads[data] = null);
}

int _count(Object? value) => value is num && value > 0 ? value.toInt() : 0;

Map<String, dynamic> _botStats(Map<String, dynamic> bot) {
  final stats = bot['stats'] as Map? ?? const {};
  return {
    ...stats.cast<String, dynamic>(),
    'awaitingConfirmation':
        _count(stats['awaitingConfirmation']) +
        _count(stats['pendingApprovalCount']),
    'activeTasks':
        _count(stats['activeTasks']) + _count(stats['runningChatCount']),
  };
}

int desktopBotPending(TaskBotModel bot) =>
    bot.stats.awaitingConfirmation + bot.stats.pendingInputCount;

Future<DesktopActivityCount> desktopGroupActivity(DesktopData data) async {
  final result = await desktopConversationRequest(data, '/botgroups');
  var pending = 0;
  var running = false;
  for (final group in (result['groups'] as List).whereType<Map>()) {
    final stats = group['stats'] as Map? ?? const {};
    final asks = _count(stats['pendingAskCount']);
    pending +=
        _count(stats['pendingApprovalCount']) +
        _count(stats['pendingInputCount']) +
        (asks == 0 && stats['pendingAsk'] == true ? 1 : asks);
    running |=
        _count(stats['activeWorkerCount']) > 0 ||
        _count(stats['runningWorkerCount']) > 0 ||
        _count(stats['queuedWorkerCount']) > 0 ||
        _count(group['scheduleSummary']?['runningCount']) > 0;
  }
  return (pending: pending, running: running);
}
