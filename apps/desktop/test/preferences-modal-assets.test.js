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

test("preferences-modal/index.html 满足严格 CSP、零内联脚本与双模式 DOM 结构", () => {
  const html = readDesktop("preferences-modal/index.html");
  assert.match(
    html,
    /content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'"/
  );
  // 零内联脚本与内联事件
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), "禁止内联 <script>");
  assert.ok(!/\son[a-z]+\s*=/i.test(html), "禁止内联 on* 事件属性");

  // 双模式弹窗容器与关键文案
  assert.match(html, /id="preferencesCard"/);
  assert.match(html, /id="firstCloseHintCard"/);
  assert.match(html, /桌面设置/);
  assert.match(html, /全局唤起快捷键/);
  assert.match(html, /关闭窗口时/);
  assert.match(html, /最小化窗口时/);
  assert.match(html, /改为直接退出/);
  assert.match(html, /知道了，收起/);
  assert.ok(!/Electron|globalShortcut|config\.json|\bIPC\b|\bTray\b/.test(html));
});

test("preferences-modal.css 覆盖暖纸/暖炭双主题 Token、WCAG AA 对比度与 reduced-motion", () => {
  const css = readDesktop("preferences-modal/preferences-modal.css");
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
  assert.match(css, /--warning-foreground:\s*#b45309/i);
  assert.match(css, /--warning-foreground:\s*#fcd34d/i);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /transform:\s*translateX\(100%\)/);
  assert.match(css, /min\(460px/);
  assert.match(css, /min\(360px/);
});

test("preferences-modal.js 严格沙箱合规且完整对接 window.rcodexPreferences 契约", () => {
  const js = readDesktop("preferences-modal/preferences-modal.js");
  assert.ok(!/\brequire\s*\(|\bprocess\.env\b|\bchild_process\b|(?:node:)?fs(?:\/promises)?["']/.test(js));
  assert.match(js, /window\.rcodexPreferences/);
  assert.match(js, /bridge\.setRecording\(true\)/);
  assert.match(js, /bridge\.setRecording\(false\)/);
  assert.match(js, /bridge\.update\(/);
  assert.match(js, /bridge\.resolveFirstCloseHint\("quit"\)/);
  assert.match(js, /bridge\.resolveFirstCloseHint\("tray"\)/);
  assert.match(js, /bridge\??\.onStateChanged/);
  assert.match(js, /window\.addEventListener\("blur"/);
  assert.ok(!/Electron|globalShortcut\.|config\.json|\bIPC\b/.test(js));
});

test("标题栏下拉菜单接入「桌面设置…」入口、冲突圆点与快捷键回显", () => {
  const menuHtml = readDesktop("menu/index.html");
  const menuCss = readDesktop("menu/menu.css");
  const menuJs = readDesktop("menu/menu.js");

  const prefIdx = menuHtml.indexOf('data-action="preferences"');
  const updateIdx = menuHtml.indexOf('data-action="checkUpdate"');
  assert.ok(prefIdx > 0 && updateIdx > prefIdx, "桌面设置… 应位于检查更新之上");
  assert.match(menuHtml, /桌面设置…/);
  assert.match(menuHtml, /id="preferencesConflictDot"[^>]*aria-label="快捷键冲突"/);
  assert.match(menuHtml, /id="preferencesKbd"/);
  assert.match(menuCss, /\.menu-conflict-dot/);
  assert.match(menuJs, /desktopShortcutConflict/);
  assert.match(menuJs, /desktopShortcutEnabled/);
  assert.match(menuJs, /desktopShortcutDisplay/);
});
