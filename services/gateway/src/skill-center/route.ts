import {relaySkills} from "./relay-market-skill-service.js"
import { GitPluginInstallError } from "../user-plugins/git-installer.js";
import { PluginNetworkGuardError } from "../user-plugins/network-guard.js";
import { UserPluginActionError } from "../user-plugins/manager.js";
import {
  parseSkillArchiveBundle,
  parseSkillFolderBundle,
  SkillBundlePreviewStore,
  type FolderUploadFileInput,
} from "./bundle-importer.js";
import {
  SKILL_CENTER_MAX_MCPS,
  SKILL_CENTER_MAX_SKILLS,
  SkillCenterActionError,
  type SkillBindings,
  type SkillCenterManager,
} from "./manager.js";
import type { SkillMarketplaceService } from "./marketplace-service.js";
import {
  parseMarketplaceCategory,
  parseMarketplaceRole,
} from "./marketplace-types.js";

export interface SkillCenterRouteRequest {
  method: string;
  pathname: string;
  searchParams?: URLSearchParams;
  body?: unknown;
  rawBody?: Buffer;
  contentType?: string;
  bundleFileName?: string;
}

export interface SkillCenterRouteResult {
  statusCode: number;
  body: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new SkillCenterActionError(400, "skill_center_path_invalid", "请求路径编码无效");
  }
}

function toErrorResult(error: unknown): SkillCenterRouteResult {
  if (error instanceof SkillCenterActionError || error instanceof UserPluginActionError) {
    return {
      statusCode: error.statusCode,
      body: {
        ok: false,
        error: error.code,
        message: error.message,
        ...(error.details ?? {}),
      },
    };
  }
  if (error instanceof GitPluginInstallError || error instanceof PluginNetworkGuardError) {
    return {
      statusCode: error.statusCode,
      body: {
        ok: false,
        error: error.code,
        message: error.message,
      },
    };
  }
  return {
    statusCode: 500,
    body: {
      ok: false,
      error: "skill_center_internal_error",
      message: error instanceof Error ? error.message : String(error),
    },
  };
}

export function isAuthenticatedSkillCenterRoute(pathname: string): boolean {
  return pathname.startsWith("/skills/market/relay/") || pathname === "/skill-center" || pathname.startsWith("/skill-center/");
}

/**
 * `/skill-center/*` REST API 处理器（Skills CRUD、本机存量扫描与默认 move 纳管、投影对账、MCP CRUD、V1 插件原子迁移）。
 */
export class SkillCenterRouteService {
  private readonly relay?:ReturnType<typeof relaySkills>
  private readonly bundlePreviews = new SkillBundlePreviewStore();
  constructor(
    private readonly manager: SkillCenterManager,
    private readonly marketplace?: SkillMarketplaceService,
    market?:import("../templates/market-service.js").MarketService,
  ) {if(market)this.relay=relaySkills(market,manager)}

  async handle(request: SkillCenterRouteRequest): Promise<SkillCenterRouteResult | undefined> {
    if (!isAuthenticatedSkillCenterRoute(request.pathname)) return undefined;
    try {
      return await this.handleInternal(request);
    } catch (error) {
      return toErrorResult(error);
    }
  }

