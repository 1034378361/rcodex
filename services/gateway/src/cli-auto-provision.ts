import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ProviderConfigSummary, ProviderType } from "./provider-config.js";
import type { UnifiedProviderConfigService } from "./unified-provider-config-service.js";

export type AutoProvisionCliId = "codex" | "claude-code" | "antigravity";

export interface CliAutoProvisionEntry {
  status: "provisioned" | "dismissed";
  providerId?: string;
  provisionedAt?: string;
  dismissedAt?: string;
  reason?: "auto_discovered" | "user_preexisting" | "user_explicit" | "user_deleted" | "user_disabled";
}

export interface CliAutoProvisionState {
  version: 1;
  entries: Partial<Record<AutoProvisionCliId, CliAutoProvisionEntry>>;
}

export interface CliProvisionAvailability {
  codex: boolean;
  "claude-code": boolean;
  antigravity: boolean;
}

export interface NewlyProvisionedCli {
  runtimeId: AutoProvisionCliId;
  providerId: string;
  displayName: string;
}

export interface CliAutoProvisionServiceOptions {
  stateFilePath: string;
  unifiedProviderService: UnifiedProviderConfigService;
  now?: () => Date;
}

const VALID_AUTO_PROVISION_IDS = new Set<string>(["codex", "claude-code", "antigravity"]);

export function isAutoProvisionCliId(value: string): value is AutoProvisionCliId {
  return VALID_AUTO_PROVISION_IDS.has(value);
}

function defaultDisplayNameForCli(id: AutoProvisionCliId): string {
  if (id === "codex") return "Codex 官方";
  if (id === "claude-code") return "Claude Code";
  return "Antigravity CLI";
}

function emptyState(): CliAutoProvisionState {
  return { version: 1, entries: {} };
}

function normalizeEntry(raw: unknown): CliAutoProvisionEntry | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  if (record.status !== "provisioned" && record.status !== "dismissed") return undefined;
  const entry: CliAutoProvisionEntry = { status: record.status };
  if (typeof record.providerId === "string" && record.providerId.trim()) {
    entry.providerId = record.providerId.trim();
  }
  if (typeof record.provisionedAt === "string" && record.provisionedAt.trim()) {
    entry.provisionedAt = record.provisionedAt.trim();
  }
  if (typeof record.dismissedAt === "string" && record.dismissedAt.trim()) {
    entry.dismissedAt = record.dismissedAt.trim();
  }
  if (
    record.reason === "auto_discovered"
    || record.reason === "user_preexisting"
    || record.reason === "user_explicit"
    || record.reason === "user_deleted"
    || record.reason === "user_disabled"
  ) {
    entry.reason = record.reason;
  }
  return entry;
}

function normalizeState(raw: unknown): CliAutoProvisionState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyState();
  const entriesRaw = (raw as { entries?: unknown }).entries;
  if (!entriesRaw || typeof entriesRaw !== "object" || Array.isArray(entriesRaw)) return emptyState();
  const entries: Partial<Record<AutoProvisionCliId, CliAutoProvisionEntry>> = {};
  for (const id of ["codex", "claude-code", "antigravity"] as const) {
    const normalized = normalizeEntry((entriesRaw as Record<string, unknown>)[id]);
    if (normalized) entries[id] = normalized;
  }
  return { version: 1, entries };
}

/**
 * 本机 CLI 首启幂等自动装配与“删禁绝不复活”墓碑服务。
 * 墓碑独立原子落盘于 <dataDir>/cli-auto-provision.json (0o600)，不侵入 providers.json。
 */
export class CliAutoProvisionService {
  private readonly stateFilePath: string;
  private readonly unifiedProviderService: UnifiedProviderConfigService;
  private readonly now: () => Date;
  private state: CliAutoProvisionState;

  constructor(options: CliAutoProvisionServiceOptions) {
    this.stateFilePath = options.stateFilePath;
    this.unifiedProviderService = options.unifiedProviderService;
    this.now = options.now ?? (() => new Date());
    this.state = this.loadStateSync();
  }

  private loadStateSync(): CliAutoProvisionState {
    try {
      const raw = JSON.parse(fs.readFileSync(this.stateFilePath, "utf8")) as unknown;
      return normalizeState(raw);
    } catch {
      return emptyState();
    }
  }

