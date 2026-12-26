import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  USER_PLUGIN_MANIFEST_FILENAME,
  USER_PLUGIN_MAX_WIDGETS,
  USER_PLUGIN_WIDGET_ASSET_MAX_BYTES,
  loadPluginManifestFromDir,
} from "./user-plugins/manifest.js";
import { UserPluginManager } from "./user-plugins/manager.js";
import { UserPluginRouteService } from "./user-plugins/route.js";

async function withTempRoot(fn: (root: string) => Promise<void>): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-widgets-"));
  try {
    await fn(root);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

function petWidget(stateAsset = "./assets/idle.webp") {
  return {
    id: "cowgirl",
    title: "小牛娘桌宠",
    kind: "pet",
    defaultAnchor: "bottom-right",
    defaultSize: "md",
    defaultState: "idle",
    states: {
      idle: {
        asset: stateAsset,
        bubbles: ["在呢"],
        minDwellMs: 1500,
      },
    },
  };
}

function pluginManifest(id: string, options: { defaultEnabled?: boolean; widgets?: unknown[] } = {}) {
  return {
    schemaVersion: 2,
    pluginApi: 1,
    id,
    name: "测试桌宠",
    version: "1.0.0",
    description: "测试声明式挂件",
    engines: { gateway: ">=2.0.0" },
    profile: "data-only",
    capabilities: [],
    ...(options.defaultEnabled !== undefined ? { defaultEnabled: options.defaultEnabled } : {}),
    contributes: {
      widgets: options.widgets ?? [petWidget()],
    },
  };
}

async function writePlugin(
  parentDir: string,
  id: string,
  manifest: Record<string, unknown>,
): Promise<string> {
  const pluginDir = path.join(parentDir, id);
  await fs.mkdir(path.join(pluginDir, "assets"), { recursive: true });
  await fs.writeFile(path.join(pluginDir, "assets", "idle.webp"), Buffer.from("idle-webp"));
  await fs.writeFile(path.join(pluginDir, "assets", "icon.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\"/>");
  await fs.writeFile(path.join(pluginDir, USER_PLUGIN_MANIFEST_FILENAME), JSON.stringify(manifest));
  return pluginDir;
}

test("contributes.widgets 合法字段、默认 hitbox、数量与路径边界校验", async () => {
  await withTempRoot(async (root) => {
    const validDir = await writePlugin(root, "valid-pet", pluginManifest("valid-pet", {
      defaultEnabled: false,
    }));
    const valid = await loadPluginManifestFromDir(validDir, "valid-pet", { gatewayVersion: "2.0.7" });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.manifest.widgets[0]?.characters, undefined);
      assert.equal(valid.manifest.defaultEnabled, false);
      assert.equal(valid.manifest.widgets.length, 1);
      assert.deepEqual(valid.manifest.widgets[0]?.hitbox, {
        widthRatio: 0.52,
        heightRatio: 0.86,
      });
      assert.equal(valid.manifest.widgets[0]?.defaultState, "idle");
      assert.equal(valid.manifest.widgets[0]?.states.idle?.asset, "assets/idle.webp");
      assert.deepEqual(valid.manifest.widgets[0]?.states.idle?.bubbles, ["在呢"]);
    }

    const tooManyDir = await writePlugin(
      root,
      "too-many-widgets",
      pluginManifest("too-many-widgets", {
        widgets: Array.from({ length: USER_PLUGIN_MAX_WIDGETS + 1 }, (_, index) => ({
          ...petWidget(),
          id: `pet-${index}`,
        })),
      }),
    );
    const tooMany = await loadPluginManifestFromDir(tooManyDir, "too-many-widgets");
    assert.equal(tooMany.ok, false);
    if (!tooMany.ok) assert.match(tooMany.error, /contributes\.widgets.*上限 4/);

    const missingDefaultDir = await writePlugin(
      root,
      "missing-default",
      pluginManifest("missing-default", {
        widgets: [{ ...petWidget(), defaultState: "missing" }],
      }),
    );
    const missingDefault = await loadPluginManifestFromDir(missingDefaultDir, "missing-default");
    assert.equal(missingDefault.ok, false);
    if (!missingDefault.ok) assert.match(missingDefault.error, /defaultState 必须存在于 states/);

    const invalidHitboxDir = await writePlugin(
      root,
      "invalid-hitbox",
      pluginManifest("invalid-hitbox", {
        widgets: [{ ...petWidget(), hitbox: { widthRatio: 1.2, heightRatio: 0.86 } }],
      }),
    );
    const invalidHitbox = await loadPluginManifestFromDir(invalidHitboxDir, "invalid-hitbox");
    assert.equal(invalidHitbox.ok, false);
    if (!invalidHitbox.ok) assert.match(invalidHitbox.error, /hitbox\.widthRatio/);

    const tooManyStatesDir = await writePlugin(
      root,
      "too-many-states",
      pluginManifest("too-many-states", {
        widgets: [{
          ...petWidget(),
          states: Object.fromEntries(
            Array.from({ length: 17 }, (_, index) => [
              `state_${index}`,
              { asset: "./assets/idle.webp" },
            ]),
          ),
        }],
      }),
    );
    const tooManyStates = await loadPluginManifestFromDir(tooManyStatesDir, "too-many-states");
    assert.equal(tooManyStates.ok, false);
    if (!tooManyStates.ok) assert.match(tooManyStates.error, /states 数量必须为 1\.\.16/);

    const outsideAsset = path.join(root, "outside.webp");
    await fs.writeFile(outsideAsset, Buffer.from("outside"));
    const escapingDir = path.join(root, "escaping-pet");
    await fs.mkdir(path.join(escapingDir, "assets"), { recursive: true });
    await fs.symlink(outsideAsset, path.join(escapingDir, "assets", "escape.webp"));
    await fs.writeFile(
      path.join(escapingDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify(pluginManifest("escaping-pet", {
        widgets: [petWidget("./assets/escape.webp")],
      })),
    );
    const escaping = await loadPluginManifestFromDir(escapingDir, "escaping-pet");
    assert.equal(escaping.ok, false);
    if (!escaping.ok) assert.match(escaping.error, /越出插件根目录/);
  });
});

test("defaultEnabled 物化、脱敏 assetUrl 与资源路由 403/304/415/413", async () => {
  await withTempRoot(async (root) => {
    const bundledPluginsDir = path.join(root, "bundled");
    const pluginsDir = path.join(root, "plugins");
    const stateDir = path.join(root, "state");
    const skillsDir = path.join(root, "skills");

    const widget = {
      ...petWidget(),
      states: {
        idle: { asset: "./assets/idle.webp", bubbles: ["在呢"], minDwellMs: 1500 },
        icon: { asset: "./assets/icon.svg" },
      },
    };
    await writePlugin(
      bundledPluginsDir,
      "rcodex.enabled-pet",
      pluginManifest("rcodex.enabled-pet", { defaultEnabled: true, widgets: [widget] }),
    );
    await writePlugin(
      bundledPluginsDir,
      "rcodex.disabled-pet",
      pluginManifest("rcodex.disabled-pet", { defaultEnabled: false, widgets: [widget] }),
    );

    const manager = new UserPluginManager({
      pluginsDir,
      stateDir,
      skillsTargetDir: skillsDir,
      bundledPluginsDir,
      gatewayVersion: "2.0.7",
    });
    const route = new UserPluginRouteService(manager);
    await manager.initialize();

    const enabled = manager.getPlugin("rcodex.enabled-pet");
    const disabled = manager.getPlugin("rcodex.disabled-pet");
    assert.equal(enabled?.enabled, true);
    assert.equal(disabled?.enabled, false);
    const idleView = enabled?.contributes.widgets[0]?.states.idle;
    assert.equal(idleView?.asset, "assets/idle.webp");
    assert.equal(
      idleView?.assetUrl,
      "/user-plugins/rcodex.enabled-pet/assets/assets/idle.webp",
    );
    assert.ok(!JSON.stringify(enabled?.contributes.widgets).includes(root));

    const assetPath = "/user-plugins/rcodex.enabled-pet/assets/assets/idle.webp";
    const first = await route.handle({ method: "GET", pathname: assetPath });
    assert.equal(first?.statusCode, 200);
    assert.equal(first?.rawBody?.contentType, "image/webp");
    assert.equal(first?.rawBody?.headers?.["Cache-Control"], "private, max-age=86400");
    assert.equal(first?.rawBody?.headers?.["X-Content-Type-Options"], "nosniff");
    assert.deepEqual(first?.rawBody?.data, Buffer.from("idle-webp"));
    const etag = first?.rawBody?.headers?.ETag;
    assert.ok(etag);

    const notModified = await route.handle({
      method: "GET",
      pathname: assetPath,
      ifNoneMatch: `W/${etag}`,
    });
    assert.equal(notModified?.statusCode, 304);
    assert.equal(notModified?.rawBody?.data, "");

    const svg = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.enabled-pet/assets/assets/icon.svg",
    });
    assert.equal(svg?.statusCode, 200);
    assert.equal(svg?.rawBody?.contentType, "image/svg+xml");
    assert.equal(svg?.rawBody?.headers?.["Content-Security-Policy"], "default-src 'none'; sandbox");

    const traversal = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.enabled-pet/assets/%2e%2e/outside.webp",
    });
    assert.equal(traversal?.statusCode, 400);

    const unsupported = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.enabled-pet/assets/notes.txt",
    });
    assert.equal(unsupported?.statusCode, 415);

    await fs.writeFile(path.join(pluginsDir, "rcodex.enabled-pet", "assets", "extra.webp"), "extra");
    const undeclared = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.enabled-pet/assets/assets/extra.webp",
    });
    assert.equal(undeclared?.statusCode, 404);

    const disabledAsset = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.disabled-pet/assets/assets/idle.webp",
    });
    assert.equal(disabledAsset?.statusCode, 200);
    assert.equal(disabledAsset?.rawBody?.contentType, "image/webp");
    assert.deepEqual(disabledAsset?.rawBody?.data, Buffer.from("idle-webp"));

    await fs.writeFile(
      path.join(pluginsDir, "rcodex.enabled-pet", "assets", "idle.webp"),
      Buffer.alloc(USER_PLUGIN_WIDGET_ASSET_MAX_BYTES + 1),
    );
    const tooLarge = await route.handle({ method: "GET", pathname: assetPath });
    assert.equal(tooLarge?.statusCode, 413);
  });
});

