import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { GatewayApiError } from "../src/lib/gateway-api.ts"
import { translateConsoleText } from "../src/lib/i18n-en.ts"
import {
  SKILL_BUNDLE_MAX_FILES,
  SKILL_BUNDLE_SINGLE_FILE_MAX_BYTES,
  canCommitBundlePreview,
  encodeBytesToBase64,
  formatBundleBytes,
  formatSkillBundleErrorMessage,
  hasHighRiskFlags,
  isJunkBundlePath,
  isSkillIdConflictErrorCode,
  isSupportedSkillArchiveName,
  prepareFolderFilesForBundle,
  type SkillBundlePreviewResponse,
} from "../src/lib/skill-bundle-import.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_ROOT = path.resolve(__dirname, "../src")

test("isJunkBundlePath 与 isSupportedSkillArchiveName 准确识别系统垃圾与支持格式", () => {
  assert.equal(isJunkBundlePath(".git/HEAD"), true)
  assert.equal(isJunkBundlePath("node_modules/pkg/index.js"), true)
  assert.equal(isJunkBundlePath("scripts/__pycache__/a.pyc"), true)
  assert.equal(isJunkBundlePath(".DS_Store"), true)
  assert.equal(isJunkBundlePath(".venv/bin/python"), true)
  assert.equal(isJunkBundlePath("venv/lib/site.py"), true)
  assert.equal(isJunkBundlePath("SKILL.md"), false)
  assert.equal(isJunkBundlePath("scripts/analyze.py"), false)

  assert.equal(isSupportedSkillArchiveName("demo.zip"), true)
  assert.equal(isSupportedSkillArchiveName("demo.skill"), true)
  assert.equal(isSupportedSkillArchiveName("demo.tar.gz"), true)
  assert.equal(isSupportedSkillArchiveName("demo.tgz"), true)
  assert.equal(isSupportedSkillArchiveName("demo.rar"), false)
  assert.equal(isSupportedSkillArchiveName("SKILL.md"), false)
})

test("prepareFolderFilesForBundle 过滤垃圾目录、剥离共享根、分块 Base64 编码并校验限额", async () => {
  const sampleBytes = new TextEncoder().encode("print('hello')\n")
  const prepared = await prepareFolderFilesForBundle([
    { path: "my-skill/SKILL.md", size: 12, readBytes: async () => new TextEncoder().encode("# My Skill\n") },
    { path: "my-skill/scripts/run.py", size: sampleBytes.length, readBytes: async () => sampleBytes },
    { path: "my-skill/.git/config", size: 100, readBytes: async () => new Uint8Array(100) },
    { path: "my-skill/.DS_Store", size: 10, readBytes: async () => new Uint8Array(10) },
    { path: "my-skill/scripts/__pycache__/run.pyc", size: 10, readBytes: async () => new Uint8Array(10) },
  ])

  assert.equal(prepared.mode, "files")
  assert.equal(prepared.rootName, "my-skill")
  assert.equal(prepared.skippedJunkCount, 3)
  assert.deepEqual(
    prepared.files.map((f) => f.path),
    ["SKILL.md", "scripts/run.py"]
  )
  assert.equal(prepared.files[1]?.contentBase64, encodeBytesToBase64(sampleBytes))

  // 大数组分块编码无栈溢出
  const big = new Uint8Array(128 * 1024).fill(65)
  const b64 = encodeBytesToBase64(big)
  assert.ok(b64.length > 100_000)

  // 单文件超 2MB 拦截
  await assert.rejects(
    () =>
      prepareFolderFilesForBundle([
        {
          path: "s/huge.bin",
          size: SKILL_BUNDLE_SINGLE_FILE_MAX_BYTES + 1,
          readBytes: async () => new Uint8Array(0),
        },
      ]),
    /2 MB/
  )

  // 超 100 文件拦截
  await assert.rejects(
    () =>
      prepareFolderFilesForBundle(
        Array.from({ length: SKILL_BUNDLE_MAX_FILES + 1 }, (_, i) => ({
          path: `s/f-${i}.txt`,
          size: 4,
          readBytes: async () => new Uint8Array(4),
        }))
      ),
    /100/
  )
})

