import type http from "node:http";
import path from "node:path";
import Busboy from "busboy";
import { JsonBodyReadError, readJsonBody } from "../http-json-body.js";
import { NO_STORE_HEADERS, writeJson } from "../routes/gateway-http-utils.js";
import type { CustomPetStore } from "./store.js";
import {
  CUSTOM_PET_DEFAULT_CHARACTER,
  CUSTOM_PET_MAX_COUNT,
  CUSTOM_PET_MAX_FILE_BYTES,
  CUSTOM_PET_MAX_PET_BYTES,
  CUSTOM_PET_MAX_ZIP_BYTES,
  CUSTOM_PET_PATCH_MAX_JSON_BYTES,
  CUSTOM_PET_STATES,
  CustomPetError,
  isCustomPetState,
  isPetAspectRatio,
  type CustomPetState,
  type PetAspectRatio,
} from "./types.js";

export interface CustomPetCharacterBridge {
  getActivePetCharacter(): string;
  resetActivePetCharacterIfMatches(petId: string): Promise<{
    reset: boolean;
    activeCharacter: string;
  }>;
}

export interface CustomPetRouteContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  method: string;
  pathname: string;
  authorized: boolean;
  store: CustomPetStore;
  characterBridge?: CustomPetCharacterBridge;
}

interface ParsedMultipartFile {
  fieldName: string;
  filename: string;
  buffer: Buffer;
}

interface ParsedMultipartPayload {
  fields: Record<string, string>;
  files: ParsedMultipartFile[];
}

export function isCustomPetsRoute(pathname: string): boolean {
  return pathname === "/custom-pets" || pathname.startsWith("/custom-pets/");
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new CustomPetError(400, "custom_pet_invalid_path", "URL 路径参数编码非法");
  }
}

function ifNoneMatchHits(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  const normalizedEtag = etag.replace(/^W\//, "");
  return header.split(",").some((part) => {
    const candidate = part.trim();
    return candidate === "*" || candidate.replace(/^W\//, "") === normalizedEtag;
  });
}

/** 使用 busboy 流式解析 multipart/form-data，触发文件大小上限时立即断流返回 413。 */
function parseMultipartRequest(
  req: http.IncomingMessage,
  options: {
    maxFileBytes: number;
    maxTotalBytes: number;
    maxFiles: number;
    tooLargeCode: string;
    tooLargeMessage: string;
  },
): Promise<ParsedMultipartPayload> {
  const contentType = req.headers["content-type"] ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    return Promise.reject(
      new CustomPetError(400, "custom_pet_invalid_content_type", "请求必须为 multipart/form-data"),
    );
  }

  return new Promise<ParsedMultipartPayload>((resolve, reject) => {
    const fields: Record<string, string> = {};
    const files: ParsedMultipartFile[] = [];
    let totalBytes = 0;
    let settled = false;

    let parser: ReturnType<typeof Busboy>;
    try {
      parser = Busboy({
        headers: req.headers,
        defParamCharset: "utf8",
        limits: {
          files: options.maxFiles,
          fileSize: options.maxFileBytes,
          fields: 32,
          fieldSize: 32 * 1024,
        },
      });
    } catch {
      reject(new CustomPetError(400, "custom_pet_invalid_multipart", "multipart 请求头格式非法"));
      return;
    }

    const cleanup = () => {
      req.off("aborted", onAborted);
      req.off("error", onReqError);
    };

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      queueMicrotask(() => {
        req.unpipe(parser);
        parser.destroy();
        req.resume();
        reject(error);
      });
    };

    const onAborted = () => fail(new CustomPetError(400, "custom_pet_upload_aborted", "上传已中断"));
    const onReqError = (err: Error) =>
      fail(new CustomPetError(400, "custom_pet_upload_error", err.message));

    req.once("aborted", onAborted);
    req.once("error", onReqError);

    parser.on("field", (name, value) => {
      if (settled) return;
      fields[name] = value;
    });

    parser.on("file", (fieldName, stream, info) => {
      if (settled) {
        stream.resume();
        return;
      }
      const chunks: Buffer[] = [];
      let fileExceeded = false;

      stream.on("data", (chunk: Buffer) => {
        if (settled || fileExceeded) return;
        totalBytes += chunk.byteLength;
        if (totalBytes > options.maxTotalBytes) {
          fileExceeded = true;
          stream.resume();
          fail(
            new CustomPetError(
              413,
              "custom_pet_size_exceeded",
              `上传总大小不能超过 ${Math.floor(options.maxTotalBytes / (1024 * 1024))} MB`,
            ),
          );
          return;
        }
        chunks.push(chunk);
      });

      stream.on("limit", () => {
        fileExceeded = true;
        stream.resume();
        fail(new CustomPetError(413, options.tooLargeCode, options.tooLargeMessage));
      });

      stream.on("error", (err) => {
        fail(new CustomPetError(400, "custom_pet_upload_error", err.message));
      });

      stream.on("end", () => {
        if (settled || fileExceeded) return;
        files.push({
          fieldName,
          filename: info.filename || "",
          buffer: Buffer.concat(chunks),
        });
      });
    });

    parser.on("filesLimit", () => {
      fail(
        new CustomPetError(
          400,
          "custom_pet_too_many_files",
          `单次最多上传 ${options.maxFiles} 个文件`,
        ),
      );
    });

    parser.on("error", (err: unknown) => {
      const msg = err instanceof Error ? err.message : "multipart 解析失败";
      fail(new CustomPetError(400, "custom_pet_invalid_multipart", msg));
    });

    parser.on("finish", () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ fields, files });
    });

    req.pipe(parser);
  });
}