test("未启用插件素材预览仅放行官方 builtin data-only 插件，第三方/非 data-only/路径穿越均严格拦截", async () => {
  await withTempRoot(async (root) => {
    const bundledPluginsDir = path.join(root, "bundled");
    const pluginsDir = path.join(root, "plugins");
    const stateDir = path.join(root, "state");
    const skillsDir = path.join(root, "skills");

    const widget = {
      ...petWidget(),
      states: {
        idle: { asset: "./assets/idle.webp", bubbles: ["在呢"], minDwellMs: 1500 },
        icon: { asset: "./assets/icon.svg" },
      },
    };

    // 1. 官方内置纯 data-only 插件（未启用）→ 允许读取合法声明图片
    await writePlugin(
      bundledPluginsDir,
      "rcodex.builtin-data-pet",
      pluginManifest("rcodex.builtin-data-pet", { defaultEnabled: false, widgets: [widget] }),
    );

    // 2. 官方内置但非 data-only（profile=sandboxed-ui）插件（未启用）→ 必须 403
    await writePlugin(
      bundledPluginsDir,
      "rcodex.builtin-ui-pet",
      {
        ...pluginManifest("rcodex.builtin-ui-pet", { defaultEnabled: false, widgets: [widget] }),
        profile: "sandboxed-ui",
      },
    );

    // 3. 官方内置 data-only 但声明了 capabilities 的插件（未启用）→ 必须 403
    await writePlugin(
      bundledPluginsDir,
      "rcodex.builtin-cap-pet",
      {
        ...pluginManifest("rcodex.builtin-cap-pet", { defaultEnabled: false, widgets: [widget] }),
        capabilities: ["telemetry:read"],
      },
    );

    // 4. 第三方本地插件（非 builtin，未启用）→ 必须 403
    await writePlugin(
      pluginsDir,
      "thirdparty.local-pet",
      pluginManifest("thirdparty.local-pet", { defaultEnabled: false, widgets: [widget] }),
    );

    const manager = new UserPluginManager({
      pluginsDir,
      stateDir,
      skillsTargetDir: skillsDir,
      bundledPluginsDir,
      gatewayVersion: "2.0.7",
    });
    const route = new UserPluginRouteService(manager);
    await manager.initialize();

    assert.equal(manager.getPlugin("rcodex.builtin-data-pet")?.enabled, false);
    assert.equal(manager.getPlugin("rcodex.builtin-ui-pet")?.enabled, false);
    assert.equal(manager.getPlugin("rcodex.builtin-cap-pet")?.enabled, false);
    assert.equal(manager.getPlugin("thirdparty.local-pet")?.enabled, false);

    // 官方 builtin + data-only 未启用可预览声明图片
    const allowed = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.builtin-data-pet/assets/assets/idle.webp",
    });
    assert.equal(allowed?.statusCode, 200);
    assert.equal(allowed?.rawBody?.contentType, "image/webp");
    assert.deepEqual(allowed?.rawBody?.data, Buffer.from("idle-webp"));

    // 官方 builtin + data-only 未启用仍严格拦截路径穿越、非图片扩展名与未声明文件
    const disabledTraversal = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.builtin-data-pet/assets/%2e%2e/outside.webp",
    });
    assert.equal(disabledTraversal?.statusCode, 400);

    const disabledUnsupported = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.builtin-data-pet/assets/notes.txt",
    });
    assert.equal(disabledUnsupported?.statusCode, 415);

    await fs.writeFile(
      path.join(pluginsDir, "rcodex.builtin-data-pet", "assets", "undeclared.webp"),
      Buffer.from("undeclared"),
    );
    const disabledUndeclared = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.builtin-data-pet/assets/assets/undeclared.webp",
    });
    assert.equal(disabledUndeclared?.statusCode, 404);

    // 第三方本地插件未启用 → 严格 403
    const thirdPartyResp = await route.handle({
      method: "GET",
      pathname: "/user-plugins/thirdparty.local-pet/assets/assets/idle.webp",
    });
    assert.equal(thirdPartyResp?.statusCode, 403);

    // 非 data-only（sandboxed-ui）官方插件未启用 → 严格 403
    const nonDataOnlyResp = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.builtin-ui-pet/assets/assets/idle.webp",
    });
    assert.equal(nonDataOnlyResp?.statusCode, 403);

    // 含 capabilities 的官方插件未启用 → 严格 403
    const withCapResp = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.builtin-cap-pet/assets/assets/idle.webp",
    });
    assert.equal(withCapResp?.statusCode, 403);
  });
});