  private persistStateSync(): void {
    const dir = path.dirname(this.stateFilePath);
    fs.mkdirSync(dir, { recursive: true });
    const tempPath = path.join(dir, `.${path.basename(this.stateFilePath)}.${process.pid}.${randomUUID()}.tmp`);
    try {
      fs.writeFileSync(tempPath, `${JSON.stringify(this.state, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
      fs.renameSync(tempPath, this.stateFilePath);
    } finally {
      try {
        fs.rmSync(tempPath, { force: true });
      } catch {
        // 忽略临时文件清理异常。
      }
    }
  }

  getState(): CliAutoProvisionState {
    return {
      version: 1,
      entries: { ...this.state.entries },
    };
  }

  getEntry(id: AutoProvisionCliId): CliAutoProvisionEntry | undefined {
    const entry = this.state.entries[id];
    return entry ? { ...entry } : undefined;
  }

  isDismissed(id: AutoProvisionCliId): boolean {
    return this.state.entries[id]?.status === "dismissed";
  }

  getAutoProvisionStatus(id: AutoProvisionCliId): "provisioned" | "dismissed" | "pending" {
    const entry = this.state.entries[id];
    if (entry?.status === "dismissed") return "dismissed";
    if (entry?.status === "provisioned" || this.unifiedProviderService.findFirstByType(id)) {
      return "provisioned";
    }
    return "pending";
  }

  markDismissed(
    id: AutoProvisionCliId,
    providerId: string | undefined,
    reason: "user_deleted" | "user_disabled",
  ): void {
    this.state.entries[id] = {
      status: "dismissed",
      ...(providerId ? { providerId } : {}),
      dismissedAt: this.now().toISOString(),
      reason,
    };
    this.persistStateSync();
  }

  markProvisioned(
    id: AutoProvisionCliId,
    providerId: string,
    reason: "auto_discovered" | "user_preexisting" | "user_explicit",
  ): void {
    this.state.entries[id] = {
      status: "provisioned",
      providerId,
      provisionedAt: this.now().toISOString(),
      reason,
    };
    this.persistStateSync();
  }

  /**
   * 安装 UnifiedProviderConfigService 生命周期钩子：用户删除或禁用三类 CLI 模型源时立即写墓碑。
   */
  attachProviderLifecycleHooks(): () => void {
    return this.unifiedProviderService.registerLifecycleListener({
      onDeleted: (provider) => {
        if (isAutoProvisionCliId(provider.type)) {
          this.markDismissed(provider.type, provider.id, "user_deleted");
        }
      },
      onDisabled: (provider) => {
        if (isAutoProvisionCliId(provider.type)) {
          this.markDismissed(provider.type, provider.id, "user_disabled");
        }
      },
    });
  }

  /**
   * 幂等自动装配：仅对“无墓碑且无同类型既有模型源且运行时已就绪”的 CLI 建默认模型源，绝不复活已删禁项。
   */
  provisionAvailableClis(
    availability: Partial<CliProvisionAvailability>,
  ): NewlyProvisionedCli[] {
    const newlyProvisioned: NewlyProvisionedCli[] = [];
    let stateDirty = false;

    for (const id of ["codex", "claude-code", "antigravity"] as const) {
      if (availability[id] === undefined) continue;
      const existingEntry = this.state.entries[id];
      if (existingEntry?.status === "dismissed" || existingEntry?.status === "provisioned") {
        continue;
      }

      const existingProvider = this.unifiedProviderService.findFirstByType(id);
      if (existingProvider) {
        this.state.entries[id] = {
          status: "provisioned",
          providerId: existingProvider.id,
          provisionedAt: this.now().toISOString(),
          reason: "user_preexisting",
        };
        stateDirty = true;
        continue;
      }

      if (!availability[id]) continue;

      try {
        const created = this.createDefaultProviderForCli(id);
        this.state.entries[id] = {
          status: "provisioned",
          providerId: created.id,
          provisionedAt: this.now().toISOString(),
          reason: "auto_discovered",
        };
        stateDirty = true;
        newlyProvisioned.push({
          runtimeId: id,
          providerId: created.id,
          displayName: created.displayName,
        });
      } catch (error) {
        console.warn(
          `[cli-auto-provision] 自动装配 ${id} 模型源跳过:`,
          error instanceof Error ? error.message : String(error),
        );
      }
    }

    if (stateDirty) {
      this.persistStateSync();
    }
    return newlyProvisioned;
  }

  /**
   * 用户显式点击「接入模型源」：清除 dismissed 墓碑并幂等创建默认模型源。
   */
  provisionExplicit(
    id: AutoProvisionCliId,
    isReady: boolean,
  ): { created: boolean; provider: ProviderConfigSummary } {
    if (!isReady) {
      throw new Error("runtime_not_ready");
    }
    const existing = this.unifiedProviderService.findFirstByType(id);
    if (existing) {
      this.markProvisioned(id, existing.id, "user_explicit");
      // 命中已被禁用的旧模型源时同步重新启用，确保显式接入立即可用。
      const provider = existing.enabled
        ? this.unifiedProviderService.get(existing.id)
        : this.unifiedProviderService.save(existing.id, { enabled: true });
      if (!provider) throw new Error("provider_not_found");
      return { created: false, provider };
    }
    const created = this.createDefaultProviderForCli(id);
    this.markProvisioned(id, created.id, "user_explicit");
    return { created: true, provider: created };
  }

  private createDefaultProviderForCli(id: AutoProvisionCliId): ProviderConfigSummary {
    const displayName = defaultDisplayNameForCli(id);
    return this.unifiedProviderService.create({
      type: id as ProviderType,
      displayName,
      enabled: true,
    });
  }
}
