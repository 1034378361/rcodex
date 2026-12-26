import { isPlainObject } from "../office/office-types.js";
import {
  UI_STYLE_PACK_MAX_BYTES,
  UiStylePackError,
  type UiStylePacksStore,
} from "../ui-style-packs-store.js";

export interface UiStylePacksRouteRequest {
  method: string;
  pathname: string;
  authorized: boolean;
  readBody: (maxBytes?: number) => Promise<unknown>;
}

export interface UiStylePacksRouteResponse {
  statusCode: number;
  body: Record<string, unknown>;
}

export function isUiStylePacksRoute(pathname: string): boolean {
  return pathname === "/ui-style-packs" || pathname.startsWith("/ui-style-packs/");
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_INVALID_ID",
      userMessage: "风格包标识编码不正确。",
    });
  }
}

/**
 * 平台通用声明式 UI 风格包路由处理器（研发/办公模式共用，统一用户态鉴权）：
 * - GET    /ui-style-packs
 * - POST   /ui-style-packs（兼容别名 POST /ui-style-packs/import）
 * - PUT    /ui-style-packs/active
 * - DELETE /ui-style-packs/:packId
 */
export async function handleUiStylePacksRoutes(
  request: UiStylePacksRouteRequest,
  store: UiStylePacksStore,
): Promise<UiStylePacksRouteResponse | undefined> {
  if (!isUiStylePacksRoute(request.pathname)) return undefined;
  if (!request.authorized) {
    return {
      statusCode: 401,
      body: {
        ok: false,
        errorCode: "UNAUTHORIZED",
        userMessage: "登录状态已失效，请重新登录后继续。",
        retryable: false,
      },
    };
  }

  const { method, pathname } = request;
  try {
    if (pathname === "/ui-style-packs" && method === "GET") {
      const listed = await store.list();
      return { statusCode: 200, body: { ok: true, ...listed } };
    }

    if ((pathname === "/ui-style-packs" || pathname === "/ui-style-packs/import") && method === "POST") {
      let raw: unknown;
      try {
        // 允许 24 KB 传输开销，再由 validateUiStylePackV1 严卡单包 16 KB
        raw = await request.readBody(UI_STYLE_PACK_MAX_BYTES + 8 * 1024);
      } catch (err) {
        const msg = err instanceof Error ? err.message.toLowerCase() : "";
        if (msg.includes("too large") || msg.includes("limit") || msg.includes("payload")) {
          throw new UiStylePackError({
            statusCode: 413,
            errorCode: "STYLE_PACK_TOO_LARGE",
            userMessage: "风格包体积超过 16 KB 上限，请精简后重试。",
          });
        }
        throw new UiStylePackError({
          statusCode: 400,
          errorCode: "STYLE_PACK_INVALID_JSON",
          userMessage: "风格包 JSON 解析失败，请检查文件格式。",
        });
      }
      const candidate = isPlainObject(raw) && "pack" in raw && Object.keys(raw).length <= 2 ? raw.pack : raw;
      const result = await store.importPack(candidate);
      return { statusCode: 201, body: { ok: true, ...result } };
    }

    if (pathname === "/ui-style-packs/active" && method === "PUT") {
      const raw = await request.readBody(4 * 1024);
      const body = isPlainObject(raw) ? raw : {};
      const result = await store.setActivePack(body.packId);
      return { statusCode: 200, body: { ok: true, ...result } };
    }

    const deleteMatch = pathname.match(/^\/ui-style-packs\/([^/]+)$/);
    if (deleteMatch && method === "DELETE") {
      const packId = decodeSegment(deleteMatch[1]!);
      const result = await store.deletePack(packId);
      return { statusCode: 200, body: { ok: true, ...result } };
    }

    return {
      statusCode: 404,
      body: {
        ok: false,
        errorCode: "STYLE_PACK_ROUTE_NOT_FOUND",
        userMessage: "未找到对应的风格包接口。",
        retryable: false,
      },
    };
  } catch (error) {
    if (error instanceof UiStylePackError) {
      return { statusCode: error.statusCode, body: error.toResponseBody() };
    }
    return {
      statusCode: 500,
      body: {
        ok: false,
        errorCode: "STYLE_PACK_INTERNAL_ERROR",
        userMessage: "处理风格包请求时遇到异常，请稍后重试。",
        retryable: true,
      },
    };
  }
}
