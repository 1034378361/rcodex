import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const badgeVariants = cva(
  "group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-[var(--radius-sm)] border-0 px-2 py-0.5 text-[11.5px] leading-none font-medium whitespace-nowrap transition-[color,background-color,box-shadow,opacity] duration-[var(--rc-motion-micro)] ease-[var(--rc-ease-out)] motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default:
          "bg-secondary text-secondary-foreground [a]:hover:bg-secondary/80",
        info:
          "bg-info-soft text-info-foreground [a]:hover:bg-info-soft/80",
        success:
          "bg-success-soft text-success-foreground [a]:hover:bg-success-soft/80",
        warning:
          "bg-warning-soft text-warning-foreground [a]:hover:bg-warning-soft/80",
        danger:
          "bg-destructive-soft text-destructive-foreground [a]:hover:bg-destructive-soft/80",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant = "default",
  render,
  ...props
}: useRender.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: cn(badgeVariants({ variant }), className),
      },
      props
    ),
    render,
    state: {
      slot: "badge",
      variant,
    },
  })
}

export { Badge, badgeVariants }