function deriveNameFallback(filename?: string): string {
  const base = path.basename(filename || "自定义宠物", path.extname(filename || "")).trim();
  const trimmed = Array.from(base.replace(/\s+/g, " ")).slice(0, 24).join("").trim();
  return trimmed || "自定义宠物";
}

function parseOptionalBubblesField(raw?: string): Record<string, unknown> | undefined {
  if (!raw || !raw.trim()) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new CustomPetError(400, "custom_pet_invalid_bubbles", "bubbles 字段必须为合法 JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new CustomPetError(400, "custom_pet_invalid_bubbles", "bubbles 字段必须为 JSON 对象");
  }
  return parsed as Record<string, unknown>;
}

function writeCustomPetError(res: http.ServerResponse, error: unknown): void {
  if (error instanceof CustomPetError) {
    writeJson(
      res,
      error.statusCode,
      {
        ok: false,
        error: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
      },
      NO_STORE_HEADERS,
    );
    return;
  }
  if (error instanceof JsonBodyReadError) {
    const statusCode = error.code === "request_body_too_large" ? 413 : 400;
    writeJson(
      res,
      statusCode,
      { ok: false, error: error.code, message: error.message },
      NO_STORE_HEADERS,
    );
    return;
  }
  const message = error instanceof Error ? error.message : "请求处理失败";
  writeJson(
    res,
    500,
    { ok: false, error: "custom_pet_internal_error", message },
    NO_STORE_HEADERS,
  );
}

/**
 * `/custom-pets` REST 路由处理器（所有端点强制 `authorizedAsUser`）。
 */
