import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import {
  OPENVIKING_CONFIG_DEFAULTS,
  type MemoryHit,
} from "./memory-bridge-types.js";
import {
  MemoryBridgeService,
  searchLocalScopedEntries,
} from "./memory-bridge-service.js";
import { assembleMemoryPromptContextStructured } from "./memory-context-assembler.js";
import { handleMemoryGovernanceRoute } from "./memory-governance-route.js";
import { MemoryGovernanceService } from "./memory-governance-service.js";
import type { MemoryEntryIndexRecord } from "./memory-governance-types.js";
import {
  applyRemoteRecallNoiseDefense,
  MemoryObsoleteSweeper,
  OpenVikingTombstoneCache,
} from "./memory-obsolete-sweeper.js";
import {
  MemoryPinnedAutoTuner,
  validateConstraintPreservation,
} from "./memory-pinned-auto-tuner.js";
import { OpenVikingEntryState } from "./openviking-entry-state.js";

const DAY_MS = 24 * 60 * 60 * 1_000;

async function setupBridge(t: TestContext, opts?: { enabled?: boolean; nowMs?: number }) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-auto-hyg-"));
  const bridge = new MemoryBridgeService({
    dataDir,
    autoGovernOnStartup: false,
    openViking: {
      ...OPENVIKING_CONFIG_DEFAULTS,
      enabled: opts?.enabled ?? false,
      baseUrl: "http://127.0.0.1:1933",
    },
    fetchImpl: async (url) =>
      Response.json(String(url).endsWith("/health") ? { healthy: true } : { user: "test" }),
  });
  t.after(async () => {
    bridge.dispose();
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const service = new MemoryGovernanceService({ bridge });
  await bridge.initialize();
  if (opts?.enabled) {
    await bridge.getOpenVikingSnapshot({ probe: true });
  }
  const route = async (name: string, body?: object) =>
    handleMemoryGovernanceRoute(
      {
        pathname: `/memory/v2/${name}`,
        method: body ? "POST" : "GET",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => body,
      },
      service,
      bridge,
    );
  return { bridge, service, route, dataDir };
}

function makeRecord(overrides: Partial<MemoryEntryIndexRecord> & { id: string; uri: string; title: string }): MemoryEntryIndexRecord {
  const nowIso = new Date().toISOString();
  return {
    version: 1,
    scope: "project",
    projectId: "proj-hyg",
    kind: "rule",
    tier: "L2_EXPERIENCE",
    status: "active",
    pinned: false,
    abstract: "",
    relatedPaths: [],
    hitCount: 0,
    readCount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
  };
}

test("1. 源头止膨：project_constitution 与 bot_global_promotion 不再写死 pinned=true，pinned_override 保留置顶", async (t) => {
  const { bridge } = await setupBridge(t);

  const projRes = await bridge.constitutionApplier.createProposalWithResult({
    targetType: "project_constitution",
    title: "Gateway 接口超时规范",
    kind: "convention",
    scopeContext: { projectId: "proj-hyg" },
    content: "所有 Gateway 下游请求必须携带 AbortSignal 超时控制，避免连接悬挂。",
    rationale: "防止请求永久挂起",
  });
  assert.equal(projRes.appliedEntry?.pinned, false);
  assert.equal(projRes.appliedEntry?.tier, "L3_CONSTITUTION");

  const botRes = await bridge.constitutionApplier.createProposalWithResult({
    targetType: "bot_global_promotion",
    title: "后端接口错误码规范",
    kind: "rule",
    scopeContext: { botId: "backend-bot" },
    content: "所有 REST 错误响应必须返回结构化 error 与 message 字段。",
    rationale: "统一错误契约",
  });
  assert.equal(botRes.appliedEntry?.pinned, false);

  // pinned_override 保持 pinned: true
  const existingPinned = await bridge.governanceStore.writeEntry(
    makeRecord({
      id: "mem_existing_pin",
      uri: "viking://resources/projects/proj-hyg/decisions/pinned-rule.md",
      title: "核心红线",
      pinned: true,
      tier: "L3_CONSTITUTION",
    }),
    "严禁在日志中打印明文 API Key。",
  );
  const overrideRes = await bridge.constitutionApplier.createProposalWithResult({
    targetType: "pinned_override",
    title: "核心红线",
    kind: "rule",
    scopeContext: { projectId: "proj-hyg" },
    targetUri: existingPinned.uri,
    content: "严禁在日志中打印明文 API Key 或用户凭证。",
    rationale: "补充凭证红线",
  });
  assert.equal(overrideRes.appliedEntry?.pinned, true);
});

test("2. 注入漏斗止血与软硬预算解耦：先过滤再排序限量 + 软预算超限时保底 1~2 条语义记忆", async (t) => {
  const { bridge } = await setupBridge(t);
  const baseMs = Date.parse("2026-12-20T00:00:00.000Z");

  // 写入 5 条更新很新但不适用当前 query 的条件置顶（以前会被 .slice(0, 5) 占满）
  for (let i = 1; i <= 5; i += 1) {
    await bridge.governanceStore.writeEntry(
      makeRecord({
        id: `mem_inapp_${i}`,
        uri: `viking://resources/projects/proj-hyg/decisions/inapp-${i}.md`,
        title: `iOS 打包规则 ${i}`,
        pinned: true,
        applicability: { mode: "conditional", platforms: ["ios"], keywords: ["testflight", "xcode"] },
        updatedAt: new Date(baseMs + (20 + i) * 1_000).toISOString(),
      }),
      `仅在 iOS TestFlight 打包场景生效的规则 ${i}。`,
    );
  }
  // 写入第 6~8 条更新较旧但精准命中当前 query 的条件置顶
  for (let i = 1; i <= 3; i += 1) {
    await bridge.governanceStore.writeEntry(
      makeRecord({
        id: `mem_match_${i}`,
        uri: `viking://resources/projects/proj-hyg/decisions/match-${i}.md`,
        title: `Gateway 缓存规范 ${i}`,
        pinned: true,
        applicability: { mode: "conditional", keywords: ["gateway", "redis-cache"] },
        updatedAt: new Date(baseMs + i * 1_000).toISOString(),
      }),
      `Gateway redis-cache 必须设置 TTL 与容量上限（规则 ${i}）。`,
    );
  }

  const recalled = await bridge.assemblePromptContextWithTrace(
    { projectId: "proj-hyg" },
    "请排查 gateway 的 redis-cache 内存占用",
    { includeRepoMap: false, includeToolHint: false },
  );
  const recalledUris = new Set(recalled.trace.recalledEntries.map((e) => e.uri));
  for (let i = 1; i <= 3; i += 1) {
    assert.ok(
      recalledUris.has(`viking://resources/projects/proj-hyg/decisions/match-${i}.md`),
      `命中置顶 ${i} 必须被注入`,
    );
  }
  for (let i = 1; i <= 5; i += 1) {
    assert.ok(
      !recalledUris.has(`viking://resources/projects/proj-hyg/decisions/inapp-${i}.md`),
      `不适用置顶 ${i} 不应被注入`,
    );
  }
  assert.ok((recalled.trace.omittedCounts?.inapplicable ?? 0) >= 5);

  // 软硬预算解耦：适用置顶总长 ~3,000 字（soft=2400, hard=4800），不触发 pauseRequired 且保底 1~2 条语义记忆
  const longRules: MemoryHit[] = Array.from({ length: 14 }, (_, idx) => ({
    id: `m_${idx}`,
    uri: `viking://resources/projects/proj-hyg/decisions/long-rule-${idx}.md`,
    title: `强约束核心生产红线规则编号 ${idx}`,
    scope: "project",
    tier: "L3_CONSTITUTION",
    status: "active",
    pinned: true,
    mandatory: true,
    categoryHint: "mandatory_rule",
    score: 1.5,
    abstract: `规则 ${idx}：严禁绕过权限校验、并发锁与原子落盘流程，所有服务端持久化与跨模块变更必须经过完整审计追踪与类型验证且不得静默吞掉异常。`,
  }));
  const relevantHits: MemoryHit[] = [
    {
      id: "rel_1",
      uri: "viking://resources/projects/proj-hyg/decisions/rel-1.md",
      title: "近期排查结论 1",
      scope: "project",
      tier: "L2_EXPERIENCE",
      status: "active",
      pinned: false,
      categoryHint: "relevant_conclusion",
      score: 0.92,
      abstract: "上次连接池耗尽是因为未释放事务句柄，改为 finally 统一释放。",
    },
    {
      id: "rel_2",
      uri: "viking://resources/projects/proj-hyg/decisions/rel-2.md",
      title: "近期排查结论 2",
      scope: "project",
      tier: "L2_EXPERIENCE",
      status: "active",
      pinned: false,
      categoryHint: "relevant_conclusion",
      score: 0.88,
      abstract: "重试退避需要加入抖动，避免下游雪崩。",
    },
  ];
  const assembled = assembleMemoryPromptContextStructured({
    hits: [...longRules, ...relevantHits],
    maxChars: 2_400,
    hardMaxChars: 4_800,
    includeToolHint: false,
  });
  assert.equal(assembled.softBudgetExceeded, true);
  assert.equal(assembled.pauseRequired, false);
  const includedRelevant = assembled.included.filter((i) => i.category === "relevant_conclusion");
  assert.ok(includedRelevant.length >= 1 && includedRelevant.length <= 2, "软预算超限时须保底 1~2 条语义记忆");
});

test("3. 置顶自动瘦身：超 5 条冷置顶与高重合旧置顶自动取消置顶，0 删除；活跃置顶不误降级", async (t) => {
  const { bridge } = await setupBridge(t);
  const nowMs = Date.parse("2026-12-27T00:00:00.000Z");
  const coldIso = new Date(nowMs - 40 * DAY_MS).toISOString();
  const recentIso = new Date(nowMs - 3 * DAY_MS).toISOString();

  // 4 条近期活跃且主题完全不同的置顶
  const hotSpecs = [
    { id: "pin_hot_1", title: "数据库迁移原子锁规范", body: "PostgreSQL 表结构变更必须使用在线锁超时参数并附回滚脚本。" },
    { id: "pin_hot_2", title: "前端 Vite 分包缓存策略", body: "Console Web 静态资源需启用内容哈希与长期浏览器缓存头。" },
    { id: "pin_hot_3", title: "Android 签名密钥离线保管", body: "移动端 APK 仅支持 arm64-v8a 且签名 keystore 严禁提交代码仓。" },
    { id: "pin_hot_4", title: "WebSocket 心跳断线重连", body: "长连接网关需每 30 秒发送 ping 并在三次超时后触发指数退避重连。" },
  ];
  for (const spec of hotSpecs) {
    await bridge.governanceStore.writeEntry(
      makeRecord({
        id: spec.id,
        uri: `viking://resources/projects/proj-hyg/decisions/${spec.id}.md`,
        title: spec.title,
        pinned: true,
        lastHitAt: recentIso,
        createdAt: coldIso,
        updatedAt: recentIso,
      }),
      spec.body,
    );
  }
  // 3 条超过 30 天未访问且 14 天未编辑、主题各异的冷置顶（总计 7 条，超软上限 5 条）
  const coldSpecs = [
    { id: "pin_cold_1", title: "旧版 Docker 镜像仓库地址", body: "早期内网 Harbor 镜像仓库已停用，保留记录供追溯。" },
    { id: "pin_cold_2", title: "临时灰度白名单名单", body: "十月份内测账号白名单清单，现已全量开放。" },
    { id: "pin_cold_3", title: "历史压测集群节点列表", body: "压测机房临时分配的测试节点与端口映射说明。" },
  ];
  for (const spec of coldSpecs) {
    await bridge.governanceStore.writeEntry(
      makeRecord({
        id: spec.id,
        uri: `viking://resources/projects/proj-hyg/decisions/${spec.id}.md`,
        title: spec.title,
        pinned: true,
        createdAt: coldIso,
        updatedAt: coldIso,
      }),
      spec.body,
    );
  }
  // 1 条与 pin_hot_1 高度重合且同极性的旧置顶
  await bridge.governanceStore.writeEntry(
    makeRecord({
      id: "pin_dup_old",
      uri: "viking://resources/projects/proj-hyg/decisions/pin_hot_1-dup.md",
      title: "数据库迁移原子锁规范",
      pinned: true,
      lastHitAt: recentIso,
      createdAt: coldIso,
      updatedAt: coldIso,
    }),
    "PostgreSQL 表结构变更必须使用在线锁超时参数并附回滚脚本。",
  );

  const tuner = new MemoryPinnedAutoTuner({
    governanceStore: bridge.governanceStore,
    client: bridge.client,
    getEngineMode: () => "local_managed",
    remoteReady: () => false,
    canAccessRemoteUri: () => false,
    invalidateSearchCache: () => bridge.invalidateSearchCache(),
    now: () => nowMs,
  });

  const report = await tuner.tunePinnedEntries();
  assert.equal(report.demotedDuplicateCount, 1);
  assert.equal(report.demotedColdCount, 2);

  const all = await bridge.governanceStore.listEntries();
  assert.equal(all.length, 8, "自动瘦身严禁物理删除任何条目");
  assert.equal(all.filter((e) => e.pinned).length, 5);
  assert.equal((await bridge.governanceStore.getEntryById("pin_dup_old"))?.pinned, false);
  for (let i = 1; i <= 4; i += 1) {
    assert.equal((await bridge.governanceStore.getEntryById(`pin_hot_${i}`))?.pinned, true);
  }
  const audits = await tuner.getAuditEntries();
  assert.ok(audits.length >= 3);
});

test("4. OV 模式降级原子保底：先写远端成功再取消本地置顶；远端失败保持 pinned=true", async (t) => {
  const { bridge } = await setupBridge(t, { enabled: true });
  const nowMs = Date.parse("2026-12-27T00:00:00.000Z");
  const coldIso = new Date(nowMs - 40 * DAY_MS).toISOString();
  const recentIso = new Date(nowMs - 2 * DAY_MS).toISOString();

  const ovHotSpecs = [
    { id: "ov_hot_1", title: "鉴权令牌刷新机制", body: "JWT 刷新令牌必须在服务端轮换并吊销旧会话。" },
    { id: "ov_hot_2", title: "日志脱敏过滤规则", body: "网关日志中间件必须掩码化所有手机号与身份证字段。" },
    { id: "ov_hot_3", title: "对象存储上传限速", body: "R2 文件上传单次限制 50MB 并校验 MIME 类型。" },
    { id: "ov_hot_4", title: "SQLite 写入并发模式", body: "本地缓存数据库必须开启 WAL 模式与 busy_timeout。" },
    { id: "ov_hot_5", title: "定时任务防重入规范", body: "Cron 调度器同一任务在未结束前严禁并发重叠触发。" },
  ];
  for (const spec of ovHotSpecs) {
    await bridge.governanceStore.writeEntry(
      makeRecord({
        id: spec.id,
        uri: `viking://resources/projects/proj-hyg/decisions/${spec.id}.md`,
        title: spec.title,
        pinned: true,
        lastHitAt: recentIso,
        createdAt: coldIso,
        updatedAt: recentIso,
      }),
      spec.body,
    );
  }
  await bridge.governanceStore.writeEntry(
    makeRecord({
      id: "ov_cold_1",
      uri: "viking://resources/projects/proj-hyg/decisions/ov-cold-1.md",
      title: "OV 冷置顶 1",
      pinned: true,
      createdAt: coldIso,
      updatedAt: coldIso,
    }),
    "OV 历史冷置顶内容，超过 30 天未命中。",
  );

  const tuner = new MemoryPinnedAutoTuner({
    governanceStore: bridge.governanceStore,
    client: bridge.client,
    getEngineMode: () => "openviking_native",
    remoteReady: () => true,
    canAccessRemoteUri: () => true,
    entryState: new OpenVikingEntryState(bridge),
    invalidateSearchCache: () => bridge.invalidateSearchCache(),
    now: () => nowMs,
  });

  // 场景 A：远端 writeContent 失败 -> 保持本地 pinned: true 不降级
  bridge.client.writeContent = async () => {
    throw new Error("remote_write_failed");
  };
  const failReport = await tuner.tunePinnedEntries();
  assert.equal(failReport.demotedColdCount, 0);
  assert.equal(failReport.skippedRemoteUnavailable, 1);
  assert.equal((await bridge.governanceStore.getEntryById("ov_cold_1"))?.pinned, true);

  // 场景 B：远端 writeContent 成功 -> 先写远端再取消本地置顶
  const writtenUris: string[] = [];
  bridge.client.writeContent = async (input) => {
    writtenUris.push(input.uri);
    assert.ok(!input.tags?.includes("pinned=true"));
    return { ok: true };
  };
  const okReport = await tuner.tunePinnedEntries();
  assert.equal(okReport.demotedColdCount, 1);
  assert.deepEqual(writtenUris, ["viking://resources/projects/proj-hyg/decisions/ov-cold-1.md"]);
  assert.equal((await bridge.governanceStore.getEntryById("ov_cold_1"))?.pinned, false);
});

test("5. compactAbstract 压缩、约束词守护与正文变更自动失效", async (t) => {
  const { bridge } = await setupBridge(t);
  const originalBody = [
    "Android 正式发版硬红线：仅允许打包 arm64-v8a 架构，严禁恢复 armeabi-v7a 或 x86_64，核心构建脚本位于 scripts/build-android.sh。",
    "以下为背景补充说明：" + "详细排查历史与环境配置记录。".repeat(18),
  ].join("\n");

  const entry = await bridge.governanceStore.writeEntry(
    makeRecord({
      id: "pin_compact_1",
      uri: "viking://resources/projects/proj-hyg/decisions/android-abi.md",
      title: "Android ABI 红线",
      pinned: true,
      applicability: { mode: "always" },
    }),
    originalBody,
  );

  // 守护校验：丢失否定词、路径或架构常量必须拦截
  const badNoNeg = validateConstraintPreservation(originalBody, "打包 arm64-v8a，脚本 scripts/build-android.sh。");
  assert.equal(badNoNeg.ok, false);
  const badNoPath = validateConstraintPreservation(originalBody, "仅允许 arm64-v8a，严禁恢复 armeabi-v7a 与 x86_64。");
  assert.equal(badNoPath.ok, false);

  const tuner = new MemoryPinnedAutoTuner({
    governanceStore: bridge.governanceStore,
    client: bridge.client,
    getEngineMode: () => "local_managed",
    remoteReady: () => false,
    canAccessRemoteUri: () => false,
    invalidateSearchCache: () => bridge.invalidateSearchCache(),
  });
  const report = await tuner.tunePinnedEntries();
  assert.equal(report.compactedAbstractCount, 1);

  const updated = await bridge.governanceStore.getEntryById(entry.id);
  assert.ok(updated?.compactAbstract);
  assert.ok(updated!.compactAbstract!.length <= 200);
  const disk = await bridge.governanceStore.readEntryBody(entry.uri);
  assert.equal(disk?.body.trim(), originalBody.trim(), "原始正文必须原封不动");

  // 注入时优先消费 compactAbstract
  const recalled = await bridge.assemblePromptContextWithTrace(
    { projectId: "proj-hyg" },
    "检查打包配置",
    { includeRepoMap: false, includeToolHint: false },
  );
  const hit = recalled.trace.recalledEntries.find((e) => e.uri === entry.uri);
  assert.equal(hit?.abstract, updated?.compactAbstract);

  // 修改正文后旧 compactAbstract 自动失效
  const edited = await bridge.governanceStore.writeEntry(
    { ...updated!, version: updated!.version + 1, updatedAt: new Date().toISOString() },
    "更新后的正文：仅允许打包 arm64-v8a。",
  );
  assert.equal(edited.compactAbstract, undefined);
  assert.equal(edited.compactAbstractSourceHash, undefined);
});

test("6. OV 检索防噪（墓碑过滤/超 14d 降权/提日期豁免/同日折叠）与 OV 软归档+恢复清墓碑闭环", async (t) => {
  const { bridge, service } = await setupBridge(t, { enabled: true });
  const nowMs = Date.parse("2026-12-27T00:00:00.000Z");

  // A. 纯函数防噪测试
  const hits: MemoryHit[] = [
    {
      uri: "viking://resources/projects/proj-hyg/events/2026/11/01/hidden.md",
      title: "已被墓碑屏蔽的事件",
      scope: "project",
      tier: "L1_CACHE",
      status: "active",
      score: 0.99,
      abstract: "已归档事件",
    },
    { uri: "viking://resources/projects/proj-hyg/events/2026/11/01/old-deploy-a.md", title: "旧发布排查记录", scope: "project", tier: "L1_CACHE", status: "active", score: 0.9, abstract: "排查发布脚本端口占用并重启服务" },
    { uri: "viking://resources/projects/proj-hyg/events/2026/11/01/old-deploy-b.md", title: "旧发布排查记录", scope: "project", tier: "L1_CACHE", status: "active", score: 0.85, abstract: "排查发布脚本端口占用并重启服务" },
    { uri: "viking://resources/projects/proj-hyg/decisions/evergreen.md", title: "长期架构决策", scope: "project", tier: "L2_EXPERIENCE", status: "active", score: 0.7, abstract: "统一走原子落盘" },
  ];
  const hiddenSet = new Set(["viking://resources/projects/proj-hyg/events/2026/11/01/hidden.md"]);
  const normalDefended = applyRemoteRecallNoiseDefense(hits, {
    query: "排查发布脚本",
    nowMs,
    isHiddenUri: (u) => hiddenSet.has(u),
  });
  assert.equal(normalDefended.length, 2, "墓碑过滤 1 条 + 同日高重合折叠 1 条，应剩 2 条");
  assert.equal(normalDefended[0]?.uri, "viking://resources/projects/proj-hyg/decisions/evergreen.md");
  assert.ok(Math.abs((normalDefended[1]?.score ?? 0) - 0.9 * 0.45) < 1e-6);

  // query 显式提及日期时豁免降权
  const dateMentioned = applyRemoteRecallNoiseDefense(hits, {
    query: "查一下 2026-11-01 的发布记录",
    nowMs,
    isHiddenUri: (u) => hiddenSet.has(u),
  });
  assert.equal(dateMentioned[0]?.uri, "viking://resources/projects/proj-hyg/events/2026/11/01/old-deploy-a.md");
  assert.equal(dateMentioned[0]?.score, 0.9);

  // B. OV 定时软归档 -> 写入本地回收站镜像 + setTags + 墓碑 -> restoreEntry 清理墓碑
  const remoteEventUri = "viking://resources/projects/proj-hyg/events/2026/11/05/session-note.md";
  const taggedCalls: Array<{ uri: string; tags: string[] }> = [];
  bridge.client.listDirectory = async (uri) => {
    if (uri === "viking://resources/projects") {
      return [{ name: "session-note.md", uri: remoteEventUri, isDir: false, modTime: "2026-11-05T08:00:00.000Z" }];
    }
    return [];
  };
  bridge.client.readContent = async () => "一次性历史排查日志正文";
  bridge.client.setTags = async (input) => {
    taggedCalls.push({ uri: input.uri, tags: input.tags });
    return { ok: true };
  };
  bridge.client.writeContent = async () => ({ ok: true });

  const entryState = new OpenVikingEntryState(bridge);
  const tombstoneCache = new OpenVikingTombstoneCache(entryState);
  const sweeper = new MemoryObsoleteSweeper({
    governanceStore: bridge.governanceStore,
    client: bridge.client,
    tombstoneCache,
    pinnedTuner: bridge.pinnedAutoTuner,
    getEngineMode: () => "openviking_native",
    remoteReady: () => true,
    canAccessRemoteUri: () => true,
    listRemoteRootUris: async () => ["viking://resources/projects"],
    invalidateSearchCache: () => bridge.invalidateSearchCache(),
    now: () => nowMs,
  });

  const run = await sweeper.runAutoHygiene({ trigger: "scheduled", skipPinnedTune: true });
  assert.equal(run.obsolete.archivedCount, 1);
  assert.equal(taggedCalls.length, 1);
  assert.deepEqual(taggedCalls[0]?.tags, ["status=forgotten"]);
  assert.equal(await tombstoneCache.isHidden(remoteEventUri), true);

  const mirrored = await bridge.governanceStore.getEntryByUri(remoteEventUri);
  assert.equal(mirrored?.status, "forgotten");
  assert.ok(mirrored?.purgeAt);

  // 调用 restoreEntry 后恢复且清理墓碑
  const restored = await service.restoreEntry(mirrored!.id);
  assert.equal(restored.entry.status, "active");
  assert.equal((await entryState.read(remoteEventUri))?.hidden, undefined);
  assert.equal(await bridge.tombstoneCache.isHidden(remoteEventUri), false);
});

test("7. 本地定时清扫（事件/stale/删文件/45d 冷记忆、不写拒绝指纹、单批上限 50）与状态/手动接口兼容", async (t) => {
  const { bridge, route, dataDir } = await setupBridge(t);
  const repoDir = path.join(dataDir, "fake-repo");
  await fs.mkdir(repoDir, { recursive: true });

  const nowMs = Date.parse("2026-12-27T00:00:00.000Z");
  const d20Iso = new Date(nowMs - 20 * DAY_MS).toISOString();
  const d50Iso = new Date(nowMs - 50 * DAY_MS).toISOString();

  // 1) 超 14d 事件
  await bridge.governanceStore.writeEntry(
    makeRecord({
      id: "loc_event_1",
      uri: "viking://resources/projects/proj-hyg/events/2026/12/01/note.md",
      title: "旧事件",
      kind: "digest",
      createdAt: d20Iso,
      updatedAt: d20Iso,
    }),
    "一次性会议记录",
  );
  // 2) stale 且关联文件已删除
  await bridge.governanceStore.writeEntry(
    makeRecord({
      id: "loc_stale_deleted",
      uri: "viking://resources/projects/proj-hyg/decisions/deleted-file.md",
      title: "已删文件关联记忆",
      status: "stale",
      relatedPaths: ["src/removed-module.ts"],
      createdAt: new Date(nowMs - 2 * DAY_MS).toISOString(),
      updatedAt: new Date(nowMs - 2 * DAY_MS).toISOString(),
    }),
    "指向已删除文件的说明",
  );
  // 3) 45d 冷置非规则记忆
  await bridge.governanceStore.writeEntry(
    makeRecord({
      id: "loc_cold_exp",
      uri: "viking://resources/projects/proj-hyg/decisions/old-exp.md",
      title: "长期未用经验",
      kind: "experience",
      createdAt: d50Iso,
      updatedAt: d50Iso,
    }),
    "50 天前的一次性调试经验",
  );
  // 4) 保护项：置顶与 rule 类 50d 未访问也不被自动清扫
  await bridge.governanceStore.writeEntry(
    makeRecord({
      id: "loc_protected_rule",
      uri: "viking://resources/projects/proj-hyg/decisions/rule-keep.md",
      title: "长期规则",
      kind: "rule",
      createdAt: d50Iso,
      updatedAt: d50Iso,
    }),
    "长期有效的规则不应被冷清扫",
  );
  // 5) 再灌入 55 条超期事件验证单批硬上限 50
  for (let i = 0; i < 55; i += 1) {
    await bridge.governanceStore.writeEntry(
      makeRecord({
        id: `loc_batch_${i}`,
        uri: `viking://resources/projects/proj-hyg/events/2026/11/10/e-${i}.md`,
        title: `批量事件 ${i}`,
        kind: "digest",
        createdAt: d50Iso,
        updatedAt: d50Iso,
      }),
      `批量事件正文 ${i}`,
    );
  }

  const sweeper = new MemoryObsoleteSweeper({
    governanceStore: bridge.governanceStore,
    client: bridge.client,
    tombstoneCache: bridge.tombstoneCache,
    pinnedTuner: bridge.pinnedAutoTuner,
    getEngineMode: () => "local_managed",
    remoteReady: () => false,
    canAccessRemoteUri: () => false,
    listRemoteRootUris: async () => [],
    resolveProjectRepoRoot: async () => repoDir,
    invalidateSearchCache: () => bridge.invalidateSearchCache(),
    now: () => nowMs,
  });

  const run = await sweeper.runAutoHygiene({ trigger: "scheduled", skipPinnedTune: true });
  assert.equal(run.obsolete.archivedCount, 50, "单批软归档必须受硬上限 50 约束");
  assert.equal(
    bridge.governanceStore.fingerprintMatcher.listAll().length,
    0,
    "自动软归档严禁写入拒绝指纹",
  );
  assert.equal((await bridge.governanceStore.getEntryById("loc_protected_rule"))?.status, "active");
  assert.equal((await bridge.governanceStore.getEntryById("loc_stale_deleted"))?.status, "superseded");
  assert.equal((await bridge.governanceStore.getEntryById("loc_cold_exp"))?.status, "active", "普通记忆满 45 天未用不再自动进回收站");
  assert.equal(run.obsolete.archivedByCategory.cold, 0, "向后兼容保留 cold 计数字段且恒为 0");

  // 接口兼容校验：GET /memory/v2/status 与 POST /memory/v2/auto-govern
  const governRes = await route("auto-govern", {});
  assert.equal(governRes?.statusCode, 200);
  const governBody = governRes?.body as Record<string, unknown>;
  assert.ok(governBody.autoHygiene, "POST /memory/v2/auto-govern 必须附带 autoHygiene 摘要");

  const statusRes = await route("status");
  assert.equal(statusRes?.statusCode, 200);
  const statusBody = statusRes?.body as Record<string, unknown>;
  assert.ok(statusBody.autoHygiene, "GET /memory/v2/status 必须附带 autoHygiene 摘要");
});

test("8. P1/P2 回归：OV snake_case 目录/name 相对路径/边界过滤/user 命名空间/单层 frontmatter 恢复与约束词对齐", async (t) => {
  const { bridge, service } = await setupBridge(t, { enabled: true });
  const userNs = bridge.userNamespace || "test";
  const nowMs = Date.parse("2026-12-27T00:00:00.000Z");
  const userRoot = `viking://user/${userNs}`;
  const eventDir = `${userRoot}/memories/events/2026/11/01`;
  const targetUri = `${eventDir}/daily-recap.md`;

  const listedDirs: string[] = [];
  const writtenToOv: Array<{ uri: string; content: string }> = [];
  bridge.client.listDirectory = async (dirUri) => {
    listedDirs.push(dirUri);
    if (dirUri === userRoot) {
      return [
        { name: "memories", is_dir: true } as unknown as { name: string; uri: string; isDir: boolean },
        { name: "repo-map", is_dir: true } as unknown as { name: string; uri: string; isDir: boolean },
        { name: "../escape", is_dir: true } as unknown as { name: string; uri: string; isDir: boolean },
      ];
    }
    if (dirUri === `${userRoot}/memories`) {
      return [{ name: "events", type: "directory" } as unknown as { name: string; uri: string; isDir: boolean }];
    }
    if (dirUri === `${userRoot}/memories/events`) {
      return [{ name: "2026", is_dir: true } as unknown as { name: string; uri: string; isDir: boolean }];
    }
    if (dirUri === `${userRoot}/memories/events/2026`) {
      return [{ name: "11", is_dir: true } as unknown as { name: string; uri: string; isDir: boolean }];
    }
    if (dirUri === `${userRoot}/memories/events/2026/11`) {
      return [{ name: "01", is_dir: true } as unknown as { name: string; uri: string; isDir: boolean }];
    }
    if (dirUri === eventDir) {
      return [
        { name: "daily-recap.md", updated_at: "2026-11-01T10:00:00.000Z" } as unknown as { name: string; uri: string; isDir: boolean },
        { name: ".hidden.md", updated_at: "2026-11-01T10:00:00.000Z" } as unknown as { name: string; uri: string; isDir: boolean },
      ];
    }
    return [];
  };
  bridge.client.readContent = async () =>
    [
      "---",
      "id: mem_remote_orig",
      "scope: user",
      "tier: L1_CACHE",
      "status: active",
      'updatedAt: "2026-11-01T10:00:00.000Z"',
      "---",
      "",
      "# 十一月一日复盘",
      "",
      "当天完成了灰度排查与指标回归。",
      "",
    ].join("\n");
  bridge.client.setTags = async () => ({ ok: true });
  bridge.client.writeContent = async (input) => {
    writtenToOv.push({ uri: input.uri, content: input.content });
    return { ok: true };
  };

  // 通过 bridge.autoHygiene 直接验证包含 viking://user/${userNamespace} 根目录
  const run = await bridge.autoHygiene.runAutoHygiene({ trigger: "manual", skipPinnedTune: true });
  assert.ok(listedDirs.includes(userRoot), "必须扫描 viking://user/${userNamespace} 根目录");
  assert.ok(!listedDirs.some((d) => d.includes("repo-map") || d.includes("..")), "必须过滤 repo-map 与 .. 越界目录");
  assert.equal(run.obsolete.archivedCount, 1);

  const mirrored = await bridge.governanceStore.getEntryByUri(targetUri);
  assert.ok(mirrored);
  assert.equal(mirrored.title, "十一月一日复盘");
  const disk = await bridge.governanceStore.readEntryBody(targetUri);
  assert.ok(disk);
  assert.equal((disk.raw.match(/^---$/gm) ?? []).length, 2, "本地回收站镜像只允许单层 frontmatter（不可双头污染）");
  assert.equal(disk.body.trim(), "当天完成了灰度排查与指标回归。");

  // 恢复回写 OV 也必须保持单层 frontmatter
  await service.restoreEntry(mirrored.id);
  const restoredWrite = writtenToOv.find((w) => w.uri === targetUri);
  assert.ok(restoredWrite);
  assert.equal((restoredWrite.content.match(/^---$/gm) ?? []).length, 2);

  // P2：约束词守护覆盖 不要/切勿/don't
  const guardRes = validateConstraintPreservation(
    "切勿直接修改生产表结构，不要跳过迁移脚本，don't force push main。",
    "直接修改生产表结构，跳过迁移脚本，force push main。",
  );
  assert.equal(guardRes.ok, false);
  assert.ok(guardRes.missingAnchors.includes("切勿"));
  assert.ok(guardRes.missingAnchors.includes("不要"));
  assert.ok(guardRes.missingAnchors.includes("don't"));
});

test("9. 盲区修补：stale 僵尸置顶超 7d 降级（OV 原子保底）+ 无条件置顶剔除 lastInjectedAt 永生判活", async (t) => {
  const { bridge } = await setupBridge(t, { enabled: true });
  const nowMs = Date.parse("2026-12-27T00:00:00.000Z");
  const d3Iso = new Date(nowMs - 3 * DAY_MS).toISOString();
  const d8Iso = new Date(nowMs - 8 * DAY_MS).toISOString();
  const d40Iso = new Date(nowMs - 40 * DAY_MS).toISOString();
  const justNowIso = new Date(nowMs - 60_000).toISOString();

  await bridge.governanceStore.writeEntry(makeRecord({ id: "stale_old", uri: "viking://resources/projects/proj-hyg/decisions/stale-old.md", title: "过期 8 天僵尸置顶", status: "stale", pinned: true, createdAt: d40Iso, updatedAt: d8Iso }), "已失效 8 天的旧规则");
  await bridge.governanceStore.writeEntry(makeRecord({ id: "stale_fresh", uri: "viking://resources/projects/proj-hyg/decisions/stale-fresh.md", title: "过期 3 天置顶", status: "stale", pinned: true, createdAt: d40Iso, updatedAt: d3Iso }), "仅失效 3 天的新规则");

  const ovTuner = new MemoryPinnedAutoTuner({
    governanceStore: bridge.governanceStore, client: bridge.client, getEngineMode: () => "openviking_native",
    remoteReady: () => true, canAccessRemoteUri: () => true, entryState: new OpenVikingEntryState(bridge),
    invalidateSearchCache: () => bridge.invalidateSearchCache(), now: () => nowMs,
  });
  bridge.client.writeContent = async () => { throw new Error("ov_down"); };
  const failRes = await ovTuner.tunePinnedEntries();
  assert.equal(failRes.demotedStaleCount, 0);
  assert.equal((await bridge.governanceStore.getEntryById("stale_old"))?.pinned, true);

  const synced: string[] = [];
  bridge.client.writeContent = async (input) => { synced.push(input.uri); return { ok: true }; };
  const okRes = await ovTuner.tunePinnedEntries();
  assert.equal(okRes.demotedStaleCount, 1);
  assert.deepEqual(synced, ["viking://resources/projects/proj-hyg/decisions/stale-old.md"]);
  assert.equal((await bridge.governanceStore.getEntryById("stale_old"))?.pinned, false);
  assert.equal((await bridge.governanceStore.getEntryById("stale_fresh"))?.pinned, true);

  // 场景 B：7 条 active 置顶（5 条条件置顶仅靠近期 lastInjectedAt 判活 + 2 条无条件/always 置顶虽然刚注入但超 30d 无命中阅读）
  const topics = ["支付网关签名", "工单状态机", "镜像分发策略", "日志归档轮转", "推送通道限流"];
  for (let i = 0; i < 5; i += 1) {
    await bridge.governanceStore.writeEntry(makeRecord({
      id: `cond_${i}`, uri: `viking://resources/projects/proj-hyg/decisions/cond-${i}.md`, title: topics[i]!, pinned: true,
      applicability: { mode: "conditional", keywords: [topics[i]!] }, lastInjectedAt: justNowIso, createdAt: d40Iso, updatedAt: d40Iso,
    }), `${topics[i]} 专属条件规范正文内容 ${i}`);
  }
  await bridge.governanceStore.writeEntry(makeRecord({ id: "uncond_no_app", uri: "viking://resources/projects/proj-hyg/decisions/uncond-1.md", title: "历史全局无条件规范", pinned: true, lastInjectedAt: justNowIso, createdAt: d40Iso, updatedAt: d40Iso }), "未配置触发条件的历史规范正文");
  await bridge.governanceStore.writeEntry(makeRecord({ id: "uncond_always", uri: "viking://resources/projects/proj-hyg/decisions/uncond-2.md", title: "全量强制总是注入规范", pinned: true, applicability: { mode: "always" }, lastInjectedAt: justNowIso, createdAt: d40Iso, updatedAt: d40Iso }), "配置 always 的长期未命中规范正文");

  const localTuner = new MemoryPinnedAutoTuner({
    governanceStore: bridge.governanceStore, client: bridge.client, getEngineMode: () => "local_managed",
    remoteReady: () => false, canAccessRemoteUri: () => false, invalidateSearchCache: () => bridge.invalidateSearchCache(), now: () => nowMs,
  });
  const livenessRes = await localTuner.tunePinnedEntries();
  assert.equal(livenessRes.demotedColdCount, 2);
  assert.equal((await bridge.governanceStore.getEntryById("uncond_no_app"))?.pinned, false);
  assert.equal((await bridge.governanceStore.getEntryById("uncond_always"))?.pinned, false);
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await bridge.governanceStore.getEntryById(`cond_${i}`))?.pinned, true);
  }
});

