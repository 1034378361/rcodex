import type {
  UiStylePack,
  UiStylePackPaletteV2,
} from "@/lib/ui-style-pack-schema"

function derivePreviewPalette(
  pack: UiStylePack,
  mode: "light" | "dark"
) {
  const isDark = mode === "dark"
  const p: UiStylePackPaletteV2 = mode === "dark" ? pack.tokens.dark : pack.tokens.light
  const atmosphere = pack.schemaVersion === 2 && pack.atmosphere ? pack.atmosphere : undefined
  const accent = p.accent ?? p.primary
  const sidebar = p.sidebar ?? `color-mix(in srgb, ${p.background} 62%, ${p.surface} 38%)`
  const sidebarFg = p.sidebarForeground ?? p.foreground
  const rail = p.rail ?? `color-mix(in srgb, ${sidebar} 55%, ${p.surface} 45%)`
  const userBubble = p.userBubble ?? `color-mix(in srgb, ${p.surfaceMuted} 86%, ${p.primary} 14%)`
  const userBubbleFg = p.userBubbleForeground ?? p.foreground
  const composer = p.composerSurface ?? p.surface
  const glowColor = atmosphere?.ambientGlow ?? accent
  const glowOpacity = Math.max(
    0,
    Math.min(0.18, atmosphere?.ambientGlowOpacity ?? (isDark ? 0.12 : 0.08))
  )
  const glowPct = Math.round(glowOpacity * 100)
  const stageGlow = `radial-gradient(ellipse 80% 42px at 50% -10px, color-mix(in srgb, ${glowColor} ${glowPct * 2}%, transparent), transparent 76%)`
  const sidebarGlow = `linear-gradient(180deg, color-mix(in srgb, ${accent} ${Math.max(8, glowPct)}%, transparent) 0%, transparent 48px)`
  const info = p.info ?? (isDark ? "#60A5FA" : "#2563EB")
  const success = p.success ?? (isDark ? "#4ADE80" : "#1F7A4D")
  const warning = p.warning ?? (isDark ? "#FBBF24" : "#B45309")
  const danger = p.danger ?? (isDark ? "#FB7185" : "#C23B32")
  return {
    p,
    accent,
    sidebar,
    sidebarFg,
    rail,
    userBubble,
    userBubbleFg,
    composer,
    stageGlow,
    sidebarGlow,
    info,
    success,
    warning,
    danger,
  }
}

