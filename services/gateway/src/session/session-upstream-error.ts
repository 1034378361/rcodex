/**
 * 保守识别“整条回复仅包含纯上游错误信封/断连提示、无实质内容”的异常终态。
 * 硬边界：禁止仅凭正文出现 "400"、"error" 或 "INVALID_ARGUMENT" 就判错，
 * 任何包含技术解释、代码围栏或多段排查说明的正常答复必须返回 matched=false。
 */
export interface StandaloneUpstreamErrorResult {
  matched: boolean;
  code?: "invalid_argument" | "network_error" | "upstream_rpc_error" | "session_turn_limit_exceeded";
  summary?: string;
}

export interface UpstreamErrorEnvelope {
  code?: string;
  status?: string;
  type?: string;
  message?: string;
  numericCode?: number;
}

const MAX_STANDALONE_ERROR_CHARS = 600;
const MAX_STANDALONE_JSON_ERROR_CHARS = 1600;
const MAX_ENVELOPE_UNWRAP_CHARS = 8192;
const MAX_ERROR_PREFIX_CHARS = 160;
const INVALID_ARGUMENT_ENVELOPE_RE = /^(?:(?:error|api\s+error|http(?:\s+status)?|request\s+failed|upstream\s+error|antigravity\s+error)[:\s(（-]*)?(?:invalid_argument|400\b.*invalid_argument|invalid\s+argument\b.*\b400|request\s+contains\s+an\s+invalid\s+argument|\{[\s\S]*"(?:code|status)"\s*:\s*(?:400|"INVALID_ARGUMENT")[\s\S]*\})/i;
const ERROR_PREFIX_HEAD_RE = /^(?:error|api error|http(?: status)?|request failed|upstream error|antigravity error|claude error|codex error)/i;
const ERROR_PREFIX_TAIL_RE = /^[: (（-]*(?:\d{3}[ ):：-]*)?$/;
const PURE_TURN_LIMIT_ENVELOPE_RE = /^(?:(?:error|api error|http(?: status)?|request failed|upstream error|antigravity error|claude error|codex error)[: (（-]*(?:\d{3}[ ):：-]*)?)?session_turn_limit_exceeded(?:[\s。.!！)）:：,\-\w/"'{}\[\]]{0,160})$/i;
const PURE_NETWORK_ERROR_RE = /^(?:(?:error|typeerror|network\s*error|upstream\s*error|request\s*failed|连接失败|网络错误|请求失败|上游错误)[:\s：，,\-（(]*)?(?:fetch\s+failed|econnreset|etimedout|econnrefused|enotfound|ehostunreach|socket\s+hang\s+up|network\s+connection\s+(?:was\s+)?lost|failed\s+to\s+fetch|connection\s+reset\s+by\s+peer|stream\s+disconnected|upstream\s+unavailable|service\s+unavailable|deadline_exceeded)(?:[\s。.!！)）:：,\-\w/"'{}\[\]]{0,160})$/i;
const CHINESE_NETWORK_ONLY_RE = /^(?:[⚠️❌\s]*)(?:网络(?:连接)?(?:异常|错误|中断|超时|断开)|上游服务(?:暂时不可用|连接失败|超时)|请求(?:因网络原因)?失败)(?:[，,；;：:\s（(](?:请稍后重试|连接已重置|fetch\s+failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|status\s*=?\s*50[234]|timeout|network\s+error)[）)]?)*[。.!！\s]*$/i;
const PURE_RPC_STATUS_RE = /^(?:(?:error|api\s+error|http|rpc\s+error|upstream\s*error)[:\s(（-]*)?(?:50[234]\s+(?:bad\s+gateway|service\s+unavailable|gateway\s+timeout)|resource_exhausted|unavailable|deadline_exceeded)(?:[\s。.!！)）:：,\-\w/"'{}\[\]]{0,160})$/i;
const TECHNICAL_EXPLANATION_RE = /(?:表示|说明|因为|原因|建议|排查|步骤|解决方法|可以|如果|如下|通常|常见|意味着|用于|返回\s*400\s*时)/;

function asPlainRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

/**
 * 线性提取纯 JSON 或带错误前缀的 JSON 候选段（无回溯风险，严防超长空白 ReDoS）。
 */
function extractJsonEnvelopeCandidate(text: string, mode: "strict" | "lenient"): string | undefined {
  if (!text.endsWith("}")) return undefined;
  const start = text.indexOf("{");
  if (start < 0) return undefined;
  if (start === 0) return text;
  if (start > MAX_ERROR_PREFIX_CHARS) return undefined;
  const prefix = text.slice(0, start).trimEnd();
  if (prefix.includes("```")) return undefined;
  if (mode === "strict") {
    const normalized = prefix.replace(/\s+/g, " ");
    const headMatch = ERROR_PREFIX_HEAD_RE.exec(normalized);
    if (!headMatch) return undefined;
    const tail = normalized.slice(headMatch[0].length);
    if (!ERROR_PREFIX_TAIL_RE.test(tail)) return undefined;
  } else if (TECHNICAL_EXPLANATION_RE.test(prefix)) {
    return undefined;
  }
  return text.slice(start);
}

/**
 * 安全解包可能多层嵌套的 JSON 上游错误信封（限制深度与输入长度，避免恶意深嵌套或大字符串开销）。
 */
export function extractUpstreamErrorEnvelope(
  raw: string | undefined,
  maxDepth = 3,
): UpstreamErrorEnvelope | undefined {
  if (typeof raw !== "string") return undefined;
  const bounded = raw.trim().slice(0, MAX_ENVELOPE_UNWRAP_CHARS);
  if (!bounded) return undefined;

  const jsonCandidate = extractJsonEnvelopeCandidate(bounded, "lenient");
  if (!jsonCandidate) return undefined;

  let parsed: Record<string, unknown>;
  try {
    const rawParsed = JSON.parse(jsonCandidate);
    const rec = asPlainRecord(rawParsed);
    if (!rec) return undefined;
    parsed = rec;
  } catch {
    return undefined;
  }

  let current = parsed;
  let outerNumericCode: number | undefined;
  let outerCode: string | undefined;
  let outerStatus: string | undefined;
  let outerType: string | undefined;
  let outerMessage: string | undefined;

  for (let depth = 0; depth < Math.max(1, maxDepth); depth += 1) {
    const errObj = asPlainRecord(current.error) ?? current;
    const rawCode = errObj.code ?? current.code;
    if (typeof rawCode === "number" && Number.isFinite(rawCode)) {
      outerNumericCode ??= rawCode;
      outerCode ??= String(rawCode);
    } else if (typeof rawCode === "string" && rawCode.trim()) {
      const trimmed = rawCode.trim();
      const num = Number(trimmed);
      if (/^\d{3}$/.test(trimmed) && Number.isFinite(num)) outerNumericCode ??= num;
      outerCode = trimmed;
    }
    if (typeof errObj.status === "string" && errObj.status.trim()) {
      outerStatus = errObj.status.trim();
    } else if (typeof current.status === "string" && current.status.trim()) {
      outerStatus = current.status.trim();
    }
    if (typeof errObj.type === "string" && errObj.type.trim()) {
      outerType = errObj.type.trim();
    } else if (typeof current.type === "string" && current.type.trim() && current.type !== "error") {
      outerType = current.type.trim();
    }
    const candidateMsg = typeof errObj.message === "string"
      ? errObj.message.trim()
      : typeof errObj.detail === "string"
        ? errObj.detail.trim()
        : typeof current.message === "string"
          ? current.message.trim()
          : "";
    if (candidateMsg) {
      // 优先保留最内层的可读 message，但如果内层 message 本身仍是 JSON 则继续解包。
      const nested = depth + 1 < maxDepth ? extractUpstreamErrorEnvelope(candidateMsg, maxDepth - depth - 1) : undefined;
      if (nested) {
        return {
          code: nested.code ?? outerCode,
          status: nested.status ?? outerStatus,
          type: nested.type ?? outerType,
          message: nested.message ?? candidateMsg,
          numericCode: nested.numericCode ?? outerNumericCode,
        };
      }
      outerMessage = candidateMsg;
    }
    const nextErr = asPlainRecord(errObj.error);
    if (nextErr && nextErr !== errObj && nextErr !== current) {
      current = nextErr;
      continue;
    }
    break;
  }

  return {
    ...(outerCode ? { code: outerCode } : {}),
    ...(outerStatus ? { status: outerStatus } : {}),
    ...(outerType ? { type: outerType } : {}),
    ...(outerMessage ? { message: outerMessage } : {}),
    ...(outerNumericCode !== undefined ? { numericCode: outerNumericCode } : {}),
  };
}

function isTurnLimitEnvelope(env: UpstreamErrorEnvelope): boolean {
  return [env.code, env.status, env.type].some(
    (v) => typeof v === "string" && v.toLowerCase() === "session_turn_limit_exceeded",
  );
}

export function detectStandaloneUpstreamErrorText(raw: string | undefined): StandaloneUpstreamErrorResult {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return { matched: false };
  // 先执行硬长度上限拦截，杜绝超长文本进入任何正则或 split。
  if (text.length > MAX_STANDALONE_JSON_ERROR_CHARS) {
    return { matched: false };
  }
  // 含有代码块或长多行分析的回复视为正常技术内容，严禁误伤。
  if (text.includes("```")) return { matched: false };
  const jsonCandidate = extractJsonEnvelopeCandidate(text, "strict");
  const isJsonLike = jsonCandidate !== undefined;
  if (!isJsonLike && text.length > MAX_STANDALONE_ERROR_CHARS) {
    return { matched: false };
  }
  const nonEmptyLines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (nonEmptyLines.length > 4 && !isJsonLike) {
    return { matched: false };
  }

  // 1) 结构化 JSON 错误信封（含多层嵌套，如 {"error":{"code":"session_turn_limit_exceeded",...}}）
  if (isJsonLike) {
    const env = extractUpstreamErrorEnvelope(jsonCandidate, 3);
    if (env) {
      const code = env.numericCode;
      const status = env.status?.toUpperCase() ?? "";
      const message = env.message ?? "";
      if (isTurnLimitEnvelope(env)) {
        return {
          matched: true,
          code: "session_turn_limit_exceeded",
          summary: message ? `会话轮次已达上限：${message.slice(0, 160)}` : "会话轮次已达上限",
        };
      }
      if (status === "INVALID_ARGUMENT" || (code === 400 && /invalid/i.test(message))) {
        return {
          matched: true,
          code: "invalid_argument",
          summary: message ? `上游参数错误（400 INVALID_ARGUMENT）：${message.slice(0, 160)}` : "上游参数错误（400 INVALID_ARGUMENT）",
        };
      }
      if (
        (typeof code === "number" && code >= 500 && code <= 599)
        || status === "UNAVAILABLE"
        || status === "DEADLINE_EXCEEDED"
        || status === "RESOURCE_EXHAUSTED"
        || status === "INTERNAL"
      ) {
        return {
          matched: true,
          code: "upstream_rpc_error",
          summary: message ? `上游服务错误（${status || code}）：${message.slice(0, 160)}` : `上游服务错误（${status || code}）`,
        };
      }
      return { matched: false };
    }
  }

  const singleLine = nonEmptyLines.join(" ").trim();
  // 2) 含明显技术解释句式的文本绝不误判（例如“HTTP 400 表示...排查方法...”）
  if (TECHNICAL_EXPLANATION_RE.test(singleLine)) {
    return { matched: false };
  }

  if (PURE_TURN_LIMIT_ENVELOPE_RE.test(singleLine)) {
    return {
      matched: true,
      code: "session_turn_limit_exceeded",
      summary: `会话轮次已达上限：${singleLine.slice(0, 160)}`,
    };
  }
  if (INVALID_ARGUMENT_ENVELOPE_RE.test(singleLine)) {
    return {
      matched: true,
      code: "invalid_argument",
      summary: `上游参数错误（400 INVALID_ARGUMENT）：${singleLine.slice(0, 160)}`,
    };
  }
  if (CHINESE_NETWORK_ONLY_RE.test(singleLine) || PURE_NETWORK_ERROR_RE.test(singleLine)) {
    return {
      matched: true,
      code: "network_error",
      summary: `上游网络异常：${singleLine.slice(0, 160)}`,
    };
  }
  if (PURE_RPC_STATUS_RE.test(singleLine)) {
    return {
      matched: true,
      code: "upstream_rpc_error",
      summary: `上游服务错误：${singleLine.slice(0, 160)}`,
    };
  }
  return { matched: false };
}
