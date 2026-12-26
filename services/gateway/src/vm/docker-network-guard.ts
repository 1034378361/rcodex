import type { DockerCli } from "./docker-cli.js";
import type { VmCapabilities, VmIsolationLevel } from "./vm-runtime.js";

export interface DockerNetworkGuardProbeInput {
  image: string;
  networkName: string;
  enforcePrivateNetBlock: boolean;
  configuredRuntime?: string;
}

export interface DockerNetworkGuardProbeResult {
  available: boolean;
  reason?: VmCapabilities["reason"];
  effectiveRuntime?: string;
  isolationLevel: VmIsolationLevel;
}

interface DockerInfoJson {
  Runtimes?: Record<string, unknown>;
}

interface DockerNetworkInspectItem {
  Name?: string;
  Driver?: string;
  Options?: Record<string, string>;
  Labels?: Record<string, string>;
}

/**
 * Docker 沙箱启动前 Fail-Closed 探活守卫：
 * 1. 探测 Docker Daemon 与 OCI Runtime（若配置 runsc 则强制存在；auto 时优先 runsc 降级 runc）；
 * 2. 探测目标沙箱镜像已就绪；
 * 3. 当 enforcePrivateNetBlock=true 时强制校验专用隔离网桥存在且启用了 enable_icc=false。
 */
export async function probeDockerSandboxEnvironment(
  cli: DockerCli,
  input: DockerNetworkGuardProbeInput,
): Promise<DockerNetworkGuardProbeResult> {
  // 1. 探测 Docker Daemon 与可用 Runtime
  const infoRes = await cli.run(["info", "--format", "{{json .}}"], { timeoutMs: 5_000 });
  if (infoRes.exitCode !== 0 || infoRes.timedOut) {
    return { available: false, reason: "host-unavailable", isolationLevel: "hardened-container" };
  }

  let availableRuntimes = new Set<string>();
  try {
    const parsed = JSON.parse(infoRes.stdout.trim()) as DockerInfoJson;
    if (parsed && parsed.Runtimes && typeof parsed.Runtimes === "object") {
      availableRuntimes = new Set(Object.keys(parsed.Runtimes));
    }
  } catch {
    // 兼容精简输出格式
  }

  let effectiveRuntime: string | undefined;
  const reqRuntime = input.configuredRuntime?.trim();
  if (reqRuntime && reqRuntime !== "auto") {
    if (availableRuntimes.size > 0 && !availableRuntimes.has(reqRuntime)) {
      return { available: false, reason: "host-unavailable", isolationLevel: "hardened-container" };
    }
    effectiveRuntime = reqRuntime;
  } else if (reqRuntime === "auto" && availableRuntimes.has("runsc")) {
    effectiveRuntime = "runsc";
  }

  const isolationLevel: VmIsolationLevel = effectiveRuntime === "runsc"
    ? "gvisor-container"
    : "hardened-container";

  // 2. 校验沙箱镜像已存在（绝不静默 docker pull 未知镜像）
  const imgRes = await cli.run(["image", "inspect", input.image, "--format", "{{.Id}}"], { timeoutMs: 5_000 });
  if (imgRes.exitCode !== 0 || imgRes.timedOut || !imgRes.stdout.trim()) {
    return { available: false, reason: "image-invalid", effectiveRuntime, isolationLevel };
  }

  // 3. 校验专用隔离网桥与 ICC 禁互通（Fail-Closed）
  if (input.enforcePrivateNetBlock) {
    const netRes = await cli.run(["network", "inspect", input.networkName, "--format", "{{json .}}"], { timeoutMs: 5_000 });
    if (netRes.exitCode !== 0 || netRes.timedOut || !netRes.stdout.trim()) {
      return { available: false, reason: "network-unready", effectiveRuntime, isolationLevel };
    }
    try {
      const raw = JSON.parse(netRes.stdout.trim()) as DockerNetworkInspectItem | DockerNetworkInspectItem[];
      const net = Array.isArray(raw) ? raw[0] : raw;
      const icc = net?.Options?.["com.docker.network.bridge.enable_icc"];
      if (!net || icc !== "false") {
        return { available: false, reason: "network-unready", effectiveRuntime, isolationLevel };
      }
    } catch {
      return { available: false, reason: "network-unready", effectiveRuntime, isolationLevel };
    }
  }

  return { available: true, effectiveRuntime, isolationLevel };
}
