import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { RemoteSession } from "./session.js";
import {
  listSessionWorkspaceDirectory,
  MAX_SESSION_DIRECTORY_ENTRIES,
  MAX_SESSION_FILE_PREVIEW_BYTES,
  parseSessionFileLinkHref,
  readSessionTextFile,
  resolveSessionDownloadFile,
  resolveSessionFileLink,
} from "./session-file-access.js";
import { parseAbsoluteFileReference } from "./botgroup/botgroup-referenced-file-path.js";

async function withWorkspace(callback: (workspacePath: string) => Promise<void>): Promise<void> {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-session-files-"));
  try {
    await callback(workspacePath);
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
}

function session(workspacePath: string): RemoteSession {
  return {
    id: "session-1",
    provider: "codex",
    title: "测试会话",
    workspacePath,
    status: "completed",
    command: "codex app-server",
    args: [],
    prompt: "查看代码",
    createdAt: "2026-07-20T00:00:00.000Z",
    lastUpdatedAt: "2026-07-20T00:00:00.000Z",
  };
}

test("会话目录单层最多返回 500 项并报告截断", async () => {
  await withWorkspace(async (workspacePath) => {
    await Promise.all(Array.from({ length: MAX_SESSION_DIRECTORY_ENTRIES + 3 }, (_, index) => (
      fs.writeFile(path.join(workspacePath, `file-${String(index).padStart(3, "0")}.txt`), "x")
    )));
    const listing = await listSessionWorkspaceDirectory({
      session: session(workspacePath),
      relativePath: "",
      allowedFilesystemRoots: [workspacePath],
    });
    assert.equal(listing.entries.length, MAX_SESSION_DIRECTORY_ENTRIES);
    assert.equal(listing.totalCount, MAX_SESSION_DIRECTORY_ENTRIES + 3);
    assert.equal(listing.truncated, true);
  });
});

test("文本预览允许 10 MiB 边界并拒绝超限", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.writeFile(path.join(workspacePath, "boundary.txt"), Buffer.alloc(MAX_SESSION_FILE_PREVIEW_BYTES, 97));
    const file = await readSessionTextFile({
      session: session(workspacePath),
      relativePath: "boundary.txt",
      allowedFilesystemRoots: [workspacePath],
    });
    assert.equal(file.size, MAX_SESSION_FILE_PREVIEW_BYTES);
    await fs.writeFile(path.join(workspacePath, "large.txt"), Buffer.alloc(MAX_SESSION_FILE_PREVIEW_BYTES + 1, 97));
    await assert.rejects(() => readSessionTextFile({
      session: session(workspacePath),
      relativePath: "large.txt",
      allowedFilesystemRoots: [workspacePath],
    }), /session_file_preview_too_large/);
  });
});

test("文本预览拒绝非 UTF-8 文件", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.writeFile(path.join(workspacePath, "binary.txt"), Buffer.from([0xff, 0xfe, 0xfd]));
    await assert.rejects(() => readSessionTextFile({
      session: session(workspacePath),
      relativePath: "binary.txt",
      allowedFilesystemRoots: [workspacePath],
    }), /session_file_invalid_utf8/);
  });
});

test("下载和文件链接允许超过 20 MiB，不读取整个文件", async () => {
  await withWorkspace(async (workspacePath) => {
    const filePath = path.join(workspacePath, "download.bin");
    await fs.writeFile(filePath, "");
    await fs.truncate(filePath, 64 * 1_048_576);
    const file = await resolveSessionDownloadFile({
      session: session(workspacePath),
      relativePath: "download.bin",
      allowedFilesystemRoots: [workspacePath],
    });
    assert.equal(file.size, 64 * 1_048_576);
    const link = await resolveSessionFileLink({
      session: session(workspacePath),
      href: "download.bin",
      allowedFilesystemRoots: [workspacePath],
    });
    assert.equal(link.size, file.size);
  });
});

test("文件访问拒绝绝对路径、路径上探和符号链接", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.writeFile(path.join(workspacePath, "target.txt"), "secret");
    await fs.symlink(path.join(workspacePath, "target.txt"), path.join(workspacePath, "link.txt"));
    for (const relativePath of [path.join(workspacePath, "target.txt"), "../target.txt", "link.txt"]) {
      await assert.rejects(() => readSessionTextFile({
        session: session(workspacePath),
        relativePath,
        allowedFilesystemRoots: [workspacePath],
      }), /invalid_document_path|session_file_path_escape|session_file_symlink_not_allowed/);
    }
  });
});