test("角色须有合法标识、名称、默认状态及受限资源路径", async () => {
  await withTempRoot(async (root) => {
    const fox = { label: "狐娘", states: petWidget().states };
    for (const override of [
      { defaultCharacter: "missing" },
      { characters: {} },
      { characters: { fox: { ...fox, aspectRatio: "wide" } } },
      { characters: { "../fox": fox } },
      { characters: { fox: { ...fox, label: " " } } },
      { characters: { fox: { ...fox, states: { running: fox.states.idle } } } },
      { characters: { fox: { ...fox, states: petWidget("../escape.webp").states } } },
      { characters: Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`pet${i}`, fox])) },
    ]) {
      const dir = await writePlugin(root, "bad-pet", pluginManifest("bad-pet", {
        widgets: [{ ...petWidget(), characters: { fox }, ...override }],
      }));
      const result = await loadPluginManifestFromDir(dir, "bad-pet");
      assert.equal(result.ok, false);
    }
  });
});

test("官方小牛娘插件默认关闭、七角色各 8 态且按画幅限制每套素材体积", async () => {
  await withTempRoot(async (root) => {
    const manager = new UserPluginManager({
      pluginsDir: path.join(root, "plugins"),
      stateDir: path.join(root, "state"),
      skillsTargetDir: path.join(root, "skills"),
      bundledPluginsDir: path.resolve(process.cwd(), "../../plugins"),
      gatewayVersion: "2.0.7",
    });
    await manager.initialize();

    const plugin = manager.getPlugin("rcodex.cowgirl-pet");
    assert.ok(plugin);
    assert.equal(plugin?.enabled, false);
    assert.equal(plugin?.needsPermissionConfirm, false);
    assert.equal(plugin?.contributes.widgets.length, 1);
    const widget = plugin?.contributes.widgets[0];
    assert.equal(widget?.kind, "pet");
    assert.deepEqual(Object.keys(widget?.states ?? {}).sort(), [
      "approval",
      "burst",
      "completed",
      "failed",
      "idle",
      "running",
      "sleep",
      "thinking",
    ]);

    const pluginDir = plugin?.pluginDir;
    assert.ok(pluginDir);
    assert.equal(widget?.defaultCharacter, "classic");
    assert.equal(plugin.settings.character, "classic");
    assert.deepEqual(Object.keys(widget.characters ?? {}), ["classic", "fox", "deer", "cow-maid", "fox-q", "deer-q", "cow-maid-q"]);
    await manager.enablePlugin(plugin.id);
    const route = new UserPluginRouteService(manager);
    for (const [id, character] of Object.entries(widget.characters ?? {})) {
      const updated = await manager.updateSettings(plugin.id, { values: { character: id } });
      assert.equal(updated.settings.character, id);
      assert.deepEqual(Object.keys(character.states).sort(), Object.keys(widget.states).sort());
      let totalBytes = 0;
      for (const [key, state] of Object.entries(character.states)) {
        const extension = id === "classic" ? "webp" : "gif";
        assert.equal(state.asset, `assets/${id === "classic" ? "" : id + "/"}${key}.${extension}`);
        const response = await route.handle({ method: "GET", pathname: state.assetUrl });
        assert.equal(response?.statusCode, 200);
        const bytes = await fs.readFile(path.join(pluginDir, state.asset));
        assert.deepEqual(response?.rawBody?.data, bytes);
        assert.equal(response?.rawBody?.contentType, `image/${extension}`);
        if (extension === "gif") {
          assert.equal(bytes.toString("ascii", 0, 6), "GIF89a");
          assert.ok(bytes.includes("NETSCAPE2.0"));
        }
        totalBytes += bytes.length;
        assert.ok(bytes.length <= USER_PLUGIN_WIDGET_ASSET_MAX_BYTES);
      }
      const portrait = id !== "classic" && !id.endsWith("-q");
      assert.equal(character.aspectRatio, portrait ? "portrait" : undefined);
      const budgetMiB = portrait ? 4.5 : 2.5;
      assert.ok(totalBytes <= budgetMiB * 1024 * 1024, `${id} 素材总量 ${totalBytes} 超过 ${budgetMiB} MiB`);
    }
  });
});

