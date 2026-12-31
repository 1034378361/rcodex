import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { OfficeBootstrapStore } from "./office/office-bootstrap.js";
import { OfficePackService } from "./office/office-pack-service.js";
import { handleOfficeRoutes } from "./office/office-routes.js";
import { handleUiStylePacksRoutes } from "./routes/ui-style-packs-route.js";
import {
  OFFICIAL_UI_STYLE_PACK_IDS,
  UI_STYLE_PACKS_MAX_COUNT,
  UiStylePacksStore,
  validateUiStylePack,
  validateUiStylePackV1,
  type UiStylePackV2,
} from "./ui-style-packs-store.js";

function makeValidStylePack(overrides?: Record<string, unknown>): Record<string, unknown> {
  return {
    schemaVersion: 1,
    id: "custom-ocean",
    name: "静谧海蓝",
    author: "测试作者",
    description: "清爽护眼的蓝色系声明式风格包",
    density: "default",
    radius: "soft",
    fontPreset: "system-cn",
    tokens: {
      light: {
        background: "#F7FAFC",
        surface: "#FFFFFF",
        surfaceMuted: "#EDF2F7",
        foreground: "#1A202C",
        foregroundMuted: "#4A5568",
        primary: "#1D4ED8",
        primaryForeground: "#FFFFFF",
        border: "#CBD5E0",
      },
      dark: {
        background: "#0F172A",
        surface: "#1E293B",
        surfaceMuted: "#334155",
        foreground: "#F8FAFC",
        foregroundMuted: "#CBD5E1",
        primary: "#3B82F6",
        primaryForeground: "#FFFFFF",
        border: "#475569",
      },
    },
    ...overrides,
  };
}

function makeValidStylePackV2(overrides?: Record<string, unknown>): Record<string, unknown> {
  return {
    schemaVersion: 2,
    id: "custom-kyoto-mix",
    name: "靛青朱砂",
    author: "测试作者",
    description: "跨温区分栏撞色 v2 风格包",
    density: "default",
    radius: "soft",
    fontPreset: "system-cn",
    atmosphere: {
      elevationStyle: "tactile",
      ambientGlow: "#d94e2a",
      ambientGlowOpacity: 0.1,
      stageGradientTo: "#efeae0",
      contourPattern: "subtle",
    },
    tokens: {
      light: {
        background: "#f6f4ee",
        surface: "#ffffff",
        surfaceMuted: "#ece8df",
        foreground: "#1e1b18",
        foregroundMuted: "#5c554d",
        primary: "#28457a",
        primaryForeground: "#ffffff",
        border: "#d5cec2",
        accent: "#d94e2a",
        accentForeground: "#fff",
        sidebar: "#1c2538",
        sidebarForeground: "#eef2f8",
        rail: "#eae5da",
        surfaceElevated: "#fffdf9",
        userBubble: "#28457a",
        userBubbleForeground: "#fff",
        composerSurface: "#ffffff",
        info: "#2563eb",
        success: "#1f6e4a",
        warning: "#b45309",
        danger: "#b91c1c",
      },
      dark: {
        background: "#12151f",
        surface: "#1b2030",
        surfaceMuted: "#252b3f",
        foreground: "#f1f4fa",
        foregroundMuted: "#9aa5be",
        primary: "#60a5fa",
        primaryForeground: "#0b1120",
        border: "#323b54",
        accent: "#f07152",
        sidebar: "#0e111a",
        rail: "#161a27",
        surfaceElevated: "#232a3e",
        userBubble: "#1e3a5f",
        composerSurface: "#1f2639",
        info: "#60a5fa",
        success: "#4ade80",
        warning: "#fbbf24",
        danger: "#f87171",
      },
    },
    ...overrides,
  };
}

