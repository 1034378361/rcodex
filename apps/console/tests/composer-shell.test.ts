import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const CONSOLE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const read = (rel: string) => fs.readFileSync(path.join(CONSOLE_ROOT, rel), "utf8")

test("ComposerShell 统一抽取并覆盖研发会话、智能体、协作群三大工作区", () => {
  const shell = read("src/components/composer-shell.tsx")
  assert.match(shell, /export function ComposerShell\(/)
  assert.match(shell, /export function useComposerSendFeedback\(/)
  assert.match(shell, /style\.setProperty\("--mx"/)
  assert.match(shell, /style\.setProperty\("--my"/)
  assert.match(shell, /event\.pointerType === "mouse"/)

  for (const rel of [
    "src/views/sessions-view.tsx",
    "src/views/taskbots-view.tsx",
    "src/views/botgroups-view.tsx",
  ]) {
    const src = read(rel)
    assert.match(src, /<ComposerShell\b/, rel)
    assert.match(src, /useComposerSendFeedback\(\)/, rel)
    assert.match(src, /sendFeedback\.triggerSendFeedback\(\)/, rel)
    assert.match(src, /sendFeedback\.launchClassName/, rel)
  }
})

test("精工浮台丝光样式置于 @layer components 且支持失焦暂停与减弱动效降级", () => {
  const css = read("src/index.css")
  assert.match(css, /@layer components\s*\{[\s\S]*\.rc-composer-shell\s*\{/)
  assert.match(css, /--rc-composer-accent:\s*var\(--brand-dot\)/)
  assert.match(css, /@media \(hover: hover\) and \(pointer: fine\)[\s\S]*\.rc-composer-pointer-glow/)
  const inactive = css.match(/:root\[data-window-inactive="1"\][^{]*\{\s*animation-play-state: paused !important/)?.[0] ?? ""
  assert.ok(inactive.includes(':root[data-window-inactive="1"] .rc-composer-beam-ring::before'))
  const reduced = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{[^]*?^\}/gm)?.join("\n") ?? ""
  assert.match(reduced, /\.rc-composer-beam-ring::before[^{]*\{\s*animation: none !important/)
  assert.match(reduced, /\.rc-composer-shell\[data-busy="true"\] \.rc-composer-beam-ring::before[^{]*\{\s*opacity: 0 !important/)
  assert.match(reduced, /\.rc-bg-shimmer\s*\{[^}]*background-image: none;[^}]*color: var\(--foreground\)/)
  assert.match(css, /\.rc-send-arrow-launch/)
  assert.match(css, /\.rc-attachment-chip-pop/)
  assert.match(css, /\.rc-mention-popover-enter/)
})

test("忙碌输入框仅保留一条匀速闭环光带，拼接时沿直角顶边行进", () => {
  const css = read("src/index.css")
  const beam = css.match(/\.rc-composer-beam-ring::before\s*\{([^}]*)\}/)?.[1] ?? ""
  assert.match(beam, /width: 120px;\s*height: 120px;/)
  assert.match(beam, /radial-gradient\(\s*circle 60px,/)
  assert.match(beam, /offset-path: inset\(0 round var\(--radius-2xl\)\)/)
  assert.match(beam, /offset-anchor: 50% 50%/)
  assert.match(beam, /offset-rotate: 0deg/)
  const dock = css.match(/\[data-dock-joined="true"\] \.rc-composer-beam-ring::before\s*\{([^}]*)\}/)?.[1] ?? ""
  assert.ok(dock.includes("offset-path: inset(0 round 0 0 var(--radius-2xl) var(--radius-2xl))"))
  assert.match(beam, /animation: rc-composer-beam-orbit 3\.6s linear infinite/)
  assert.match(beam, /animation-play-state: paused/)
  assert.match(css, /\[data-busy="true"\] \.rc-composer-beam-ring::before\s*\{\s*animation-play-state: running/)
  assert.match(css, /@keyframes rc-composer-beam-orbit\s*\{\s*from\s*\{\s*offset-distance: 0%;\s*\}\s*to\s*\{\s*offset-distance: 100%;/)
  assert.doesNotMatch(css, /rc-composer-beam-angle|rc-composer-beam-spin|rc-composer-shimmer-glide/)
  assert.match(css, /\.rc-composer-top-shimmer\s*\{\s*opacity: 0;\s*animation: none;/)
})

test("协作群状态文字每轮只扫过一次，整段文字始终有渐变覆盖", () => {
  const css = read("src/index.css")
  const shimmer = css.match(/\.rc-bg-shimmer\s*\{\s*background-image: linear-gradient\(([^}]*)\}/)?.[1] ?? ""
  assert.match(shimmer, /40%,\s*var\(--primary\) 50%,[^;]*60%,/)
  assert.match(shimmer, /background-size: 300% 100%/)
  assert.match(shimmer, /background-repeat: no-repeat/)
  assert.match(shimmer, /animation: rc-bg-shimmer 2\.2s linear infinite/)
  assert.ok(css.lastIndexOf(".rc-bg-shimmer {") > css.indexOf("animation: rc-bg-shimmer"), "减弱动效的纯色文字规则应在流光规则之后")
  assert.doesNotMatch(css, /\.rc-bg-shimmer\s*\{[^}]*background-color:/)
  assert.match(css, /@keyframes rc-bg-shimmer\s*\{\s*from\s*\{\s*background-position: 100% 0;\s*\}\s*to\s*\{\s*background-position: 0% 0;/)
})