test("10. OV 对齐收敛：本地冷记忆温和降权不断召回（精准路径豁免）+ 超限冷降级优先保护 L3_CONSTITUTION", async (t) => {
  const realNowMs = Date.now();
  const d50Iso = new Date(realNowMs - 50 * DAY_MS).toISOString();
  const d2Iso = new Date(realNowMs - 2 * DAY_MS).toISOString();
  const d1Iso = new Date(realNowMs - 1 * DAY_MS).toISOString();

  // 场景 A：本地检索中 50 天未用普通记忆仍 100% 可召回，但分数温和低于近期与回温记忆；精准路径命中不误伤
  const coldEntry = makeRecord({ id: "loc_cold", uri: "viking://resources/projects/proj-hyg/decisions/cold.md", title: "签名证书排查记录", abstract: "签名证书轮换与校验排查步骤", createdAt: d50Iso, updatedAt: d50Iso });
  const freshEntry = makeRecord({ id: "loc_fresh", uri: "viking://resources/projects/proj-hyg/decisions/fresh.md", title: "签名证书排查记录", abstract: "签名证书轮换与校验排查步骤", createdAt: d2Iso, updatedAt: d2Iso });
  const warmedEntry = makeRecord({ id: "loc_warmed", uri: "viking://resources/projects/proj-hyg/decisions/warmed.md", title: "签名证书排查记录", abstract: "签名证书轮换与校验排查步骤", createdAt: d50Iso, updatedAt: d50Iso, lastHitAt: d1Iso });

  const semanticRes = searchLocalScopedEntries([coldEntry, freshEntry, warmedEntry], "签名证书 排查", { limit: 5 });
  assert.equal(semanticRes.hits.length, 3, "长期未访问普通记忆必须保持 100% 可召回");
  const coldHit = semanticRes.hits.find((h) => h.id === "loc_cold")!;
  const freshHit = semanticRes.hits.find((h) => h.id === "loc_fresh")!;
  const warmedHit = semanticRes.hits.find((h) => h.id === "loc_warmed")!;
  assert.ok(coldHit.score < freshHit.score, "超过 45 天未用普通记忆应温和降权");
  assert.ok(Math.abs(coldHit.score / freshHit.score - 0.85) < 1e-6, "冷衰减系数应为 0.85");
  assert.equal(warmedHit.score, freshHit.score, "命中刷新 lastHitAt 后应自然回温无衰减");

  const pathCold = makeRecord({ id: "path_cold", uri: "viking://resources/projects/proj-hyg/decisions/path-cold.md", title: "路由鉴权说明", abstract: "鉴权中间件说明", relatedPaths: ["services/gateway/src/auth.ts"], createdAt: d50Iso, updatedAt: d50Iso });
  const pathFresh = makeRecord({ id: "path_fresh", uri: "viking://resources/projects/proj-hyg/decisions/path-fresh.md", title: "路由鉴权说明", abstract: "鉴权中间件说明", relatedPaths: ["services/gateway/src/auth.ts"], createdAt: d2Iso, updatedAt: d2Iso });
  const pathRes = searchLocalScopedEntries([pathCold, pathFresh], "鉴权", { targetPaths: ["services/gateway/src/auth.ts"], limit: 5 });
  assert.equal(pathRes.exactPathHit, true);
  assert.equal(pathRes.hits.find((h) => h.id === "path_cold")?.score, pathRes.hits.find((h) => h.id === "path_fresh")?.score, "精准路径命中不得叠加冷衰减");

  // 场景 B：超 5 条冷降级时，即使 L3_CONSTITUTION 更早未访问，也必须优先降级同作用域普通冷置顶
  const { bridge } = await setupBridge(t, { enabled: false });
  const nowMs = Date.parse("2026-12-27T00:00:00.000Z");
  const d60Iso = new Date(nowMs - 60 * DAY_MS).toISOString();
  const d40Iso = new Date(nowMs - 40 * DAY_MS).toISOString();
  const d35Iso = new Date(nowMs - 35 * DAY_MS).toISOString();

  await bridge.governanceStore.writeEntry(makeRecord({
    id: "l3_oldest_cold", uri: "viking://resources/projects/proj-hyg/rules/l3-const.md", title: "核心发布宪法红线",
    tier: "L3_CONSTITUTION", kind: "rule", pinned: true, createdAt: d60Iso, updatedAt: d60Iso,
  }), "严禁未合入 main 直接部署");

  const normalTopics = ["备份清理周期", "日志采样策略", "队列重投上限", "缓存失效窗口", "限流熔断阈值"];
  for (let i = 0; i < 5; i += 1) {
    await bridge.governanceStore.writeEntry(makeRecord({
      id: `norm_cold_${i}`, uri: `viking://resources/projects/proj-hyg/decisions/norm-cold-${i}.md`, title: normalTopics[i]!,
      tier: "L2_STABLE", pinned: true, createdAt: d40Iso, updatedAt: d40Iso,
      ...(i > 0 ? { lastHitAt: d35Iso } : {}),
    }), `${normalTopics[i]} 普通冷置顶说明 ${i}`);
  }

  const tuner = new MemoryPinnedAutoTuner({
    governanceStore: bridge.governanceStore, client: bridge.client, getEngineMode: () => "local_managed",
    remoteReady: () => false, canAccessRemoteUri: () => false, invalidateSearchCache: () => bridge.invalidateSearchCache(), now: () => nowMs,
  });
  const tuneRes = await tuner.tunePinnedEntries();
  assert.equal(tuneRes.demotedColdCount, 1);
  assert.equal((await bridge.governanceStore.getEntryById("l3_oldest_cold"))?.pinned, true, "普通冷置顶存在时不得优先降级 L3_CONSTITUTION");
  assert.equal((await bridge.governanceStore.getEntryById("norm_cold_0"))?.pinned, false, "应优先降级同作用域最久未访问的普通冷置顶");
});
