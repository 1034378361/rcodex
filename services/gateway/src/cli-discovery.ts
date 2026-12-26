import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type DiscoverableCliId = "codex" | "claude-code" | "antigravity";
export type CliDiscoverySource = "env" | "managed" | "bundled" | "system" | "none";

export interface CliDiscoveryResult {
  id: DiscoverableCliId;
  executable?: string;
  source: CliDiscoverySource;
  warning?: string;
}

export interface DiscoverCliOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  arch?: string;
  nodeExecPath?: string;
  bypassCache?: boolean;
}

const CLI_DISCOVERY_CACHE_TTL_MS = 10_000;
const MAX_CLI_DISCOVERY_CACHE_ENTRIES = 16;
const MAX_VERSION_MANAGER_DIRS = 32;
const MAX_VSCODE_EXTENSION_DIRS = 64;
const MAX_WARNED_INVALID_COMMANDS = 16;

interface CacheEntry {
  result: CliDiscoveryResult;
  expiresAt: number;
}

const discoveryCache = new Map<string, CacheEntry>();
const warnedInvalidEnvCommands = new Set<string>();

const CLI_SPECS: Record<
  DiscoverableCliId,
  {
    envVar: string;
    defaultCommand: string;
    posixNames: readonly string[];
    winNames: readonly string[];
  }
> = {
  codex: {
    envVar: "CODEX_COMMAND",
    defaultCommand: "codex",
    posixNames: ["codex"],
    winNames: ["codex.cmd", "codex.exe", "codex.bat", "codex"],
  },
  "claude-code": {
    envVar: "CLAUDE_COMMAND",
    defaultCommand: "claude",
    posixNames: ["claude"],
    winNames: ["claude.exe", "claude.cmd", "claude.bat", "claude"],
  },
  antigravity: {
    envVar: "RCODEX_ANTIGRAVITY_COMMAND",
    defaultCommand: "agy",
    posixNames: ["agy"],
    winNames: ["agy.exe", "agy.cmd", "agy.bat", "agy"],
  },
};

export function invalidateCliDiscoveryCache(): void {
  discoveryCache.clear();
}

