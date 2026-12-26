import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import JSZip from "jszip";
import { inspectPetImage } from "./custom-pets/image-inspector.js";
import { handleCustomPetsRoute } from "./custom-pets/route.js";
import { CustomPetStore } from "./custom-pets/store.js";
import {
  CUSTOM_PET_MAX_COUNT,
  CUSTOM_PET_MAX_FILE_BYTES,
  CUSTOM_PET_PLUGIN_ID,
  CUSTOM_PET_STATES,
  CustomPetError,
} from "./custom-pets/types.js";
import { parseCustomPetZip } from "./custom-pets/zip-importer.js";
import { UserPluginManager } from "./user-plugins/manager.js";
import { USER_PLUGIN_MANIFEST_FILENAME } from "./user-plugins/manifest.js";

function makePng(width: number, height: number, extraPaddingBytes = 0): Buffer {
  const header = Buffer.alloc(24 + extraPaddingBytes);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "ascii");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return header;
}

function makeGif(width: number, height: number): Buffer {
  const buf = Buffer.alloc(14);
  buf.write("GIF89a", 0, "ascii");
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  return buf;
}

function makeWebpVp8x(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(22, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8X", 12, "ascii");
  buf.writeUInt32LE(10, 16);
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  buf[24] = wMinus1 & 0xff;
  buf[25] = (wMinus1 >> 8) & 0xff;
  buf[26] = (wMinus1 >> 16) & 0xff;
  buf[27] = hMinus1 & 0xff;
  buf[28] = (hMinus1 >> 8) & 0xff;
  buf[29] = (hMinus1 >> 16) & 0xff;
  return buf;
}

function makeWebpVp8l(width: number, height: number): Buffer {
  const buf = Buffer.alloc(25);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(17, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8L", 12, "ascii");
  buf.writeUInt32LE(5, 16);
  buf[20] = 0x2f;
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  buf.writeUInt32LE(bits >>> 0, 21);
  return buf;
}

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-custom-pets-"));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function createMockCowgirlPlugin(pluginsDir: string): Promise<void> {
  const pluginDir = path.join(pluginsDir, CUSTOM_PET_PLUGIN_ID);
  await fs.mkdir(path.join(pluginDir, "assets"), { recursive: true });
  await fs.writeFile(path.join(pluginDir, "assets", "idle.webp"), makeWebpVp8x(256, 256));
  const manifest = {
    schemaVersion: 2,
    pluginApi: 1,
    id: CUSTOM_PET_PLUGIN_ID,
    name: "小牛娘桌宠",
    version: "1.0.0",
    description: "测试内置桌宠插件",
    engines: { gateway: ">=2.0.0" },
    profile: "data-only",
    capabilities: [],
    defaultEnabled: true,
    contributes: {
      widgets: [
        {
          id: "cowgirl",
          title: "小牛娘桌宠",
          kind: "pet",
          defaultState: "idle",
          defaultCharacter: "classic",
          characters: {
            classic: {
              label: "经典小牛娘",
              aspectRatio: "square",
              states: {
                idle: { asset: "./assets/idle.webp" },
              },
            },
          },
          states: {
            idle: { asset: "./assets/idle.webp" },
          },
        },
      ],
    },
    settingsSchema: [
      {
        key: "character",
        label: "宠物形象",
        type: "enum",
        default: "classic",
        options: ["classic"],
      },
    ],
  };
  await fs.writeFile(
    path.join(pluginDir, USER_PLUGIN_MANIFEST_FILENAME),
    JSON.stringify(manifest, null, 2),
  );
}

async function startCustomPetServer(
  store: CustomPetStore,
  manager?: UserPluginManager,
  authorized = true,
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const handled = await handleCustomPetsRoute({
      req,
      res,
      method: req.method ?? "GET",
      pathname: url.pathname,
      authorized: req.headers["x-unauth"] === "1" ? false : authorized,
      store,
      characterBridge: manager,
    });
    if (!handled) {
      res.writeHead(404);
      res.end("not found");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test("image-inspector: Magic Bytes 校验、画幅自动判定与显式拒 SVG", () => {
  const sq = inspectPetImage(makePng(256, 256));
  assert.equal(sq.format, "png");
  assert.equal(sq.aspectRatio, "square");
  assert.equal(sq.width, 256);
  assert.equal(sq.height, 256);

  const land = inspectPetImage(makeGif(256, 144));
  assert.equal(land.format, "gif");
  assert.equal(land.aspectRatio, "landscape");

  const port = inspectPetImage(makeWebpVp8x(288, 384));
  assert.equal(port.format, "webp");
  assert.equal(port.aspectRatio, "portrait");

  const vp8l = inspectPetImage(makeWebpVp8l(200, 200));
  assert.equal(vp8l.format, "webp");
  assert.equal(vp8l.aspectRatio, "square");

  assert.throws(
    () => inspectPetImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')),
    (err: unknown) => err instanceof CustomPetError && err.statusCode === 415 && err.code === "custom_pet_svg_forbidden",
  );

  assert.throws(
    () => inspectPetImage(Buffer.from("not-an-image-payload")),
    (err: unknown) => err instanceof CustomPetError && err.statusCode === 415 && err.code === "custom_pet_unsupported_image_type",
  );
});

test("zip-importer: 安全防线（Zip Slip / 符号链接 / 解压炸弹 / 24文件上限 / SVG）与单层目录剥离", async () => {
  // 1. 合法包（带单一顶层目录 + __MACOSX + .DS_Store + pet.json）
  const goodZip = new JSZip();
  goodZip.file("cat-pack/pet.json", JSON.stringify({
    schemaVersion: 1,
    name: "橘猫小助",
    bubbles: { completed: ["喵～搞定啦"] },
  }));
  goodZip.file("cat-pack/idle.webp", makeWebpVp8x(256, 256));
  goodZip.file("cat-pack/completed.png", makePng(256, 256));
  goodZip.file("cat-pack/notes.txt", "readme");
  goodZip.file("__MACOSX/cat-pack/._idle.webp", Buffer.from("junk"));
  goodZip.file("cat-pack/.DS_Store", Buffer.from("junk"));
  const parsed = await parseCustomPetZip(await goodZip.generateAsync({ type: "nodebuffer" }));
  assert.equal(parsed.name, "橘猫小助");
  assert.equal(parsed.aspectRatio, "square");
  assert.deepEqual(parsed.matchedStates, ["idle", "completed"]);
  assert.equal(parsed.fallbackStates.length, 6);
  assert.deepEqual(parsed.skippedFiles, ["notes.txt"]);

  // 2. Zip Slip 路径穿越
  const slipZip = new JSZip();
  slipZip.file("../evil.png", makePng(128, 128));
  const slipBuf = await slipZip.generateAsync({ type: "nodebuffer" });
  await assert.rejects(
    () => parseCustomPetZip(slipBuf),
    (err: unknown) => err instanceof CustomPetError && err.statusCode === 400 && err.code === "custom_pet_zip_unsafe_path",
  );

  // 3. UNIX 符号链接拦截
  const symZip = new JSZip();
  symZip.file("idle.png", "/etc/passwd", { unixPermissions: 0o120777 });
  const symBuf = await symZip.generateAsync({ type: "nodebuffer", platform: "UNIX" });
  await assert.rejects(
    () => parseCustomPetZip(symBuf),
    (err: unknown) => err instanceof CustomPetError && err.statusCode === 400 && err.code === "custom_pet_zip_unsafe_path",
  );

  // 4. 解压炸弹拦截（高压缩比小包解压超 10 MB 单角色上限 / 超 10 MB 原包上限）
  const bombZip = new JSZip();
  const zeroChunk = makePng(256, 256, 1_900_000);
  for (let i = 0; i < 7; i += 1) {
    const state = CUSTOM_PET_STATES[i]!;
    bombZip.file(`${state}.png`, zeroChunk);
  }
  const bombBuf = await bombZip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 9 },
  });
  assert.ok(bombBuf.byteLength < 1024 * 1024, "高压缩比测试包应小于 1 MB");
  await assert.rejects(
    () => parseCustomPetZip(bombBuf),
    (err: unknown) =>
      err instanceof CustomPetError
      && err.statusCode === 413
      && (err.code === "custom_pet_zip_too_large" || err.code === "custom_pet_size_exceeded"),
  );
  await assert.rejects(
    () => parseCustomPetZip(Buffer.alloc(10 * 1024 * 1024 + 1)),
    (err: unknown) => err instanceof CustomPetError && err.statusCode === 413 && err.code === "custom_pet_zip_too_large",
  );

  // 5. 超过 24 文件拦截
  const manyZip = new JSZip();
  manyZip.file("idle.png", makePng(64, 64));
  for (let i = 0; i < 24; i += 1) {
    manyZip.file(`extra-${i}.txt`, "x");
  }
  const manyBuf = await manyZip.generateAsync({ type: "nodebuffer" });
  await assert.rejects(
    () => parseCustomPetZip(manyBuf),
    (err: unknown) => err instanceof CustomPetError && err.statusCode === 400 && err.code === "custom_pet_zip_too_many_files",
  );

  // 6. SVG 拦截
  const svgZip = new JSZip();
  svgZip.file("idle.svg", "<svg/>");
  const svgBuf = await svgZip.generateAsync({ type: "nodebuffer" });
  await assert.rejects(
    () => parseCustomPetZip(svgBuf),
    (err: unknown) => err instanceof CustomPetError && err.statusCode === 415 && err.code === "custom_pet_svg_forbidden",
  );
});

