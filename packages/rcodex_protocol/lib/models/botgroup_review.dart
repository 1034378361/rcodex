import 'dart:math';

class BotGroupReview {
  const BotGroupReview(this.data);
  final Map<String, dynamic> data;

  static BotGroupReview? parse(dynamic raw) =>
      raw is Map<String, dynamic> && raw['enabled'] == true
      ? BotGroupReview(raw)
      : null;

  BotGroupSelection select(int index, List<String> labels) =>
      BotGroupSelection(this, index, labels);
}

class BotGroupSelection {
  const BotGroupSelection(this.review, this.index, this.labels);
  final BotGroupReview review;
  final int index;
  final List<String> labels;

  // 使用服务端原始标签，直达请求不继承普通消息参数。
  Map<String, dynamic> body(String? id, int? seq) {
    final raw = review.data;
    final option = (raw['options'] as List).singleWhere(
      (item) => item['optionIndex'] == index,
    );
    final optionId = option['optionId'];
    if (raw['enabled'] != true ||
        raw['revision'] is! int ||
        optionId is! String ||
        optionId.isEmpty ||
        id == null ||
        id.isEmpty ||
        seq == null ||
        seq <= 0) {
      throw StateError('Invalid review');
    }
    final random = Random.secure();
    return {
      'content': labels[index],
      'replyToAskId': id,
      'replyToAskSeq': seq,
      'optionId': optionId,
      'reviewRevision': raw['revision'],
      'clientRequestId': List.generate(
        16,
        (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
      ).join(),
    };
  }
}