export function isExistingExecutableFile(
  candidate: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) return false;
    if (platform !== "win32") {
      fs.accessSync(candidate, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

function isPathLikeCommand(command: string, platform: NodeJS.Platform): boolean {
  return (
    command.includes("/")
    || command.includes("\\")
    || (platform === "win32" && /^[a-zA-Z]:/.test(command))
  );
}

function windowsCommandCandidates(commandName: string): string[] {
  const ext = path.win32.extname(commandName);
  if (ext) return [commandName];
  return [`${commandName}.cmd`, `${commandName}.exe`, `${commandName}.bat`, commandName];
}

function warnInvalidEnvCommandOnce(envVar: string, command: string): void {
  const key = `${envVar}=${command}`;
  if (warnedInvalidEnvCommands.has(key)) return;
  if (warnedInvalidEnvCommands.size >= MAX_WARNED_INVALID_COMMANDS) {
    const oldest = warnedInvalidEnvCommands.values().next().value;
    if (oldest !== undefined) warnedInvalidEnvCommands.delete(oldest);
  }
  warnedInvalidEnvCommands.add(key);
  console.warn(`[cli-discovery] 环境变量 ${envVar} 指向的命令无效或不可执行，已自动回退扫描: ${command}`);
}

function resolveHomeDirectory(env: NodeJS.ProcessEnv): string | undefined {
  if ("HOME" in env || "USERPROFILE" in env) {
    const configured = env.HOME?.trim() || env.USERPROFILE?.trim();
    return configured || undefined;
  }
  return os.homedir();
}

function parseSemverSegments(name: string): number[] {
  const cleaned = name.replace(/^v/i, "");
  const match = cleaned.match(/^(\d+(?:\.\d+)*)/);
  if (!match?.[1]) return [];
  return match[1].split(".").map((part) => Number.parseInt(part, 10) || 0);
}

function compareSemverDesc(left: string, right: string): number {
  const a = parseSemverSegments(left);
  const b = parseSemverSegments(right);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (b[i] ?? 0) - (a[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return right.localeCompare(left);
}

function listVersionManagerBinDirs(
  root: string,
  suffixParts: readonly string[],
  pathApi: typeof path.posix | typeof path.win32,
): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => entry.name)
    .sort(compareSemverDesc)
    .slice(0, MAX_VERSION_MANAGER_DIRS)
    .map((name) => pathApi.join(root, name, ...suffixParts));
}

function findCommandInDirectories(
  directories: readonly string[],
  candidates: readonly string[],
  platform: NodeJS.Platform,
): string | undefined {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  for (const rawDir of directories) {
    const dir = rawDir.trim().replace(/^"(.*)"$/, "$1");
    if (!dir) continue;
    for (const name of candidates) {
      const candidate = pathApi.join(dir, name);
      if (isExistingExecutableFile(candidate, platform)) {
        return candidate;
      }
    }
  }
  return undefined;
}

export function isExecutableInProcessPath(
  commandName: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const pathValue = env.PATH ?? env.Path ?? "";
  if (!pathValue.trim()) return undefined;
  const separator = platform === "win32" ? ";" : ":";
  const candidates = platform === "win32"
    ? windowsCommandCandidates(commandName)
    : [commandName];
  return findCommandInDirectories(pathValue.split(separator), candidates, platform);
}

function resolveConfiguredEnvCommand(
  configuredCommand: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): string | undefined {
  if (isPathLikeCommand(configuredCommand, platform)) {
    return isExistingExecutableFile(configuredCommand, platform)
      ? configuredCommand
      : undefined;
  }
  return isExecutableInProcessPath(configuredCommand, env, platform);
}

function vsCodeExtensionBinarySubpaths(platform: NodeJS.Platform, arch: string): string[] {
  if (platform === "win32") {
    return arch === "arm64"
      ? [
          "bin/windows-arm64/codex.exe",
          "bin/windows-aarch64/codex.exe",
          "bin/windows-x86_64/codex.exe",
        ]
      : [
          "bin/windows-x86_64/codex.exe",
          "bin/windows-arm64/codex.exe",
          "bin/windows-aarch64/codex.exe",
        ];
  }
  if (platform === "darwin") {
    return arch === "arm64"
      ? [
          "bin/macos-aarch64/codex",
          "bin/macos-arm64/codex",
          "bin/macos-x86_64/codex",
        ]
      : [
          "bin/macos-x86_64/codex",
          "bin/macos-aarch64/codex",
          "bin/macos-arm64/codex",
        ];
  }
  return arch === "arm64"
    ? [
        "bin/linux-aarch64/codex",
        "bin/linux-arm64/codex",
        "bin/linux-x86_64/codex",
      ]
    : [
        "bin/linux-x86_64/codex",
        "bin/linux-aarch64/codex",
        "bin/linux-arm64/codex",
      ];
}

function compareVsCodeExtDesc(left: string, right: string): number {
  const leftVer = left.replace(/^openai\.chatgpt-/i, "");
  const rightVer = right.replace(/^openai\.chatgpt-/i, "");
  return compareSemverDesc(leftVer, rightVer);
}

function findVsCodeExtensionCodex(
  home: string,
  platform: NodeJS.Platform,
  arch: string,
): string | undefined {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const subpaths = vsCodeExtensionBinarySubpaths(platform, arch);
  const extensionRoots = [
    pathApi.join(home, ".vscode", "extensions"),
    pathApi.join(home, ".vscode-insiders", "extensions"),
  ];

  for (const root of extensionRoots) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    const candidates = entries
      .filter((entry) => (entry.isDirectory() || entry.isSymbolicLink()) && /^openai\.chatgpt-/i.test(entry.name))
      .slice(0, MAX_VSCODE_EXTENSION_DIRS)
      .map((entry) => entry.name)
      .sort(compareVsCodeExtDesc);

    for (const dirName of candidates) {
      for (const rel of subpaths) {
        const candidate = pathApi.join(root, dirName, ...rel.split("/"));
        if (isExistingExecutableFile(candidate, platform)) {
          return candidate;
        }
      }
    }
  }
  return undefined;
}

function buildSearchDirectories(
  id: DiscoverableCliId,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  nodeExecPath: string | undefined,
): string[] {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const separator = platform === "win32" ? ";" : ":";
  const seen = new Set<string>();
  const dirs: string[] = [];

  const add = (raw?: string): void => {
    const trimmed = raw?.trim().replace(/^"(.*)"$/, "$1");
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    dirs.push(trimmed);
  };

  // 1. 当前进程 PATH
  for (const dir of (env.PATH ?? env.Path ?? "").split(separator)) {
    add(dir);
  }

  // 2. 当前运行 Gateway 的 Node 同级 bin（解决 launchd/systemd 最小 PATH 漏检同目录全局 CLI）
  if (nodeExecPath?.trim()) {
    add(pathApi.dirname(nodeExecPath.trim()));
  }

  const home = resolveHomeDirectory(env);
  const isOpenHarmony = String(platform) === "openharmony";

  // 3. 平台常见系统与包管理器目录
  if (platform === "win32") {
    const appData = env.APPDATA?.trim() || (home ? pathApi.join(home, "AppData", "Roaming") : "");
    const localAppData = env.LOCALAPPDATA?.trim() || (home ? pathApi.join(home, "AppData", "Local") : "");
    const programFiles = env.ProgramFiles?.trim() || env.PROGRAMFILES?.trim() || "";
    if (appData) add(pathApi.join(appData, "npm"));
    if (localAppData) {
      add(pathApi.join(localAppData, "pnpm"));
      add(pathApi.join(localAppData, "Yarn", "bin"));
    }
    if (home) {
      add(pathApi.join(home, ".volta", "bin"));
      add(pathApi.join(home, "scoop", "shims"));
      add(pathApi.join(home, ".local", "bin"));
    }
    if (programFiles) add(pathApi.join(programFiles, "nodejs"));
    if (env.NVM_SYMLINK) add(env.NVM_SYMLINK);
    if (env.FNM_MULTISHELL_PATH) add(env.FNM_MULTISHELL_PATH);

    // Windows CLI 专属补充目录
    if (localAppData) {
      if (id === "codex") {
        add(pathApi.join(localAppData, "Programs", "codex"));
      } else if (id === "claude-code") {
        add(pathApi.join(localAppData, "Programs", "claude-code"));
      } else if (id === "antigravity") {
        add(pathApi.join(localAppData, "agy", "bin"));
        add(pathApi.join(localAppData, "Programs", "Antigravity", "bin"));
        add(pathApi.join(localAppData, "Programs", "Antigravity IDE", "bin"));
      }
    }
    return dirs;
  }

  if (platform === "darwin") {
    add("/opt/homebrew/bin");
    add("/usr/local/bin");
    if (home) {
      add(pathApi.join(home, ".local", "bin"));
      add(pathApi.join(home, ".npm-global", "bin"));
      add(pathApi.join(home, ".yarn", "bin"));
      add(pathApi.join(home, ".pnpm"));
      add(pathApi.join(home, "Library", "pnpm"));
      add(pathApi.join(home, ".volta", "bin"));
      add(pathApi.join(home, ".asdf", "shims"));
      add(pathApi.join(home, ".mise", "shims"));
      add(pathApi.join(home, ".bun", "bin"));
    }
  } else {
    add("/usr/local/bin");
    add("/usr/bin");
    add("/home/linuxbrew/.linuxbrew/bin");
    add("/snap/bin");
    if (home) {
      add(pathApi.join(home, ".local", "bin"));
      add(pathApi.join(home, ".npm-global", "bin"));
      add(pathApi.join(home, ".yarn", "bin"));
      add(pathApi.join(home, ".local", "share", "pnpm"));
      add(pathApi.join(home, ".pnpm"));
      add(pathApi.join(home, ".volta", "bin"));
      add(pathApi.join(home, ".asdf", "shims"));
      add(pathApi.join(home, ".mise", "shims"));
      add(pathApi.join(home, ".bun", "bin"));
      if (isOpenHarmony) {
        add(pathApi.join(home, "opt", "bin"));
        add(pathApi.join(home, ".harmonybrew", "bin"));
        add(pathApi.join(home, "npm", "bin"));
        add(pathApi.join(home, "bin"));
      }
    }
  }

  // 4. POSIX CLI 专属补充目录
  if (home) {
    if (id === "claude-code") {
      add(pathApi.join(home, ".claude", "local"));
      add(pathApi.join(home, ".claude", "local", "node_modules", ".bin"));
    } else if (id === "antigravity") {
      add(pathApi.join(home, ".antigravity", "bin"));
      add(pathApi.join(home, ".gemini", "antigravity-cli", "bin"));
    }

    // 5. 版本管理器 Node bin（有界 semver 倒序）
    for (const dir of listVersionManagerBinDirs(pathApi.join(home, ".nvm", "versions", "node"), ["bin"], pathApi)) {
      add(dir);
    }
    for (const dir of listVersionManagerBinDirs(pathApi.join(home, ".fnm", "node-versions"), ["installation", "bin"], pathApi)) {
      add(dir);
    }
    if (platform === "darwin") {
      for (const dir of listVersionManagerBinDirs(
        pathApi.join(home, "Library", "Application Support", "fnm", "node-versions"),
        ["installation", "bin"],
        pathApi,
      )) {
        add(dir);
      }
    }
    for (const dir of listVersionManagerBinDirs(
      pathApi.join(home, ".local", "share", "mise", "installs", "node"),
      ["bin"],
      pathApi,
    )) {
      add(dir);
    }
  }

  return dirs;
}

/**
 * 统一本机 CLI 只读发现引擎（仅 statSync + X_OK，不执行 shell rc，不拉起子进程）。
 */
export function discoverLocalCli(
  id: DiscoverableCliId,
  options: DiscoverCliOptions = {},
): CliDiscoveryResult {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const nodeExecPath = options.nodeExecPath ?? process.execPath;
  const spec = CLI_SPECS[id];
  const configured = env[spec.envVar]?.trim();

  const home = resolveHomeDirectory(env) ?? "";
  const cacheKey = [
    id,
    platform,
    arch,
    nodeExecPath,
    configured ?? "",
    env.PATH ?? env.Path ?? "",
    home,
    env.APPDATA?.trim() ?? "",
    env.LOCALAPPDATA?.trim() ?? "",
  ].join("\0");

  const now = Date.now();
  if (!options.bypassCache) {
    const cached = discoveryCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      if (!cached.result.executable || isExistingExecutableFile(cached.result.executable, platform)) {
        return cached.result;
      }
      discoveryCache.delete(cacheKey);
    }
  }

  let warning: string | undefined;
  let result: CliDiscoveryResult | undefined;

  // 1. 显式环境变量（必须校验可执行性，失效告警并回退）
  if (configured && configured.toLowerCase() !== spec.defaultCommand) {
    const verified = resolveConfiguredEnvCommand(configured, env, platform);
    if (verified) {
      result = { id, executable: verified, source: "env" };
    } else {
      warnInvalidEnvCommandOnce(spec.envVar, configured);
      warning = `${spec.envVar} 指向的命令无效或不可执行，已回退扫描: ${configured}`;
    }
  }

  // 2. PATH + Node 同级 bin + 常见包管理器/官方/版本管理器目录
  if (!result) {
    const dirs = buildSearchDirectories(id, env, platform, nodeExecPath);
    const names = platform === "win32" ? spec.winNames : spec.posixNames;
    let executable = findCommandInDirectories(dirs, names, platform);
    if (!executable && id === "codex" && home) {
      executable = findVsCodeExtensionCodex(home, platform, arch);
    }
    result = executable
      ? { id, executable, source: "system", ...(warning ? { warning } : {}) }
      : { id, source: "none", ...(warning ? { warning } : {}) };
  }

  if (discoveryCache.size >= MAX_CLI_DISCOVERY_CACHE_ENTRIES) {
    const oldestKey = discoveryCache.keys().next().value;
    if (oldestKey !== undefined) discoveryCache.delete(oldestKey);
  }
  discoveryCache.set(cacheKey, {
    result,
    expiresAt: now + CLI_DISCOVERY_CACHE_TTL_MS,
  });
  return result;
}

export function discoverAllLocalClis(
  options: DiscoverCliOptions = {},
): Record<DiscoverableCliId, CliDiscoveryResult> {
  return {
    codex: discoverLocalCli("codex", options),
    "claude-code": discoverLocalCli("claude-code", options),
    antigravity: discoverLocalCli("antigravity", options),
  };
}