/** 导入弹窗双主题「三栏微缩工作台」（高 112px）+ 5 核心色票胶囊条。 */
export function UiStylePackWorkbenchPreview({
  label,
  pack,
  mode,
}: {
  label: string
  pack: UiStylePack
  mode: "light" | "dark"
}) {
  const {
    p,
    accent,
    sidebar,
    sidebarFg,
    rail,
    userBubble,
    userBubbleFg,
    composer,
    stageGlow,
    sidebarGlow,
    info,
    success,
    warning,
    danger,
  } = derivePreviewPalette(pack, mode)

  const swatches: Array<{ title: string; color: string }> = [
    { title: "画布底色", color: p.background },
    { title: "侧栏底色", color: sidebar },
    { title: "卡片底色", color: p.surface },
    { title: "主强调色", color: p.primary },
    { title: "副强调色", color: accent },
  ]

  return (
    <div className="flex flex-col gap-1.5">
      <div
        className="flex h-[112px] overflow-hidden rounded-[var(--radius-xl)] border"
        style={{
          backgroundColor: p.background,
          borderColor: p.border,
        }}
      >
        {/* 18% L1 侧栏 */}
        <div
          className="flex w-[18%] shrink-0 flex-col gap-1.5 border-r p-1.5"
          style={{
            backgroundColor: sidebar,
            backgroundImage: sidebarGlow,
            borderColor: `color-mix(in srgb, ${sidebarFg} 12%, transparent)`,
          }}
        >
          <span
            className="size-2.5 rounded-[4px]"
            style={{ backgroundColor: p.primary }}
          />
          <div className="flex flex-col gap-1">
            <span
              className="flex items-center gap-1 rounded-[4px] px-1 py-0.5"
              style={{ backgroundColor: `color-mix(in srgb, ${sidebarFg} 14%, transparent)` }}
            >
              <span
                className="size-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: accent }}
              />
              <span
                className="h-1 flex-1 rounded-full"
                style={{ backgroundColor: sidebarFg }}
              />
            </span>
            <span
              className="mx-1 h-1 w-4/5 rounded-full opacity-45"
              style={{ backgroundColor: sidebarFg }}
            />
            <span
              className="mx-1 h-1 w-3/5 rounded-full opacity-35"
              style={{ backgroundColor: sidebarFg }}
            />
          </div>
        </div>

        {/* 24% L1-rail 二级目录 */}
        <div
          className="flex w-[24%] shrink-0 flex-col gap-1 border-r p-1.5"
          style={{
            backgroundColor: rail,
            borderColor: p.border,
          }}
        >
          <span
            className="h-1.5 w-2/3 rounded-full opacity-75"
            style={{ backgroundColor: p.foreground }}
          />
          <div
            className="mt-0.5 flex flex-col gap-1 rounded-md px-1.5 py-1 shadow-xs"
            style={{
              backgroundColor: p.surface,
              border: `1px solid ${p.border}`,
            }}
          >
            <div className="flex items-center justify-between gap-1">
              <span
                className="h-1 flex-1 rounded-full"
                style={{ backgroundColor: p.foreground }}
              />
              <span
                className="size-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: accent }}
              />
            </div>
            <span
              className="h-1 w-4/5 rounded-full opacity-55"
              style={{ backgroundColor: p.foregroundMuted }}
            />
          </div>
          <div className="flex flex-col gap-0.5 px-1 py-0.5 opacity-60">
            <span
              className="h-1 w-3/4 rounded-full"
              style={{ backgroundColor: p.foregroundMuted }}
            />
            <span
              className="h-1 w-1/2 rounded-full"
              style={{ backgroundColor: p.foregroundMuted }}
            />
          </div>
        </div>

        {/* 58% L0 主舞台 */}
        <div
          className="flex min-w-0 flex-1 flex-col justify-between p-2"
          style={{
            backgroundColor: p.background,
            backgroundImage: stageGlow,
          }}
        >
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-1">
              <span
                className="text-[10px] font-semibold"
                style={{ color: p.foreground }}
              >
                {label}
              </span>
              <span
                className="size-1.5 rounded-full"
                style={{ backgroundColor: accent }}
              />
            </div>

            {/* 右对齐用户气泡 */}
            <div className="flex justify-end">
              <span
                className="inline-flex h-3.5 w-3/5 items-center rounded-md px-1.5"
                style={{ backgroundColor: userBubble }}
              >
                <span
                  className="h-1 w-4/5 rounded-full opacity-75"
                  style={{ backgroundColor: userBubbleFg }}
                />
              </span>
            </div>

            {/* AI 卡片 + 4 语义色点 */}
            <div
              className="flex flex-col gap-1 rounded-md border px-1.5 py-1.5"
              style={{
                backgroundColor: p.surface,
                borderColor: p.border,
              }}
            >
              <span
                className="h-1 w-4/5 rounded-full"
                style={{ backgroundColor: p.foreground }}
              />
              <span
                className="h-1 w-3/5 rounded-full opacity-70"
                style={{ backgroundColor: p.foregroundMuted }}
              />
              <div className="mt-0.5 flex items-center gap-1">
                <span className="size-1.5 rounded-full" style={{ backgroundColor: info }} />
                <span className="size-1.5 rounded-full" style={{ backgroundColor: success }} />
                <span className="size-1.5 rounded-full" style={{ backgroundColor: warning }} />
                <span className="size-1.5 rounded-full" style={{ backgroundColor: danger }} />
              </div>
            </div>
          </div>

          {/* 底部输入舱 + 主按钮 */}
          <div
            className="flex h-5 items-center justify-between gap-1.5 rounded-md border px-1.5"
            style={{
              backgroundColor: composer,
              borderColor: p.border,
            }}
          >
            <span
              className="h-1 w-1/2 rounded-full opacity-45"
              style={{ backgroundColor: p.foregroundMuted }}
            />
            <span
              className="size-3 shrink-0 rounded-full"
              style={{ backgroundColor: p.primary }}
            />
          </div>
        </div>
      </div>

      {/* 5 色票胶囊条 */}
      <div className="flex items-center justify-center gap-1.5 px-1">
        {swatches.map((sw) => (
          <span
            key={sw.title}
            title={`${sw.title}: ${sw.color}`}
            className="h-2.5 flex-1 rounded-full border border-black/10 dark:border-white/15"
            style={{ backgroundColor: sw.color }}
          />
        ))}
      </div>
    </div>
  )
}

