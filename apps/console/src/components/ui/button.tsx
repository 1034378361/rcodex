import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-[var(--radius-lg)] border-0 text-sm font-medium whitespace-nowrap transition-[color,background-color,box-shadow,opacity,transform] duration-[var(--rc-motion-micro)] ease-[var(--rc-ease-out)] motion-reduce:transition-none outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:scale-[0.975] motion-reduce:active:scale-100 disabled:pointer-events-none disabled:opacity-50 aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // ===== 标准 4 变体（SSOT） =====
        primary:
          "bg-primary text-primary-foreground shadow-[var(--rc-elev-btn-primary)] hover:bg-primary/90 active:shadow-[var(--rc-elev-btn-active)]",
        secondary:
          "bg-[image:var(--surface-l3-bg)] bg-[var(--surface-l3)] text-foreground shadow-[var(--rc-elev-btn-secondary)] hover:shadow-[var(--rc-elev-btn-secondary-hover)] active:shadow-[var(--rc-elev-btn-active)] aria-expanded:bg-[var(--surface-l3)] aria-expanded:text-foreground",
        ghost:
          "text-foreground/85 hover:bg-foreground/[0.06] hover:text-foreground aria-expanded:bg-foreground/[0.06] aria-expanded:text-foreground dark:hover:bg-white/[0.07] dark:aria-expanded:bg-white/[0.07]",
        danger:
          "bg-[var(--danger-solid)] text-[var(--danger-solid-fg)] shadow-[var(--rc-elev-btn-primary)] hover:brightness-95 focus-visible:ring-destructive/30",
        "danger-soft":
          "bg-destructive-soft text-destructive-foreground hover:bg-destructive-soft/85 focus-visible:ring-destructive/25 dark:focus-visible:ring-destructive/40",
        // ===== 存量兼容别名（均已收敛至上述光学配方） =====
        /** @deprecated 兼容存量调用，等同于 `primary` */
        default:
          "bg-primary text-primary-foreground shadow-[var(--rc-elev-btn-primary)] hover:bg-primary/90 active:shadow-[var(--rc-elev-btn-active)]",
        /** @deprecated 废止旧硬框 outline，已收敛为 L3 浮钮 `secondary` */
        outline:
          "bg-[image:var(--surface-l3-bg)] bg-[var(--surface-l3)] text-foreground shadow-[var(--rc-elev-btn-secondary)] hover:shadow-[var(--rc-elev-btn-secondary-hover)] active:shadow-[var(--rc-elev-btn-active)] aria-expanded:bg-[var(--surface-l3)] aria-expanded:text-foreground",
        /** @deprecated 兼容存量软红危险态，等同于 `danger-soft` */
        destructive:
          "bg-destructive-soft text-destructive-foreground hover:bg-destructive-soft/85 focus-visible:ring-destructive/25 dark:focus-visible:ring-destructive/40",
        link: "text-primary underline-offset-4 hover:underline active:not-aria-[haspopup]:scale-100",
      },
      size: {
        // ===== 标准 3 尺寸 + 2 图标档（SSOT） =====
        sm: "h-7 gap-1 rounded-[8px] px-2.5 text-[12.5px] in-data-[slot=button-group]:rounded-[var(--radius-lg)] has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-3.5",
        md: "h-8 gap-1.5 rounded-[var(--radius-lg)] px-3 text-[13px] has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5",
        lg: "h-[38px] gap-1.5 rounded-[var(--radius-lg)] px-3.5 text-sm has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        icon: "size-8 rounded-[var(--radius-lg)]",
        "icon-sm":
          "size-7 rounded-[var(--radius-sm)] in-data-[slot=button-group]:rounded-[var(--radius-lg)] [&_svg:not([class*='size-'])]:size-3.5",
        // ===== 存量兼容别名 =====
        /** @deprecated 等同于 `md` (32px R10) */
        default:
          "h-8 gap-1.5 rounded-[var(--radius-lg)] px-3 text-[13px] has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5",
        xs: "h-6 gap-1 rounded-[var(--radius-sm)] px-2 text-[11.5px] in-data-[slot=button-group]:rounded-[var(--radius-lg)] has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        "icon-xs":
          "size-6 rounded-[var(--radius-sm)] in-data-[slot=button-group]:rounded-[var(--radius-lg)] [&_svg:not([class*='size-'])]:size-3",
        "icon-lg": "size-[38px] rounded-[var(--radius-lg)]",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  }
)

function Button({
  className,
  variant = "primary",
  size = "md",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
