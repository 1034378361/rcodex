import { shapes } from "./catalog.ts"

// 只从本地目录选择已知 ID。非法阶位回到首帧，零阶灰态由展示层处理。
export function honorAsset(
  id: string,
  size: number,
  stage = 1,
  warning = false
) {
  if (!Object.hasOwn(shapes, id)) return null
  const level = Number.isInteger(stage) && stage >= 1 && stage <= 5 ? stage : 1
  const frame = id.startsWith("mastery_")
    ? `-${level}`
    : id.startsWith("tier_") && warning
      ? "-warning"
      : ""
  return `./honors/${id}${frame}${size <= 32 ? "-sm" : ""}.svg`
}
