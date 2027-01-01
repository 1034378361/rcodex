import 'package:rcodex_protocol/models/agent_provider_config.dart';
import 'package:rcodex_protocol/models/provider_voucher.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';

enum ProviderPresetGroup {
  domestic('官方直连'),
  relay('第三方中转');

  const ProviderPresetGroup(this.label);
  final String label;
}

enum PresetRuntimeKind {
  openAiCompatible('openai-compatible', 'Codex（OpenAI 兼容）', 'Codex', 'OpenAI Base URL'),
  claudeCode('claude-code', 'Claude Code（CC）', 'Claude Code', 'Anthropic Base URL'),
  piAgent('pi-agent', 'PI Agent（多协议全模型）', 'PI Agent', 'PI Agent Base URL');

  const PresetRuntimeKind(this.wireValue, this.label, this.shortLabel, this.urlLabel);

  final String wireValue;
  final String label;
  final String shortLabel;
  final String urlLabel;

  AgentProviderType get providerType => switch (this) {
    PresetRuntimeKind.openAiCompatible => AgentProviderType.openAiCompatible,
    PresetRuntimeKind.claudeCode => AgentProviderType.claudeCode,
    PresetRuntimeKind.piAgent => AgentProviderType.piAgent,
  };
}

class PresetRuntimeEndpoint {
  const PresetRuntimeEndpoint({
    required this.runtime,
    required this.baseUrl,
    this.modelProvider = 'openai',
    this.modelApi = 'openai-completions',
  });

  final PresetRuntimeKind runtime;
  final String baseUrl;
  final String modelProvider;
  final String modelApi;
}

class ProviderPresetItem {
  const ProviderPresetItem({
    required this.id,
    required this.name,
    required this.group,
    required this.domain,
    required this.baseUrl,
    required this.keyUrl,
    required this.desc,
    required this.brandKey,
    required this.endpoints,
  });

  final String id;
  final String name;
  final ProviderPresetGroup group;
  final String domain;
  final String baseUrl;
  final String keyUrl;
  final String desc;
  final String brandKey;
  final Map<PresetRuntimeKind, PresetRuntimeEndpoint> endpoints;

  List<PresetRuntimeKind> get supportedRuntimes =>
      endpoints.keys.toList(growable: false);
}

