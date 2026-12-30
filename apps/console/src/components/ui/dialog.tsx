import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

function Dialog({ ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  staticPresentation = false,
  disableBlur = false,
  ...props
}: DialogPrimitive.Backdrop.Props & {
  staticPresentation?: boolean
  /** 禁用背景模糊滤镜，改用纯色暗幕。 */
  disableBlur?: boolean
}) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-[var(--scrim)]",
        !staticPresentation &&
          !disableBlur &&
          "transition-opacity duration-[var(--rc-motion-fast)] ease-[var(--rc-ease-out)] data-starting-style:opacity-0 data-ending-style:duration-[120ms] data-ending-style:ease-[var(--rc-ease-exit)] data-ending-style:opacity-0 data-ending-style:pointer-events-none motion-reduce:transition-none",
        className
      )}
      {...props}
    />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  staticPresentation = false,
  disableBlur = false,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean
  /** 大面积预览时同时关闭背景模糊和进出动画，保留模态交互。 */
  staticPresentation?: boolean
  /** 仅关闭背景模糊滤镜，保留常规进出动画。 */
  disableBlur?: boolean
}) {
  return (
    <DialogPortal>
      <DialogOverlay
        staticPresentation={staticPresentation}
        disableBlur={disableBlur}
      />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] grid-cols-[minmax(0,1fr)] -translate-x-1/2 -translate-y-1/2 gap-4 max-h-[calc(100dvh-2.5rem)] overflow-y-auto rounded-[var(--radius-2xl)] bg-[var(--surface-l4)] p-5 text-sm text-popover-foreground shadow-[var(--rc-elev-l4)] outline-none sm:max-w-sm",
          !staticPresentation &&
            "transition-[opacity,transform] duration-[var(--rc-motion-fast)] ease-[var(--rc-ease-out)] data-starting-style:scale-[0.96] data-starting-style:opacity-0 data-ending-style:duration-[120ms] data-ending-style:ease-[var(--rc-ease-exit)] data-ending-style:scale-[0.96] data-ending-style:opacity-0 data-ending-style:pointer-events-none motion-reduce:transition-none",
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={
              <Button
                variant="ghost"
                className="absolute top-4 right-4 size-8 rounded-[var(--radius-lg)] text-muted-foreground hover:text-foreground"
                size="icon"
              />
            }
          >
            <XIcon
            />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close render={<Button variant="secondary" />}>
          Close
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "font-heading text-[15px] leading-[1.35] font-semibold tracking-[-0.01em]",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
