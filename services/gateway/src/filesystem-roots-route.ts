import { JsonBodyReadError } from "./http-json-body.js";
import { discoverFilesystemPlaces } from "./filesystem-places.js";
import { FilesystemRootsError, FilesystemRootsStore } from "./filesystem-roots-store.js";

const messages: Record<string, string> = {
  filesystem_root_invalid: "请输入不超过 4096 字符的绝对目录路径。",
  filesystem_root_not_directory: "指定路径不是目录。",
  filesystem_root_unavailable: "目录不存在或当前 Gateway 无权访问。",
  filesystem_root_protected: "配置目录或系统内置目录不可移除。",
  filesystem_root_label_invalid: "显示名称不能超过 64 个字符。",
  filesystem_root_sensitive: "出于安全保护，该路径不支持访问。",
  filesystem_roots_limit: "最多可添加 128 个授权根目录。",
  filesystem_roots_busy: "目录变更请求过多，请稍后重试。",
  filesystem_roots_storage_failed: "授权根目录保存失败，请稍后重试。",
};

export async function handleFilesystemRootsRoute(request: {
  method: string; pathname: string; authorized: boolean; readBody: () => Promise<unknown>;
  searchParams?: URLSearchParams;
}, store: FilesystemRootsStore, publish: (canonicalRoot: string) => void,
unpublish?: (canonicalRoot: string) => void) {
  if (request.pathname === "/filesystem/places") {
    if (!request.authorized) return { statusCode: 401, body: { error: "unauthorized", message: "缺少有效认证信息" } };
    if (request.method !== "GET") return { statusCode: 405, body: { error: "method_not_allowed" } };
    return {
      statusCode: 200,
      body: discoverFilesystemPlaces({
        configuredRoots: store.getConfiguredRoots(),
        dataDir: store.getDataDir(),
      }),
    };
  }
  if (request.pathname !== "/filesystem/roots") return null;
  if (!request.authorized) return { statusCode: 401, body: { error: "unauthorized", message: "缺少有效认证信息" } };
  if (request.method === "GET") return { statusCode: 200, body: store.snapshot() };
  if (request.method !== "POST" && request.method !== "DELETE") return { statusCode: 405, body: { error: "method_not_allowed" } };
  try {
    if (request.method === "DELETE") {
      const queryPath = request.searchParams?.get("path");
      let input: unknown = queryPath;
      if (input === null || input === undefined || input === "") {
        const body = await request.readBody();
        input = body && typeof body === "object" && !Array.isArray(body) ? (body as { path?: unknown }).path : undefined;
      }
      const result = await store.remove(input);
      if (!result.roots.includes(result.path)) unpublish?.(result.path);
      return { statusCode: 200, body: result };
    }
    const body = await request.readBody();
    const record = body && typeof body === "object" && !Array.isArray(body)
      ? (body as { path?: unknown; label?: unknown })
      : undefined;
    const result = await store.add(record?.path, { label: record?.label });
    // 子目录继承已有授权；只向持有列表副本的服务发布实际根目录。
    if (result.roots.includes(result.path)) publish(result.path);
    return { statusCode: 200, body: result };
  } catch (error) {
    if (error instanceof FilesystemRootsError) return { statusCode: error.statusCode,
      body: { error: error.code, message: messages[error.code] } };
    if (error instanceof JsonBodyReadError) return { statusCode: error.code === "request_body_too_large" ? 413 : 400,
      body: { error: error.code, message: error.code === "request_body_too_large" ? "请求体不能超过 8 KiB。" : "请求体不是合法 JSON。" } };
    return { statusCode: 500, body: { error: "filesystem_roots_storage_failed", message: messages.filesystem_roots_storage_failed } };
  }
}
