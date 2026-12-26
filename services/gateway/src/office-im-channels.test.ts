import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { IlinkBindingService } from "./ilink-binding-service.js";
import { NotificationChannelRegistry } from "./notification-channel.js";
import { publicNotificationChannel } from "./notification-channel-public.js";
import { DeliverablesIndex } from "./office/deliverables-index.js";
import { OfficeBootstrapStore } from "./office/office-bootstrap.js";
import { resetOfficeChannelPushLimiterForTest } from "./office/office-channels-routes.js";
import { OfficePackService } from "./office/office-pack-service.js";
import { handleOfficeRoutes } from "./office/office-routes.js";
import { ScheduleDraftService } from "./schedule-draft-service.js";
import { ScheduleRouteService } from "./schedule-route.js";
import { ScheduleStore } from "./schedule-store.js";
import { ScheduleToolTokenRegistry } from "./schedule-tool-policy.js";
import {
  clampWeComMarkdownBody,
  parseWeComWebhookUrl,
  WeComWebhookNotificationChannelAdapter,
} from "./wecom-webhook-channel.js";

const VALID_WECOM_KEY = "693a91f6-7xxx-4bc4-97a0-0ec2sifa9f2e";
const VALID_WECOM_URL = `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${VALID_WECOM_KEY}`;
const FAKE_SECRET = "sec_super_secret_do_not_leak_9999";
const FAKE_TOKEN = "ilink_raw_token_do_not_leak_8888";