  private async handleInternal(request: SkillCenterRouteRequest): Promise<SkillCenterRouteResult> {
    const { method, pathname } = request;
    const relayPath=/^\/(?:skill-center\/)?skills\/market\/relay\/(.+)$/.exec(pathname)
    if(relayPath&&this.relay)return this.relay.handle(method,relayPath[1],request.searchParams??new URLSearchParams(),isRecord(request.body)?request.body:{})

    if (pathname === "/skill-center/skills" && method === "GET") {
      const items = await this.manager.listSkills();
      return {
        statusCode: 200,
        body: {
          ok: true,
          skillsDir: this.manager.skillsDir,
          maxSkills: SKILL_CENTER_MAX_SKILLS,
          items,
        },
      };
    }

    if (pathname === "/skill-center/skills" && method === "POST") {
      const body = isRecord(request.body) ? request.body : {};
      const item = await this.manager.createSkill({
        id: typeof body.id === "string" ? body.id : "",
        name: typeof body.name === "string" ? body.name : "",
        description: typeof body.description === "string" ? body.description : undefined,
        markdown: typeof body.markdown === "string" ? body.markdown : undefined,
        repoUrl: typeof body.repoUrl === "string" ? body.repoUrl : undefined,
        gitRef: typeof body.gitRef === "string" ? body.gitRef : undefined,
        ref: typeof body.ref === "string" ? body.ref : undefined,
        subdir: typeof body.subdir === "string" ? body.subdir : undefined,
        enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
        bindings: isRecord(body.bindings) ? (body.bindings as unknown as SkillBindings) : undefined,
      });
      return { statusCode: 201, body: { ok: true, item } };
    }

    if (pathname === "/skill-center/local-candidates" && method === "GET") {
      const refreshParam =
        request.searchParams?.get("refresh") ?? request.searchParams?.get("forceRefresh");
      const forceRefresh = refreshParam === "1" || refreshParam === "true";
      const items = await this.manager.listLocalCandidates({ forceRefresh });
      return {
        statusCode: 200,
        body: {
          ok: true,
          items,
        },
      };
    }

    if (pathname === "/skill-center/adopt" && method === "POST") {
      const body = isRecord(request.body) ? request.body : {};
      const mode =
        body.mode === undefined
          ? undefined
          : (body.mode as "move" | "copy");
      const result = await this.manager.adoptLocalSkill({
        sourcePath: typeof body.sourcePath === "string" ? body.sourcePath : "",
        id: typeof body.id === "string" ? body.id : undefined,
        mode,
        name: typeof body.name === "string" ? body.name : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
        bindings: isRecord(body.bindings) ? (body.bindings as unknown as SkillBindings) : undefined,
      });
      return { statusCode: 201, body: result };
    }

    if (pathname === "/skill-center/projections/sync" && method === "POST") {
      const body = isRecord(request.body) ? request.body : {};
      const runtime = typeof body.runtime === "string" ? body.runtime : undefined;
      const result = await this.manager.syncProjections({ runtime });
      return { statusCode: 200, body: result };
    }

    if (pathname === "/skill-center/skills/bundle/preview" && method === "POST") {
      const contentType = (request.contentType ?? "").toLowerCase();
      const isBinaryUpload =
        Buffer.isBuffer(request.rawBody)
        && (
          contentType.includes("application/octet-stream")
          || contentType.includes("application/zip")
          || contentType.includes("application/gzip")
          || contentType.includes("application/x-gzip")
          || contentType.includes("application/x-tar")
          || !contentType.includes("application/json")
        );

      const parsed = isBinaryUpload
        ? await parseSkillArchiveBundle(request.rawBody!, request.bundleFileName)
        : (() => {
            const body = isRecord(request.body) ? request.body : {};
            if (body.mode !== "files" || !Array.isArray(body.files)) {
              throw new SkillCenterActionError(
                400,
                "skill_bundle_invalid_request",
                "请上传压缩包或提供 mode=\"files\" 的文件夹上传载荷",
              );
            }
            return parseSkillFolderBundle({
              rootName: typeof body.rootName === "string" ? body.rootName : undefined,
              files: body.files as FolderUploadFileInput[],
            });
          })();

      const cached = this.bundlePreviews.put(parsed);
      const conflict = await this.manager.hasSkillId(parsed.suggestedId);
      return {
        statusCode: 200,
        body: {
          ok: true,
          previewToken: cached.previewToken,
          expiresAt: new Date(cached.expiresAtMs).toISOString(),
          suggestedId: parsed.suggestedId,
          name: parsed.name,
          description: parsed.description,
          conflict,
          summary: {
            totalFiles: parsed.fileEntries.length,
            totalBytes: parsed.totalBytes,
            scriptCount: parsed.scriptCount,
            skippedJunkCount: parsed.skippedJunkCount,
          },
          files: parsed.fileEntries,
          requiresRiskAck: parsed.requiresRiskAck,
          ...(parsed.riskAckToken ? { riskAckToken: parsed.riskAckToken } : {}),
          riskFlags: parsed.riskFlags,
        },
      };
    }

    if (pathname === "/skill-center/skills/bundle/commit" && method === "POST") {
      const body = isRecord(request.body) ? request.body : {};
      const previewToken = typeof body.previewToken === "string" ? body.previewToken.trim() : "";
      const cached = previewToken ? this.bundlePreviews.get(previewToken) : undefined;
      if (!cached) {
        throw new SkillCenterActionError(
          404,
          "skill_bundle_preview_expired",
          "预检会话已过期或不存在，请重新上传技能包",
        );
      }

      if (cached.parsed.requiresRiskAck) {
        const ackOk =
          body.acknowledgeRisks === true
          && typeof body.riskAckToken === "string"
          && body.riskAckToken === cached.parsed.riskAckToken;
        if (!ackOk) {
          throw new SkillCenterActionError(
            400,
            "skill_bundle_risk_ack_required",
            "该技能包包含脚本或风险提示，请先阅读并确认风险后再导入",
          );
        }
      }

      const targetId = typeof body.id === "string" && body.id.trim() ? body.id.trim() : cached.parsed.suggestedId;
      const targetName = typeof body.name === "string" && body.name.trim() ? body.name.trim() : cached.parsed.name;
      const targetDescription =
        typeof body.description === "string" ? body.description : cached.parsed.description;

      // 单飞锁：并发双提交同一 previewToken 直接返回 409，防止落盘前重入写入两份不同 ID 技能。
      if (cached.committing) {
        throw new SkillCenterActionError(
          409,
          "skill_bundle_commit_in_progress",
          "该预检技能包正在导入提交中，请勿重复提交",
        );
      }
      cached.committing = true;
      try {
        // 落盘成功才作废 previewToken；任何失败分支复位 committing 并保留 token 供原地改名重提。
        const item = await this.manager.createSkill({
          id: targetId,
          name: targetName,
          description: targetDescription,
          markdown: cached.parsed.markdown,
          bundle: cached.parsed.files,
          source: "imported",
          enabled: typeof body.enabled === "boolean" ? body.enabled : true,
          bindings: isRecord(body.bindings) ? (body.bindings as unknown as SkillBindings) : undefined,
        });
        this.bundlePreviews.delete(previewToken);
        return { statusCode: 201, body: { ok: true, item } };
      } catch (error) {
        cached.committing = false;
        throw error;
      }
    }

    const skillFilesContentMatch = pathname.match(/^\/skill-center\/skills\/([^/]+)\/files\/content$/);
    if (skillFilesContentMatch && method === "GET") {
      const id = decodeSegment(skillFilesContentMatch[1]!);
      const relativePath = request.searchParams?.get("path") ?? "";
      const file = await this.manager.readSkillFileContent(id, relativePath);
      return {
        statusCode: 200,
        body: {
          ok: true,
          ...file,
        },
      };
    }

    const skillFilesMatch = pathname.match(/^\/skill-center\/skills\/([^/]+)\/files$/);
    if (skillFilesMatch && method === "GET") {
      const id = decodeSegment(skillFilesMatch[1]!);
      const listing = await this.manager.listSkillFiles(id);
      return {
        statusCode: 200,
        body: {
          ok: true,
          ...listing,
        },
      };
    }

    const skillMatch = pathname.match(/^\/skill-center\/skills\/([^/]+)$/);
    if (skillMatch) {
      const id = decodeSegment(skillMatch[1]!);
      if (method === "PUT" || method === "PATCH") {
        const body = isRecord(request.body) ? request.body : {};
        const item = await this.manager.updateSkill(id, {
          name: typeof body.name === "string" ? body.name : undefined,
          description: typeof body.description === "string" ? body.description : undefined,
          enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
          markdown: typeof body.markdown === "string" ? body.markdown : undefined,
          gitRef: typeof body.gitRef === "string" ? body.gitRef : undefined,
          ref: typeof body.ref === "string" ? body.ref : undefined,
          bindings: isRecord(body.bindings) ? (body.bindings as unknown as SkillBindings) : undefined,
        });
        return { statusCode: 200, body: { ok: true, item } };
      }
      if (method === "DELETE") {
        const res = await this.manager.deleteSkill(id);
        return { statusCode: 200, body: res };
      }
    }

    if (pathname === "/skill-center/mcp-servers" && method === "GET") {
      const items = await this.manager.listMcpServers();
      return {
        statusCode: 200,
        body: {
          ok: true,
          maxServers: SKILL_CENTER_MAX_MCPS,
          items,
        },
      };
    }

    if (pathname === "/skill-center/mcp-servers" && method === "POST") {
      const body = isRecord(request.body) ? request.body : {};
      const item = await this.manager.createMcpServer({
        id: typeof body.id === "string" ? body.id : "",
        name: typeof body.name === "string" ? body.name : "",
        transport: body.transport,
        command: body.command,
        args: body.args,
        cwd: body.cwd,
        env: body.env,
        url: body.url,
        headers: body.headers,
        secrets: isRecord(body.secrets) ? body.secrets : undefined,
        enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
        runtimes: body.runtimes,
      });
      return { statusCode: 201, body: { ok: true, item } };
    }

    const mcpTestMatch = pathname.match(/^\/skill-center\/mcp-servers\/([^/]+)\/test$/);
    if (mcpTestMatch && method === "POST") {
      const id = decodeSegment(mcpTestMatch[1]!);
      const result = await this.manager.testMcpServer(id);
      return { statusCode: 200, body: { ...result } };
    }

    const mcpMatch = pathname.match(/^\/skill-center\/mcp-servers\/([^/]+)$/);
    if (mcpMatch) {
      const id = decodeSegment(mcpMatch[1]!);
      if (method === "PUT" || method === "PATCH") {
        const body = isRecord(request.body) ? request.body : {};
        const clearSecrets = Array.isArray(body.clearSecrets)
          ? body.clearSecrets.filter((v): v is string => typeof v === "string")
          : undefined;
        const item = await this.manager.updateMcpServer(id, {
          name: typeof body.name === "string" ? body.name : undefined,
          transport: body.transport,
          command: body.command,
          args: body.args,
          cwd: body.cwd,
          env: body.env,
          url: body.url,
          headers: body.headers,
          secrets: isRecord(body.secrets) ? body.secrets : undefined,
          clearSecrets,
          enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
          runtimes: body.runtimes,
        });
        return { statusCode: 200, body: { ok: true, item } };
      }
      if (method === "DELETE") {
        const res = await this.manager.deleteMcpServer(id);
        return { statusCode: 200, body: res };
      }
    }

    const migrateMatch = pathname.match(/^\/skill-center\/migrate-from-plugin\/([^/]+)$/);
    if (migrateMatch && method === "POST") {
      const pluginId = decodeSegment(migrateMatch[1]!);
      const body = isRecord(request.body) ? request.body : {};
      const result = await this.manager.migrateFromPlugin(pluginId, {
        skills: typeof body.skills === "boolean" ? body.skills : undefined,
        mcpServers: typeof body.mcpServers === "boolean" ? body.mcpServers : undefined,
      });
      return { statusCode: 200, body: result };
    }

    if (pathname.startsWith("/skill-center/marketplace/") || pathname === "/skill-center/marketplace") {
      if (!this.marketplace) {
        throw new SkillCenterActionError(503, "skill_marketplace_unavailable", "技能市场服务未启用");
      }
      return this.handleMarketplaceRoute(request, this.marketplace);
    }

    return {
      statusCode: 404,
      body: { ok: false, error: "skill_center_route_not_found", message: "未匹配的技能中心接口路径" },
    };
  }

