import { Switch as SwitchPrimitive } from "@base-ui/react/switch"
import { cn } from "cn"

function Switch({
  className,
  size = "default",
  ...props
}: SwitchPrimitive.Root.Props & {
  size?: "sm" | "default"
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "peer group/switch relative inline-flex shrink-0 items-center rounded-full p-[2px] outline-none transition-[background-color,box-shadow] duration-[150ms] ease-[var(--rc-ease-out)] motion-reduce:transition-none group-has-[:focus-visible]/field-label:ring-0 after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-[size=default]:h-[20px] data-[size=default]:w-[34px] data-[size=sm]:h-[16px] data-[size=sm]:w-[28px] dark:aria-invalid:ring-destructive/40 data-unchecked:bg-[var(--surface-well)] data-unchecked:shadow-[var(--rc-elev-well)] data-checked:bg-primary data-checked:shadow-[inset_0_1px_0_rgb(255_255_255/14%)] data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block rounded-full bg-[var(--surface-l2)] shadow-[0_1px_2px_rgb(20_19_17/18%),inset_0_1px_0_rgb(255_255_255/90%)] ring-0 transition-transform duration-[150ms] ease-[var(--rc-ease-out)] motion-reduce:transition-none group-data-[size=default]/switch:size-4 group-data-[size=sm]/switch:size-3 group-data-[size=default]/switch:data-checked:translate-x-[14px] group-data-[size=sm]/switch:data-checked:translate-x-[12px] group-data-[size=default]/switch:data-unchecked:translate-x-0 group-data-[size=sm]/switch:data-unchecked:translate-x-0 dark:data-unchecked:bg-muted-foreground dark:data-unchecked:shadow-[0_1px_2px_rgb(0_0_0/45%)] dark:data-checked:bg-primary-foreground dark:data-checked:shadow-[0_1px_2px_rgb(0_0_0/40%)]"
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