function createTestDeps(rootDir: string, options: {
  feishuInstalled?: boolean;
  now?: () => Date;
  fetchImpl?: typeof fetch;
} = {}) {
  const nowFn = options.now ?? (() => new Date("2026-12-24T01:00:00.000Z"));
  const scheduleStore = new ScheduleStore();
  const bootstrapStore = new OfficeBootstrapStore(rootDir);
  const packService = new OfficePackService(bootstrapStore);
  const deliverablesIndex = new DeliverablesIndex(rootDir);
  const wecomAdapter = new WeComWebhookNotificationChannelAdapter({
    fetchImpl: options.fetchImpl ?? (async () => new Response(JSON.stringify({ errcode: 0, errmsg: "ok" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })),
  });
  const notificationRegistry = new NotificationChannelRegistry([
    wecomAdapter,
    {
      type: "ilink",
      send: async () => ({ success: true, messageId: "ilink-msg-1" }),
      test: async () => ({ success: true, messageId: "ilink-test-1" }),
    },
    {
      type: "feishu",
      send: async () => ({ success: true, messageId: "feishu-msg-1" }),
      test: async () => ({ success: true, messageId: "feishu-test-1" }),
    },
  ]);

  let qrSeq = 0;
  const ilinkBindingService = new IlinkBindingService({
    store: scheduleStore,
    client: () => ({
      async createQrCode() {
        qrSeq += 1;
        return {
          qrCode: `qr-${qrSeq}`,
          scanContent: `https://ilink.example.test/scan/${qrSeq}`,
          baseUrl: "https://ilink.example.test",
        };
      },
      async getQrStatus() {
        return {
          status: "confirmed",
          credentials: {
            userId: "wx-user-001",
            accountId: "wx-bot-acct-1234",
            baseUrl: "https://ilink.example.test",
            token: FAKE_TOKEN,
          },
        };
      },
    }),
    now: nowFn,
    createId: (prefix) => `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    renderQr: async () => "<svg></svg>",
  });

  const feishuRefreshes: string[] = [];
  const removedWorkers: string[] = [];
  let feishuInstalled = options.feishuInstalled ?? false;
  const outputsByRunId = new Map<string, string>();

  const callOffice = (
    method: string,
    pathname: string,
    body?: unknown,
    searchParams = new URLSearchParams(),
  ) =>
    handleOfficeRoutes(
      {
        method,
        pathname,
        searchParams,
        authorized: true,
        readBody: async () => body,
      },
      {
        bootstrapStore,
        packService,
        scheduleStore,
        scheduleEngine: { refresh() {}, dispatchRun: () => true },
        deliverablesIndex,
        notificationRegistry,
        ilinkBindingService,
        ilinkWorker: {
          refresh: () => undefined,
          remove: (id) => removedWorkers.push(`ilink:${id}`),
        },
        isFeishuPluginInstalled: () => feishuInstalled,
        feishuWorker: {
          refresh: (id) => feishuRefreshes.push(id),
          remove: (id) => removedWorkers.push(`feishu:${id}`),
        },
        readScheduleRunOutput: (run) => {
          const text = outputsByRunId.get(run.id);
          return text !== undefined ? { content: text, truncated: false } : undefined;
        },
        now: nowFn,
      },
    );

  return {
    scheduleStore,
    deliverablesIndex,
    notificationRegistry,
    feishuRefreshes,
    removedWorkers,
    outputsByRunId,
    setFeishuInstalled: (ready: boolean) => {
      feishuInstalled = ready;
    },
    callOffice,
  };
}

test("parseWeComWebhookUrl 强 SSRF 白名单拦截非法协议/内网/伪造域名/路径/key", () => {
  const valid = parseWeComWebhookUrl(`${VALID_WECOM_URL}&evil=1&redirect=http://127.0.0.1`);
  assert.equal(valid.webhookUrl, VALID_WECOM_URL);
  assert.equal(valid.keyMasked, "693a****9f2e");

  const rejectedUrls = [
    "",
    "not-a-url",
    `http://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${VALID_WECOM_KEY}`,
    `https://127.0.0.1/cgi-bin/webhook/send?key=${VALID_WECOM_KEY}`,
    `https://localhost/cgi-bin/webhook/send?key=${VALID_WECOM_KEY}`,
    `https://169.254.169.254/cgi-bin/webhook/send?key=${VALID_WECOM_KEY}`,
    `https://qyapi.weixin.qq.com.evil.com/cgi-bin/webhook/send?key=${VALID_WECOM_KEY}`,
    `https://sub.qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${VALID_WECOM_KEY}`,
    `https://qyapi.weixin.qq.com:8443/cgi-bin/webhook/send?key=${VALID_WECOM_KEY}`,
    `https://user:pass@qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${VALID_WECOM_KEY}`,
    `https://qyapi.weixin.qq.com/cgi-bin/webhook/other?key=${VALID_WECOM_KEY}`,
    "https://qyapi.weixin.qq.com/cgi-bin/webhook/send",
    "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=short",
    "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=bad$key$chars$123456",
  ];
  for (const url of rejectedUrls) {
    assert.throws(() => parseWeComWebhookUrl(url), /wecom_webhook_invalid/, `应拒绝: ${url}`);
  }
});

test("WeComWebhookNotificationChannelAdapter 强拒 3xx 重定向、映射错误码且按 grapheme 安全截断", async () => {
  const seenInits: RequestInit[] = [];
  const redirectAdapter = new WeComWebhookNotificationChannelAdapter({
    fetchImpl: async (_url, init) => {
      if (init) seenInits.push(init);
      return new Response("", { status: 302, headers: { Location: "http://127.0.0.1/secret" } });
    },
  });
  const channel = {
    id: "ch-wecom-1",
    type: "wecom_webhook" as const,
    name: "经营周报群",
    enabled: true,
    status: "connected" as const,
    wecom: parseWeComWebhookUrl(VALID_WECOM_URL),
    createdAt: "2026-12-24T00:00:00.000Z",
    updatedAt: "2026-12-24T00:00:00.000Z",
  };
  const redirectRes = await redirectAdapter.send(channel, {
    scheduleRunId: "r1",
    scheduleId: "s1",
    title: "早报",
    summary: "测试",
  });
  assert.equal(redirectRes.success, false);
  assert.equal(redirectRes.errorCode, "wecom_redirect_blocked");
  assert.equal(seenInits[0]?.redirect, "error");
  assert.ok(seenInits[0]?.signal);

  const rateLimitAdapter = new WeComWebhookNotificationChannelAdapter({
    fetchImpl: async () => new Response(JSON.stringify({ errcode: 45009, errmsg: "freq out of limit" }), { status: 200 }),
  });
  const rateRes = await rateLimitAdapter.test(channel);
  assert.deepEqual(rateRes, {
    success: false,
    errorCode: "wecom_rate_limited",
    retryable: true,
    upstreamCode: 45009,
  });

  const invalidAdapter = new WeComWebhookNotificationChannelAdapter({
    fetchImpl: async () => new Response(JSON.stringify({ errcode: 93000, errmsg: "invalid webhook url" }), { status: 200 }),
  });
  const invalidRes = await invalidAdapter.test(channel);
  assert.deepEqual(invalidRes, {
    success: false,
    errorCode: "wecom_webhook_invalid",
    retryable: false,
    upstreamCode: 93000,
  });

  // 含中文与 Emoji 的超长 Markdown 截断后必须 ≤3600 B 且无替换字符 U+FFFD
  const hugeBody = "📊经营汇总：营收增长显著🎉\n".repeat(400);
  const clamped = clampWeComMarkdownBody("周一经营晨报", hugeBody, 3_600);
  assert.equal(clamped.truncated, true);
  assert.ok(Buffer.byteLength(clamped.content, "utf8") <= 3_600);
  assert.ok(clamped.content.includes("完整内容请在 rCodex 查看"));
  assert.ok(!clamped.content.includes("\uFFFD"));
});

test("/office/channels 全密文脱敏、排除 telegram、三通道状态机与研发态兼容", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-office-im-"));
  resetOfficeChannelPushLimiterForTest();
  try {
    const ctx = createTestDeps(rootDir);

    // 预埋 telegram 通道 —— 办公列表必须过滤掉
    ctx.scheduleStore.saveChannel({
      id: "ch-tg-hidden",
      type: "telegram",
      name: "TG",
      enabled: true,
      status: "connected",
      token: "tg-raw-secret",
      createdAt: "2026-12-24T00:00:00.000Z",
      updatedAt: "2026-12-24T00:00:00.000Z",
    });

    // 1. 企微创建直置 connected，公共 DTO 绝不含 webhookUrl 或原始 key
    const createdWecom = await ctx.callOffice("POST", "/office/channels/wecom", {
      name: "高管周报群",
      webhookUrl: VALID_WECOM_URL,
    });
    assert.equal(createdWecom?.statusCode, 201);
    const wecomJson = JSON.stringify(createdWecom?.body);
    assert.ok(!wecomJson.includes(VALID_WECOM_URL));
    assert.ok(!wecomJson.includes(VALID_WECOM_KEY));
    const wecomId = (createdWecom?.body.channel as { id: string; status: string; capabilityMode: string; accountMasked: string }).id;
    assert.equal((createdWecom?.body.channel as { status: string }).status, "connected");
    assert.equal((createdWecom?.body.channel as { capabilityMode: string }).capabilityMode, "push_only");
    assert.equal((createdWecom?.body.channel as { accountMasked: string }).accountMasked, "693a****9f2e");

    // 底座公共投影同样绝不含 webhookUrl 或原始 key
    const pub = publicNotificationChannel(ctx.scheduleStore.getChannel(wecomId)!);
    assert.ok(!JSON.stringify(pub).includes(VALID_WECOM_URL));
    assert.ok(!JSON.stringify(pub).includes(VALID_WECOM_KEY));
    assert.deepEqual(pub.wecom, { keyMasked: "693a****9f2e" });

    // 编辑留空 webhookUrl 保留原值
    const editedWecom = await ctx.callOffice("PUT", `/office/channels/${wecomId}/wecom`, {
      name: "经营日报群",
      webhookUrl: "   ",
    });
    assert.equal(editedWecom?.statusCode, 200);
    assert.equal(ctx.scheduleStore.getChannel(wecomId)?.wecom?.webhookUrl, VALID_WECOM_URL);

    // 停用 -> 启用直置 connected（不卡 pending）
    const disabled = await ctx.callOffice("POST", `/office/channels/${wecomId}/toggle`, { enabled: false });
    assert.equal((disabled?.body.channel as { status: string }).status, "disabled");
    const enabled = await ctx.callOffice("POST", `/office/channels/${wecomId}/toggle`, { enabled: true });
    assert.equal((enabled?.body.channel as { status: string }).status, "connected");

    // 研发态 ScheduleRouteService enable 同样直置 connected（零回归）
    const scheduleRoute = new ScheduleRouteService({
      store: ctx.scheduleStore,
      drafts: new ScheduleDraftService(ctx.scheduleStore),
      tokenRegistry: new ScheduleToolTokenRegistry(),
      engine: { refresh() {}, dispatchRun: () => true },
      notificationRegistry: ctx.notificationRegistry,
      getSession: () => undefined,
    });
    await scheduleRoute.handleAuthenticated({ method: "POST", pathname: `/notification-channels/${wecomId}/disable` });
    const reEnabled = await scheduleRoute.handleAuthenticated({ method: "POST", pathname: `/notification-channels/${wecomId}/enable` });
    assert.equal(reEnabled?.statusCode, 200);
    assert.equal((reEnabled?.body.channel as { status: string }).status, "connected");

    // 2. 飞书未装插件返 409 FEISHU_PLUGIN_UNAVAILABLE
    const feishuBlocked = await ctx.callOffice("POST", "/office/channels/feishu", {
      name: "飞书汇报",
      appId: "cli_app_123456",
      appSecret: FAKE_SECRET,
      domain: "feishu",
    });
    assert.equal(feishuBlocked?.statusCode, 409);
    assert.equal(feishuBlocked?.body.errorCode, "FEISHU_PLUGIN_UNAVAILABLE");

    // 安装后创建 & 编辑留空 appSecret 保留原值，响应不含明文 appSecret
    ctx.setFeishuInstalled(true);
    const feishuCreated = await ctx.callOffice("POST", "/office/channels/feishu", {
      name: "飞书汇报",
      appId: "cli_app_123456",
      appSecret: FAKE_SECRET,
      domain: "feishu",
    });
    assert.equal(feishuCreated?.statusCode, 201);
    assert.ok(!JSON.stringify(feishuCreated?.body).includes(FAKE_SECRET));
    const feishuId = (feishuCreated?.body.channel as { id: string }).id;
    const feishuEdited = await ctx.callOffice("PUT", `/office/channels/${feishuId}/feishu`, {
      name: "飞书经营通知",
      appSecret: "",
    });
    assert.equal(feishuEdited?.statusCode, 200);
    assert.equal(ctx.scheduleStore.getChannel(feishuId)?.feishu?.appSecret, FAKE_SECRET);
    assert.ok(!JSON.stringify(feishuEdited?.body).includes(FAKE_SECRET));

    // 3. 个人微信扫码流：confirmed 后无 contextToken -> test 返 409 WECHAT_ACTIVATION_REQUIRED
    const qrRes = await ctx.callOffice("POST", "/office/channels/wechat/qr", {});
    assert.equal(qrRes?.statusCode, 201);
    const sessionId = qrRes?.body.sessionId as string;
    const pollRes = await ctx.callOffice("GET", `/office/channels/wechat/qr/${sessionId}`);
    assert.equal(pollRes?.statusCode, 200);
    assert.equal(pollRes?.body.status, "confirmed");
    assert.equal(pollRes?.body.needsActivationMessage, true);
    assert.ok(!JSON.stringify(pollRes?.body).includes(FAKE_TOKEN));
    const wechatId = (pollRes?.body.channel as { id: string }).id;

    const wechatTest = await ctx.callOffice("POST", `/office/channels/${wechatId}/test`);
    assert.equal(wechatTest?.statusCode, 409);
    assert.equal(wechatTest?.body.errorCode, "WECHAT_ACTIVATION_REQUIRED");

    // 4. GET /office/channels 仅返回 3 类办公通道（排除 telegram）且零密文/路径/Cron
    const listRes = await ctx.callOffice("GET", "/office/channels");
    assert.equal(listRes?.statusCode, 200);
    const listed = listRes?.body.channels as Array<{ id: string; kind: string }>;
    assert.equal(listed.length, 3);
    assert.ok(!listed.some((c) => c.id === "ch-tg-hidden"));
    const serialized = JSON.stringify(listRes?.body);
    for (const secret of [VALID_WECOM_URL, VALID_WECOM_KEY, FAKE_SECRET, FAKE_TOKEN, rootDir]) {
      assert.ok(!serialized.includes(secret), `响应泄露敏感内容: ${secret}`);
    }
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});

test("定时汇报推送关联（≤10 校验、零 N+1、删除后友好失效态）与一键推送限流 429", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-office-push-"));
  let currentMs = Date.parse("2026-12-24T01:00:00.000Z");
  resetOfficeChannelPushLimiterForTest();
  try {
    const ctx = createTestDeps(rootDir, { now: () => new Date(currentMs) });

    // 创建 1 个企微通道
    const chRes = await ctx.callOffice("POST", "/office/channels/wecom", {
      name: "项目同步群",
      webhookUrl: VALID_WECOM_URL,
    });
    const wecomId = (chRes?.body.channel as { id: string }).id;

    // 超过 10 个推送通道必须 400 TOO_MANY_NOTIFICATION_CHANNELS
    const tooMany = Array.from({ length: 11 }, (_, i) => `ch-${i}`);
    const overRes = await ctx.callOffice("POST", "/office/schedules", {
      name: "晨报",
      prompt: "整理昨日重点",
      frequencyPreset: "daily",
      time: "09:00",
      notificationChannelIds: tooMany,
    });
    assert.equal(overRes?.statusCode, 400);
    assert.equal(overRes?.body.errorCode, "TOO_MANY_NOTIFICATION_CHANNELS");

    // 正常绑定企微通道创建定时汇报
    const schRes = await ctx.callOffice("POST", "/office/schedules", {
      name: "每日晨报",
      prompt: "整理昨日重点",
      frequencyPreset: "daily",
      time: "09:00",
      notificationChannelIds: [wecomId],
    });
    assert.equal(schRes?.statusCode, 201);
    const scheduleId = (schRes?.body.item as { id: string }).id;

    // 统计 GET /office/schedules 调用 listChannels() 次数 === 1（零 N+1）
    const origListChannels = ctx.scheduleStore.listChannels.bind(ctx.scheduleStore);
    let listChannelsCalls = 0;
    ctx.scheduleStore.listChannels = () => {
      listChannelsCalls += 1;
      return origListChannels();
    };
    const listSchedulesRes = await ctx.callOffice("GET", "/office/schedules");
    assert.equal(listSchedulesRes?.statusCode, 200);
    assert.equal(listChannelsCalls, 1);
    assert.ok(!JSON.stringify(listSchedulesRes?.body).includes("0 9 * * *"));
    const firstSch = (listSchedulesRes?.body.items as Array<{
      notificationChannels: Array<{ id: string; available: boolean }>;
      hasUnavailableNotificationChannel: boolean;
    }>)[0]!;
    assert.equal(firstSch.notificationChannels[0]?.id, wecomId);
    assert.equal(firstSch.notificationChannels[0]?.available, true);
    assert.equal(firstSch.hasUnavailableNotificationChannel, false);

    // 模拟一次汇报输出与一个 .md 成果
    const run = ctx.scheduleStore.createRun({
      scheduleId,
      plannedAt: "2026-12-24T01:00:00.000Z",
      now: "2026-12-24T01:00:00.000Z",
    });
    ctx.scheduleStore.updateRun(run.id, (current) => ({
      ...current,
      status: "succeeded",
      startedAt: "2026-12-24T01:00:01.000Z",
      finishedAt: "2026-12-24T01:00:05.000Z",
    }));
    ctx.outputsByRunId.set(run.id, `昨日营收稳步提升，详情见 ${rootDir}/secret/report.md`);

    const mdPath = path.join(rootDir, "周报摘要.md");
    await fs.writeFile(mdPath, "# 周报\n\n已完成重点客户拜访。", "utf8");
    const artifact = await ctx.deliverablesIndex.registerArtifact({
      displayTitle: "周报摘要",
      fileName: "周报摘要.md",
      storageFilePath: mdPath,
      sourceSessionId: "sess-1",
      sourceBotName: "办公助手",
      snippetPreview: "已完成重点客户拜访",
      projectTags: ["Q4"],
    });

    // IDOR 校验：错误的 scheduleId 返 404
    const idorRes = await ctx.callOffice("POST", "/office/channels/push", {
      channelId: wecomId,
      sourceType: "schedule_run",
      scheduleId: "other-schedule",
      runId: run.id,
    });
    assert.equal(idorRes?.statusCode, 404);

    // 正常推送汇报成功
    const pushRunRes = await ctx.callOffice("POST", "/office/channels/push", {
      channelId: wecomId,
      sourceType: "schedule_run",
      scheduleId,
      runId: run.id,
    });
    assert.equal(pushRunRes?.statusCode, 200);
    assert.equal(pushRunRes?.body.ok, true);

    // 3 秒内连点立即触发 429 CHANNEL_PUSH_RATE_LIMITED
    currentMs += 1_000;
    const rapidRes = await ctx.callOffice("POST", "/office/channels/push", {
      channelId: wecomId,
      sourceType: "deliverable",
      artifactId: artifact.artifactId,
    });
    assert.equal(rapidRes?.statusCode, 429);
    assert.equal(rapidRes?.body.errorCode, "CHANNEL_PUSH_RATE_LIMITED");

    // 间隔 ≥ 3 秒推送成果成功（且响应零泄露 storageFilePath）
    currentMs += 3_000;
    const pushDocRes = await ctx.callOffice("POST", "/office/channels/push", {
      channelId: wecomId,
      sourceType: "deliverable",
      artifactId: artifact.artifactId,
    });
    assert.equal(pushDocRes?.statusCode, 200);
    assert.ok(!JSON.stringify(pushDocRes?.body).includes(rootDir));

    // 60 秒内继续推送直到第 11 次触发 429
    for (let i = 0; i < 8; i += 1) {
      currentMs += 3_100;
      const okRes = await ctx.callOffice("POST", "/office/channels/push", {
        channelId: wecomId,
        sourceType: "deliverable",
        artifactId: artifact.artifactId,
      });
      assert.equal(okRes?.statusCode, 200);
    }
    currentMs += 3_100;
    const windowLimitRes = await ctx.callOffice("POST", "/office/channels/push", {
      channelId: wecomId,
      sourceType: "deliverable",
      artifactId: artifact.artifactId,
    });
    assert.equal(windowLimitRes?.statusCode, 429);
    assert.equal(windowLimitRes?.body.errorCode, "CHANNEL_PUSH_RATE_LIMITED");

    // 删除通道后 GET /office/schedules 仍正常返回且标记 available: false
    const delRes = await ctx.callOffice("DELETE", `/office/channels/${wecomId}`);
    assert.equal(delRes?.statusCode, 200);
    const afterDeleteRes = await ctx.callOffice("GET", "/office/schedules");
    assert.equal(afterDeleteRes?.statusCode, 200);
    const afterSch = (afterDeleteRes?.body.items as Array<{
      notificationChannels: Array<{ available: boolean }>;
      hasUnavailableNotificationChannel: boolean;
    }>)[0]!;
    assert.equal(afterSch.notificationChannels[0]?.available, false);
    assert.equal(afterSch.hasUnavailableNotificationChannel, true);
  } finally {
    resetOfficeChannelPushLimiterForTest();
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});