test("canCommitBundlePreview 与 hasHighRiskFlags 严格执行安全风险必勾选门禁", () => {
  const basePreview: SkillBundlePreviewResponse = {
    ok: true,
    previewToken: "skp_test",
    expiresAt: "2026-12-25T13:00:00Z",
    suggestedId: "py-tool",
    name: "Python 工具",
    description: "desc",
    conflict: false,
    summary: { totalFiles: 2, totalBytes: 1024, scriptCount: 1, skippedJunkCount: 0 },
    files: [
      { path: "SKILL.md", bytes: 200, isEntry: true, isScript: false, isText: true },
      { path: "scripts/run.py", bytes: 824, isEntry: false, isScript: true, isText: true },
    ],
    requiresRiskAck: true,
    riskAckToken: "ack_hash",
    riskFlags: [
      { code: "dynamic_code_exec", level: "high", file: "scripts/run.py", line: 10, reason: "动态执行" },
    ],
  }

  assert.equal(hasHighRiskFlags(basePreview.riskFlags), true)
  assert.equal(
    canCommitBundlePreview({
      preview: basePreview,
      id: "py-tool",
      name: "Python 工具",
      riskAcknowledged: false,
      committing: false,
    }),
    false
  )
  assert.equal(
    canCommitBundlePreview({
      preview: basePreview,
      id: "py-tool",
      name: "Python 工具",
      riskAcknowledged: true,
      committing: false,
    }),
    true
  )
  assert.equal(
    canCommitBundlePreview({
      preview: basePreview,
      id: "py-tool",
      name: "Python 工具",
      riskAcknowledged: true,
      committing: false,
      expired: true,
    }),
    false
  )
})

test("formatSkillBundleErrorMessage 映射全部错误码为人话且不泄漏下划线错误码", () => {
  const codes = [
    "skill_bundle_too_large",
    "skill_bundle_file_too_large",
    "skill_bundle_too_many_files",
    "skill_bundle_invalid_path",
    "skill_bundle_forbidden_entry",
    "skill_bundle_forbidden_binary",
    "skill_bundle_missing_entry",
    "skill_bundle_multiple_skills",
    "skill_bundle_preview_expired",
    "skill_already_exists",
    "skill_id_conflict",
    "skill_bundle_commit_in_progress",
    "skill_bundle_risk_ack_required",
    "skill_file_too_large",
    "skill_file_binary",
  ]

  for (const code of codes) {
    const msg = formatSkillBundleErrorMessage(new GatewayApiError(code, 400, code))
    assert.ok(msg.length > 0)
    assert.ok(!msg.includes(code), `不应暴露内部错误码: ${code} -> ${msg}`)
  }

  assert.equal(isSkillIdConflictErrorCode("skill_already_exists"), true)
  assert.equal(isSkillIdConflictErrorCode("skill_id_conflict"), true)
  assert.equal(isSkillIdConflictErrorCode("skill_bundle_preview_expired"), false)
  assert.equal(formatBundleBytes(512), "512 B")
  assert.equal(formatBundleBytes(2048), "2.0 KB")
})

test("中英文双语翻译覆盖技能包导入与附属文件新增文案", () => {
  assert.equal(translateConsoleText("技能包", "en"), "Skill Bundle")
  assert.equal(translateConsoleText("单文件 Markdown", "en"), "Single Markdown")
  assert.equal(translateConsoleText("3 个附属文件", "en"), "3 files")
  assert.equal(translateConsoleText("附属文件（2）", "en"), "Files (2)")
  assert.equal(translateConsoleText("展开其余 4 个文件", "en"), "Show 4 more files")
  assert.equal(translateConsoleText("检测到安全风险提醒（2 项）", "en"), "Security warnings detected (2)")
  assert.equal(translateConsoleText("包含可执行脚本（1 个）", "en"), "Contains executable script (1)")
})

test("源码契约：540px 抽屉、默认技能包 Tab、409 冲突保留 previewToken、抽屉内只读下钻无套娃", () => {
  const drawerSrc = fs.readFileSync(path.join(SRC_ROOT, "components/skills/skill-editor-drawer.tsx"), "utf8")
  const bundleSrc = fs.readFileSync(path.join(SRC_ROOT, "components/skills/skill-bundle-import-tab.tsx"), "utf8")
  const companionSrc = fs.readFileSync(path.join(SRC_ROOT, "components/skills/skill-companion-files-tab.tsx"), "utf8")
  const skillsViewSrc = fs.readFileSync(path.join(SRC_ROOT, "views/skills-view.tsx"), "utf8")

  assert.match(drawerSrc, /sm:max-w-\[540px\]/)
  assert.match(drawerSrc, /useState<"bundle" \| "markdown" \| "git">\("bundle"\)/)
  assert.match(bundleSrc, /isSkillIdConflictErrorCode\(code\)/)
  assert.match(bundleSrc, /skill_bundle_preview_expired/)
  assert.match(bundleSrc, /riskAckToken/)
  assert.match(companionSrc, /返回列表/)
  assert.ok(!companionSrc.includes("<Dialog"))
  assert.match(skillsViewSrc, /companionFileCount/)
})