test("文件访问拒绝白名单外会话工作区", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.writeFile(path.join(workspacePath, "notes.txt"), "hello");
    await assert.rejects(() => readSessionTextFile({
      session: session(workspacePath),
      relativePath: "notes.txt",
      allowedFilesystemRoots: [path.join(workspacePath, "other")],
    }), /workspace_not_allowed/);
  });
});

test("本地文件链接解析工作区内 POSIX 绝对路径和相对路径", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.mkdir(path.join(workspacePath, "src"));
    await fs.writeFile(path.join(workspacePath, "src", "app.ts"), "export const app = true;\n");

    const absolute = await resolveSessionFileLink({
      session: session(workspacePath),
      href: `${path.join(workspacePath, "src", "app.ts")}:12:3`,
      allowedFilesystemRoots: [workspacePath],
    });
    assert.equal(absolute.relativePath, "src/app.ts");
    assert.equal(absolute.line, 12);
    assert.equal(absolute.column, 3);

    const relative = await resolveSessionFileLink({
      session: session(workspacePath),
      href: "src/app.ts#L7C2",
      allowedFilesystemRoots: [workspacePath],
    });
    assert.equal(relative.relativePath, "src/app.ts");
    assert.equal(relative.line, 7);
    assert.equal(relative.column, 2);
  });
});

test("本地文件链接解析 file URL 中的空格和中文", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.mkdir(path.join(workspacePath, "文档"));
    const absolutePath = path.join(workspacePath, "文档", "hello world.md");
    await fs.writeFile(absolutePath, "# hello\n");

    const resolved = await resolveSessionFileLink({
      session: session(workspacePath),
      href: `${new URL(`file://${absolutePath}`).href}#L2`,
      allowedFilesystemRoots: [workspacePath],
    });
    assert.equal(resolved.relativePath, "文档/hello world.md");
    assert.equal(resolved.line, 2);
  });
});

test("本地文件链接优先保留真实包含数字后缀的文件名", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.writeFile(path.join(workspacePath, "report:12"), "content\n");
    const resolved = await resolveSessionFileLink({
      session: session(workspacePath),
      href: "report:12",
      allowedFilesystemRoots: [workspacePath],
    });
    assert.equal(resolved.relativePath, "report:12");
    assert.equal(resolved.line, undefined);
  });
});

test("本地文件链接拒绝外部协议、未授权外部路径、路径上探和不存在文件，并支持目录安全解析", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.mkdir(path.join(workspacePath, "folder"));
    const outsidePath = path.join(path.dirname(workspacePath), "outside.txt");
    await fs.writeFile(outsidePath, "outside\n");
    try {
      const cases = [
        ["https://example.com/file.ts", /session_file_link_external/],
        ["../outside.txt", /invalid_document_path/],
        ["missing.ts", /session_file_not_found/],
      ] as const;
      for (const [href, error] of cases) {
        await assert.rejects(() => resolveSessionFileLink({
          session: session(workspacePath),
          href,
          allowedFilesystemRoots: [workspacePath],
        }), error);
      }

      // 工作区外未授权普通路径返回精确错误码 session_external_root_not_allowed + suggestedRoot
      await assert.rejects(
        () => resolveSessionFileLink({
          session: session(workspacePath),
          href: outsidePath,
          allowedFilesystemRoots: [workspacePath],
        }),
        (err: unknown) =>
          err instanceof Error
          && (err as { code?: string }).code === "session_external_root_not_allowed"
          && Boolean((err as { details?: { suggestedRoot?: string } }).details?.suggestedRoot),
      );

      // 工作区内真实目录解析返回 entryType: "directory"，而 readSessionTextFile 对目录返回 session_file_is_directory
      const dirResolved = await resolveSessionFileLink({
        session: session(workspacePath),
        href: "folder",
        allowedFilesystemRoots: [workspacePath],
      });
      assert.equal(dirResolved.entryType, "directory");
      assert.equal(dirResolved.relativePath, "folder");
      await assert.rejects(
        () => readSessionTextFile({
          session: session(workspacePath),
          relativePath: "folder",
          allowedFilesystemRoots: [workspacePath],
        }),
        (err: unknown) => (err as { code?: string }).code === "session_file_is_directory",
      );
    } finally {
      await fs.rm(outsidePath, { force: true });
    }
  });
});

test("本地文件链接拒绝符号链接", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.writeFile(path.join(workspacePath, "target.txt"), "secret");
    await fs.symlink(path.join(workspacePath, "target.txt"), path.join(workspacePath, "link.txt"));
    await assert.rejects(() => resolveSessionFileLink({
      session: session(workspacePath),
      href: "link.txt",
      allowedFilesystemRoots: [workspacePath],
    }), /session_file_symlink_not_allowed/);
  });
});

