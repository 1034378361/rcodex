import { readFileSync } from "node:fs";
import os from "node:os";

const MB = 1024 ** 2;
function read(path: string) {
  try { return readFileSync(path, "utf8").trim(); }
  catch { return ""; } // 非容器和部分受限主机没有这些文件
}

export function hostMemoryProbe(platform: string = process.platform, load = read) {
  let available = os.freemem(), total = os.totalmem();
  let cgroupLimited = false;
  if (platform === "linux") {
    const info = load("/proc/meminfo");
    const kb = (key: string) => info.match(new RegExp("^" + key + ":\\s+(\\d+)", "m"))?.[1];
    available = Number(kb("MemAvailable") ?? available / 1024) * 1024;
    total = Number(kb("MemTotal") ?? total / 1024) * 1024;
    const groups = load("/proc/self/cgroup").split("\n");
    for (const [root, limit, usage, pattern] of [
      ["/sys/fs/cgroup", "memory.max", "memory.current", /^0::(\/.*)$/],
      ["/sys/fs/cgroup/memory", "memory.limit_in_bytes", "memory.usage_in_bytes", /^\d+:[^:]*\bmemory\b[^:]*:(\/.*)$/],
    ] as const) {
      const group = groups.map(line => line.match(pattern)?.[1]).find(Boolean);
      if (group === undefined && groups[0]) continue;
      const parts = (group ?? "").split("/").filter(v => v && v !== "..").slice(0, 16);
      let dir: string = root;
      for (const part of ["", ...parts]) {
        if (part) dir += "/" + part;
        const max = Number(load(dir + "/" + limit));
        if (!(max > 0 && max <= total)) continue;
        const used = load(dir + "/" + usage);
        if (!/^\d+$/.test(used)) continue;
        cgroupLimited = true;
        total = max;
        available = Math.min(available, Math.max(0, max - Number(used)));
      }
    }
  }
  const availableMb = Math.floor(available / MB);
  return { availableMb, totalMb: Math.floor(total / MB), cgroupLimited,
    recommendedMinMb: 1200, sufficient: availableMb >= 1200 };
}
