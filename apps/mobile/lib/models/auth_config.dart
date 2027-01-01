import 'package:rcodex_protocol/models/auth_config.dart';
export 'package:rcodex_protocol/models/auth_config.dart';

// 配置反序列化会生成新对象。仅比较连接及认证字段，不将凭据写入日志或持久化键。
extension MobileConnectionIdentity on AuthConfig {
  Object connectionIdentity(String? providerId) => (
    baseUrl,
    username,
    token,
    lanBaseUrl,
    connectionMode,
    activeRemoteNodeId,
    providerId,
  );
}
