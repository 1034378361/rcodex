import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MemoryBridgeService } from "./memory-bridge-service.js";
import { handleMemoryGovernanceRoute } from "./memory-governance-route.js";
import { MemoryGovernanceService } from "./memory-governance-service.js";
import type { MemoryEntryIndexRecord } from "./memory-governance-types.js";

function makeReq(
  method: string,
  pathname: string,
  body?: unknown,
  query?: Record<string, string>,
) {
  return {
    method,
    pathname,
    searchParams: new URLSearchParams(query ?? {}),
    authorized: true,
    readBody: async () => body ?? {},
  };
}

async function createLocalBridge() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-hyg-check-"));
  const bridge = new MemoryBridgeService({
    dataDir,
    openViking: {
      enabled: false,
      requestTimeoutMs: 1_500,
      circuitFailureThreshold: 3,
      circuitCooldownMs: 30_000,
    },
  });
  await bridge.initialize();
  const service = new MemoryGovernanceService({ bridge });
  return { dataDir, bridge, service };
}

test("B1: GET /memory/v2/hygiene/checkup 只读聚合过时/冲突/置顶问题且 0 写盘", async () => {
  const { dataDir, bridge, service } = await createLocalBridge();
  try {
    const oldIso = new Date(Date.now() - 40 * 24 * 60 * 60 * 1_000).toISOString();
    const staleEntry: MemoryEntryIndexRecord = {
      id: "mem_stale_1",
      uri: "viking://resources/projects/p1/decisions/stale-1.md",
      version: 1,
      title: "旧版打包参数说明",
      scope: "project",
      projectId: "p1",
      kind: "decision",
      tier: "L2_RULE",
      status: "stale",
      pinned: false,
      abstract: "旧版打包参数说明，相关代码已重构",
      relatedPaths: ["services/gateway/src/old.ts"],
      staleReason: "代码已变更",
      staleChangedFiles: ["services/gateway/src/old.ts"],
      hitCount: 0,
      readCount: 0,
      createdAt: oldIso,
      updatedAt: oldIso,
    };
    const stalePinned: MemoryEntryIndexRecord = {
      id: "mem_sp_1",
      uri: "viking://resources/projects/p1/rules/stale-pin.md",
      version: 2,
      title: "已失效的置顶规则",
      scope: "project",
      projectId: "p1",
      kind: "rule",
      tier: "L3_CONSTITUTION",
      status: "stale",
      pinned: true,
      abstract: "必须检查旧路径 services/gateway/src/legacy.ts",
      relatedPaths: ["services/gateway/src/legacy.ts"],
      hitCount: 0,
      readCount: 0,
      createdAt: oldIso,
      updatedAt: oldIso,
    };
    const missingAppPinned: MemoryEntryIndexRecord = {
      id: "mem_app_1",
      uri: "viking://resources/projects/p1/rules/missing-app.md",
      version: 1,
      title: "网关接口鉴权约束",
      scope: "project",
      projectId: "p1",
      kind: "rule",
      tier: "L2_RULE",
      status: "active",
      pinned: true,
      abstract: "修改网关路由必须保留认证校验逻辑。",
      relatedPaths: ["services/gateway/src/botgroup/botgroup-route.ts"],
      hitCount: 1,
      readCount: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const longBody = [
      "严禁在未完成校验时删除 services/gateway/src/memory-bridge/memory-governance-service.ts 中的乐观锁检查。",
      "必须保留 arm64-v8a 构建约束并完整记录每次变更的验证结果与测试输出，确保线上稳定性不受任何影响。",
      "补充说明：".repeat(30),
    ].join("\n");
    const overlongPinned: MemoryEntryIndexRecord = {
      id: "mem_long_1",
      uri: "viking://resources/projects/p1/rules/overlong.md",
      version: 1,
      title: "超长置顶约束",
      scope: "project",
      projectId: "p1",
      kind: "rule",
      tier: "L2_RULE",
      status: "active",
      pinned: true,
      applicability: { mode: "conditional", pathPrefixes: ["services/gateway/"] },
      abstract: longBody.slice(0, 260),
      overview: longBody,
      relatedPaths: ["services/gateway/src/memory-bridge/memory-governance-service.ts"],
      hitCount: 2,
      readCount: 2,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await bridge.governanceStore.writeEntry(staleEntry, "旧版打包参数说明正文");
    await bridge.governanceStore.writeEntry(stalePinned, "已失效的置顶规则正文");
    await bridge.governanceStore.writeEntry(missingAppPinned, "修改网关路由必须保留认证校验逻辑。");
    await bridge.governanceStore.writeEntry(overlongPinned, longBody);

    // 6 条互不重合的冷置顶（触发 >5 软上限）
    const distinctCold = [
      { title: "数据库索引维护规范", text: "每周执行 VACUUM ANALYZE 检查慢查询与膨胀表。" },
      { title: "移动端字体缩放策略", text: "正文字阶遵循 Dynamic Type 且保持行高比例。" },
      { title: "日志轮转压缩周期", text: "生产 Nginx 访问日志按日切分保留十四天 gzip 归档。" },
      { title: "证书续期告警阈值", text: "TLS 证书剩余有效期低于十五天触发运维通知。" },
      { title: "对象存储生命周期规则", text: "临时导出报表七天后自动转入低频存储并清除分片。" },
      { title: "国际化占位符校对标准", text: "译文变量名须与英文源文案花括号严格一致禁止翻译。" },
    ];
    for (let i = 0; i < distinctCold.length; i += 1) {
      const item = distinctCold[i]!;
      await bridge.governanceStore.writeEntry(
        {
          id: `mem_cold_${i}`,
          uri: `viking://resources/projects/p2/rules/cold-${i}.md`,
          version: 1,
          title: item.title,
          scope: "project",
          projectId: "p2",
          kind: "rule",
          tier: "L2_RULE",
          status: "active",
          pinned: true,
          applicability: { mode: "always" },
          abstract: item.text,
          relatedPaths: [],
          hitCount: 0,
          readCount: 0,
          createdAt: oldIso,
          updatedAt: oldIso,
        },
        item.text,
      );
    }

    const beforeIndexStat = await fs.stat(path.join(dataDir, "memory-bridge", "index.json")).catch(() => undefined);
    const resp = await handleMemoryGovernanceRoute(
      makeReq("GET", "/memory/v2/hygiene/checkup", undefined, { limitPerCategory: "50" }),
      service,
      bridge,
    );
    const afterIndexStat = await fs.stat(path.join(dataDir, "memory-bridge", "index.json")).catch(() => undefined);
    assert.equal(resp?.statusCode, 200);
    const body = resp?.body as {
      ok: true;
      engineMode: string;
      summary: { totalCandidates: number; staleCount: number; conflictCount: number; pinnedCount: number; estimatedSavedChars: number };
      staleItems: Array<{ id: string; suggestedAction: string }>;
      pinnedItems: Array<{ id: string; issueType: string; suggestedAction: string; previewCompactAbstract?: string; previewApplicability?: { mode: string } }>;
    };
    assert.equal(body.ok, true);
    assert.equal(body.engineMode, "local_managed");
    assert.equal(beforeIndexStat?.mtimeMs, afterIndexStat?.mtimeMs, "体检不得修改索引文件");
    assert.equal(body.summary.staleCount, 2);
    assert.ok(body.staleItems.some((s) => s.id === "mem_stale_1" && s.suggestedAction === "forget"));
    assert.ok(body.pinnedItems.some((p) => p.id === "mem_sp_1" && p.issueType === "stale_pinned" && p.suggestedAction === "unpin"));
    assert.ok(body.pinnedItems.some((p) => p.id === "mem_app_1" && p.issueType === "missing_applicability" && p.previewApplicability?.mode === "conditional"));
    assert.ok(body.pinnedItems.some((p) => p.issueType === "over_limit_cold" && p.suggestedAction === "unpin"));
    const longItem = body.pinnedItems.find((p) => p.id === "mem_long_1");
    assert.ok(longItem, "超长置顶应产出精简提案");
    assert.equal(longItem.issueType, "overlong_abstract");
    assert.ok(longItem.previewCompactAbstract);
  } finally {
    bridge.dispose();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("B2: batch-pinned-action 版本冲突跳过、约束守护拦截、OV 先远端保底与上限 50 校验", async () => {
  const { dataDir, bridge, service } = await createLocalBridge();
  try {
    const bodyText = "严禁跳过 services/gateway/src/auth.ts 的鉴权校验，必须保持 arm64-v8a 唯一构建。";
    const e1: MemoryEntryIndexRecord = {
      id: "mem_p1",
      uri: "viking://resources/projects/p1/rules/p1.md",
      version: 3,
      title: "鉴权规则1",
      scope: "project",
      projectId: "p1",
      kind: "rule",
      tier: "L2_RULE",
      status: "active",
      pinned: true,
      abstract: bodyText,
      relatedPaths: ["services/gateway/src/auth.ts"],
      hitCount: 0,
      readCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const e2: MemoryEntryIndexRecord = {
      ...e1,
      id: "mem_p2",
      uri: "viking://resources/projects/p1/rules/p2.md",
      version: 1,
      title: "鉴权规则2",
    };
    await bridge.governanceStore.writeEntry(e1, bodyText);
    await bridge.governanceStore.writeEntry(e2, bodyText);

    // 1. unpin：e1 正常降级，e2 版本冲突单条跳过不阻塞同批
    const unpinResp = await handleMemoryGovernanceRoute(
      makeReq("POST", "/memory/v2/entries/batch-pinned-action", {
        action: "unpin",
        items: [
          { id: "mem_p1", expectedVersion: 3 },
          { id: "mem_p2", expectedVersion: 99 },
        ],
      }),
      service,
      bridge,
    );
    assert.equal(unpinResp?.statusCode, 200);
    const unpinBody = unpinResp?.body as { succeeded: Array<{ id: string }>; skipped: Array<{ id: string; code: string }> };
    assert.deepEqual(unpinBody.succeeded.map((x) => x.id), ["mem_p1"]);
    assert.equal(unpinBody.skipped[0]?.id, "mem_p2");
    assert.equal(unpinBody.skipped[0]?.code, "version_conflict");
    assert.equal((await bridge.governanceStore.getEntryById("mem_p1"))?.pinned, false);
    assert.equal((await bridge.governanceStore.getEntryById("mem_p2"))?.pinned, true);

    // 2. apply_compact：丢失关键约束锚点应被 guard_rejected 拦截，合法精简仅改 compactAbstract 不改原文
    const compactResp = await handleMemoryGovernanceRoute(
      makeReq("POST", "/memory/v2/entries/batch-pinned-action", {
        action: "apply_compact",
        items: [
          { id: "mem_p2", expectedVersion: 1, compactAbstract: "不要忘记鉴权" },
          { id: "mem_p1", expectedVersion: 4, compactAbstract: bodyText },
        ],
      }),
      service,
      bridge,
    );
    assert.equal(compactResp?.statusCode, 200);
    const compactBody = compactResp?.body as { succeeded: Array<{ id: string }>; skipped: Array<{ id: string; code: string }> };
    assert.deepEqual(compactBody.succeeded.map((x) => x.id), ["mem_p1"]);
    assert.equal(compactBody.skipped[0]?.id, "mem_p2");
    assert.equal(compactBody.skipped[0]?.code, "guard_rejected");
    const savedDisk = await bridge.governanceStore.readEntryBody(e1.uri);
    assert.equal(savedDisk?.body.trim(), bodyText, "严禁覆盖原始正文");

    // 3. apply_applicability
    const appResp = await handleMemoryGovernanceRoute(
      makeReq("POST", "/memory/v2/entries/batch-pinned-action", {
        action: "apply_applicability",
        items: [{ id: "mem_p2", expectedVersion: 1, applicability: { mode: "conditional", pathPrefixes: ["services/gateway/"] } }],
      }),
      service,
      bridge,
    );
    assert.equal(appResp?.statusCode, 200);
    assert.equal((await bridge.governanceStore.getEntryById("mem_p2"))?.applicability?.mode, "conditional");

    // 4. 上限 50 拦截（51 条返回 400 batch_limit_exceeded）
    const overItems = Array.from({ length: 51 }, (_, i) => ({ id: `mem_${i}`, expectedVersion: 1 }));
    const overResp = await handleMemoryGovernanceRoute(
      makeReq("POST", "/memory/v2/entries/batch-pinned-action", { action: "unpin", items: overItems }),
      service,
      bridge,
    );
    assert.equal(overResp?.statusCode, 400);
    assert.equal((overResp?.body as { error: string }).error, "batch_limit_exceeded");

    // 5. OV 模式先远端后本地保底：远端写入失败时本地置顶保持不变
    const origGetMode = bridge.getActiveEngineMode.bind(bridge);
    const origRemoteReady = bridge.remoteReady.bind(bridge);
    const origCanAccess = bridge.canAccessRemoteUri.bind(bridge);
    const origWriteContent = bridge.client.writeContent.bind(bridge.client);
    const callOrder: string[] = [];
    bridge.getActiveEngineMode = () => "openviking_native";
    bridge.remoteReady = () => true;
    bridge.canAccessRemoteUri = () => true;
    bridge.client.writeContent = async () => {
      callOrder.push("remote_fail");
      throw new Error("ov timeout");
    };
    const ovFail = await service.batchPinnedAction({
      action: "unpin",
      items: [{ id: "mem_p2", expectedVersion: 2 }],
    });
    assert.equal(ovFail.succeeded.length, 0);
    assert.equal(ovFail.skipped[0]?.code, "remote_unavailable");
    assert.equal((await bridge.governanceStore.getEntryById("mem_p2"))?.pinned, true, "远端失败不得修改本地置顶");

    bridge.client.writeContent = async () => {
      callOrder.push("remote_ok");
      return { ok: true } as never;
    };
    const origWriteEntry = bridge.governanceStore.writeEntry.bind(bridge.governanceStore);
    bridge.governanceStore.writeEntry = async (...args) => {
      callOrder.push("local_ok");
      return origWriteEntry(...args);
    };
    const ovOk = await service.batchPinnedAction({
      action: "unpin",
      items: [{ id: "mem_p2", expectedVersion: 2 }],
    });
    assert.equal(ovOk.succeeded.length, 1);
    assert.deepEqual(callOrder, ["remote_fail", "remote_ok", "local_ok"], "OV 模式必须先远端后本地");

    // restore
    bridge.getActiveEngineMode = origGetMode;
    bridge.remoteReady = origRemoteReady;
    bridge.canAccessRemoteUri = origCanAccess;
    bridge.client.writeContent = origWriteContent;
    bridge.governanceStore.writeEntry = origWriteEntry;

    // 6. batch-forget / batch-restore 上限对齐至 50（25 通过，51 拦截）
    const ids25: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      const created = await service.createEntry({
        title: `批量上限验证条目 ${i}`,
        content: `批量上限验证正文内容 ${i}，确保 25 条可一次性操作。`,
        scope: "project",
        projectId: "p-batch",
        forceCreate: true,
      });
      ids25.push(created.entry!.id);
    }
    const forget25 = await handleMemoryGovernanceRoute(
      makeReq("POST", "/memory/v2/entries/batch-forget", { entryIds: ids25 }),
      service,
      bridge,
    );
    assert.equal(forget25?.statusCode, 200);
    assert.equal((forget25?.body as { succeededIds: string[] }).succeededIds.length, 25);

    const restore25 = await handleMemoryGovernanceRoute(
      makeReq("POST", "/memory/v2/entries/batch-restore", { entryIds: ids25 }),
      service,
      bridge,
    );
    assert.equal(restore25?.statusCode, 200);
    assert.equal((restore25?.body as { succeededIds: string[] }).succeededIds.length, 25);

    const ids51 = Array.from({ length: 51 }, (_, i) => `mem_fake_${i}`);
    const forget51 = await handleMemoryGovernanceRoute(
      makeReq("POST", "/memory/v2/entries/batch-forget", { entryIds: ids51 }),
      service,
      bridge,
    );
    assert.equal(forget51?.statusCode, 400);
    assert.equal((forget51?.body as { error: string }).error, "batch_limit_exceeded");
    const restore51 = await handleMemoryGovernanceRoute(
      makeReq("POST", "/memory/v2/entries/batch-restore", { entryIds: ids51 }),
      service,
      bridge,
    );
    assert.equal(restore51?.statusCode, 400);
    assert.equal((restore51?.body as { error: string }).error, "batch_limit_exceeded");
  } finally {
    bridge.dispose();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("B3: P1-2 回归 — 正文含额外锚点时体检预览与 apply_compact 校验口径一致且成功落盘", async () => {
  const { dataDir, bridge, service } = await createLocalBridge();
  try {
    const shortOverview = [
      "日常打包构建说明与目录结构补充介绍。",
      "一般性的研发协作流程备注。".repeat(12),
    ].join("\n");
    const diskBodyWithExtraAnchors = [
      "严禁绕过 services/gateway/src/auth/extra-guard.ts 的签名验证，必须保留 arm64-v8a 唯一构建目标。",
      "补充说明：".repeat(35),
    ].join("\n");

    const entry: MemoryEntryIndexRecord = {
      id: "mem_anchor_sync_1",
      uri: "viking://resources/projects/p-sync/rules/anchor-sync.md",
      version: 1,
      title: "正文含额外约束锚点规则",
      scope: "project",
      projectId: "p-sync",
      kind: "rule",
      tier: "L2_RULE",
      status: "active",
      pinned: true,
      applicability: { mode: "conditional", pathPrefixes: ["services/gateway/"] },
      abstract: shortOverview.slice(0, 240),
      overview: shortOverview,
      relatedPaths: ["services/gateway/src/auth/extra-guard.ts"],
      hitCount: 1,
      readCount: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await bridge.governanceStore.writeEntry(entry, diskBodyWithExtraAnchors);

    const beforeStat = await fs.stat(path.join(dataDir, "memory-bridge", "index.json")).catch(() => undefined);
    const checkup1 = await handleMemoryGovernanceRoute(
      makeReq("GET", "/memory/v2/hygiene/checkup", undefined, { projectId: "p-sync" }),
      service,
      bridge,
    );
    const afterStat = await fs.stat(path.join(dataDir, "memory-bridge", "index.json")).catch(() => undefined);
    assert.equal(checkup1?.statusCode, 200);
    assert.equal(beforeStat?.mtimeMs, afterStat?.mtimeMs, "体检仍须保持严格只读 0 写盘");

    const item = (checkup1?.body as {
      pinnedItems: Array<{
        id: string;
        version: number;
        issueType: string;
        previewCompactAbstract?: string;
      }>;
    }).pinnedItems.find((p) => p.id === entry.id);
    assert.ok(item, "应产出精简摘要提案");
    assert.equal(item.issueType, "overlong_abstract");
    assert.ok(item.previewCompactAbstract?.includes("services/gateway/src/auth/extra-guard.ts"));
    assert.ok(item.previewCompactAbstract?.includes("arm64-v8a"));

    const applyResp = await handleMemoryGovernanceRoute(
      makeReq("POST", "/memory/v2/entries/batch-pinned-action", {
        action: "apply_compact",
        items: [
          {
            id: item.id,
            expectedVersion: item.version,
            compactAbstract: item.previewCompactAbstract,
          },
        ],
      }),
      service,
      bridge,
    );
    assert.equal(applyResp?.statusCode, 200);
    const applyBody = applyResp?.body as {
      succeeded: Array<{ id: string; version: number }>;
      skipped: Array<{ id: string; code: string; message: string }>;
    };
    assert.equal(applyBody.skipped.length, 0, `不应被 guard_rejected 拦截: ${JSON.stringify(applyBody.skipped)}`);
    assert.deepEqual(applyBody.succeeded.map((s) => s.id), [entry.id]);

    const updatedDisk = await bridge.governanceStore.readEntryBody(entry.uri);
    assert.equal(updatedDisk?.body.trim(), diskBodyWithExtraAnchors.trim(), "严禁改写原始正文");

    // 再次体检，因 compactAbstractSourceHash 与 disk.body 哈希一致，不应再重复告警
    const checkup2 = await handleMemoryGovernanceRoute(
      makeReq("GET", "/memory/v2/hygiene/checkup", undefined, { projectId: "p-sync" }),
      service,
      bridge,
    );
    const repeated = (checkup2?.body as { pinnedItems: Array<{ id: string; issueType: string }> }).pinnedItems
      .find((p) => p.id === entry.id && p.issueType === "overlong_abstract");
    assert.equal(repeated, undefined, "应用精简摘要后不应重复告警 overlong_abstract");
  } finally {
    bridge.dispose();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
