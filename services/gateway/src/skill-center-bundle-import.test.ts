import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import JSZip from "jszip";
import { SkillCenterManager } from "./skill-center/manager.js";
import { SkillCenterRouteService } from "./skill-center/route.js";

function buildTarArchive(
  entries: Array<{ name: string; content?: Buffer | string; typeFlag?: string; linkname?: string }>,
): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const data = entry.content === undefined
      ? Buffer.alloc(0)
      : Buffer.isBuffer(entry.content)
        ? entry.content
        : Buffer.from(entry.content, "utf8");
    const header = Buffer.alloc(512, 0);
    header.write(entry.name, 0, 100, "utf8");
    header.write("0000644\0", 100, 8, "ascii");
    header.write("0000000\0", 108, 8, "ascii");
    header.write("0000000\0", 116, 8, "ascii");
    header.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
    header.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, "0")}\0`, 136, 12, "ascii");
    header.fill(0x20, 148, 156);
    header.write(entry.typeFlag ?? "0", 156, 1, "ascii");
    if (entry.linkname) {
      header.write(entry.linkname, 157, 100, "utf8");
    }
    header.write("ustar\0", 257, 6, "ascii");
    header.write("00", 263, 2, "ascii");
    const checksum = header.reduce((sum, b) => sum + b, 0);
    header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
    blocks.push(header);
    if (data.length > 0) {
      blocks.push(data);
      const pad = (512 - (data.length % 512)) % 512;
      if (pad > 0) blocks.push(Buffer.alloc(pad, 0));
    }
  }
  blocks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(blocks);
}

async function createTestSkillCenter(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-skill-bundle-"));
  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });
  const dataDir = path.join(root, "data");
  await fs.mkdir(dataDir, { recursive: true });
  const manager = new SkillCenterManager({
    stateDir: path.join(root, "state"),
    skillsTargetDir: path.join(root, "skills-target"),
    userHomeDir: path.join(root, "home"),
  });
  await manager.initialize();
  const route = new SkillCenterRouteService(manager);
  return { root, dataDir, manager, route };
}

test("完整 .zip/.skill 导入闭环：剥离顶层目录、滤垃圾、风险预检与脱敏、确认落盘、附属文件预览与 updateSkill 保留附属脚本", async (t) => {
  const { manager, route } = await createTestSkillCenter(t);

  // 动态拼接测试用假密钥，避免源码字面量触发开源出口静态密钥审计
  const fakeApiKey = ["sk", "1234567890abcdef123456"].join("-");
  const zip = new JSZip();
  zip.file(
    "my-python-skill/SKILL.md",
    "---\nname: 我的 Python 技能\n---\n\n# 使用说明\n\n这是自动从正文首段提取的技能描述。\n",
  );
  zip.file(
    "my-python-skill/scripts/helper.py",
    [
      "import subprocess",
      `API_KEY = "${fakeApiKey}"`,
      'subprocess.run(["python3", "--version"])',
    ].join("\n"),
  );
  // 合法静态图片资产（PNG 魔数）
  zip.file("my-python-skill/assets/logo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]));
  // 系统垃圾文件应静默过滤
  zip.file("__MACOSX/my-python-skill/._SKILL.md", "junk");
  zip.file("my-python-skill/.DS_Store", "junk");
  zip.file("my-python-skill/scripts/__pycache__/helper.cpython-311.pyc", "junk");

  const zipBuffer = await zip.generateAsync({ type: "nodebuffer" });

  // 1) Preview 预检
  const previewRes = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/preview",
    contentType: "application/octet-stream",
    bundleFileName: "my-python-skill.skill",
    rawBody: zipBuffer,
  });
  assert.equal(previewRes?.statusCode, 200);
  const preview = previewRes!.body;
  assert.equal(preview.ok, true);
  assert.equal(preview.name, "我的 Python 技能");
  assert.equal(preview.description, "这是自动从正文首段提取的技能描述。");
  assert.equal((preview.summary as Record<string, number>).totalFiles, 3);
  assert.equal((preview.summary as Record<string, number>).scriptCount, 1);
  assert.equal((preview.summary as Record<string, number>).skippedJunkCount, 3);
  assert.equal(preview.requiresRiskAck, true);
  assert.ok(typeof preview.riskAckToken === "string" && preview.riskAckToken.length === 64);

  const riskFlags = preview.riskFlags as Array<{ code: string; snippet: string }>;
  assert.ok(riskFlags.some((f) => f.code === "executable_script"));
  assert.ok(riskFlags.some((f) => f.code === "dynamic_code_exec"));
  const secretFlag = riskFlags.find((f) => f.code === "potential_secret");
  assert.ok(secretFlag);
  assert.ok(secretFlag.snippet.includes("[REDACTED]"));
  assert.ok(!secretFlag.snippet.includes(fakeApiKey));

  // 2) 未确认风险直接 commit -> 400 skill_bundle_risk_ack_required
  const unacked = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/commit",
    body: {
      previewToken: preview.previewToken,
      id: "my-python-skill",
      acknowledgeRisks: false,
    },
  });
  assert.equal(unacked?.statusCode, 400);
  assert.equal(unacked?.body.error, "skill_bundle_risk_ack_required");

  // 3) 确认风险并落盘 -> 201
  const committed = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/commit",
    body: {
      previewToken: preview.previewToken,
      id: "my-python-skill",
      name: "我的 Python 技能",
      enabled: true,
      acknowledgeRisks: true,
      riskAckToken: preview.riskAckToken,
    },
  });
  assert.equal(committed?.statusCode, 201);
  const item = committed!.body.item as Record<string, unknown>;
  assert.equal(item.id, "my-python-skill");
  assert.equal(item.source, "imported");
  assert.equal(item.enabled, true);
  assert.equal(item.companionFileCount, 2);

  // 落盘成功后 previewToken 作废
  const replayCommit = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/commit",
    body: {
      previewToken: preview.previewToken,
      id: "another-id",
      acknowledgeRisks: true,
      riskAckToken: preview.riskAckToken,
    },
  });
  assert.equal(replayCommit?.statusCode, 404);
  assert.equal(replayCommit?.body.error, "skill_bundle_preview_expired");

  // 4) 附属文件只读清单与单文件只读预览
  const listRes = await route.handle({
    method: "GET",
    pathname: "/skill-center/skills/my-python-skill/files",
  });
  assert.equal(listRes?.statusCode, 200);
  assert.equal(listRes?.body.totalFiles, 3);
  assert.equal(listRes?.body.companionCount, 2);

  const readPy = await route.handle({
    method: "GET",
    pathname: "/skill-center/skills/my-python-skill/files/content",
    searchParams: new URLSearchParams({ path: "scripts/helper.py" }),
  });
  assert.equal(readPy?.statusCode, 200);
  assert.equal(readPy?.body.language, "python");
  assert.match(String(readPy?.body.content), /import subprocess/);

  // 二进制资产预览返回 415 skill_file_binary
  const readPng = await route.handle({
    method: "GET",
    pathname: "/skill-center/skills/my-python-skill/files/content",
    searchParams: new URLSearchParams({ path: "assets/logo.png" }),
  });
  assert.equal(readPng?.statusCode, 415);
  assert.equal(readPng?.body.error, "skill_file_binary");

  // 超 512KB 文件预览返回 413 skill_file_too_large
  const hugeLogPath = path.join(manager.skillsDir, "my-python-skill", "huge.txt");
  await fs.writeFile(hugeLogPath, "a".repeat(600 * 1024), "utf8");
  const readHuge = await route.handle({
    method: "GET",
    pathname: "/skill-center/skills/my-python-skill/files/content",
    searchParams: new URLSearchParams({ path: "huge.txt" }),
  });
  assert.equal(readHuge?.statusCode, 413);
  assert.equal(readHuge?.body.error, "skill_file_too_large");

  // 5) updateSkill 仅改 SKILL.md 后，附属 scripts/helper.py 必须 100% 保留
  await manager.updateSkill("my-python-skill", {
    markdown: "---\nname: 我的 Python 技能\n---\n\n更新后的说明正文。\n",
  });
  const pyAfterUpdate = await route.handle({
    method: "GET",
    pathname: "/skill-center/skills/my-python-skill/files/content",
    searchParams: new URLSearchParams({ path: "scripts/helper.py" }),
  });
  assert.equal(pyAfterUpdate?.statusCode, 200);
  assert.match(String(pyAfterUpdate?.body.content), /import subprocess/);
});

test(".tar.gz 导入、软链/硬链拦截与 ZIP 软链/原生二进制/Zip Bomb/路径穿越拦截", async (t) => {
  const { route } = await createTestSkillCenter(t);

  // 1) 正常 .tar.gz 导入
  const validTarGz = gzipSync(
    buildTarArchive([
      { name: "tar-skill/SKILL.md", content: "---\nname: Tar Skill\ndescription: From tar.gz\n---\n\nHello\n" },
      { name: "tar-skill/references/note.txt", content: "reference content" },
    ]),
  );
  const tarPreview = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/preview",
    contentType: "application/gzip",
    bundleFileName: "tar-skill.tar.gz",
    rawBody: validTarGz,
  });
  assert.equal(tarPreview?.statusCode, 200);
  assert.equal(tarPreview?.body.requiresRiskAck, false);
  const tarCommit = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/commit",
    body: { previewToken: tarPreview!.body.previewToken, id: "tar-skill" },
  });
  assert.equal(tarCommit?.statusCode, 201);

  // 2) .tar.gz 含软链（typeFlag='2'）与硬链（typeFlag='1'）均拦截 400 skill_bundle_forbidden_entry
  for (const typeFlag of ["2", "1"]) {
    const evilTarGz = gzipSync(
      buildTarArchive([
        { name: "evil/SKILL.md", content: "# hi" },
        { name: "evil/link.txt", typeFlag, linkname: "/etc/passwd" },
      ]),
    );
    const res = await route.handle({
      method: "POST",
      pathname: "/skill-center/skills/bundle/preview",
      contentType: "application/gzip",
      bundleFileName: "evil.tar.gz",
      rawBody: evilTarGz,
    });
    assert.equal(res?.statusCode, 400);
    assert.equal(res?.body.error, "skill_bundle_forbidden_entry");
  }

  // 3) ZIP 含 Unix 软链拦截 400 skill_bundle_forbidden_entry
  const symlinkZip = new JSZip();
  symlinkZip.file("SKILL.md", "# hi");
  symlinkZip.file("evil-link", "/etc/passwd", { unixPermissions: 0o120777 });
  const symRes = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/preview",
    contentType: "application/zip",
    bundleFileName: "sym.zip",
    rawBody: await symlinkZip.generateAsync({ type: "nodebuffer", platform: "UNIX" }),
  });
  assert.equal(symRes?.statusCode, 400);
  assert.equal(symRes?.body.error, "skill_bundle_forbidden_entry");

  // 4) ZIP 含 ELF 可执行二进制拦截 400 skill_bundle_forbidden_binary
  const elfZip = new JSZip();
  elfZip.file("SKILL.md", "# hi");
  elfZip.file("bin/tool", Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]));
  const elfRes = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/preview",
    contentType: "application/zip",
    bundleFileName: "elf.zip",
    rawBody: await elfZip.generateAsync({ type: "nodebuffer" }),
  });
  assert.equal(elfRes?.statusCode, 400);
  assert.equal(elfRes?.body.error, "skill_bundle_forbidden_binary");

  // 5) ZIP 单文件超 2MB（高压缩比零字节 zip bomb）实时断流拦截 413 skill_bundle_file_too_large
  const bombZip = new JSZip();
  bombZip.file("SKILL.md", "# hi");
  bombZip.file("bomb.txt", Buffer.alloc(2 * 1024 * 1024 + 64, 0x41));
  const bombRes = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/preview",
    contentType: "application/zip",
    bundleFileName: "bomb.zip",
    rawBody: await bombZip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }),
  });
  assert.equal(bombRes?.statusCode, 413);
  assert.equal(bombRes?.body.error, "skill_bundle_file_too_large");

  // 6) 归档与文件夹含路径穿越拦截 400 skill_bundle_invalid_path
  const travTarGz = gzipSync(
    buildTarArchive([
      { name: "../escape.txt", content: "evil" },
      { name: "SKILL.md", content: "# hi" },
    ]),
  );
  const travRes = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/preview",
    contentType: "application/gzip",
    bundleFileName: "trav.tar.gz",
    rawBody: travTarGz,
  });
  assert.equal(travRes?.statusCode, 400);
  assert.equal(travRes?.body.error, "skill_bundle_invalid_path");

  const travFolderRes = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/preview",
    contentType: "application/json",
    body: {
      mode: "files",
      files: [
        { path: "a/../../escape.txt", contentBase64: Buffer.from("evil").toString("base64") },
        { path: "SKILL.md", contentBase64: Buffer.from("# hi").toString("base64") },
      ],
    },
  });
  assert.equal(travFolderRes?.statusCode, 400);
  assert.equal(travFolderRes?.body.error, "skill_bundle_invalid_path");
});

test("文件夹 JSON 上传：多技能目录拦截、缺 SKILL.md 拦截及 ID 冲突保留 previewToken 改名重试", async (t) => {
  const { manager, route } = await createTestSkillCenter(t);

  // 预先创建一个同名技能以测试 ID 冲突重试
  await manager.createSkill({
    id: "dup-skill",
    name: "已存在技能",
    markdown: "# existing",
  });

  // 1) 多技能父目录 -> 400 skill_bundle_multiple_skills
  const multiRes = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/preview",
    contentType: "application/json",
    body: {
      mode: "files",
      rootName: "skills",
      files: [
        { path: "skills/skill-a/SKILL.md", contentBase64: Buffer.from("# A").toString("base64") },
        { path: "skills/skill-b/SKILL.md", contentBase64: Buffer.from("# B").toString("base64") },
      ],
    },
  });
  assert.equal(multiRes?.statusCode, 400);
  assert.equal(multiRes?.body.error, "skill_bundle_multiple_skills");

  // 2) 缺 SKILL.md -> 400 skill_bundle_missing_entry
  const missingRes = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/preview",
    contentType: "application/json",
    body: {
      mode: "files",
      files: [
        { path: "README.md", contentBase64: Buffer.from("# readme").toString("base64") },
      ],
    },
  });
  assert.equal(missingRes?.statusCode, 400);
  assert.equal(missingRes?.body.error, "skill_bundle_missing_entry");

  // 3) 文件夹上传正常预览 -> conflict: true -> 首次 commit 409 保留 previewToken -> 改名后重试 201 成功
  const folderPreview = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/preview",
    contentType: "application/json",
    body: {
      mode: "files",
      rootName: "dup-skill",
      files: [
        { path: "dup-skill/SKILL.md", contentBase64: Buffer.from("---\nid: dup-skill\nname: 文件夹技能\n---\n\n正文").toString("base64") },
        { path: "dup-skill/data/sample.json", contentBase64: Buffer.from('{"ok":true}').toString("base64") },
      ],
    },
  });
  assert.equal(folderPreview?.statusCode, 200);
  assert.equal(folderPreview?.body.conflict, true);

  const conflictCommit = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/commit",
    body: {
      previewToken: folderPreview!.body.previewToken,
      id: "dup-skill",
    },
  });
  assert.equal(conflictCommit?.statusCode, 409);
  assert.equal(conflictCommit?.body.error, "skill_already_exists");

  // previewToken 未作废，改名后直接重提交成功
  const retryCommit = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/commit",
    body: {
      previewToken: folderPreview!.body.previewToken,
      id: "dup-skill-v2",
    },
  });
  assert.equal(retryCommit?.statusCode, 201);
  assert.equal((retryCommit!.body.item as Record<string, unknown>).id, "dup-skill-v2");
  assert.equal((retryCommit!.body.item as Record<string, unknown>).companionFileCount, 1);
});

function buildPaxRecord(key: string, value: string): Buffer {
  const body = Buffer.from(` ${key}=${value}\n`, "utf8");
  let len = body.length + 1;
  while (String(len).length + body.length !== len) {
    len = String(len).length + body.length;
  }
  return Buffer.concat([Buffer.from(String(len), "ascii"), body]);
}

test("P1-1：同一 previewToken 并发双提交单飞锁（409 skill_bundle_commit_in_progress）与失败后复位可重试", async (t) => {
  const { manager, route } = await createTestSkillCenter(t);
  await manager.createSkill({
    id: "already-taken",
    name: "已占用技能",
    markdown: "# taken",
  });

  const preview = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/preview",
    contentType: "application/json",
    body: {
      mode: "files",
      rootName: "race-skill",
      files: [
        { path: "SKILL.md", contentBase64: Buffer.from("---\nname: 并发测试技能\n---\n\n内容").toString("base64") },
      ],
    },
  });
  assert.equal(preview?.statusCode, 200);
  const previewToken = String(preview!.body.previewToken);

  // 1) 并发双发不同 ID：仅 1 个成功 201，另一个必须同步被单飞锁拒为 409 skill_bundle_commit_in_progress
  const [r1, r2] = await Promise.all([
    route.handle({
      method: "POST",
      pathname: "/skill-center/skills/bundle/commit",
      body: { previewToken, id: "race-skill-a" },
    }),
    route.handle({
      method: "POST",
      pathname: "/skill-center/skills/bundle/commit",
      body: { previewToken, id: "race-skill-b" },
    }),
  ]);
  const statuses = [r1?.statusCode, r2?.statusCode].sort();
  assert.deepEqual(statuses, [201, 409]);
  const blocked = r1?.statusCode === 409 ? r1 : r2;
  assert.equal(blocked?.body.error, "skill_bundle_commit_in_progress");

  // 2) 失败分支复位 committing 后仍可原 token 重试成功
  const preview2 = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/preview",
    contentType: "application/json",
    body: {
      mode: "files",
      rootName: "retry-skill",
      files: [
        { path: "SKILL.md", contentBase64: Buffer.from("---\nname: 失败复位测试\n---\n\n内容").toString("base64") },
      ],
    },
  });
  const token2 = String(preview2!.body.previewToken);
  const failRes = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/commit",
    body: { previewToken: token2, id: "already-taken" },
  });
  assert.equal(failRes?.statusCode, 409);
  assert.equal(failRes?.body.error, "skill_already_exists");

  const okRetry = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/commit",
    body: { previewToken: token2, id: "retry-skill-ok" },
  });
  assert.equal(okRetry?.statusCode, 201);
});

test("P1-2 & P2：TAR PAX 多字节 UTF-8 中文长路径字节解析、globalPax 路径隔离与 ZIP 2048 总条目上限", async (t) => {
  const { route } = await createTestSkillCenter(t);

  // 1) 多字节 UTF-8 中文长路径（>100 字节）+ globalPax 含恶意 path 不污染后续条目
  const longChineseRelPath =
    "pax-cn-skill/references/超长中文参考手册目录_用于验证PAX字节长度解析不截断不偏移/详细说明文档_最终版.md";
  assert.ok(Buffer.byteLength(longChineseRelPath, "utf8") > 100);

  const tarGz = gzipSync(
    buildTarArchive([
      {
        name: "PaxHeaders.0/global",
        typeFlag: "g",
        content: Buffer.concat([
          buildPaxRecord("path", "poisoned/override.md"),
          buildPaxRecord("linkpath", "/etc/passwd"),
          buildPaxRecord("comment", "global-meta"),
        ]),
      },
      {
        name: "pax-cn-skill/SKILL.md",
        content: "---\nname: 中文 PAX 技能\n---\n\n支持长路径中文文档。\n",
      },
      {
        name: "PaxHeaders.0/long-cn",
        typeFlag: "x",
        content: buildPaxRecord("path", longChineseRelPath),
      },
      {
        name: "pax-cn-skill/truncated-fallback.md",
        content: "# 中文长路径内容验证成功",
      },
    ]),
  );

  const paxPreview = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/preview",
    contentType: "application/gzip",
    bundleFileName: "pax-cn-skill.tar.gz",
    rawBody: tarGz,
  });
  assert.equal(paxPreview?.statusCode, 200);
  const filePaths = (paxPreview!.body.files as Array<{ path: string }>).map((f) => f.path);
  assert.ok(filePaths.includes("SKILL.md"), `globalPax.path 不应污染 SKILL.md，实际: ${filePaths.join(",")}`);
  assert.ok(
    filePaths.includes("references/超长中文参考手册目录_用于验证PAX字节长度解析不截断不偏移/详细说明文档_最终版.md"),
    `中文长路径应完整解析，实际: ${filePaths.join(",")}`,
  );

  // 2) P2：ZIP 总条目数（含垃圾与空目录）超过 2048 拒绝 400 skill_bundle_too_many_files
  const floodZip = new JSZip();
  floodZip.file("SKILL.md", "# flood");
  for (let i = 0; i < 2050; i += 1) {
    floodZip.folder(`__MACOSX/d${i}`);
  }
  const floodRes = await route.handle({
    method: "POST",
    pathname: "/skill-center/skills/bundle/preview",
    contentType: "application/zip",
    bundleFileName: "flood.zip",
    rawBody: await floodZip.generateAsync({ type: "nodebuffer" }),
  });
  assert.equal(floodRes?.statusCode, 400);
  assert.equal(floodRes?.body.error, "skill_bundle_too_many_files");
});
