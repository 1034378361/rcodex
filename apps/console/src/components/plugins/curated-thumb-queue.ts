// 队列只属于当前抽屉。离屏取消订阅，返回视口再按版本命中缓存。
export class CuratedThumbQueue {
  private cache = new Map<string, string>()
  private waiting = new Set<() => void>()
  private running = new Set<AbortController>()

  private pump() {
    while (this.running.size < 6 && this.waiting.size) {
      const next = this.waiting.values().next().value!
      this.waiting.delete(next)
      next()
    }
  }

  request(key: string, load: (signal: AbortSignal) => Promise<Blob>, show: (url: string) => void) {
    const hit = this.cache.get(key)
    if (hit) {
      this.cache.delete(key)
      this.cache.set(key, hit)
      show(hit)
      return () => {}
    }
    const controller = new AbortController()
    const start = () => {
      this.running.add(controller)
      void load(controller.signal)
        .then((blob) => {
          if (controller.signal.aborted) return
          const url = URL.createObjectURL(blob)
          const old = this.cache.get(key)
          if (old) URL.revokeObjectURL(old)
          this.cache.set(key, url)
          if (this.cache.size > 120) {
            const oldest = this.cache.keys().next().value!
            URL.revokeObjectURL(this.cache.get(oldest)!)
            this.cache.delete(oldest)
          }
          show(url)
        })
        .catch(() => {
          if (!controller.signal.aborted) show("")
        })
        .finally(() => {
          this.running.delete(controller)
          this.pump()
        })
    }
    this.waiting.add(start)
    this.pump()
    return () => {
      this.waiting.delete(start)
      controller.abort()
    }
  }

  dispose() {
    this.waiting.clear()
    for (const task of this.running) task.abort()
    for (const url of this.cache.values()) URL.revokeObjectURL(url)
    this.cache.clear()
  }
}
