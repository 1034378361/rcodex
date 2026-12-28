import {
  accountAvatar,
  cacheThumb,
  digest,
  type AccountSource,
  type Thumb,
  type inspectAvatar,
} from "./leaderboard-avatar.js";
import { BoardTransport, RelayBoardError } from "./leaderboard-transport.js";

export interface PublicState {
  listed?: boolean;
  owner?: string;
  pendingHide?: boolean;
  pendingProfile?: boolean;
  thumb?: Thumb;
  syncedAvatarVersion?: number;
  syncedAt: string | null;
}

const endpoint = "/relay/leaderboard/profile";
const hidden = { ok: true, profile: { publicOptIn: false } };

export class BoardProfile {
  private work?: Promise<unknown>;
  private hiding?: Promise<typeof hidden>;
  private generation = 0;
  private readonly owner: string;
  constructor(
    private relay: BoardTransport,
    private source: AccountSource | undefined,
    private state: PublicState,
    private save: () => void,
    private enabled: () => boolean,
  ) {
    this.owner = digest(source?.username ?? "");
  }
  private listed() {
    return (
      this.enabled() &&
      this.state.listed === true &&
      this.state.owner === this.owner &&
      !this.state.pendingHide
    );
  }
  // 首次升级时仅采纳已认证的本人状态；迟到的查询不得撤销用户刚做的隐身选择。
  observe(listed: unknown) {
    if (this.state.listed === undefined && !this.work && this.enabled() && typeof listed === "boolean") {
      this.state.listed = listed;
      this.state.owner = this.owner;
      this.save();
    }
  }
  private background(p: Promise<unknown>) {
    void p.catch(() => console.warn("[leaderboard] 资料同步暂未成功，已保留待同步状态"));
  }
  resume() {
    if (
      this.state.pendingHide ||
      (this.state.listed && (!this.enabled() || this.state.owner !== this.owner))
    ) {
      this.background(this.withdraw());
    } else if (this.listed() && this.state.pendingProfile) this.changed();
  }

  // 先禁止新增外发，再等已经发出的修改完成，最后撤回；网络失败保留撤回标记。
  async withdraw(force = false): Promise<typeof hidden> {
    if (this.hiding) return this.hiding;
    const need =
      force ||
      this.state.listed ||
      this.work ||
      this.state.pendingHide ||
      (this.state.listed === undefined && this.state.syncedAt);
    this.generation++;
    this.state.listed = false;
    delete this.state.syncedAvatarVersion;
    this.state.pendingProfile = false;
    this.state.pendingHide = !!need;
    // 游标磁盘故障不得阻止撤回请求，也不能阻止总开关偏好独立落盘。
    try {
      this.save();
    } catch {
      console.warn("[leaderboard] 撤回标记保存失败");
    }
    if (!need) return hidden;
    const pending = this.work;
    this.hiding = (async () => {
      if (pending) await Promise.allSettled([pending]);
      const result = await this.relay.relay(endpoint, "PATCH", { publicOptIn: false });
      if (result.profile?.publicOptIn !== false) throw new RelayBoardError(502, "invalid_response");
      this.state.pendingHide = false;
      this.save();
      return hidden;
    })().finally(() => {
      this.hiding = undefined;
    });
    return this.hiding;
  }

  async retry() {
    if (this.state.pendingHide) await this.withdraw();
    if (!this.listed() || this.work) return;
    if (this.state.pendingProfile) return this.changed();
    const account = this.source;
    if (!account) return;
    const local = account.store.getProfile(account.username);
    if (local.avatarMode !== "custom" || local.avatarVersion === this.state.syncedAvatarVersion) return;
    const generation = this.generation;
    const thumb = this.state.thumb;
    try {
      const image = await accountAvatar(account, thumb);
      if (
        image &&
        this.listed() &&
        !this.work &&
        generation === this.generation &&
        thumb === this.state.thumb &&
        local.avatarVersion !== this.state.syncedAvatarVersion
      )
        await this.sendAvatar(image, local.avatarVersion);
    } catch {
      console.warn("[leaderboard] 头像待下次同步");
    }
  }

  changed() {
    if (!this.listed()) return;
    this.generation++;
    this.state.pendingProfile = true;
    try {
      this.save();
    } catch {
      console.warn("[leaderboard] 待同步标记保存失败");
    }
    if (!this.work) this.background(this.patch({ syncFromAccountProfile: true }));
  }
  async upload(image: ReturnType<typeof inspectAvatar>) {
    if (!this.source) throw new RelayBoardError(503, "account_unavailable");
    const thumb = cacheThumb(this.source, image);
    this.state.thumb = thumb;
    this.save();
    if (!this.listed()) return;
    // 资料同步结束时可能立即启动下一轮 changed，最多再等一次。
    for (let i = 0; i < 2 && this.work && this.listed(); i++) await Promise.allSettled([this.work]);
    if (!this.listed()) return;
    if (this.work) throw new RelayBoardError(429, "profile_busy");
    const local = this.source.store.getProfile(this.source.username);
    if (
      local.avatarMode !== "custom" ||
      local.avatarVersion !== thumb.version ||
      this.state.thumb?.hash !== image.hash
    )
      throw new RelayBoardError(409, "avatar_changed");
    await this.sendAvatar(image, thumb.version);
  }