test("store 配额上限：单角色 10 MB 与每空间 12 个自定义宠物限制", async () => {
  await withTempDir(async (root) => {
    const store = new CustomPetStore(root);
    await store.initialize();

    // 单角色 6 张 × 1.8 MB = 10.8 MB > 10 MB
    const bigPng = makePng(256, 256, 1_800_000);
    await assert.rejects(
      () => store.create({
        name: "超大宠物",
        files: {
          idle: bigPng,
          completed: bigPng,
          approval: bigPng,
          failed: bigPng,
          running: bigPng,
          sleep: bigPng,
        },
      }),
      (err: unknown) => err instanceof CustomPetError && err.statusCode === 413 && err.code === "custom_pet_size_exceeded",
    );

    // 创建 12 个成功，第 13 个 409
    const smallPng = makePng(128, 128);
    for (let i = 0; i < CUSTOM_PET_MAX_COUNT; i += 1) {
      await store.create({ name: `宠物${i + 1}`, files: { idle: smallPng } });
    }
    await assert.rejects(
      () => store.create({ name: "第十三个", files: { idle: smallPng } }),
      (err: unknown) => err instanceof CustomPetError && err.statusCode === 409 && err.code === "custom_pet_limit_exceeded",
    );
  });
});

test("REST 全链路 + ETag/304 + UserPluginManager 融合与删除激活角色回退 classic", async () => {
  await withTempDir(async (root) => {
    const dataDir = path.join(root, "data");
    const pluginsDir = path.join(root, "plugins");
    const stateDir = path.join(root, "plugin-state");
    await createMockCowgirlPlugin(pluginsDir);

    const store = new CustomPetStore(dataDir);
    await store.initialize();
    const manager = new UserPluginManager({
      pluginsDir,
      stateDir,
      bundledPluginsDir: null,
      customPetStore: store,
    });
    await manager.initialize();

    const server = await startCustomPetServer(store, manager);
    try {
      // 1. 未授权拦截
      const unauthRes = await fetch(`${server.baseUrl}/custom-pets`, {
        headers: { "x-unauth": "1" },
      });
      assert.equal(unauthRes.status, 401);

      // 2. 缺 idle 创建报 400
      const missingIdleForm = new FormData();
      missingIdleForm.append("name", "缺图宠");
      missingIdleForm.append("completed", new Blob([makePng(128, 128)], { type: "image/png" }), "completed.png");
      const missingIdleRes = await fetch(`${server.baseUrl}/custom-pets`, {
        method: "POST",
        body: missingIdleForm,
      });
      assert.equal(missingIdleRes.status, 400);
      const missingIdleBody = (await missingIdleRes.json()) as { error: string };
      assert.equal(missingIdleBody.error, "custom_pet_missing_idle");

      // 3. 单图超过 2 MB 由 busboy 流式截断返回 413
      const oversizedForm = new FormData();
      oversizedForm.append("name", "超大图");
      oversizedForm.append(
        "idle",
        new Blob([makePng(256, 256, CUSTOM_PET_MAX_FILE_BYTES + 1024)], { type: "image/png" }),
        "idle.png",
      );
      const oversizedRes = await fetch(`${server.baseUrl}/custom-pets`, {
        method: "POST",
        body: oversizedForm,
      });
      assert.equal(oversizedRes.status, 413);

      // 4. 正常单图创建（竖版 WebP）
      const createForm = new FormData();
      createForm.append("name", "柴犬小旺");
      createForm.append("idle", new Blob([makeWebpVp8x(288, 384)], { type: "image/webp" }), "idle.webp");
      const createRes = await fetch(`${server.baseUrl}/custom-pets`, {
        method: "POST",
        body: createForm,
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as {
        ok: boolean;
        pet: { id: string; aspectRatio: string; states: Record<string, { assetUrl: string; fallback: boolean }> };
      };
      assert.equal(created.ok, true);
      assert.equal(created.pet.aspectRatio, "portrait");
      assert.equal(created.pet.states.idle!.fallback, false);
      assert.equal(created.pet.states.completed!.fallback, true);
      const petId = created.pet.id;

      // 5. ETag 与 304 缓存校验（含插件禁用后 /custom-pets/:id/assets/:file 仍可读）
      await manager.disablePlugin(CUSTOM_PET_PLUGIN_ID);
      const assetRes = await fetch(`${server.baseUrl}${created.pet.states.idle!.assetUrl}`);
      assert.equal(assetRes.status, 200);
      assert.equal(assetRes.headers.get("x-content-type-options"), "nosniff");
      const etag = assetRes.headers.get("etag");
      assert.ok(etag);
      const cachedRes = await fetch(`${server.baseUrl}${created.pet.states.idle!.assetUrl}`, {
        headers: { "If-None-Match": etag },
      });
      assert.equal(cachedRes.status, 304);
      await manager.enablePlugin(CUSTOM_PET_PLUGIN_ID);

      // 6. PUT 逐态上传 + DELETE 禁删 idle / 可删 completed 回退 idle
      const putForm = new FormData();
      putForm.append("file", new Blob([makePng(256, 256)], { type: "image/png" }), "completed.png");
      const putRes = await fetch(`${server.baseUrl}/custom-pets/${petId}/states/completed`, {
        method: "PUT",
        body: putForm,
      });
      assert.equal(putRes.status, 200);
      const putJson = (await putRes.json()) as { pet: { states: Record<string, { fallback: boolean; file: string }> } };
      assert.equal(putJson.pet.states.completed!.fallback, false);
      assert.equal(putJson.pet.states.completed!.file, "completed.png");

      const delIdleRes = await fetch(`${server.baseUrl}/custom-pets/${petId}/states/idle`, {
        method: "DELETE",
      });
      assert.equal(delIdleRes.status, 400);

      const delCompRes = await fetch(`${server.baseUrl}/custom-pets/${petId}/states/completed`, {
        method: "DELETE",
      });
      assert.equal(delCompRes.status, 200);
      const delCompJson = (await delCompRes.json()) as { pet: { states: Record<string, { fallback: boolean }> } };
      assert.equal(delCompJson.pet.states.completed!.fallback, true);

      // 7. PATCH 更新名称与气泡
      const patchRes = await fetch(`${server.baseUrl}/custom-pets/${petId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "柴犬旺财", bubbles: { approval: ["汪！等你拍板"] } }),
      });
      assert.equal(patchRes.status, 200);

      // 8. UserPluginManager 融合：characters、settingsSchema 动态枚举放行、getPluginAsset 读图
      const pluginView = manager.getPlugin(CUSTOM_PET_PLUGIN_ID);
      assert.ok(pluginView);
      const customChar = pluginView.contributes.widgets[0]?.characters?.[petId];
      assert.ok(customChar);
      assert.equal(customChar.custom, true);
      assert.equal(customChar.label, "柴犬旺财");
      assert.equal(Object.keys(customChar.states).length, 8);
      assert.match(customChar.states.idle!.assetUrl, /\?v=[a-f0-9]{8}$/);

      const charSchema = pluginView.settingsSchema.find((f) => f.key === "character");
      assert.ok(charSchema?.options?.includes(petId));

      await manager.updateSettings(CUSTOM_PET_PLUGIN_ID, { values: { character: petId } });
      assert.equal(manager.getActivePetCharacter(), petId);

      const pluginAsset = await manager.getPluginAsset(
        CUSTOM_PET_PLUGIN_ID,
        `./custom/${petId}/idle.webp`,
      );
      assert.equal(pluginAsset.contentType, "image/webp");
      assert.ok(pluginAsset.data.byteLength > 0);

      // 9. DELETE 当前激活自定义角色 -> 原子回退 classic
      const delPetRes = await fetch(`${server.baseUrl}/custom-pets/${petId}`, {
        method: "DELETE",
      });
      assert.equal(delPetRes.status, 200);
      const delPetJson = (await delPetRes.json()) as {
        ok: boolean;
        id: string;
        resetActiveCharacter: boolean;
        activeCharacter: string;
      };
      assert.equal(delPetJson.ok, true);
      assert.equal(delPetJson.resetActiveCharacter, true);
      assert.equal(delPetJson.activeCharacter, "classic");
      assert.equal(manager.getActivePetCharacter(), "classic");
    } finally {
      await server.close();
    }
  });
});