test("纯路径解析在 Windows 工作区下处理盘符、反斜杠和行号", () => {
  const parsed = parseSessionFileLinkHref({
    workspacePath: "C:\\Users\\demo\\project",
    href: "C:\\Users\\demo\\project\\src\\app.ts:18:4",
    pathStyle: "win32",
  });
  assert.deepEqual(parsed, [
    { relativePath: "src/app.ts:18:4" },
    { relativePath: "src/app.ts", line: 18, column: 4 },
  ]);
});

test("sandbox:/ 协议归一化：仅放行合法绝对路径并严拒恶意主机/穿越/相对/脚本链接", async () => {
  for (const href of [
    "sandbox:/workspace/a.md#L10",
    "sandbox:///workspace/a.md#L10",
    "sandbox://localhost/workspace/a.md#L10",
  ]) {
    assert.deepEqual(
      parseSessionFileLinkHref({ workspacePath: "/workspace", href, pathStyle: "posix" }),
      [{ relativePath: "a.md", line: 10, column: undefined }],
      href,
    );
  }
  for (const bad of [
    "sandbox://evil.com/workspace/a.md",
    "sandbox:../secret.md",
    "sandbox:/workspace/../secret.md",
    "sandbox:relative/a.md",
    "sandbox:javascript:alert(1)",
    "sandbox:////double/slash.md",
  ]) {
    assert.throws(
      () => parseSessionFileLinkHref({ workspacePath: "/workspace", href: bad, pathStyle: "posix" }),
      /session_file_link_invalid|session_file_path_escape/,
      bad,
    );
    assert.deepEqual(parseAbsoluteFileReference(bad), [], bad);
  }
  assert.deepEqual(parseAbsoluteFileReference("sandbox:/data/group/roles.png"), [
    { absolutePath: "/data/group/roles.png" },
  ]);
  assert.deepEqual(parseAbsoluteFileReference("sandbox:///data/group/roles.png"), [
    { absolutePath: "/data/group/roles.png" },
  ]);
  assert.deepEqual(parseAbsoluteFileReference("sandbox://localhost/data/group/roles.png"), [
    { absolutePath: "/data/group/roles.png" },
  ]);

  const refFilesSrc = await fs.readFile(new URL("./botgroup/botgroup-referenced-files.ts", import.meta.url), "utf8");
  assert.match(refFilesSrc, /该文件位于群交付目录与授权访问范围之外（如模型沙箱私有路径），当前未开放访问；请让成员保存到群「交付物」目录后再预览/);
  assert.match(refFilesSrc, /botgroup_external_forbidden/);

  const msgRefsSrc = await fs.readFile(new URL("./botgroup/botgroup-message-file-references.ts", import.meta.url), "utf8");
  assert.match(msgRefsSrc, /\(\?:file\|sandbox\):\[\^<>\\s\]\+/);
});

test("Windows 文件链接和普通路径可解析行列范围起点", () => {
  for (const href of ["file:///d:/WORK/src/CraftFormModel.kt#L10C2-L20C8", "D:/work/src/CraftFormModel.kt#L10-L20",
    "d:\\work\\src\\CraftFormModel.kt:10-20", "file:///D:/work/src/CraftFormModel.kt:10-20"]) {
    const parsed = parseSessionFileLinkHref({ workspacePath: "D:\\Work", href, pathStyle: "win32" }).at(-1)!;
    assert.equal(parsed.relativePath, "src/CraftFormModel.kt", href);
    assert.equal(parsed.line, 10);
    assert.equal(parsed.column, href.includes("C2") ? 2 : undefined);
  }
});

test("A2–A4 Session 优先回合附件，无上下文按工作区与别名查找", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "session-fact-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "nested"));
  await fs.writeFile(path.join(root, "nested", "spec.md"), "nested");
  await fs.writeFile(path.join(root, "spec.md"), "root");
  const input = { session: session(root), allowedFilesystemRoots: [root], href: "./spec.md" };
  const hit = await resolveSessionFileLink({
    ...input,
    messageId: "t1",
    loadAttachments: async (id) => {
      assert.equal(id, "t1");
      return [
        { scope: "workspace", relativePath: "nested/spec.md" },
      ] as import("./protocol.js").SessionReturnedAttachment[];
    },
  });
  assert.equal(hit.relativePath, "nested/spec.md");
  assert.equal((await resolveSessionFileLink(input)).relativePath, "spec.md");
  assert.equal(
    (await resolveSessionFileLink({ ...input, href: "workspace/spec.md" })).relativePath,
    "spec.md",
  );
});