/// 1:1 复刻 Console `FEATURED_PROVIDER_PRESETS`：官方直连 6 项 + 第三方中转 3 项。
const featuredProviderPresets = <ProviderPresetItem>[
  ProviderPresetItem(
    id: 'volcengine-ark',
    name: '火山引擎方舟',
    group: ProviderPresetGroup.domestic,
    domain: 'ark.cn-beijing.volces.com',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    keyUrl: 'https://console.volcengine.com/ark',
    desc: '豆包 / DeepSeek 企业级算力',
    brandKey: 'volcengine',
    endpoints: {
      PresetRuntimeKind.openAiCompatible: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.openAiCompatible,
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      ),
      PresetRuntimeKind.claudeCode: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.claudeCode,
        baseUrl: 'https://ark.cn-beijing.volces.com/api/compatible',
      ),
      PresetRuntimeKind.piAgent: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.piAgent,
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      ),
    },
  ),
  ProviderPresetItem(
    id: 'aliyun-bailian',
    name: '阿里云百炼',
    group: ProviderPresetGroup.domestic,
    domain: 'dashscope.aliyuncs.com',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    keyUrl: 'https://bailian.console.aliyun.com/',
    desc: '通义千问 Qwen 全系直连',
    brandKey: 'qwen',
    endpoints: {
      PresetRuntimeKind.openAiCompatible: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.openAiCompatible,
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      ),
      PresetRuntimeKind.claudeCode: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.claudeCode,
        baseUrl: 'https://dashscope.aliyuncs.com/apps/anthropic',
      ),
      PresetRuntimeKind.piAgent: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.piAgent,
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      ),
    },
  ),
  ProviderPresetItem(
    id: 'deepseek-official',
    name: 'DeepSeek 官方',
    group: ProviderPresetGroup.domestic,
    domain: 'api.deepseek.com',
    baseUrl: 'https://api.deepseek.com/v1',
    keyUrl: 'https://platform.deepseek.com/',
    desc: 'DeepSeek 官方直连 API',
    brandKey: 'deepseek',
    endpoints: {
      PresetRuntimeKind.openAiCompatible: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.openAiCompatible,
        baseUrl: 'https://api.deepseek.com/v1',
      ),
      PresetRuntimeKind.claudeCode: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.claudeCode,
        baseUrl: 'https://api.deepseek.com/anthropic',
      ),
      PresetRuntimeKind.piAgent: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.piAgent,
        baseUrl: 'https://api.deepseek.com/v1',
      ),
    },
  ),
  ProviderPresetItem(
    id: 'zhipu-glm',
    name: '智谱 GLM',
    group: ProviderPresetGroup.domestic,
    domain: 'open.bigmodel.cn',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    keyUrl: 'https://open.bigmodel.cn/',
    desc: 'GLM 系列模型直连',
    brandKey: 'zhipu',
    endpoints: {
      PresetRuntimeKind.openAiCompatible: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.openAiCompatible,
        baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      ),
      PresetRuntimeKind.claudeCode: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.claudeCode,
        baseUrl: 'https://open.bigmodel.cn/api/anthropic',
      ),
      PresetRuntimeKind.piAgent: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.piAgent,
        baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      ),
    },
  ),
  ProviderPresetItem(
    id: 'moonshot-kimi',
    name: '月之暗面 Kimi',
    group: ProviderPresetGroup.domestic,
    domain: 'api.moonshot.cn',
    baseUrl: 'https://api.moonshot.cn/v1',
    keyUrl: 'https://platform.moonshot.cn/',
    desc: 'Kimi 长上下文模型',
    brandKey: 'moonshot',
    endpoints: {
      PresetRuntimeKind.openAiCompatible: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.openAiCompatible,
        baseUrl: 'https://api.moonshot.cn/v1',
      ),
      PresetRuntimeKind.claudeCode: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.claudeCode,
        baseUrl: 'https://api.moonshot.cn/anthropic',
      ),
      PresetRuntimeKind.piAgent: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.piAgent,
        baseUrl: 'https://api.moonshot.cn/v1',
      ),
    },
  ),
  ProviderPresetItem(
    id: 'siliconflow',
    name: '硅基流动',
    group: ProviderPresetGroup.domestic,
    domain: 'api.siliconflow.cn',
    baseUrl: 'https://api.siliconflow.cn/v1',
    keyUrl: 'https://cloud.siliconflow.cn/',
    desc: '高性价比开源模型托管',
    brandKey: 'siliconflow',
    endpoints: {
      PresetRuntimeKind.openAiCompatible: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.openAiCompatible,
        baseUrl: 'https://api.siliconflow.cn/v1',
      ),
      PresetRuntimeKind.claudeCode: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.claudeCode,
        baseUrl: 'https://api.siliconflow.cn',
      ),
      PresetRuntimeKind.piAgent: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.piAgent,
        baseUrl: 'https://api.siliconflow.cn/v1',
      ),
    },
  ),
  ProviderPresetItem(
    id: 'tokenz-vip',
    name: 'TokenZ',
    group: ProviderPresetGroup.relay,
    domain: 'tokenz.vip',
    baseUrl: 'https://tokenz.vip/v1',
    keyUrl: 'https://tokenz.vip',
    desc: '多模型中转站 · 一个 API 极速稳连顶尖模型',
    brandKey: 'tokenz',
    endpoints: {
      PresetRuntimeKind.openAiCompatible: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.openAiCompatible,
        baseUrl: 'https://tokenz.vip/v1',
      ),
      PresetRuntimeKind.claudeCode: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.claudeCode,
        baseUrl: 'https://tokenz.vip',
      ),
      PresetRuntimeKind.piAgent: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.piAgent,
        baseUrl: 'https://tokenz.vip/v1',
      ),
    },
  ),
  ProviderPresetItem(
    id: 'openrouter',
    name: 'OpenRouter',
    group: ProviderPresetGroup.relay,
    domain: 'openrouter.ai',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/keys',
    desc: '国际全模型统一聚合路由',
    brandKey: 'openrouter',
    endpoints: {
      PresetRuntimeKind.openAiCompatible: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.openAiCompatible,
        baseUrl: 'https://openrouter.ai/api/v1',
      ),
      PresetRuntimeKind.claudeCode: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.claudeCode,
        baseUrl: 'https://openrouter.ai/api',
      ),
      PresetRuntimeKind.piAgent: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.piAgent,
        baseUrl: 'https://openrouter.ai/api/v1',
        modelProvider: 'openrouter',
      ),
    },
  ),
];

