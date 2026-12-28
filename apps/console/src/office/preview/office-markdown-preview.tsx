import { useState } from "react"
import { MarkdownContent } from "@/components/markdown-content"
import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"

export function OfficeMarkdownPreview({ text }: { text: string }) {
  const [source, setSource] = useState(false)
  const { t } = useI18n()
  if (!text.trim()) {
    return <p className="m-auto text-sm text-[var(--office-fg-muted)]">{t("暂无内容")}</p>
  }

  return (
    <section className="office-card-surface min-w-0 rounded-xl px-4 pb-5 text-[var(--office-fg)] sm:px-6">
      <div className="sticky top-0 z-10 flex justify-end gap-1 bg-[var(--office-card)] py-2">
        {(["渲染", "源码"] as const).map((label, index) => {
          const selected = source === (index === 1)
          return (
            <Button
              key={label}
              type="button"
              size="sm"
              variant={selected ? "secondary" : "ghost"}
              aria-pressed={selected}
              className="max-sm:min-h-11"
              onClick={() => setSource(index === 1)}
            >
              {t(label)}
            </Button>
          )
        })}
      </div>
      {source ? (
        <pre data-i18n-ignore="true" className="font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
          {text}
        </pre>
      ) : (
        <MarkdownContent content={text} disableImageRequests className="min-w-0 overflow-x-auto [overflow-wrap:anywhere]" />
      )}
    </section>
  )
}
