import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const surfaceVariants = cva(
  "text-foreground",
  {
    variants: {
      elevation: {
        l0: "bg-[var(--surface-l0)] shadow-none",
        l1: "bg-[var(--surface-l1)] shadow-[var(--rc-elev-l1)]",
        l2: "bg-[var(--surface-l2)] shadow-[var(--rc-elev-l2)]",
        l3: "bg-[image:var(--surface-l3-bg)] bg-[var(--surface-l3)] shadow-[var(--rc-elev-l3)]",
        l4: "bg-[var(--surface-l4)] shadow-[var(--rc-elev-l4)]",
        well: "bg-[var(--surface-well)] shadow-[var(--rc-elev-well)]",
      },
      radius: {
        lg: "rounded-[var(--radius-lg)]",
        xl: "rounded-[var(--radius-xl)]",
        "2xl": "rounded-[var(--radius-2xl)]",
      },
      interactive: {
        true: "transition-[background-color,box-shadow,transform,opacity] duration-[var(--rc-motion-fast)] ease-[var(--rc-ease-out)] active:scale-[0.992] motion-reduce:transition-none motion-reduce:active:scale-100",
        false: "",
      },
    },
    compoundVariants: [
      {
        elevation: "l2",
        interactive: true,
        className: "hover:shadow-[var(--rc-elev-l2-hover)]",
      },
      {
        elevation: "l3",
        interactive: true,
        className: "hover:shadow-[var(--rc-elev-btn-secondary-hover)]",
      },
    ],
    defaultVariants: {
      elevation: "l2",
      radius: "xl",
      interactive: false,
    },
  }
)

export interface SurfaceProps
  extends React.ComponentProps<"div">,
    VariantProps<typeof surfaceVariants> {}

/**
 * 全站唯一光学海拔表面原语（SSOT：L0–L4 + S-Well）。
 * 严禁业务页手写 `bg-card border-0 shadow-none` 替代 Surface。
 */
function Surface({
  className,
  elevation = "l2",
  radius = "xl",
  interactive = false,
  ...props
}: SurfaceProps) {
  return (
    <div
      data-slot="surface"
      data-elevation={elevation}
      className={cn(surfaceVariants({ elevation, radius, interactive }), className)}
      {...props}
    />
  )
}

export { Surface, surfaceVariants }
