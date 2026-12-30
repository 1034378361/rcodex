/**
 * 保守识别“整条回复仅包含纯上游错误信封/断连提示、无实质内容”的异常终态。
 * 硬边界：禁止仅凭正文出现 "400"、"error" 或 "INVALID_ARGUMENT" 就判错，
 * 任何包含技术解释、代码围栏或多段排查说明的正常答复必须返回 matched=false。
 */
export interface StandaloneUpstreamErrorResult {
  matched: boolean;
  code?: "invalid_argument" | "network_error" | "upstream_rpc_error";
  summary?: string;
}

const MAX_STANDALONE_ERROR_CHARS = 600;
const INVALID_ARGUMENT_ENVELOPE_RE = /^(?:(?:error|api\s+error|http(?:\s+status)?|request\s+failed|upstream\s+error|antigravity\s+error)[:\s(（-]*)?(?:invalid_argument|400\b.*invalid_argument|invalid\s+argument\b.*\b400|request\s+contains\s+an\s+invalid\s+argument|\{[\s\S]*"(?:code|status)"\s*:\s*(?:400|"INVALID_ARGUMENT")[\s\S]*\})/i;
const RPC_ERROR_JSON_RE = /^\s*\{[\s\S]{0,580}\}\s*$/;
const PURE_NETWORK_ERROR_RE = /^(?:(?:error|typeerror|network\s*error|upstream\s*error|request\s*failed|连接失败|网络错误|请求失败|上游错误)[:\s：，,\-（(]*)?(?:fetch\s+failed|econnreset|etimedout|econnrefused|enotfound|ehostunreach|socket\s+hang\s+up|network\s+connection\s+(?:was\s+)?lost|failed\s+to\s+fetch|connection\s+reset\s+by\s+peer|stream\s+disconnected|upstream\s+unavailable|service\s+unavailable|deadline_exceeded)(?:[\s。.!！)）:：,\-\w/"'{}\[\]]{0,160})$/i;
const CHINESE_NETWORK_ONLY_RE = /^(?:[⚠️❌\s]*)(?:网络(?:连接)?(?:异常|错误|中断|超时|断开)|上游服务(?:暂时不可用|连接失败|超时)|请求(?:因网络原因)?失败)(?:[，,；;：:\s（(](?:请稍后重试|连接已重置|fetch\s+failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|status\s*=?\s*50[234]|timeout|network\s+error)[）)]?)*[。.!！\s]*$/i;
const PURE_RPC_STATUS_RE = /^(?:(?:error|api\s+error|http|rpc\s+error|upstream\s+error)[:\s(（-]*)?(?:50[234]\s+(?:bad\s+gateway|service\s+unavailable|gateway\s+timeout)|resource_exhausted|unavailable|deadline_exceeded)(?:[\s。.!！)）:：,\-\w/"'{}\[\]]{0,160})$/i;

export function detectStandaloneUpstreamErrorText(raw: string | undefined): StandaloneUpstreamErrorResult {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return { matched: false };
  if (text.length > MAX_STANDALONE_ERROR_CHARS) return { matched: false };
  // 含有代码块或长多行分析的回复视为正常技术内容，严禁误伤。
  if (text.includes("```")) return { matched: false };
  const nonEmptyLines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (nonEmptyLines.length > 4 && !RPC_ERROR_JSON_RE.test(text)) {
    return { matched: false };
  }

  // 1) 结构化 JSON 错误信封（如 {"error":{"code":400,"status":"INVALID_ARGUMENT","message":"..."}}）
  if (RPC_ERROR_JSON_RE.test(text)) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const errObj = parsed.error && typeof parsed.error === "object"
        ? (parsed.error as Record<string, unknown>)
        : parsed;
      const code = errObj.code;
      const status = typeof errObj.status === "string" ? errObj.status.toUpperCase() : "";
      const message = typeof errObj.message === "string" ? errObj.message.trim() : "";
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
    } catch {
      // 非合法 JSON 继续走单行错误信封判断。
    }
  }

  const singleLine = nonEmptyLines.join(" ").trim();
  // 2) 含明显技术解释句式的文本绝不误判（例如“HTTP 400 表示...排查方法...”）
  if (/(?:表示|说明|因为|原因|建议|排查|步骤|解决方法|可以|如果|如下|通常|常见|意味着|用于|返回\s*400\s*时)/.test(singleLine)) {
    return { matched: false };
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