/** 外观面板风格卡片顶栏紧凑三栏微缩预览（高 52px）+ primary/accent 双色点。 */
export function UiStylePackCardPreview({
  pack,
  mode,
}: {
  pack: UiStylePack
  mode: "light" | "dark"
}) {
  const { p, accent, sidebar, sidebarFg, rail, userBubble, stageGlow } =
    derivePreviewPalette(pack, mode)

  return (
    <div
      className="relative flex h-[52px] w-full overflow-hidden rounded-[10px] border"
      style={{
        backgroundColor: p.background,
        borderColor: p.border,
      }}
    >
      <div
        className="flex w-[18%] shrink-0 flex-col gap-1 border-r p-1"
        style={{
          backgroundColor: sidebar,
          borderColor: `color-mix(in srgb, ${sidebarFg} 12%, transparent)`,
        }}
      >
        <span
          className="size-1.5 rounded-full"
          style={{ backgroundColor: accent }}
        />
        <span
          className="h-1 w-full rounded-full opacity-55"
          style={{ backgroundColor: sidebarFg }}
        />
        <span
          className="h-1 w-2/3 rounded-full opacity-35"
          style={{ backgroundColor: sidebarFg }}
        />
      </div>

      <div
        className="flex w-[24%] shrink-0 flex-col gap-1 border-r p-1"
        style={{
          backgroundColor: rail,
          borderColor: p.border,
        }}
      >
        <span
          className="h-2.5 w-full rounded-[3px]"
          style={{
            backgroundColor: p.surface,
            border: `1px solid ${p.border}`,
          }}
        />
        <span
          className="h-1 w-3/4 rounded-full opacity-45"
          style={{ backgroundColor: p.foregroundMuted }}
        />
      </div>

      <div
        className="relative flex min-w-0 flex-1 flex-col justify-between p-1.5"
        style={{
          backgroundColor: p.background,
          backgroundImage: stageGlow,
        }}
      >
        <div className="flex justify-end">
          <span
            className="h-2 w-1/2 rounded-[3px]"
            style={{ backgroundColor: userBubble }}
          />
        </div>
        <div className="flex items-end justify-between gap-1">
          <div
            className="flex flex-1 flex-col gap-0.5 rounded-[4px] px-1.5 py-1"
            style={{
              backgroundColor: p.surface,
              border: `1px solid ${p.border}`,
            }}
          >
            <span
              className="h-1 w-3/4 rounded-full"
              style={{ backgroundColor: p.foreground }}
            />
            <span
              className="h-1 w-1/2 rounded-full opacity-65"
              style={{ backgroundColor: p.foregroundMuted }}
            />
          </div>
          <div className="flex shrink-0 items-center gap-1 pb-0.5">
            <span
              className="size-2.5 rounded-full border border-black/10 dark:border-white/20"
              style={{ backgroundColor: p.primary }}
            />
            <span
              className="size-2.5 rounded-full border border-black/10 dark:border-white/20"
              style={{ backgroundColor: accent }}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
