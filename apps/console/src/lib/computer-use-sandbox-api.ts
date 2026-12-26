import { requestJson } from "@/lib/gateway-api"
import type {
  ComputerUseSettingsView,
  ImagePullSnapshot,
  PersistedDockerSettings,
  SandboxStatusView,
} from "@/lib/computer-use-sandbox-helpers"

export * from "@/lib/computer-use-sandbox-helpers"

export interface PatchComputerUseSettingsInput {
  enabled?: boolean
  forceStopActive?: boolean
  docker?: Partial<PersistedDockerSettings>
}

export interface StartSandboxImagePullInput {
  manifestUrl?: string
  imageTag?: string
}

export interface DeleteSandboxImageResponse {
  removed: boolean
  image: string
}

export interface ClearSharedProfileResponse {
  cleared: boolean
}

export interface BrowserSecretPublicItem {
  secretId: string
  label: string
  allowedOrigins: string[]
  hasUsername: boolean
  usernameMasked?: string
  boundBotIds?: string[]
  createdAt: string
  updatedAt: string
}

export interface CreateBrowserSecretInput {
  label: string
  allowedOrigins: string[]
  username?: string
  password: string
  boundBotIds?: string[]
}

export interface ListBrowserSecretsResponse {
  ok: boolean
  items: BrowserSecretPublicItem[]
}

export interface CreateBrowserSecretResponse {
  ok: boolean
  item: BrowserSecretPublicItem
}

export interface DeleteBrowserSecretResponse {
  ok: boolean
  deleted: boolean
}

/**
 * PRD-33 隔离浏览器沙箱 7 端点 API 封装：
 * - GET/PATCH /computer-use/settings
 * - GET       /computer-use/sandbox/status
 * - GET/POST  /computer-use/sandbox/image/pull
 * - POST      /computer-use/sandbox/image/pull/cancel
 * - DELETE    /computer-use/sandbox/image
 */
export const computerUseSandboxApi = {
  getSettings(signal?: AbortSignal): Promise<ComputerUseSettingsView> {
    return requestJson<ComputerUseSettingsView>("/computer-use/settings", {
      method: "GET",
      signal,
    })
  },

  patchSettings(patch: PatchComputerUseSettingsInput): Promise<ComputerUseSettingsView> {
    return requestJson<ComputerUseSettingsView>("/computer-use/settings", {
      method: "PATCH",
      body: JSON.stringify(patch),
    })
  },

  getStatus(signal?: AbortSignal): Promise<SandboxStatusView> {
    return requestJson<SandboxStatusView>("/computer-use/sandbox/status", {
      method: "GET",
      signal,
    })
  },

  getPullProgress(signal?: AbortSignal): Promise<ImagePullSnapshot> {
    return requestJson<ImagePullSnapshot>("/computer-use/sandbox/image/pull", {
      method: "GET",
      signal,
    })
  },

  startPull(body?: StartSandboxImagePullInput): Promise<ImagePullSnapshot> {
    return requestJson<ImagePullSnapshot>("/computer-use/sandbox/image/pull", {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    })
  },

  cancelPull(): Promise<ImagePullSnapshot> {
    return requestJson<ImagePullSnapshot>("/computer-use/sandbox/image/pull/cancel", {
      method: "POST",
      body: JSON.stringify({}),
    })
  },

  deleteImage(): Promise<DeleteSandboxImageResponse> {
    return requestJson<DeleteSandboxImageResponse>("/computer-use/sandbox/image", {
      method: "DELETE",
    })
  },

  clearSharedProfile(): Promise<ClearSharedProfileResponse> {
    return requestJson<ClearSharedProfileResponse>(
      "/computer-use/sandbox/shared-profile",
      {
        method: "DELETE",
      }
    )
  },

  listSecrets(signal?: AbortSignal): Promise<ListBrowserSecretsResponse> {
    return requestJson<ListBrowserSecretsResponse>("/computer-use/secrets", {
      method: "GET",
      signal,
    })
  },

  createSecret(input: CreateBrowserSecretInput): Promise<CreateBrowserSecretResponse> {
    return requestJson<CreateBrowserSecretResponse>("/computer-use/secrets", {
      method: "POST",
      body: JSON.stringify(input),
    })
  },

  deleteSecret(secretId: string): Promise<DeleteBrowserSecretResponse> {
    return requestJson<DeleteBrowserSecretResponse>(
      `/computer-use/secrets/${encodeURIComponent(secretId)}`,
      {
        method: "DELETE",
      }
    )
  },
}
