export type Memory = { availableMb: number }
export type Probe = {
  ok: boolean
  asrReady: boolean
  ttsReady: boolean
  latencyMs: number
  hostMemory: Memory
}
export type Presets = {
  platformHint: string
  localScriptPath: string | null
  hostMemory: Memory
  defaults: {
    port: number
    installDir: string
    estimatedDiskMb: number
    estimatedRamMb: number
  }
}
export type VoiceSnapshot = {
  config: {
    enabled: boolean
    baseUrl: string
    autoBindOfficeVoice: boolean
    managedProviderId?: string
    asrModel?: string
    ttsModel?: string
    bindAsr?: boolean
    bindTts?: boolean
  }
  binding: {
    asrBound: boolean
    ttsBound: boolean
    asrBoundToOtherCloud: boolean
    ttsBoundToOtherCloud: boolean
    asrProviderName: string | null
    ttsProviderName: string | null
  }
  hostMemory: Memory
  status: Probe | null
}

export const defaultAddress = "http://127.0.0.1:8789"
export function validAddress(value: string) {
  try {
    const url = new URL(value)
    return (
      /^https?:\/\//i.test(value) &&
      !/[?#\\\s]/.test(value) &&
      !url.username &&
      !url.password
    )
  } catch {
    return false
  }
}

export function initialVoiceForm({ config, binding }: VoiceSnapshot) {
  return {
    enabled: config.enabled,
    baseUrl: config.baseUrl,
    bindAsr:
      !binding.asrBoundToOtherCloud &&
      (binding.asrBound || (config.bindAsr ?? config.autoBindOfficeVoice)),
    bindTts:
      !binding.ttsBoundToOtherCloud &&
      (binding.ttsBound || (config.bindTts ?? config.autoBindOfficeVoice)),
  }
}

export type VoiceForm = ReturnType<typeof initialVoiceForm>

export function voicePayload(
  form: VoiceForm,
  { binding, config }: VoiceSnapshot
) {
  // 旧版仅有总开关。未选项没有云端保护时，禁止整组自动接入。
  const independent =
    typeof config.bindAsr === "boolean" && typeof config.bindTts === "boolean"
  const safeGroup =
    (form.bindAsr || binding.asrBoundToOtherCloud) &&
    (form.bindTts || binding.ttsBoundToOtherCloud)
  return {
    ...form,
    baseUrl: form.baseUrl.trim(),
    autoBindOfficeVoice:
      (independent || safeGroup) && (form.bindAsr || form.bindTts),
    overwriteExistingCloudAsr:
      form.enabled && form.bindAsr && binding.asrBoundToOtherCloud,
    overwriteExistingCloudTts:
      form.enabled && form.bindTts && binding.ttsBoundToOtherCloud,
  }
}

export function voiceState(enabled: boolean, probe: Probe | null) {
  if (!enabled) return "未启用"
  if (probe?.asrReady && probe.ttsReady) return "已连接"
  return probe?.asrReady || probe?.ttsReady ? "部分可用" : "未连接"
}

export function installation(
  script: string | null,
  os: string,
  port: string,
  dir: string
) {
  if (!/^[1-9]\d{3,4}$/.test(port) || +port < 1024 || +port > 65535)
    return { error: "端口范围为 1024–65535" }
  if (
    !/^~?\/[a-zA-Z0-9_./-]+$/.test(dir) ||
    dir.includes("..") ||
    !/[\w-]/.test(dir)
  )
    return { error: "请填写独立的绝对路径或以 ~/ 开头的目录" }
  if (
    !script?.startsWith("/") ||
    Array.from(script).some((c) => c.charCodeAt(0) < 32)
  )
    return { error: "未找到安装脚本，请更新服务后重试" }
  // 脚本位置可能包含空格和单引号。目录限制与安装脚本一致，保留 shell 的 ~/ 展开。
  const base = "bash '" + script.replaceAll("'", "'\\''") + "' --dir " + dir
  return {
    address: "http://127.0.0.1:" + port,
    command:
      base +
      " --port " +
      port +
      " --service " +
      (os === "mac" ? "launchd" : "auto"),
    actions: [
      ["启动", "--start"],
      ["停止", "--stop"],
      ["查看状态", "--status"],
      ["卸载", "--uninstall"],
    ].map(([label, flag]) => ({ label, command: base + " " + flag })),
  }
}

// 兼容仅支持整组接入的版本。只调整当前本机绑定或空位，不接管其他有效服务。
export function legacyPatch(
  form: VoiceForm,
  saved: VoiceSnapshot,
  current: {
    asrProviderConfigId?: string
    ttsProviderConfigId?: string
    asrProviderLabel?: string
    ttsProviderLabel?: string
  },
  original?: VoiceSnapshot
) {
  const { config, binding, status } = saved
  const id = config.managedProviderId
  const patch: Record<string, string> = {}
  if (
    !config.enabled ||
    !id ||
    (config.bindAsr != null && config.bindTts != null)
  )
    return patch
  for (const kind of ["asr", "tts"] as const) {
    const field = `${kind}ProviderConfigId` as const
    const model = `${kind}Model` as const
    const wanted = kind === "asr" ? form.bindAsr : form.bindTts
    const cloud = `${kind}BoundToOtherCloud` as const
    const name = `${kind}ProviderName` as const
    // 只允许显式切换用户刚看到的服务。保存期间绑定发生变化则不写。
    const confirmed =
      wanted &&
      original?.binding[cloud] &&
      !!binding[name] &&
      original.binding[name] === binding[name] &&
      current[`${kind}ProviderLabel`] === binding[name]
    if (binding[cloud] && !confirmed) continue
    if (!wanted && binding[`${kind}Bound`] && current[field] === id)
      patch[field] = ""
    if (
      wanted &&
      status?.[`${kind}Ready`] &&
      (!current[field] || confirmed) &&
      config[model]
    ) {
      patch[field] = id
      patch[model] = config[model]
    }
  }
  return patch
}
