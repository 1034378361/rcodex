import * as React from "react"
import { cn } from "cn"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-20 w-full rounded-[var(--radius-lg)] border-0 bg-[var(--input-bg)] px-3 py-2.5 text-base shadow-[var(--rc-elev-input)] transition-[background-color,box-shadow,color] duration-[var(--rc-motion-micro)] ease-[var(--rc-ease-out)] motion-reduce:transition-none outline-none placeholder:font-sans placeholder:text-muted-foreground hover:not-disabled:not-focus-visible:shadow-[var(--rc-elev-input-hover)] focus-visible:shadow-[var(--rc-elev-input-focus)] disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-3 aria-invalid:ring-destructive/25 md:text-sm dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
