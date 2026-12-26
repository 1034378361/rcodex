import * as React from "react"
import {
  FileCodeIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FilmIcon,
  ImageIcon,
  MaximizeIcon,
  MinusIcon,
  PlusIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { highlightCode } from "@/lib/highlighter"
import { useI18n } from "@/lib/i18n"
import {
  LOCAL_FILE_HIGHLIGHT_MAX_BYTES,
  parseDelimitedTable,
  resolveCodeLanguage,
  type LocalFileKind,
} from "@/lib/local-files"
import { cn } from "@/lib/utils"

export function LocalFileKindIcon({
  kind,
  className,
}: {
  kind: LocalFileKind
  className?: string
}) {
  if (kind === "markdown") return <FileTextIcon className={cn("text-info-foreground/85", className)} />
  if (kind === "image" || kind === "svg") return <ImageIcon className={cn("text-success-foreground/85", className)} />
  if (kind === "video") return <FilmIcon className={cn("text-success-foreground/85", className)} />
  if (kind === "csv" || kind === "tsv") return <FileSpreadsheetIcon className={cn("text-success-foreground", className)} />
  if (kind === "code" || kind === "html") return <FileCodeIcon className={cn("text-foreground/75", className)} />
  if (kind === "binary") return <FileIcon className={cn("text-muted-foreground", className)} />
  return <FileTextIcon className={cn("text-muted-foreground", className)} />
}

export function HighlightedSourceView({
  content,
  fileName,
}: {
  content: string
  fileName: string
}) {
  const language = resolveCodeLanguage(fileName)
  const [highlighted, setHighlighted] = React.useState<React.ReactNode[] | null>(null)
  const plainLines = React.useMemo(() => content.split(/\r?\n/), [content])
  const tooLargeForHighlight = content.length > LOCAL_FILE_HIGHLIGHT_MAX_BYTES

  React.useEffect(() => {
    if (!language || tooLargeForHighlight) {
      setHighlighted(null)
      return
    }
    let alive = true
    void highlightCode(content, language)
      .then((lines) => {
        if (alive) setHighlighted(lines)
      })
      .catch(() => {
        if (alive) setHighlighted(null)
      })
    return () => {
      alive = false
    }
  }, [content, language, tooLargeForHighlight])

  const lines = highlighted ?? plainLines
  return (
    <div className="min-h-0 flex-1 overflow-auto bg-card p-4 sm:p-5">
      <div className="w-max min-w-full font-mono text-xs leading-[1.65] tabular-nums">
        {lines.map((line, idx) => (
          <div key={idx} className="flex items-start rounded-sm px-1.5 hover:bg-muted/50">
            <span className="mr-4 w-9 shrink-0 text-right text-[11px] text-muted-foreground/60 select-none">
              {idx + 1}
            </span>
            <span className="whitespace-pre text-foreground">
              {typeof line === "string" ? line || " " : line}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function ZoomableMediaFrame({
  src,
  alt,
  isSvg = false,
}: {
  src: string
  alt: string
  isSvg?: boolean
}) {
  const { t } = useI18n()
  const [zoom, setZoom] = React.useState(1)
  React.useEffect(() => {
    setZoom(1)
  }, [src])

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-muted/25">
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-6">
        <div
          className={cn(
            "inline-flex items-center justify-center rounded-xl transition-transform duration-150 motion-reduce:transition-none",
            isSvg && "bg-white p-4 shadow-xs"
          )}
          style={{ transform: `scale(${zoom})`, transformOrigin: "center center" }}
        >
          <img
            src={src}
            alt={alt}
            draggable={false}
            className="max-h-[70vh] max-w-full rounded-lg object-contain"
          />
        </div>
      </div>

      <div className="absolute right-3 bottom-3 flex items-center gap-0.5 rounded-full border border-border/60 bg-popover/95 p-1 shadow-sm">
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={t("缩小")}
          onClick={() => setZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))))}
        >
          <MinusIcon className="size-3.5" />
        </Button>
        <button
          type="button"
          onClick={() => setZoom(1)}
          className="min-w-11 px-1.5 text-center font-mono text-[11px] text-foreground tabular-nums hover:text-primary"
        >
          {Math.round(zoom * 100)}%
        </button>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={t("放大")}
          onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
        >
          <PlusIcon className="size-3.5" />
        </Button>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={t("重置缩放")}
          onClick={() => setZoom(1)}
        >
          <MaximizeIcon className="size-3.5" />
        </Button>
      </div>
    </div>
  )
}

export function DelimitedTableView({
  content,
  delimiter,
}: {
  content: string
  delimiter: "," | "\t"
}) {
  const { t } = useI18n()
  const parsed = React.useMemo(() => parseDelimitedTable(content, delimiter), [content, delimiter])

  if (parsed.headers.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
        {t("表格内容为空")}
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card">
      {(parsed.truncatedRows || parsed.truncatedCols) && (
        <div className="shrink-0 border-b border-border/50 bg-muted/65 px-4 py-1.5 text-[11px] text-muted-foreground">
          {t("为保证流畅浏览，仅展示前 200 行与前 40 列；如需完整数据请下载原文件。")}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto p-4 sm:p-5">
        <table className="w-max min-w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-border/70 bg-muted/60">
              {parsed.headers.map((header, idx) => (
                <th
                  key={idx}
                  className="sticky top-0 bg-muted/95 px-3 py-2 font-medium text-foreground whitespace-nowrap"
                >
                  {header || `Col ${idx + 1}`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {parsed.rows.map((row, rowIdx) => (
              <tr
                key={rowIdx}
                className="border-b border-border/40 hover:bg-muted/35"
              >
                {parsed.headers.map((_, colIdx) => (
                  <td
                    key={colIdx}
                    className="max-w-[320px] truncate px-3 py-1.5 font-mono text-[11.5px] text-foreground/90 tabular-nums"
                    title={row[colIdx] ?? ""}
                  >
                    {row[colIdx] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
