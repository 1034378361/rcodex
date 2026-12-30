import assert from "node:assert/strict";
import test from "node:test";
import { detectStandaloneUpstreamErrorText } from "./session/session-upstream-error.js";
import { finalizePlanSnapshot } from "./session/session-plan-snapshot.js";

test("B01 纯上游错误信封精准识别，正常技术解释 400/error 零误伤", () => {
  // 纯 400 INVALID_ARGUMENT JSON 与单行文本
  const json400 = detectStandaloneUpstreamErrorText(
    JSON.stringify({ error: { code: 400, status: "INVALID_ARGUMENT", message: "Request contains an invalid argument." } }),
  );
  assert.equal(json400.matched, true);
  assert.equal(json400.code, "invalid_argument");

  const line400 = detectStandaloneUpstreamErrorText("API error (400): INVALID_ARGUMENT");
  assert.equal(line400.matched, true);
  assert.equal(line400.code, "invalid_argument");

  // 纯网络错误
  assert.equal(detectStandaloneUpstreamErrorText("fetch failed: ECONNRESET").matched, true);
  assert.equal(detectStandaloneUpstreamErrorText("网络连接中断，请稍后重试。").matched, true);
  assert.equal(detectStandaloneUpstreamErrorText("upstream error: 503 Service Unavailable").matched, true);

  // 正常技术解释（绝不误伤！）
  assert.equal(
    detectStandaloneUpstreamErrorText("HTTP 400 INVALID_ARGUMENT 表示请求参数格式有误，排查方法如下：先核对必填字段再重试。").matched,
    false,
  );
  assert.equal(
    detectStandaloneUpstreamErrorText("已修复接口问题：\n```ts\nif (status === 400) return null;\n```").matched,
    false,
  );
  assert.equal(
    detectStandaloneUpstreamErrorText("这次报错是因为 network error，建议增加重试并保留日志。").matched,
    false,
  );
  assert.equal(detectStandaloneUpstreamErrorText("完成修复，单测 12/12 通过。").matched, false);
  assert.equal(detectStandaloneUpstreamErrorText("").matched, false);
});

test("B01 计划快照在失败/中断终态原样保留步骤状态，绝不伪造 completed", () => {
  const plan = {
    explanation: "六步修复计划",
    steps: [
      { step: "1. 复现缺陷", status: "completed" as const },
      { step: "2. 修复实现", status: "inProgress" as const },
      { step: "3. 回归验证", status: "pending" as const },
    ],
    updatedAt: "2026-12-30T00:38:53.000Z",
  };
  const interrupted = finalizePlanSnapshot(plan, "interrupted")!;
  assert.equal(interrupted.interrupted, true);
  assert.deepEqual(
    interrupted.steps.map((s) => s.status),
    ["completed", "inProgress", "pending"],
  );
});