export async function handleCustomPetsRoute(ctx: CustomPetRouteContext): Promise<boolean> {
  const { req, res, method, pathname, authorized, store, characterBridge } = ctx;
  if (!isCustomPetsRoute(pathname)) return false;

  if (!authorized) {
    writeJson(res, 401, { ok: false, error: "unauthorized", message: "未授权访问" }, NO_STORE_HEADERS);
    return true;
  }

  const getActiveCharacter = () =>
    characterBridge?.getActivePetCharacter() ?? CUSTOM_PET_DEFAULT_CHARACTER;

  try {
    // 1. GET /custom-pets
    if (pathname === "/custom-pets" && method === "GET") {
      const items = await store.list();
      writeJson(
        res,
        200,
        {
          ok: true,
          maxCount: CUSTOM_PET_MAX_COUNT,
          maxFileBytes: CUSTOM_PET_MAX_FILE_BYTES,
          maxPetBytes: CUSTOM_PET_MAX_PET_BYTES,
          activeCharacter: getActiveCharacter(),
          items,
        },
        NO_STORE_HEADERS,
      );
      return true;
    }

    // 2. POST /custom-pets（单图或多态 multipart 创建）
    if (pathname === "/custom-pets" && method === "POST") {
      const payload = await parseMultipartRequest(req, {
        maxFileBytes: CUSTOM_PET_MAX_FILE_BYTES,
        maxTotalBytes: CUSTOM_PET_MAX_PET_BYTES,
        maxFiles: CUSTOM_PET_STATES.length,
        tooLargeCode: "custom_pet_file_too_large",
        tooLargeMessage: `单张图片不能超过 ${Math.floor(CUSTOM_PET_MAX_FILE_BYTES / (1024 * 1024))} MB`,
      });
      const filesByState: Partial<Record<CustomPetState, Buffer>> = {};
      let idleFilename: string | undefined;
      for (const file of payload.files) {
        const key = file.fieldName === "file" ? "idle" : file.fieldName;
        if (!isCustomPetState(key)) {
          throw new CustomPetError(
            400,
            "custom_pet_invalid_state",
            `不支持的文件状态字段: ${file.fieldName}`,
          );
        }
        filesByState[key] = file.buffer;
        if (key === "idle") idleFilename = file.filename;
      }
      let aspectRatio: PetAspectRatio | undefined;
      const rawRatio = payload.fields.aspectRatio?.trim();
      if (rawRatio && rawRatio !== "auto") {
        if (!isPetAspectRatio(rawRatio)) {
          throw new CustomPetError(
            400,
            "custom_pet_invalid_aspect_ratio",
            "aspectRatio 仅支持 square / landscape / portrait",
          );
        }
        aspectRatio = rawRatio;
      }
      const bubbles = parseOptionalBubblesField(payload.fields.bubbles);
      const name = payload.fields.name?.trim() || deriveNameFallback(idleFilename);
      const pet = await store.create({
        name,
        ...(aspectRatio ? { aspectRatio } : {}),
        ...(bubbles ? { bubbles } : {}),
        files: filesByState,
      });
      writeJson(
        res,
        201,
        { ok: true, pet, activeCharacter: getActiveCharacter() },
        NO_STORE_HEADERS,
      );
      return true;
    }

    // 3. POST /custom-pets/import-zip
    if (pathname === "/custom-pets/import-zip" && method === "POST") {
      const payload = await parseMultipartRequest(req, {
        maxFileBytes: CUSTOM_PET_MAX_ZIP_BYTES,
        maxTotalBytes: CUSTOM_PET_MAX_ZIP_BYTES,
        maxFiles: 1,
        tooLargeCode: "custom_pet_zip_too_large",
        tooLargeMessage: `ZIP 原包不能超过 ${Math.floor(CUSTOM_PET_MAX_ZIP_BYTES / (1024 * 1024))} MB`,
      });
      const zipFile = payload.files[0];
      if (!zipFile) {
        throw new CustomPetError(400, "custom_pet_missing_zip", "请上传 ZIP 宠物包文件");
      }
      const result = await store.importZip(zipFile.buffer, {
        overrideName: payload.fields.name,
        originalFilename: zipFile.filename,
      });
      writeJson(
        res,
        201,
        {
          ok: true,
          pet: result.pet,
          matchedStates: result.matchedStates,
          fallbackStates: result.fallbackStates,
          skippedFiles: result.skippedFiles,
          activeCharacter: getActiveCharacter(),
        },
        NO_STORE_HEADERS,
      );
      return true;
    }

    // 4. GET /custom-pets/:id/assets/:file（不受插件开关禁用限制）
    const assetMatch = pathname.match(/^\/custom-pets\/([^/]+)\/assets\/([^/]+)$/);
    if (assetMatch && method === "GET") {
      const id = decodeSegment(assetMatch[1]!);
      const file = decodeSegment(assetMatch[2]!);
      const asset = await store.readAsset(id, file);
      const headers: Record<string, string | number> = {
        "Cache-Control": "private, max-age=86400",
        "ETag": asset.etag,
        "X-Content-Type-Options": "nosniff",
      };
      const ifNoneMatch =
        typeof req.headers["if-none-match"] === "string" ? req.headers["if-none-match"] : undefined;
      if (ifNoneMatchHits(ifNoneMatch, asset.etag)) {
        res.writeHead(304, headers);
        res.end();
        return true;
      }
      res.writeHead(200, {
        ...headers,
        "Content-Type": asset.contentType,
        "Content-Length": asset.data.byteLength,
      });
      res.end(asset.data);
      return true;
    }

    // 5. PUT/DELETE /custom-pets/:id/states/:state
    const stateMatch = pathname.match(/^\/custom-pets\/([^/]+)\/states\/([^/]+)$/);
    if (stateMatch) {
      const id = decodeSegment(stateMatch[1]!);
      const state = decodeSegment(stateMatch[2]!);
      if (method === "PUT") {
        const payload = await parseMultipartRequest(req, {
          maxFileBytes: CUSTOM_PET_MAX_FILE_BYTES,
          maxTotalBytes: CUSTOM_PET_MAX_FILE_BYTES,
          maxFiles: 1,
          tooLargeCode: "custom_pet_file_too_large",
          tooLargeMessage: `单张图片不能超过 ${Math.floor(CUSTOM_PET_MAX_FILE_BYTES / (1024 * 1024))} MB`,
        });
        const uploaded = payload.files[0];
        if (!uploaded) {
          throw new CustomPetError(400, "custom_pet_missing_file", "请上传状态图片文件");
        }
        const pet = await store.putStateAsset(id, state, uploaded.buffer);
        writeJson(res, 200, { ok: true, pet }, NO_STORE_HEADERS);
        return true;
      }
      if (method === "DELETE") {
        const pet = await store.deleteStateAsset(id, state);
        writeJson(res, 200, { ok: true, pet }, NO_STORE_HEADERS);
        return true;
      }
    }

    // 6. PATCH/DELETE /custom-pets/:id
    const itemMatch = pathname.match(/^\/custom-pets\/([^/]+)$/);
    if (itemMatch) {
      const id = decodeSegment(itemMatch[1]!);
      if (method === "PATCH") {
        const body = await readJsonBody(req, CUSTOM_PET_PATCH_MAX_JSON_BYTES);
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          throw new CustomPetError(400, "custom_pet_invalid_body", "请求体必须为 JSON 对象");
        }
        const raw = body as Record<string, unknown>;
        const pet = await store.updateMeta(id, {
          name: raw.name,
          aspectRatio: raw.aspectRatio,
          bubbles: raw.bubbles,
        });
        writeJson(res, 200, { ok: true, pet }, NO_STORE_HEADERS);
        return true;
      }
      if (method === "DELETE") {
        await store.deletePet(id);
        const resetResult = characterBridge
          ? await characterBridge.resetActivePetCharacterIfMatches(id)
          : { reset: false, activeCharacter: CUSTOM_PET_DEFAULT_CHARACTER };
        writeJson(
          res,
          200,
          {
            ok: true,
            id,
            resetActiveCharacter: resetResult.reset,
            activeCharacter: resetResult.activeCharacter,
          },
          NO_STORE_HEADERS,
        );
        return true;
      }
    }

    writeJson(
      res,
      404,
      { ok: false, error: "custom_pet_route_not_found", message: "接口不存在" },
      NO_STORE_HEADERS,
    );
    return true;
  } catch (error) {
    writeCustomPetError(res, error);
    return true;
  }
}
