import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP_SRC = path.resolve(__dirname, "../src");

function readDesktop(rel) {
  return fs.readFileSync(path.join(DESKTOP_SRC, rel), "utf8");
}

test("alert-modal/index.html 满足严格 CSP、零内联脚本/事件与无障碍语义结构", () => {
  const html = readDesktop("alert-modal/index.html");
  assert.match(
    html,
    /content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'none'; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'"/
  );
  // 零内联脚本、零内联样式与零内联事件
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), "禁止内联 <script>");
  assert.ok(!/\son[a-z]+\s*=/i.test(html), "禁止内联 on* 事件属性");
  assert.ok(!/\sstyle\s*=/i.test(html), "禁止内联 style 属性");

  // 语义与容器结构
  assert.match(html, /id="alertDialog"/);
  assert.match(html, /role="dialog"/);
  assert.match(html, /aria-modal="true"/);
  assert.match(html, /aria-labelledby="dialogTitle"/);
  assert.match(html, /id="dialogIcon"/);
  assert.match(html, /id="dialogBadge"/);
  assert.match(html, /id="dialogDesc"/);
  assert.match(html, /id="dialogFooter"/);
  assert.ok(!/Electron|showMessageBox|WebContentsView|autoUpdater|\bIPC\b/.test(html));
});

test("alert-modal.css 覆盖 384px 卡片、6 种语意色调、双主题 Token 与 reduced-motion", () => {
  const css = readDesktop("alert-modal/alert-modal.css");
  assert.match(css, /min\(384px,\s*calc\(100vw - 32px\)\)/);
  assert.match(css, /border-radius:\s*14px/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
  assert.match(css, /--warning-foreground:\s*#b45309/i);
  assert.match(css, /--warning-foreground:\s*#fcd34d/i);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);

  for (const tone of ["brand", "neutral", "success", "info", "warning", "destructive"]) {
    assert.match(css, new RegExp(`\\.rc-dialog-icon\\[data-tone="${tone}"\\]`));
  }
  assert.match(css, /\.rc-btn--primary/);
  assert.match(css, /\.rc-btn--secondary/);
  assert.match(css, /transform:\s*translateY\(6px\) scale\(0\.96\)/);
});

test("alert-modal.js 严格沙箱合规、零 innerHTML、对接 window.rcodexAlert 且键盘无障碍闭环", () => {
  const js = readDesktop("alert-modal/alert-modal.js");
  assert.ok(!/\brequire\s*\(|\bprocess\.env\b|\bchild_process\b|(?:node:)?fs(?:\/promises)?["']/.test(js));
  assert.ok(!/\.innerHTML\b|outerHTML\b|insertAdjacentHTML\b/.test(js), "禁止使用 innerHTML 拼接");

  assert.match(js, /createElementNS\(/);
  assert.match(js, /window\.rcodexAlert/);
  assert.match(js, /bridge\?\.getState/);
  assert.match(js, /bridge\?\.resolve\(activeId,\s*response\)/);
  assert.match(js, /bridge\?\.onStateChanged/);
  assert.match(js, /aria-describedby/);
  assert.match(js, /event\.key === "Escape"/);
  assert.match(js, /event\.key === "Tab"/);
  assert.match(js, /event\.key === "Enter"/);
  assert.match(js, /active instanceof HTMLButtonElement/);
  assert.ok(!/Electron|showMessageBox|WebContentsView|autoUpdater|\bIPC\b/.test(js));
});
