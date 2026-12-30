import * as React from "react"
import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { HoldConfirmButton } from "@/components/ui/motion/hold-confirm-button"
import { Spinner } from "@/components/ui/spinner"

function AlertDialog({ ...props }: AlertDialogPrimitive.Root.Props) {
  return <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props} />
}

function AlertDialogTrigger({ ...props }: AlertDialogPrimitive.Trigger.Props) {
  return <AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />
}

function AlertDialogPortal({ ...props }: AlertDialogPrimitive.Portal.Props) {
  return <AlertDialogPrimitive.Portal data-slot="alert-dialog-portal" {...props} />
}

function AlertDialogOverlay({
  className,
  disableBlur = false,
  ...props
}: AlertDialogPrimitive.Backdrop.Props & {
  disableBlur?: boolean
}) {
  return (
    <AlertDialogPrimitive.Backdrop
      data-slot="alert-dialog-overlay"
      data-no-blur={disableBlur ? "true" : undefined}
      className={cn(
        "fixed inset-0 isolate z-50 bg-[var(--scrim)] transition-opacity duration-[var(--rc-motion-fast)] ease-[var(--rc-ease-out)] data-starting-style:opacity-0 data-ending-style:pointer-events-none data-ending-style:duration-[120ms] data-ending-style:ease-[var(--rc-ease-exit)] data-ending-style:opacity-0 motion-reduce:transition-none",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogContent({
  className,
  size = "default",
  disableBlur = false,
  ...props
}: AlertDialogPrimitive.Popup.Props & {
  size?: "default" | "sm"
  /** 禁用背景模糊滤镜，改用纯色暗幕。 */
  disableBlur?: boolean
}) {
  return (
    <AlertDialogPortal>
      <AlertDialogOverlay disableBlur={disableBlur} />
      <AlertDialogPrimitive.Popup
        data-slot="alert-dialog-content"
        data-size={size}
        className={cn(
          "group/alert-dialog-content fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] grid-cols-[minmax(0,1fr)] -translate-x-1/2 -translate-y-1/2 gap-4 max-h-[calc(100dvh-2.5rem)] overflow-y-auto rounded-[var(--radius-2xl)] bg-[var(--surface-l4)] p-5 text-sm text-popover-foreground shadow-[var(--rc-elev-l4)] outline-none transition-[opacity,transform] duration-[var(--rc-motion-fast)] ease-[var(--rc-ease-out)] data-starting-style:scale-[0.96] data-starting-style:opacity-0 data-ending-style:pointer-events-none data-ending-style:duration-[120ms] data-ending-style:ease-[var(--rc-ease-exit)] data-ending-style:scale-[0.96] data-ending-style:opacity-0 motion-reduce:transition-none data-[size=default]:sm:max-w-md data-[size=sm]:max-w-xs",
          className
        )}
        {...props}
      />
    </AlertDialogPortal>
  )
}

function AlertDialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn("flex flex-col gap-2 text-left", className)}
      {...props}
    />
  )
}

function AlertDialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogTitle({ className, ...props }: AlertDialogPrimitive.Title.Props) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn("font-heading text-base leading-snug font-medium", className)}
      {...props}
    />
  )
}

function AlertDialogDescription({
  className,
  ...props
}: AlertDialogPrimitive.Description.Props) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn("text-sm leading-relaxed text-muted-foreground", className)}
      {...props}
    />
  )
}

function AlertDialogAction({
  className,
  variant = "primary",
  size = "md",
  ...props
}: React.ComponentProps<typeof Button>) {
  return (
    <Button
      data-slot="alert-dialog-action"
      variant={variant}
      size={size}
      className={className}
      {...props}
    />
  )
}

function AlertDialogCancel({
  className,
  variant = "secondary",
  size = "md",
  ...props
}: AlertDialogPrimitive.Close.Props &
  Pick<React.ComponentProps<typeof Button>, "variant" | "size">) {
  return (
    <AlertDialogPrimitive.Close
      data-slot="alert-dialog-cancel"
      render={<Button variant={variant} size={size} className={className} />}
      {...props}
    />
  )
}

/**
 * 危险操作异步确认弹窗：
 * - 统一标题、风险说明、取消/确认按钮与 Base UI 焦点管理；
 * - 确认回调执行期间锁定关闭并禁用重复触发，显示 Spinner 反馈。
 */
function ConfirmAlertDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "确认",
  confirmClassName,
  cancelLabel = "取消",
  destructive = true,
  requireHold = false,
  pending = false,
  onConfirm,
  extraContent,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmLabel?: string
  confirmClassName?: string
  cancelLabel?: string
  destructive?: boolean
  /** 开启后使用 1.2s 长按阻尼充能确认按钮，防止误触不可逆高危操作 */
  requireHold?: boolean
  pending?: boolean
  onConfirm: () => void | Promise<void>
  extraContent?: React.ReactNode
}) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return
        onOpenChange(next)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {extraContent}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{cancelLabel}</AlertDialogCancel>
          {requireHold ? (
            <HoldConfirmButton
              size="md"
              className={confirmClassName}
              pending={pending}
              holdLabel={`继续长按…`}
              onConfirm={onConfirm}
            >
              {confirmLabel}
            </HoldConfirmButton>
          ) : (
            <AlertDialogAction
              type="button"
              className={confirmClassName}
              variant={destructive ? "danger" : "primary"}
              disabled={pending}
              onClick={() => void onConfirm()}
            >
              {pending && <Spinner data-icon="inline-start" />}
              {confirmLabel}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
  ConfirmAlertDialog,
}
