import { requestJson } from "@/lib/gateway-api"
import type { UiStylePackV1 } from "@/lib/ui-style-pack-schema"

export interface UiStylePacksListResponse {
  ok: boolean
  activePackId: string
  customPacks: UiStylePackV1[]
}

export interface UiStylePackImportResponse {
  ok: boolean
  pack?: UiStylePackV1
  warnings?: string[]
  userMessage?: string
}

export interface UiStylePackMutationResponse {
  ok: boolean
  activePackId?: string
  userMessage?: string
}

export const uiStylePacksApi = {
  async list(signal?: AbortSignal): Promise<UiStylePacksListResponse> {
    return requestJson<UiStylePacksListResponse>("/ui-style-packs", {
      method: "GET",
      signal,
    })
  },

  async importPack(pack: UiStylePackV1): Promise<UiStylePackImportResponse> {
    return requestJson<UiStylePackImportResponse>("/ui-style-packs/import", {
      method: "POST",
      body: JSON.stringify(pack),
    })
  },

  async setActivePack(packId: string): Promise<UiStylePackMutationResponse> {
    return requestJson<UiStylePackMutationResponse>("/ui-style-packs/active", {
      method: "PUT",
      body: JSON.stringify({ packId }),
    })
  },

  async deletePack(packId: string): Promise<UiStylePackMutationResponse> {
    return requestJson<UiStylePackMutationResponse>(
      `/ui-style-packs/${encodeURIComponent(packId)}`,
      { method: "DELETE" }
    )
  },
}
