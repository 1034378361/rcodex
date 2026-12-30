import {
  TrailSegmented,
  type TrailSegmentedOption,
  type TrailSegmentedProps,
} from "@/components/ui/trail-segmented"

export type SegmentedOption<T extends string> = TrailSegmentedOption<T>
export type SegmentedControlProps<T extends string> = TrailSegmentedProps<T>

/**
 * 存量分段控件兼容代理：统一收口至同源 SSOT 原语 `TrailSegmented`（S-Well + L3 + Motion layoutId）。
 */
export function SegmentedControl<T extends string>(props: SegmentedControlProps<T>) {
  return <TrailSegmented {...props} />
}