test("预置插件启动自动升级原子替换旧资产并保留用户配置，且支持 check-update / update 路由与提权降级保护", async () => {
  await withTempRoot(async (root) => {
    const bundledDir = path.join(root, "bundled");
    const pluginsDir = path.join(root, "plugins");
    const stateDir = path.join(root, "state");
    const pluginId = "rcodex.demo-pet";

    // 1. 首次启动物化 v1.0.0 预置插件（含旧资产 legacy.webp）
    const sourceDir = await writePlugin(bundledDir, pluginId, {
      ...pluginManifest(pluginId, { defaultEnabled: false }),
      version: "1.0.0",
      settingsSchema: [
        { key: "character", type: "string", label: "角色", default: "classic" },
      ],
    });
    await fs.writeFile(path.join(sourceDir, "assets", "legacy.webp"), Buffer.from("old-legacy"));

    const manager1 = new UserPluginManager({
      pluginsDir,
      stateDir,
      bundledPluginsDir: bundledDir,
      gatewayVersion: "2.0.7",
    });
    await manager1.initialize();
    await manager1.enablePlugin(pluginId);
    await manager1.updateSettings(pluginId, { values: { character: "cow-maid" } });
    const v1 = manager1.getPlugin(pluginId);
    assert.equal(v1?.version, "1.0.0");
    assert.equal(v1?.enabled, true);
    assert.equal(v1?.settings.character, "cow-maid");
    assert.equal(v1?.trustTier, "builtin");

    // 2. 源目录升级为 v1.2.1：删除旧资产 legacy.webp，新增新角色 assets/cow-maid/idle.gif
    await fs.rm(path.join(sourceDir, "assets", "legacy.webp"));
    await fs.mkdir(path.join(sourceDir, "assets", "cow-maid"), { recursive: true });
    const gifBytes = Buffer.from("GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;", "binary");
    await fs.writeFile(path.join(sourceDir, "assets", "cow-maid", "idle.gif"), gifBytes);
    await fs.writeFile(
      path.join(sourceDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        ...pluginManifest(pluginId, { defaultEnabled: false }),
        version: "1.2.1",
        settingsSchema: [
          { key: "character", type: "string", label: "角色", default: "classic" },
        ],
      }),
    );

    // 重启后 materializeBundledPluginsUnlocked 应自动原子升级、清理旧文件并保留 enabled 与 settings
    const manager2 = new UserPluginManager({
      pluginsDir,
      stateDir,
      bundledPluginsDir: bundledDir,
      gatewayVersion: "2.0.7",
    });
    await manager2.initialize();
    const v2 = manager2.getPlugin(pluginId);
    assert.equal(v2?.version, "1.2.1");
    assert.equal(v2?.enabled, true);
    assert.equal(v2?.settings.character, "cow-maid");
    assert.equal(v2?.trustTier, "builtin");
    assert.notEqual(v2?.integritySha256, v1?.integritySha256);
    await assert.rejects(() => fs.stat(path.join(pluginsDir, pluginId, "assets", "legacy.webp")));
    assert.deepEqual(
      await fs.readFile(path.join(pluginsDir, pluginId, "assets", "cow-maid", "idle.gif")),
      gifBytes,
    );

    // 3. 运行时源目录再次升级到 v1.2.2：通过 HTTP 路由 check-update 与 update 手动同步
    const route = new UserPluginRouteService(manager2);
    await fs.writeFile(
      path.join(sourceDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        ...pluginManifest(pluginId, { defaultEnabled: false }),
        version: "1.2.2",
        settingsSchema: [
          { key: "character", type: "string", label: "角色", default: "classic" },
        ],
      }),
    );
    const checkResp = await route.handle({
      method: "POST",
      pathname: `/user-plugins/${pluginId}/check-update`,
    });
    assert.equal(checkResp?.statusCode, 200);
    const checkBody = checkResp?.body as { ok: boolean; result: { status: string; hasUpdate: boolean; latestVersion?: string; updateKind?: string } };
    assert.equal(checkBody.ok, true);
    assert.equal(checkBody.result.status, "update_available");
    assert.equal(checkBody.result.hasUpdate, true);
    assert.equal(checkBody.result.latestVersion, "1.2.2");
    assert.equal(checkBody.result.updateKind, "version");

    const updateResp = await route.handle({
      method: "POST",
      pathname: `/user-plugins/${pluginId}/update`,
    });
    assert.equal(updateResp?.statusCode, 200);
    const updateBody = updateResp?.body as { ok: boolean; changed: boolean; plugin: { version: string; enabled: boolean; settings: Record<string, unknown> } };
    assert.equal(updateBody.ok, true);
    assert.equal(updateBody.changed, true);
    assert.equal(updateBody.plugin.version, "1.2.2");
    assert.equal(updateBody.plugin.enabled, true);
    assert.equal(updateBody.plugin.settings.character, "cow-maid");

    // 幂等二次 update 返回 changed=false，check-update 返回 up_to_date
    const secondUpdate = await route.handle({
      method: "POST",
      pathname: `/user-plugins/${pluginId}/update`,
    });
    assert.equal(secondUpdate?.statusCode, 200);
    assert.equal((secondUpdate?.body as { changed: boolean }).changed, false);

    const checkUpToDate = await route.handle({
      method: "POST",
      pathname: `/user-plugins/${pluginId}/check-update`,
    });
    assert.equal(checkUpToDate?.statusCode, 200);
    assert.equal((checkUpToDate?.body as { result: { status: string; hasUpdate: boolean } }).result.status, "up_to_date");
    assert.equal((checkUpToDate?.body as { result: { hasUpdate: boolean } }).result.hasUpdate, false);

    // 4. 安全边界：若预置插件新版本权限变宽（新增 capabilities），更新后必须自动降级停用待确认
    await fs.writeFile(
      path.join(sourceDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        ...pluginManifest(pluginId, { defaultEnabled: false }),
        version: "1.3.0",
        capabilities: ["telemetry:read"],
        settingsSchema: [
          { key: "character", type: "string", label: "角色", default: "classic" },
        ],
      }),
    );
    const escalatedUpdate = await route.handle({
      method: "POST",
      pathname: `/user-plugins/${pluginId}/update`,
    });
    assert.equal(escalatedUpdate?.statusCode, 200);
    const escalatedBody = escalatedUpdate?.body as {
      ok: boolean;
      changed: boolean;
      plugin: { version: string; enabled: boolean; needsPermissionConfirm: boolean };
    };
    assert.equal(escalatedBody.changed, true);
    assert.equal(escalatedBody.plugin.version, "1.3.0");
    assert.equal(escalatedBody.plugin.enabled, false);
    assert.equal(escalatedBody.plugin.needsPermissionConfirm, true);
  });
});
