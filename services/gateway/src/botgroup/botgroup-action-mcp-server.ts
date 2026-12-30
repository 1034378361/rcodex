import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { BOTGROUP_MAX_DELEGATES_PER_TURN } from "./botgroup-types.js";

const tools = [
  {
    name: "botgroup_delegate",
    description: "向协作群成员派发任务。内部质检（QA PASS 交下位、P0/P1 退回作者、修复交复审）必须完全省略 handoffs[].review；仅最终业务拍板或交付确认才使用 handoffs[].review。",
    inputSchema: {
      type: "object",
      properties: {
        turnId: { type: "string", description: "本轮动作编号" },
        handoffs: {
          type: "array",
          minItems: 1,
          maxItems: BOTGROUP_MAX_DELEGATES_PER_TURN,
          items: {
            type: "object",
            properties: {
              review: {
                type: "object",
                description: "可选，仅用于最终业务/交付确认（会锁定接收方只能发 final 拍板卡并关闭普通委派）。与 qualityCheck 严格互斥；内部质检通过/返工/复审严禁传入此字段。",
                properties: {
                  mode: { enum: ["new", "amend"], description: "new=新建终审事项（需 title）；amend=补充修订既有终审事项（需 workId 和 baseRevision）" },
                  title: { type: "string", maxLength: 120 },
                  workId: { type: "string" },
                  baseRevision: { type: "integer", minimum: 1 },
                },
                required: ["mode"],
                additionalProperties: false,
              },
              qualityCheck: {
                type: "object",
                description: "可选，用于固定轮次迭代的结构化内部质检路由，与 review 严格互斥（同传将在创建 workId 前直接拒绝）。禁止自报 author/authorBotId/owner/sourceIntentId。",
                properties: {
                  mode: { enum: ["request", "verdict"], description: "request=提交待审版本并约定通过后继 passTarget；verdict=按当前待审意图给出 pass/rework/escalate 结论" },
                  round: { type: "integer", minimum: 1, maximum: 99 },
                  version: { type: "string", minLength: 1, maxLength: 128, description: "被审查/修复的提交 SHA 或版本标识" },
                  passTarget: { type: "string", description: "仅 mode=request 必填：通过（含非阻塞 P2）后的约定后继 handle/botId" },
                  reworkScope: { type: "string", maxLength: 200, description: "仅 mode=request 可选：允许返工的范围说明" },
                  outcome: { enum: ["pass", "rework", "escalate"], description: "仅 mode=verdict 必填：pass=交 passTarget；rework=退回台账记录的原作者；escalate=请改用 botgroup_ask_user" },
                  summary: { type: "string", maxLength: 400 },
                },
                required: ["mode", "round", "version"],
                additionalProperties: false,
              },
              to: { type: "string", description: "下游目标成员 handle/昵称/botId" },
              task: { type: "string", maxLength: 4000, description: "明确任务说明、目标路径/提交号与验收标准" },
            },
            required: ["to", "task"],
            additionalProperties: false,
          },
        },
        onAllSettled: {
          type: "object",
          description: "可选（仅当 handoffs >= 2 路并行派发时生效）：声明全部并行分支均成功后自动确定性直推的下一跳目标与任务，省去收口人二次空转；任一分支失败、跳过或含待拍板建议时自动回退收口人处理。",
          properties: {
            to: { type: "string", description: "下游目标成员 handle/昵称/botId（不能为自己或本轮 handoffs 目标）" },
            task: { type: "string", maxLength: 2000, description: "全部并行分支完成后自动直推给下游的任务指令" },
            onlyIfAllSucceeded: { type: "boolean", description: "是否仅在全部并行分支均成功时直推（默认 true）" },
          },
          required: ["to", "task"],
          additionalProperties: false,
        },
      },
      required: ["turnId", "handoffs"],
      additionalProperties: false,
    },
  },
  {
    name: "botgroup_ask_user",
    description: "请求管理员在候选方案中拍板。仅用于最终业务/交付确认、缺失外部条件或正式发布/推送/重启等高风险审批；内部质检流转请用普通 botgroup_delegate（省略 handoffs[].review）。",
    inputSchema: {
      type: "object",
      properties: {
        turnId: { type: "string", description: "本轮动作编号" },
        review: {
          type: "object",
          description: "仅当上游明确通过 handoffs[].review 派发了终审任务时填写，需与系统提供的 workId/revision 严格一致。",
          properties: { workId: { type: "string" }, revision: { type: "integer", minimum: 1 }, purpose: { const: "final" } },
          required: ["workId", "revision", "purpose"],
          additionalProperties: false,
        },
        nextActions: {
          type: "array",
          description: "可选，仅终审卡支持单条直达交棒。目标 to 必须为非提交人（author）且非自己的合法第三方；如需退回提交人返工，请改用普通 botgroup_delegate（省略 handoffs[].review）。",
          minItems: 1,
          maxItems: 1,
          items: {
            type: "object",
            properties: {
              optionIndex: { type: "integer", minimum: 0, maximum: 5 },
              kind: { const: "delegate" },
              to: { type: "string", description: "合法第三方目标成员 handle/botId（禁止指向原作者 author 或自己）" },
              task: { type: "string", maxLength: 2000 },
            },
            required: ["optionIndex", "kind", "to", "task"],
            additionalProperties: false,
          },
        },
        question: { type: "string", maxLength: 1200 },
        options: { type: "array", minItems: 2, maxItems: 6, items: { type: "string" } },
      },
      required: ["turnId", "question", "options"],
      additionalProperties: false,
    },
  },
];

export async function runBotGroupActionMcpServer(): Promise<void> {
  const internalUrl = process.env.RCODEX_BOTGROUP_ACTION_BASE_URL;
  const token = process.env.RCODEX_BOTGROUP_ACTION_INTERNAL_TOKEN;
  const sessionId = process.env.RCODEX_BOTGROUP_ACTION_SESSION_ID;
  if (!internalUrl || !token || !sessionId) throw new Error("botgroup_action_mcp_environment_required");
  const server = new Server({ name: "rcodex_botgroup", version: "1.0.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    if (name !== "botgroup_delegate" && name !== "botgroup_ask_user")
      return { isError: true, content: [{ type: "text", text: "unknown_tool" }] };
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    let payload: { ok?: boolean; [key: string]: unknown };
    try {
      const response = await fetch(internalUrl, {
        method: "POST",
        redirect: "error",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ sessionId, operation: name, arguments: request.params.arguments ?? {} }),
        signal: controller.signal,
      });
      if (!response.ok && response.status !== 400 && response.status !== 403 && response.status !== 409) {
        throw new Error(`http_${response.status}`);
      }
      const raw = await response.text();
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid_json");
      if (!response.ok && (parsed as { ok?: unknown }).ok !== false) throw new Error(`http_${response.status}`);
      payload = parsed as { ok?: boolean; [key: string]: unknown };
    } catch (error) {
      payload = { ok: false, error: error instanceof Error ? error.message : "request_failed" };
    } finally {
      clearTimeout(timeout);
    }
    return { isError: payload.ok !== true, content: [{ type: "text", text: JSON.stringify(payload) }] };
  });
  await server.connect(new StdioServerTransport());
}

if (
  process.argv[1]?.endsWith("botgroup-action-mcp-server.ts") ||
  process.argv[1]?.endsWith("botgroup-action-mcp-server.js")
)
  void runBotGroupActionMcpServer();
