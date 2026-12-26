/**
 * 办公模式「先出方案（officePlanMode）」单轮瞬态安全护栏。
 *
 * 设计红线：
 * 1. 单轮瞬态、绝不持久化到会话长期配置，研发模式与常规会话 100% 零影响；
 * 2. 双保险：注入只读规划系统约束（不污染用户原文气泡）+ 运行时审批硬拦截；
 * 3. 有界内存集合：仅记录当前正在进行规划轮次的 sessionId，在轮次结束/失败/删除/新轮开始时立即清理。
 */

export const OFFICE_PLAN_MODE_PROMPT_INSTRUCTION = [
  "【系统约束：当前为仅制定方案阶段（officePlanMode）】",
  "请仅输出清晰、可执行的中文方案（包括核心步骤、预计交付物与需要用户确认的关键点）。",
  "严禁修改或删除任何文件、严禁执行命令或脚本、严禁调用任何外部写入/发布工具。",
  "请等待用户点击「确认开始执行」后，再在下一轮正式落地执行。",
].join("\n");

export const OFFICE_PLAN_MODE_BLOCK_FEEDBACK =
  "当前为仅制定方案阶段，已禁止修改文件或执行高危操作，请直接输出中文执行方案供用户确认。";

/** 当前处于单轮规划只读态的 sessionId 集合（纯内存瞬态，不落盘）。 */
const activeOfficePlanSessions = new Set<string>();

/** 标记指定会话进入单轮规划只读态。 */
export function beginOfficePlanTurn(sessionId: string): void {
  const id = sessionId.trim();
  if (!id) return;
  activeOfficePlanSessions.add(id);
}

/** 解除指定会话的单轮规划只读态（幂等）。 */
export function endOfficePlanTurn(sessionId: string): void {
  const id = sessionId.trim();
  if (!id) return;
  activeOfficePlanSessions.delete(id);
}

/** 查询指定会话当前是否处于单轮规划只读态。 */
export function isOfficePlanTurnActive(sessionId: string | undefined): boolean {
  if (!sessionId) return false;
  return activeOfficePlanSessions.has(sessionId);
}

/**
 * 仅在 officePlanMode === true 时为发给模型的提示词前置只读规划约束。
 * 不改动用户可见气泡的原文 prompt。
 */
export function applyOfficePlanModePrompt(prompt: string, enabled?: boolean): string {
  if (enabled !== true) {
    return prompt;
  }
  const base = prompt ?? "";
  return base.trim()
    ? `${OFFICE_PLAN_MODE_PROMPT_INSTRUCTION}\n\n${base}`
    : OFFICE_PLAN_MODE_PROMPT_INSTRUCTION;
}
