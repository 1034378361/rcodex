/**
 * 按需异步加载 Motion 特性包：
 * `domLayout` = `domAnimation` + `layout`（支持 `layout` / `layoutId` 共享元素弹簧，不含未使用的 drag/pan），
 * 避免在首屏入口 chunk 同步打入完整特性包。
 */
export { domLayout as default } from "motion/react"