  private async handleMarketplaceRoute(
    request: SkillCenterRouteRequest,
    marketplace: SkillMarketplaceService,
  ): Promise<SkillCenterRouteResult> {
    const { method, pathname, searchParams } = request;
    const parseIntParam = (key: string): number | undefined => {
      const raw = searchParams?.get(key);
      if (!raw || !raw.trim()) return undefined;
      const num = Number(raw);
      return Number.isFinite(num) ? Math.floor(num) : undefined;
    };
    const parseCsvParam = (key: string): string[] | undefined => {
      const raw = searchParams?.get(key);
      if (!raw || !raw.trim()) return undefined;
      const list = raw.split(",").map((s) => s.trim()).filter(Boolean);
      return list.length > 0 ? list : undefined;
    };

    const sourcesPath = "/skill-center/marketplace/sources";
    if (pathname === sourcesPath) {
      if (method === "GET") return { statusCode: 200, body: await marketplace.listSources() };
      if (method === "POST") return { statusCode: 201, body: await marketplace.addSource(isRecord(request.body) ? request.body : {}) };
    }
    if (pathname === sourcesPath + "/refresh" && method === "POST") {
      return { statusCode: 200, body: await marketplace.refreshSources() };
    }
    const sourceMatch = pathname.match(/^\/skill-center\/marketplace\/sources\/([^/]+)(\/refresh)?$/);
    if (sourceMatch) {
      const id = decodeSegment(sourceMatch[1]);
      if (sourceMatch[2] && method === "POST") {
        return { statusCode: 200, body: await marketplace.refreshSources(id, searchParams?.get("strict") === "1") };
      }
      if (!sourceMatch[2] && method === "DELETE") return { statusCode: 200, body: await marketplace.changeSource(id) };
      if (!sourceMatch[2] && method === "PATCH") {
        if (!isRecord(request.body)) throw new SkillCenterActionError(400, "marketplace_source_invalid", "请提供来源配置");
        return { statusCode: 200, body: await marketplace.changeSource(id, request.body) };
      }
    }

    if (pathname === "/skill-center/marketplace/skills" && method === "GET") {
      const trustRaw = searchParams?.get("trustLevel")?.trim().toLowerCase();
      const domainRaw = searchParams?.get("domain")?.trim().toLowerCase();
      const sortRaw = searchParams?.get("sort")?.trim().toLowerCase();
      const refreshRaw = searchParams?.get("refresh");
      const result = await marketplace.listSkills({
        sourceId: searchParams?.get("sourceId")?.trim() || undefined,
        domain: domainRaw === "office" || domainRaw === "dev" ? domainRaw : "all",
        q: searchParams?.get("q") ?? undefined,
        category: parseMarketplaceCategory(searchParams?.get("category")),
        role: parseMarketplaceRole(searchParams?.get("role")),
        trustLevel:
          trustRaw === "verified" || trustRaw === "community" || trustRaw === "custom" ? trustRaw : "all",
        sort:
          sortRaw === "popular" || sortRaw === "latest" ? sortRaw : "recommended",
        page: parseIntParam("page"),
        pageSize: parseIntParam("pageSize"),
        botId: searchParams?.get("botId")?.trim() || undefined,
        refresh: refreshRaw === "1" || refreshRaw === "true",
      });
      return { statusCode: 200, body: { ...result } };
    }

    if (pathname === "/skill-center/marketplace/recommend" && method === "GET") {
      const result = await marketplace.recommendSkills({
        botId: searchParams?.get("botId")?.trim() || undefined,
        name: searchParams?.get("name") ?? undefined,
        description: searchParams?.get("description") ?? undefined,
        tags: parseCsvParam("tags"),
        roleTemplateId: searchParams?.get("roleTemplateId")?.trim() || undefined,
        recommendedSkills: parseCsvParam("recommendedSkills"),
        limit: parseIntParam("limit"),
      });
      return { statusCode: 200, body: { ...result } };
    }

    if (pathname === "/skill-center/marketplace/packs" && method === "GET") {
      const result = await marketplace.listPacks(searchParams?.get("botId")?.trim() || undefined);
      return { statusCode: 200, body: { ...result } };
    }

    const packInstallMatch = pathname.match(/^\/skill-center\/marketplace\/packs\/([^/]+)\/install$/);
    if (packInstallMatch && method === "POST") {
      const packId = decodeSegment(packInstallMatch[1]!);
      const body = isRecord(request.body) ? request.body : {};
      const result = await marketplace.startPackInstall(packId, {
        bindBotIds: Array.isArray(body.bindBotIds) ? body.bindBotIds.map(String) : undefined,
        skillIds: Array.isArray(body.skillIds) ? body.skillIds.map(String) : undefined,
      });
      return { statusCode: 202, body: { ...result } };
    }

    const jobMatch = pathname.match(/^\/skill-center\/marketplace\/jobs\/([^/]+)$/);
    if (jobMatch && method === "GET") {
      const jobId = decodeSegment(jobMatch[1]!);
      const result = await marketplace.getJob(jobId);
      return { statusCode: 200, body: { ...result } };
    }

    if (pathname === "/skill-center/marketplace/updates" && method === "GET") {
      const refreshRaw = searchParams?.get("refresh");
      const result = await marketplace.checkUpdates(refreshRaw === "1" || refreshRaw === "true");
      return { statusCode: 200, body: { ...result } };
    }

    if (pathname === "/skill-center/marketplace/resolve" && method === "GET") {
      const ids = parseCsvParam("ids") ?? [];
      const result = await marketplace.resolveSkills(
        ids,
        searchParams?.get("botId")?.trim() || undefined,
      );
      return { statusCode: 200, body: { ...result } };
    }

    const previewMatch = pathname.match(/^\/skill-center\/marketplace\/skills\/([^/]+)\/preview$/);
    if (previewMatch && method === "GET") {
      const id = decodeSegment(previewMatch[1]!);
      const result = await marketplace.previewSkill(id);
      return { statusCode: 200, body: { ...result } };
    }

    const installMatch = pathname.match(/^\/skill-center\/marketplace\/skills\/([^/]+)\/install$/);
    if (installMatch && method === "POST") {
      const id = decodeSegment(installMatch[1]!);
      const body = isRecord(request.body) ? request.body : {};
      const strategy = body.conflictStrategy;
      if (strategy !== undefined && strategy !== "reject" && strategy !== "rename" && strategy !== "overwrite") {
        throw new SkillCenterActionError(400, "conflict_strategy_invalid", "冲突策略无效");
      }
      if (body.targetSkillId !== undefined && (strategy !== "rename" || typeof body.targetSkillId !== "string")) {
        throw new SkillCenterActionError(400, "skill_id_invalid", "仅并存安装允许指定技能 ID");
      }
      const result = await marketplace.installSkill(id, {
        conflictStrategy: strategy,
        targetSkillId: typeof body.targetSkillId === "string" ? body.targetSkillId : undefined,
        bindBotIds: Array.isArray(body.bindBotIds) ? body.bindBotIds.map(String) : undefined,
        bindings: isRecord(body.bindings) ? (body.bindings as unknown as Partial<SkillBindings>) : undefined,
      });
      return { statusCode: result.alreadyInstalled ? 200 : 201, body: { ...result } };
    }

    const updateMatch = pathname.match(/^\/skill-center\/marketplace\/skills\/([^/]+)\/update$/);
    if (updateMatch && method === "POST") {
      const id = decodeSegment(updateMatch[1]!);
      const result = await marketplace.updateSkill(id);
      return { statusCode: 200, body: { ...result } };
    }

    return {
      statusCode: 404,
      body: { ok: false, error: "skill_center_route_not_found", message: "未匹配的技能中心市场接口路径" },
    };
  }
}