List<AgentProviderConfigModel> findProvidersForPreset(
  ProviderPresetItem preset,
  List<AgentProviderConfigModel> providers,
) {
  final targetDomain = preset.domain.toLowerCase();
  return providers
      .where((p) {
        final base = (p.baseUrl ?? '').toLowerCase();
        if (base.isEmpty) return false;
        final uri = Uri.tryParse(base);
        final host = uri?.host.toLowerCase() ?? '';
        return host == targetDomain ||
            host.endsWith('.$targetDomain') ||
            base.contains(targetDomain);
      })
      .toList(growable: false);
}

String nextPresetDisplayName(
  ProviderPresetItem preset,
  List<AgentProviderConfigModel> existing, {
  required PresetRuntimeKind runtime,
  required bool withRuntimeSuffix,
}) {
  final base = withRuntimeSuffix ? '${preset.name} (${runtime.shortLabel})' : preset.name;
  final used = existing.map((e) => e.displayName.trim().toLowerCase()).toSet();
  if (!used.contains(base.toLowerCase())) return base;
  var index = 2;
  while (used.contains('$base $index'.toLowerCase())) {
    index++;
  }
  return '$base $index';
}

const piApiProtocolOptions = <(String value, String label)>[
  ('auto', '自动'),
  ('openai-completions', 'openai-completions'),
  ('openai-responses', 'openai-responses'),
  ('anthropic-messages', 'anthropic-messages'),
  ('google-generative-ai', 'google-generative-ai'),
];

String providerTypeDisplayLabel(AgentProviderType type) => switch (type) {
  AgentProviderType.codex => 'Codex 官方',
  AgentProviderType.openAiCompatible => 'OpenAI Compatible',
  AgentProviderType.claudeCode => 'Claude Code',
  AgentProviderType.antigravity => 'Antigravity CLI',
  AgentProviderType.devecoCode => 'DevEco Code',
  AgentProviderType.piAgent => 'PI Agent',
  AgentProviderType.deepSeekHarness => 'DeepSeek Harness',
};

const int maxVoucherKeyLength = 4096;

String normalizeVoucherKey(String value) => value.replaceAll(RegExp(r'\s+'), '');

bool isVoucherKeyValid(String value) {
  if (value.isEmpty || value.length > maxVoucherKeyLength) return false;
  if (value.startsWith('sk-')) {
    return RegExp(r'^sk-[\x21-\x7e]+$').hasMatch(value) && !value.contains('*');
  }
  return RegExp(r'^RCX1\.[A-Za-z0-9_-]+$').hasMatch(value);
}

String resolveVoucherMode(VoucherStatusModel status) {
  if (!status.configured || status.mode == 'unactivated') {
    return 'unactivated';
  }
  return status.mode;
}

String mapVoucherErrorMessage(Object error) {
  if (error is GatewayApiException) {
    if (error.statusCode == 429 || error.code == 'RATE_LIMITED') {
      return '请求过于频繁，请稍后再试。';
    }
    return switch (error.code) {
      'VOUCHER_INVALID' => '体验码无效，请核对后重试。',
      'VOUCHER_EXPIRED' => '该体验码已过期，请使用新体验码或个人 Key。',
      'VOUCHER_SERVICE_UNAVAILABLE' => '兑换服务暂不可用，请稍后再试或直接填写个人 Key。',
      'VOUCHER_SECRET_UNCONFIGURED' => '当前 Gateway 尚未配置体验码兑换密钥。',
      'UPGRADE_KEY_INVALID' => '个人 Key 格式无效或未通过中转站校验。',
      'UPGRADE_KEY_UNREACHABLE' => '无法连接中转站验证 Key，请检查网络设置。',
      'VOUCHER_BUSY' => '正在处理其他兑换或升级请求，请稍候。',
      _ => error.message.isNotEmpty ? error.message : '操作失败，请检查输入并重试。',
    };
  }
  return '操作失败，请检查网络或 Gateway 连接。';
}