  private async sendAvatar(image: ReturnType<typeof inspectAvatar>, version: number) {
    const generation = this.generation;
    this.work = this.pushImage(image).then(() => {
      if (generation !== this.generation || !this.listed()) return;
      this.state.syncedAvatarVersion = version;
      this.state.pendingProfile = false;
      this.save();
    });
    try {
      await this.work;
    } finally {
      this.work = undefined;
      if (generation !== this.generation && this.listed()) this.changed();
    }
  }
  private async pushImage(image: ReturnType<typeof inspectAvatar>) {
    if (!this.listed()) return;
    const result = await this.relay.relay("/relay/leaderboard/avatar", "PUT", undefined, true, image);
    if (result.avatarHash !== image.hash) throw new RelayBoardError(502, "invalid_response");
  }

  async patch(body: Record<string, unknown>) {
    const { publicOptIn, displayName, syncFromAccountProfile } = body;
    if (
      (publicOptIn !== undefined && typeof publicOptIn !== "boolean") ||
      (syncFromAccountProfile !== undefined && typeof syncFromAccountProfile !== "boolean") ||
      (displayName !== undefined && typeof displayName !== "string")
    )
      throw new RelayBoardError(400, "invalid_request");
    if (publicOptIn === false) return this.withdraw(true);
    if (this.hiding || this.work) throw new RelayBoardError(429, "profile_busy");
    if (this.state.pendingHide) await this.withdraw();
    if (this.work || this.hiding) throw new RelayBoardError(429, "profile_busy");
    if (!this.enabled()) throw new RelayBoardError(409, "telemetry_disabled");
    const version = this.generation;
    this.work = this.apply(body, version);
    try {
      return await this.work;
    } finally {
      this.work = undefined;
      if (version !== this.generation && this.listed()) this.changed();
    }
  }
  private async apply(body: Record<string, unknown>, version: number) {
    const { publicOptIn, displayName, syncFromAccountProfile, equippedBadgeIds } = body;
    const share = publicOptIn === true || this.listed();
    const payload: Record<string, unknown> = {};
    if (equippedBadgeIds !== undefined) payload.equippedBadgeIds = equippedBadgeIds;
    if (publicOptIn === true) payload.publicOptIn = true;
    const reuse = share && (publicOptIn === true || syncFromAccountProfile || displayName !== undefined);
    const account = reuse ? this.source : undefined;
    const local = account?.store.getProfile(account.username);
    if (reuse && displayName !== undefined) payload.displayName = displayName;
    let image: Awaited<ReturnType<typeof accountAvatar>>;
    if (local && account) {
      payload.displayName = displayName ?? local.displayName;
      if (publicOptIn === true && (payload.displayName === "管理员" || !String(payload.displayName).trim()))
        throw new RelayBoardError(400, "display_name_required");
      payload.avatarMode = local.avatarMode;
      if (local.avatarMode === "custom") {
        image = await accountAvatar(account, this.state.thumb);
        // 本地读图期间可能撤回授权，禁止迟到的 PATCH 重新公开资料。
        if (!this.enabled() || this.state.pendingHide || this.hiding) return hidden;
        if (!image && this.state.syncedAvatarVersion !== local.avatarVersion)
          payload.clearCustomAvatar = true;
      }
      if (local.avatarMode === "preset") payload.avatarPresetId = local.avatarPresetId;
    }
    if (!Object.keys(payload).length) throw new RelayBoardError(400, "invalid_request");
    const result = await this.relay.relay(endpoint, "PATCH", payload);
    if (result.ok !== true || typeof result.profile?.publicOptIn !== "boolean")
      throw new RelayBoardError(502, "invalid_response");
    if (!this.enabled() || this.state.pendingHide) return hidden;
    if (publicOptIn === true || !result.profile.publicOptIn) {
      this.state.listed = result.profile.publicOptIn;
      this.state.owner = this.owner;
      this.save();
    }
    if (!account || !local || !this.listed()) return result;
    // 远端已校验昵称；若本地在等待期间又被编辑，以最新资料为准。
    if (
      displayName !== undefined &&
      version === this.generation &&
      displayName !== local.displayName &&
      account.store.getProfile(account.username).updatedAt === local.updatedAt
    )
      await account.store.updateProfile(account.username, { displayName: result.profile.displayName });
    if (version !== this.generation || !this.listed()) return result;
    if (local.avatarMode !== "custom" || payload.clearCustomAvatar) delete this.state.syncedAvatarVersion;
    if (image) {
      this.state.pendingProfile = true;
      this.save();
      try {
        await this.pushImage(image);
        if (version === this.generation && this.listed())
          this.state.syncedAvatarVersion = local.avatarVersion;
      } catch {
        console.warn("[leaderboard] 缩略图待下次同步");
        return result;
      }
    }
    if (version === this.generation) {
      this.state.pendingProfile = false;
      this.save();
    }
    return result;
  }
}