describe("PRD-30 后端：四件套内置插件启停持久化 + 声明式 UI 风格插件库", () => {
  it("Phase 1: builtinPlugins 经 /office/bootstrap 下发、/office/preferences 原子更新，关闭不删本地数据", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-prd30-p1-"));
    try {
      const bootstrapStore = new OfficeBootstrapStore(tmpDir);
      const packService = new OfficePackService(bootstrapStore);
      const deps = { bootstrapStore, packService };

      // 预先写入语音凭据与本地文件夹文件，验证关闭工具插件绝不删用户数据
      await bootstrapStore.writeCredentials({
        schemaVersion: 1,
        voiceApiKey: "sk-keep-me-safe",
        updatedAt: new Date().toISOString(),
      });

      // 1. 初始 bootstrap 下发空对象 builtinPlugins（由前端默认：办公全开、研发全关）
      const boot0 = await handleOfficeRoutes(
        { method: "GET", pathname: "/office/bootstrap", searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
        deps,
      );
      assert.equal(boot0?.statusCode, 200);
      assert.deepEqual(boot0?.body.builtinPlugins, {});

      // 2. 更新两个内置插件开关（部分更新 + 双模式独立开关）
      const put1 = await handleOfficeRoutes(
        {
          method: "PUT",
          pathname: "/office/preferences",
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({
            builtinPlugins: {
              "builtin.office-voice": { office: false },
              "builtin.office-preview": { dev: true },
            },
          }),
        },
        deps,
      );
      assert.equal(put1?.statusCode, 200);
      assert.deepEqual(put1?.body.builtinPlugins, {
        "builtin.office-voice": { office: false },
        "builtin.office-preview": { dev: true },
      });

      // 3. 再次局部更新另一插件时保留已有插件开关，且凭证文件完好无损
      const put2 = await handleOfficeRoutes(
        {
          method: "PUT",
          pathname: "/office/preferences",
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({
            builtinPlugins: {
              "builtin.office-local-folders": { office: false, dev: true },
            },
          }),
        },
        deps,
      );
      assert.equal(put2?.statusCode, 200);
      assert.deepEqual(put2?.body.builtinPlugins, {
        "builtin.office-voice": { office: false },
        "builtin.office-preview": { dev: true },
        "builtin.office-local-folders": { office: false, dev: true },
      });

      const boot1 = await handleOfficeRoutes(
        { method: "GET", pathname: "/office/bootstrap", searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
        deps,
      );
      assert.deepEqual(boot1?.body.builtinPlugins, put2?.body.builtinPlugins);
      const creds = await bootstrapStore.readCredentials();
      assert.equal(creds.voiceApiKey, "sk-keep-me-safe", "关闭语音插件绝不能删除用户语音凭据");

      // 4. 拒绝未知插件 ID、非布尔值与原型污染键
      for (const badPayload of [
        { builtinPlugins: { "unknown.plugin": { office: true } } },
        { builtinPlugins: { "builtin.office-voice": { office: "yes" } } },
        { builtinPlugins: { "builtin.office-voice": { mobile: true } } },
        { builtinPlugins: JSON.parse('{"__proto__":{"polluted":true}}') },
      ]) {
        const badResp = await handleOfficeRoutes(
          {
            method: "PUT",
            pathname: "/office/preferences",
            searchParams: new URLSearchParams(),
            authorized: true,
            readBody: async () => badPayload,
          },
          deps,
        );
        assert.equal(badResp?.statusCode, 400);
        assert.equal(badResp?.body.errorCode, "INVALID_BUILTIN_PLUGINS");
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("Phase 2: 六道 Fail-Closed 安全校验阻断 XSS / url() / 原始 CSS / backdrop-filter / 原型污染 / 超体积", () => {
    // 1. 合法包通过且自动推导低对比度 primaryForeground
    const lowContrastPrimary = makeValidStylePack();
    ((lowContrastPrimary.tokens as Record<string, Record<string, string>>).light!).primaryForeground = "#1E40AF";
    const ok = validateUiStylePackV1(lowContrastPrimary);
    assert.equal(ok.pack.id, "custom-ocean");
    assert.equal(ok.pack.tokens.light.primaryForeground, "#FFFFFF");
    assert.ok(ok.warnings.length > 0, "主按钮对比度不足自动纠偏应附中文告警");

    // 2. 拒绝非法色值 / url() / expression() / 原始 CSS / backdrop-filter / 脚本 / 原型污染
    const invalidCases: Array<{ label: string; payload: unknown; expectedCode: string }> = [
      { label: "错误 schemaVersion", payload: makeValidStylePack({ schemaVersion: 3 }), expectedCode: "STYLE_PACK_UNSUPPORTED_VERSION" },
      { label: "v1 拒收 atmosphere 字段", payload: makeValidStylePack({ atmosphere: { elevationStyle: "crisp" } }), expectedCode: "STYLE_PACK_FORBIDDEN_KEY" },
      { label: "v1 拒收 v2 扩展色槽", payload: (() => {
        const p = makeValidStylePack();
        ((p.tokens as Record<string, Record<string, string>>).light!).accent = "#D94E2A";
        return p;
      })(), expectedCode: "STYLE_PACK_FORBIDDEN_KEY" },
      { label: "保留内置 ID", payload: makeValidStylePack({ id: "default" }), expectedCode: "STYLE_PACK_RESERVED_ID" },
      { label: "包含原始 css 字段", payload: makeValidStylePack({ rawCss: "body{display:none}" }), expectedCode: "STYLE_PACK_FORBIDDEN_KEY" },
      { label: "包含 backdrop-filter 字段", payload: makeValidStylePack({ backdropFilter: "blur(12px)" }), expectedCode: "STYLE_PACK_FORBIDDEN_KEY" },
      { label: "名称含 script 标签", payload: makeValidStylePack({ name: "<script>alert(1)</script>" }), expectedCode: "STYLE_PACK_UNSAFE_CONTENT" },
      { label: "色值注入 url()", payload: (() => {
        const p = makeValidStylePack();
        ((p.tokens as Record<string, Record<string, string>>).light!).background = "url(https://evil.test/x.png)";
        return p;
      })(), expectedCode: "STYLE_PACK_INVALID_COLOR" },
      { label: "色板含 backdrop-filter", payload: (() => {
        const p = makeValidStylePack();
        ((p.tokens as Record<string, Record<string, string>>).light!)["backdrop-filter"] = "blur(8px)";
        return p;
      })(), expectedCode: "STYLE_PACK_FORBIDDEN_KEY" },
      { label: "非法字体枚举", payload: makeValidStylePack({ fontPreset: "Comic Sans; url(evil)" }), expectedCode: "STYLE_PACK_INVALID_ENUM" },
      { label: "原型污染键", payload: JSON.parse('{"schemaVersion":1,"id":"p1","name":"a","__proto__":{"x":1}}'), expectedCode: "STYLE_PACK_UNSAFE_KEYS" },
      { label: "超过 16 KB 上限", payload: makeValidStylePack(), expectedCode: "STYLE_PACK_TOO_LARGE" },
    ];

    for (const c of invalidCases) {
      assert.throws(
        () => validateUiStylePackV1(c.payload, c.expectedCode === "STYLE_PACK_TOO_LARGE" ? 20_000 : undefined),
        (err: unknown) =>
          typeof err === "object"
          && err !== null
          && (err as { errorCode?: string }).errorCode === c.expectedCode,
        `用例「${c.label}」应返回 ${c.expectedCode}`,
      );
    }
  });

  it("Phase 2: /ui-style-packs 全套路由鉴权、导入、激活、16 包上限、删除自动回退 default", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-prd30-p2-"));
    try {
      const store = new UiStylePacksStore(tmpDir);

      // 1. 未鉴权 401
      const unauth = await handleUiStylePacksRoutes(
        { method: "GET", pathname: "/ui-style-packs", authorized: false, readBody: async () => ({}) },
        store,
      );
      assert.equal(unauth?.statusCode, 401);

      // 2. 初始列表默认激活 default
      const list0 = await handleUiStylePacksRoutes(
        { method: "GET", pathname: "/ui-style-packs", authorized: true, readBody: async () => ({}) },
        store,
      );
      assert.equal(list0?.statusCode, 200);
      assert.equal(list0?.body.activePackId, "default");
      assert.deepEqual(list0?.body.customPacks, []);

      // 3. POST /ui-style-packs 与 POST /ui-style-packs/import 双路径均可用
      const imp1 = await handleUiStylePacksRoutes(
        {
          method: "POST",
          pathname: "/ui-style-packs",
          authorized: true,
          readBody: async () => makeValidStylePack({ id: "pack-alpha", name: "晨雾灰" }),
        },
        store,
      );
      assert.equal(imp1?.statusCode, 201);
      assert.equal((imp1?.body.pack as { id: string }).id, "pack-alpha");

      const imp2 = await handleUiStylePacksRoutes(
        {
          method: "POST",
          pathname: "/ui-style-packs/import",
          authorized: true,
          readBody: async () => ({ pack: makeValidStylePack({ id: "pack-beta", name: "松林绿" }) }),
        },
        store,
      );
      assert.equal(imp2?.statusCode, 201);

      // 4. 激活自定义包，再删除该包自动回退 default
      const act1 = await handleUiStylePacksRoutes(
        {
          method: "PUT",
          pathname: "/ui-style-packs/active",
          authorized: true,
          readBody: async () => ({ packId: "pack-alpha" }),
        },
        store,
      );
      assert.equal(act1?.statusCode, 200);
      assert.equal(act1?.body.activePackId, "pack-alpha");

      const del1 = await handleUiStylePacksRoutes(
        { method: "DELETE", pathname: "/ui-style-packs/pack-alpha", authorized: true, readBody: async () => ({}) },
        store,
      );
      assert.equal(del1?.statusCode, 200);
      assert.equal(del1?.body.activePackId, "default", "删除当前激活包应自动回退 default");

      // 5. 填满 16 个自定义包后第 17 个返回 409 STYLE_PACKS_LIMIT
      for (let i = 2; i <= UI_STYLE_PACKS_MAX_COUNT; i += 1) {
        await store.importPack(makeValidStylePack({ id: `pack-n-${i}`, name: `风格${i}` }));
      }
      const overflow = await handleUiStylePacksRoutes(
        {
          method: "POST",
          pathname: "/ui-style-packs",
          authorized: true,
          readBody: async () => makeValidStylePack({ id: "pack-overflow", name: "超限风格" }),
        },
        store,
      );
      assert.equal(overflow?.statusCode, 409);
      assert.equal(overflow?.body.errorCode, "STYLE_PACKS_LIMIT");

      // 6. 落盘文件权限为 0o600
      const st = await fs.stat(store.filePath);
      assert.equal(st.mode & 0o777, 0o600);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("v2 风格包：全字段归一化与落盘重载、atmosphere 严校、新增官方预设 ID、3 组 AA 纠偏与防拍扁提示", async () => {
    // 1. 官方预设 ID 包含新增的 kyoto-split 与 amber-midnight（保留 warm-paper 兼容）
    for (const id of ["default", "warm-paper", "geek-deep-space", "high-contrast", "kyoto-split", "amber-midnight"]) {
      assert.ok((OFFICIAL_UI_STYLE_PACK_IDS as readonly string[]).includes(id), `官方预设应包含 ${id}`);
    }

    // 2. v2 全字段合法导入与归一化（#RGB -> #RRGGBB、小写 -> 大写、缺省前景自动推导）
    const validated = validateUiStylePack(makeValidStylePackV2());
    assert.equal(validated.pack.schemaVersion, 2);
    const v2Pack = validated.pack as UiStylePackV2;
    assert.equal(v2Pack.atmosphere?.ambientGlow, "#D94E2A");
    assert.equal(v2Pack.atmosphere?.ambientGlowOpacity, 0.1);
    assert.equal(v2Pack.atmosphere?.stageGradientTo, "#EFEAE0");
    assert.equal(v2Pack.tokens.light.accentForeground, "#111111");
    assert.ok(validated.warnings.some((w) => w.includes("副强调色文字对比度不足")), "朱砂 #D94E2A 配 #FFF 对比度 4.14<4.5 应自动纠偏为 #111111");
    assert.equal(v2Pack.tokens.light.userBubbleForeground, "#FFFFFF");
    assert.equal(v2Pack.tokens.light.sidebar, "#1C2538");
    assert.equal(v2Pack.tokens.dark.sidebarForeground, "#FFFFFF");
    assert.equal(v2Pack.tokens.dark.userBubbleForeground, "#FFFFFF");
    // 保留别名 validateUiStylePackV1 行为一致
    assert.equal(validateUiStylePackV1(makeValidStylePackV2()).pack.schemaVersion, 2);

    // 3. v2 非法字段 Fail-Closed 拦截
    const invalidV2Cases: Array<{ label: string; payload: unknown; expectedCode: string }> = [
      { label: "ambientGlowOpacity 超上限 0.18", payload: makeValidStylePackV2({ atmosphere: { ambientGlowOpacity: 0.2 } }), expectedCode: "STYLE_PACK_INVALID_FIELD" },
      { label: "ambientGlowOpacity 为负数", payload: makeValidStylePackV2({ atmosphere: { ambientGlowOpacity: -0.01 } }), expectedCode: "STYLE_PACK_INVALID_FIELD" },
      { label: "ambientGlowOpacity 为 NaN", payload: makeValidStylePackV2({ atmosphere: { ambientGlowOpacity: Number.NaN } }), expectedCode: "STYLE_PACK_INVALID_FIELD" },
      { label: "atmosphere 未知键", payload: makeValidStylePackV2({ atmosphere: { backdropFilter: "blur(8px)" } }), expectedCode: "STYLE_PACK_FORBIDDEN_KEY" },
      { label: "atmosphere 非法枚举", payload: makeValidStylePackV2({ atmosphere: { elevationStyle: "glass" } }), expectedCode: "STYLE_PACK_INVALID_ENUM" },
      { label: "atmosphere 色值注入 url()", payload: makeValidStylePackV2({ atmosphere: { ambientGlow: "url(https://evil.test/g.png)" } }), expectedCode: "STYLE_PACK_INVALID_COLOR" },
      { label: "atmosphere 原型污染键", payload: makeValidStylePackV2({ atmosphere: JSON.parse('{"__proto__":{"polluted":true}}') }), expectedCode: "STYLE_PACK_UNSAFE_KEYS" },
      { label: "嵌套色板原型污染键", payload: (() => {
        const p = makeValidStylePackV2();
        (p.tokens as Record<string, unknown>).light = JSON.parse(JSON.stringify({
          ...(p.tokens as Record<string, Record<string, string>>).light,
        }).replace("}", ',"__proto__":{"x":1}}'));
        return p;
      })(), expectedCode: "STYLE_PACK_UNSAFE_KEYS" },
      { label: "覆盖新增内置 ID kyoto-split", payload: makeValidStylePackV2({ id: "kyoto-split" }), expectedCode: "STYLE_PACK_RESERVED_ID" },
      { label: "覆盖新增内置 ID amber-midnight", payload: makeValidStylePackV2({ id: "amber-midnight" }), expectedCode: "STYLE_PACK_RESERVED_ID" },
    ];
    for (const c of invalidV2Cases) {
      assert.throws(
        () => validateUiStylePack(c.payload),
        (err: unknown) =>
          typeof err === "object"
          && err !== null
          && (err as { errorCode?: string }).errorCode === c.expectedCode,
        `v2 用例「${c.label}」应返回 ${c.expectedCode}`,
      );
    }

    // 4. 新增 3 组 WCAG AA 自动纠偏 + accent vs surface 告警 + 低明度差防拍扁软提示
    const aaPayload = makeValidStylePackV2();
    const light = (aaPayload.tokens as Record<string, Record<string, string>>).light!;
    light.sidebar = "#1C2538";
    light.sidebarForeground = "#222B3E";
    light.accent = "#F2EFE9"; // 与 #FFFFFF 对比度 < 3.0 且与 #FFF 前景不足 4.5
    light.accentForeground = "#FFFFFF";
    light.userBubble = "#1E3A5F";
    light.userBubbleForeground = "#244269";
    const aaChecked = validateUiStylePack(aaPayload);
    const aaLight = (aaChecked.pack as UiStylePackV2).tokens.light;
    assert.equal(aaLight.sidebarForeground, "#FFFFFF");
    assert.equal(aaLight.accentForeground, "#111111");
    assert.equal(aaLight.userBubbleForeground, "#FFFFFF");
    assert.ok(aaChecked.warnings.some((w) => w.includes("侧栏文字对比度不足")));
    assert.ok(aaChecked.warnings.some((w) => w.includes("副强调色文字对比度不足")));
    assert.ok(aaChecked.warnings.some((w) => w.includes("副强调色与卡片底色对比度偏低")));
    assert.ok(aaChecked.warnings.some((w) => w.includes("用户气泡文字对比度不足")));

    const flatPayload = makeValidStylePackV2();
    const flatLight = (flatPayload.tokens as Record<string, Record<string, string>>).light!;
    flatLight.background = "#FFFFFF";
    flatLight.surface = "#FEFEFE";
    delete flatLight.sidebar;
    delete flatLight.rail;
    const flatChecked = validateUiStylePack(flatPayload);
    assert.ok(flatChecked.warnings.some((w) => w.includes("过于接近")));

    // 5. v1 + v2 混合落盘重载与新增官方预设激活/禁删
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-style-v2-"));
    try {
      const store = new UiStylePacksStore(tmpDir);
      await store.importPack(makeValidStylePack({ id: "legacy-v1", name: "旧版风格" }));
      await store.importPack(makeValidStylePackV2({ id: "modern-v2", name: "新版撞色" }));

      // 重建 store 实例模拟重启重载
      const reloaded = new UiStylePacksStore(tmpDir);
      const listed = await reloaded.list();
      assert.equal(listed.customPacks.length, 2);
      assert.equal(listed.customPacks[0]?.schemaVersion, 1);
      assert.equal(listed.customPacks[1]?.schemaVersion, 2);
      assert.equal((listed.customPacks[1] as UiStylePackV2).atmosphere?.elevationStyle, "tactile");

      for (const officialId of ["kyoto-split", "amber-midnight"]) {
        const act = await handleUiStylePacksRoutes(
          { method: "PUT", pathname: "/ui-style-packs/active", authorized: true, readBody: async () => ({ packId: officialId }) },
          reloaded,
        );
        assert.equal(act?.statusCode, 200);
        assert.equal(act?.body.activePackId, officialId);

        const del = await handleUiStylePacksRoutes(
          { method: "DELETE", pathname: `/ui-style-packs/${officialId}`, authorized: true, readBody: async () => ({}) },
          reloaded,
        );
        assert.equal(del?.statusCode, 400);
        assert.equal(del?.body.errorCode, "STYLE_PACK_CANNOT_DELETE_BUILTIN");
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
