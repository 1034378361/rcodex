import type { CdpTransport } from "./cdp-pipe-client.js";
import {
  clipQuadCenterInViewport,
  compressAxTreeNodes,
  computeX11PointFromCss,
  safeOriginFromUrl,
  SEMANTIC_DEFAULT_READ_CHARS,
  wrapUntrustedWebContent,
  type BrowserSemanticCommand,
  type BrowserSemanticResult,
  type BrowserSemanticSnapshotData,
  type RawAxNode,
  type WindowMetricsForX11,
} from "./guest-cdp-semantic-helpers.js";

export {
  compressAxTreeNodes,
  computeX11PointFromCss,
  parseBrowserSemanticCommand,
  SEMANTIC_DEFAULT_READ_CHARS,
  SEMANTIC_MAX_NODES,
  SEMANTIC_MAX_TEXT_BYTES,
  wrapUntrustedWebContent,
  type BrowserSemanticCommand,
  type BrowserSemanticResult,
  type BrowserSemanticSnapshotData,
  type CompressedAxResult,
  type RawAxNode,
  type WindowMetricsForX11,
} from "./guest-cdp-semantic-helpers.js";

export interface GuestSemanticX11Bridge {
  leftClick(x: number, y: number): Promise<void>;
  keypress(keys: string[]): Promise<void>;
  sleep(ms: number): Promise<void>;
}

/** 来宾侧零端口 CDP + X11 混合语义引擎。 */
export class GuestCdpSemanticEngine {
  private cdpSessionId?: string;
  private snapshotSeq = 0;
  private refRegistry = new Map<string, { backendDOMNodeId: number; frameId?: string; role: string; name: string }>();

  constructor(
    private readonly transport: CdpTransport,
    private readonly x11: GuestSemanticX11Bridge,
  ) {}

  private async ensurePageSession(): Promise<string> {
    if (this.cdpSessionId) {
      try {
        await this.transport.send("Page.getFrameTree", undefined, this.cdpSessionId, 2_000);
        return this.cdpSessionId;
      } catch {
        this.cdpSessionId = undefined;
      }
    }
    const { targetInfos } = await this.transport.send<{ targetInfos?: Array<{ targetId: string; type: string; url: string }> }>(
      "Target.getTargets",
    );
    const pageTarget = (targetInfos ?? []).find((t) => t.type === "page" && !t.url.startsWith("devtools://"));
    if (!pageTarget) throw new Error("cdp_no_page_target");
    const attached = await this.transport.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId: pageTarget.targetId,
      flatten: true,
    });
    this.cdpSessionId = attached.sessionId;
    await Promise.allSettled([
      this.transport.send("Page.enable", undefined, this.cdpSessionId),
      this.transport.send("DOM.enable", undefined, this.cdpSessionId),
      this.transport.send("Accessibility.enable", undefined, this.cdpSessionId),
    ]);
    return this.cdpSessionId;
  }

  private async readPageMeta(sid: string): Promise<{ url: string; title: string; origin: string; frameUrls: Map<string, string>; frameParents: Map<string, string> }> {
    const frameTree = await this.transport.send<{
      frameTree?: { frame: { id: string; url: string }; childFrames?: Array<unknown> };
    }>("Page.getFrameTree", undefined, sid);
    const frameUrls = new Map<string, string>();
    const frameParents = new Map<string, string>();
    const walk = (node: { frame?: { id: string; url: string }; childFrames?: unknown[] } | undefined, parentId?: string) => {
      if (!node?.frame) return;
      frameUrls.set(node.frame.id, node.frame.url);
      if (parentId) frameParents.set(node.frame.id, parentId);
      for (const child of node.childFrames ?? []) {
        walk(child as { frame?: { id: string; url: string }; childFrames?: unknown[] }, node.frame.id);
      }
    };
    walk(frameTree.frameTree as { frame?: { id: string; url: string }; childFrames?: unknown[] });
    const url = frameTree.frameTree?.frame?.url ?? "about:blank";
    const titleEval = await this.transport.send<{ result?: { value?: string } }>(
      "Runtime.evaluate",
      { expression: "document.title || ''", returnByValue: true },
      sid,
    ).catch(() => ({ result: { value: "" } }));
    return { url, title: String(titleEval.result?.value ?? ""), origin: safeOriginFromUrl(url), frameUrls, frameParents };
  }

  async execute(command: BrowserSemanticCommand): Promise<BrowserSemanticResult> {
    const sid = await this.ensurePageSession();
    switch (command.type) {
      case "snapshot":
        return { ok: true, snapshot: await this.captureSnapshot(sid, command.scope ?? "viewport") };
      case "read_text":
        return await this.readText(sid, command.ref, command.maxChars ?? SEMANTIC_DEFAULT_READ_CHARS);
      case "click_ref":
        return await this.clickRef(sid, command.ref, command.waitMs);
      case "fill_ref":
        return await this.fillRef(
          sid,
          command.ref,
          command.text,
          command.clearFirst !== false,
          command.submit === true,
          command.waitMs,
        );
      case "select_ref":
        return await this.selectRef(sid, command.ref, command.value);
      case "fill_secret":
        return await this.fillSecret(sid, command);
    }
  }

  private async captureSnapshot(sid: string, _scope: "viewport" | "full"): Promise<BrowserSemanticSnapshotData> {
    const meta = await this.readPageMeta(sid);
    const metrics = await this.transport.send<{ cssLayoutViewport?: { clientWidth: number; clientHeight: number } }>(
      "Page.getLayoutMetrics", undefined, sid,
    ).catch(() => ({ cssLayoutViewport: { clientWidth: 1280, clientHeight: 900 } }));
    const ax = await this.transport.send<{ nodes?: RawAxNode[] }>("Accessibility.getFullAXTree", undefined, sid);
    const compressed = compressAxTreeNodes(ax.nodes ?? []);
    this.snapshotSeq += 1;
    this.refRegistry = compressed.refs;
    const viewport = {
      width: Math.round(metrics.cssLayoutViewport?.clientWidth ?? 1280),
      height: Math.round(metrics.cssLayoutViewport?.clientHeight ?? 900),
    };
    const header = `URL: ${meta.url}\nTitle: ${meta.title}\nViewport: ${viewport.width}x${viewport.height}`;
    const body = compressed.lines.length > 0 ? `${header}\n\n${compressed.lines.join("\n")}` : `${header}\n\n(无可见交互元素)`;
    return {
      url: meta.url,
      title: meta.title,
      viewport,
      ...(compressed.focusedRef ? { focused: compressed.focusedRef } : {}),
      snapshotId: `snap_${this.snapshotSeq}`,
      nodeCount: compressed.nodeCount,
      omittedNodes: compressed.omittedNodes,
      truncated: compressed.truncated,
      content: wrapUntrustedWebContent(meta.origin || meta.url, body),
    };
  }

  private async readText(sid: string, ref: string | undefined, maxChars: number): Promise<BrowserSemanticResult> {
    const meta = await this.readPageMeta(sid);
    let rawText = "";
    if (ref) {
      const entry = this.refRegistry.get(ref);
      if (!entry) {
        return { ok: false, errorCode: "REF_STALE_OR_OBSCURED", reason: "stale", snapshot: await this.captureSnapshot(sid, "viewport") };
      }
      const resolved = await this.transport.send<{ object?: { objectId?: string } }>(
        "DOM.resolveNode", { backendNodeId: entry.backendDOMNodeId }, sid,
      ).catch(() => ({ object: undefined }));
      if (!resolved.object?.objectId) {
        return { ok: false, errorCode: "REF_STALE_OR_OBSCURED", reason: "stale", snapshot: await this.captureSnapshot(sid, "viewport") };
      }
      const evalRes = await this.transport.send<{ result?: { value?: string } }>("Runtime.callFunctionOn", {
        objectId: resolved.object.objectId,
        functionDeclaration: "function() { return (this.innerText || this.textContent || '').trim(); }",
        returnByValue: true,
      }, sid);
      rawText = String(evalRes.result?.value ?? "");
    } else {
      const evalRes = await this.transport.send<{ result?: { value?: string } }>("Runtime.evaluate", {
        expression: "((document.body && document.body.innerText) || '').trim()",
        returnByValue: true,
      }, sid);
      rawText = String(evalRes.result?.value ?? "");
    }
    const truncated = rawText.length > maxChars;
    const clipped = truncated ? rawText.slice(0, maxChars) : rawText;
    return {
      ok: true,
      url: meta.url,
      title: meta.title,
      truncated,
      content: wrapUntrustedWebContent(meta.origin || meta.url, clipped),
    };
  }

  private async resolveRefTarget(sid: string, ref: string): Promise<
    | { ok: true; backendDOMNodeId: number; frameId?: string; nodeName: string; x11: { x: number; y: number } }
    | { ok: false; reason: string }
  > {
    const entry = this.refRegistry.get(ref);
    if (!entry) return { ok: false, reason: "stale" };
    const described = await this.transport.send<{ node?: { nodeName?: string; backendNodeId?: number } }>(
      "DOM.describeNode", { backendNodeId: entry.backendDOMNodeId }, sid,
    ).catch(() => undefined);
    if (!described?.node) return { ok: false, reason: "stale" };

    await this.transport.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: entry.backendDOMNodeId }, sid).catch(() => undefined);
    await this.x11.sleep(80);

    // 累加子 Frame 到顶层文档的偏移，用于对每个 content quad 精确做视口交集与遮挡校验。
    let frameOffsetX = 0;
    let frameOffsetY = 0;
    const meta = await this.readPageMeta(sid);
    let cursorFrame = entry.frameId;
    while (cursorFrame && meta.frameParents.has(cursorFrame)) {
      const owner = await this.transport.send<{ backendNodeId?: number }>(
        "DOM.getFrameOwner", { frameId: cursorFrame }, sid,
      ).catch(() => undefined);
      if (!owner?.backendNodeId) break;
      const ownerBox = await this.transport.send<{ model?: { content?: number[] } }>(
        "DOM.getBoxModel", { backendNodeId: owner.backendNodeId }, sid,
      ).catch(() => undefined);
      if (ownerBox?.model?.content && ownerBox.model.content.length >= 2) {
        frameOffsetX += ownerBox.model.content[0]!;
        frameOffsetY += ownerBox.model.content[1]!;
      }
      cursorFrame = meta.frameParents.get(cursorFrame);
    }

    const winMetricsRes = await this.transport.send<{ result?: { value?: WindowMetricsForX11 } }>("Runtime.evaluate", {
      expression: "({ screenX: window.screenX||0, screenY: window.screenY||0, outerWidth: window.outerWidth||1280, outerHeight: window.outerHeight||900, innerWidth: window.innerWidth||1280, innerHeight: window.innerHeight||900, dpr: window.devicePixelRatio||1 })",
      returnByValue: true,
    }, sid);
    const metrics = winMetricsRes.result?.value ?? { screenX: 0, screenY: 0, outerWidth: 1280, outerHeight: 900, innerWidth: 1280, innerHeight: 900, dpr: 1 };
    const viewportW = metrics.innerWidth > 0 ? metrics.innerWidth : 1280;
    const viewportH = metrics.innerHeight > 0 ? metrics.innerHeight : 900;

    // 优先使用 DOM.getContentQuads 获取多行 inline 链接的逐行真实文本 quad，避免外接大矩形中心落空；
    // 仅当 getContentQuads 无有效结果时才回退 DOM.getBoxModel。
    const contentQuadsRes = await this.transport.send<{ quads?: number[][] }>(
      "DOM.getContentQuads", { backendNodeId: entry.backendDOMNodeId }, sid,
    ).catch(() => undefined);
    const candidateQuads: number[][] = Array.isArray(contentQuadsRes?.quads)
      ? contentQuadsRes.quads.filter((q) => Array.isArray(q) && q.length >= 8)
      : [];
    if (candidateQuads.length === 0) {
      const box = await this.transport.send<{ model?: { content?: number[]; border?: number[] } }>(
        "DOM.getBoxModel", { backendNodeId: entry.backendDOMNodeId }, sid,
      ).catch(() => undefined);
      const fallbackQuad = box?.model?.border ?? box?.model?.content;
      if (fallbackQuad && fallbackQuad.length >= 8) {
        candidateQuads.push(fallbackQuad);
      }
    }

    let hadVisibleQuad = false;
    let chosenX11: { x: number; y: number } | undefined;
    for (const quad of candidateQuads) {
      const clipped = clipQuadCenterInViewport(quad, viewportW, viewportH, frameOffsetX, frameOffsetY);
      if (!clipped) continue;
      hadVisibleQuad = true;
      const x11Candidate = computeX11PointFromCss(metrics, clipped.x, clipped.y);
      if (x11Candidate.x < 0 || x11Candidate.x >= 1280 || x11Candidate.y < 0 || x11Candidate.y >= 900) {
        continue;
      }
      const hit = await this.transport.send<{ backendNodeId?: number }>("DOM.getNodeForLocation", {
        x: Math.round(clipped.x),
        y: Math.round(clipped.y),
        includeUserAgentShadowDOM: true,
      }, sid).catch(() => undefined);
      if (hit?.backendNodeId && hit.backendNodeId !== entry.backendDOMNodeId) {
        const contained = await this.isSameOrDescendant(sid, entry.backendDOMNodeId, hit.backendNodeId);
        if (!contained) continue;
      }
      chosenX11 = x11Candidate;
      break;
    }

    if (!chosenX11) {
      return { ok: false, reason: hadVisibleQuad ? "obscured" : "offscreen" };
    }
    return { ok: true, backendDOMNodeId: entry.backendDOMNodeId, frameId: entry.frameId, nodeName: String(described.node.nodeName ?? "").toUpperCase(), x11: chosenX11 };
  }

  private async isSameOrDescendant(sid: string, targetBackendId: number, hitBackendId: number): Promise<boolean> {
    if (targetBackendId === hitBackendId) return true;
    const targetObj = await this.transport.send<{ object?: { objectId?: string } }>("DOM.resolveNode", { backendNodeId: targetBackendId }, sid).catch(() => undefined);
    const hitObj = await this.transport.send<{ object?: { objectId?: string } }>("DOM.resolveNode", { backendNodeId: hitBackendId }, sid).catch(() => undefined);
    if (!targetObj?.object?.objectId || !hitObj?.object?.objectId) return false;
    const check = await this.transport.send<{ result?: { value?: boolean } }>("Runtime.callFunctionOn", {
      objectId: targetObj.object.objectId,
      arguments: [{ objectId: hitObj.object.objectId }],
      functionDeclaration: "function(hit) { return this === hit || (typeof this.contains === 'function' && this.contains(hit)) || (hit && typeof hit.contains === 'function' && hit.contains(this)); }",
      returnByValue: true,
    }, sid).catch(() => undefined);
    return check?.result?.value === true;
  }

  /** 点击或提交表单后的受控导航/加载 settle 等待：有显式 waitMs 按上限等待，未传时仅在页面处于加载中才短预算轮询。 */
  private async waitAfterInteraction(
    sid: string,
    explicitWaitMs: number | undefined,
    isNavigationTrigger: boolean,
  ): Promise<void> {
    if (explicitWaitMs === 0) return;
    const baseWaitMs = explicitWaitMs !== undefined ? Math.min(explicitWaitMs, 450) : 450;
    if (baseWaitMs > 0) await this.x11.sleep(baseWaitMs);

    const extraBudgetMs = explicitWaitMs !== undefined
      ? Math.max(0, explicitWaitMs - baseWaitMs)
      : isNavigationTrigger
        ? 1_500
        : 0;
    if (extraBudgetMs <= 0) return;

    const readState = async (): Promise<string> => {
      const res = await this.transport.send<{ result?: { value?: string } }>("Runtime.evaluate", {
        expression: "document.readyState || 'complete'",
        returnByValue: true,
      }, sid, 1_500).catch(() => undefined);
      return String(res?.result?.value ?? "complete");
    };

    let waited = 0;
    const stepMs = 150;
    while (waited < extraBudgetMs) {
      const state = await readState();
      if (state === "complete" && explicitWaitMs === undefined) {
        return;
      }
      const nextSleep = Math.min(stepMs, extraBudgetMs - waited);
      await this.x11.sleep(nextSleep);
      waited += nextSleep;
      if (explicitWaitMs !== undefined && state === "complete" && waited >= Math.min(extraBudgetMs, 300)) {
        // 显式 waitMs 至少等待完整目标时长以容纳异步 SPA/Turbo 渲染
        continue;
      }
    }
  }

  private async clickRef(sid: string, ref: string, waitMs?: number): Promise<BrowserSemanticResult> {
    const resolved = await this.resolveRefTarget(sid, ref);
    if (!resolved.ok) {
      return { ok: false, errorCode: "REF_STALE_OR_OBSCURED", reason: resolved.reason, snapshot: await this.captureSnapshot(sid, "viewport") };
    }
    await this.x11.leftClick(resolved.x11.x, resolved.x11.y);
    await this.waitAfterInteraction(sid, waitMs, true);
    const snapshot = await this.captureSnapshot(sid, "viewport");
    return { ok: true, url: snapshot.url, title: snapshot.title, snapshot };
  }

  private async fillRef(
    sid: string,
    ref: string,
    text: string,
    clearFirst: boolean,
    submit: boolean,
    waitMs?: number,
  ): Promise<BrowserSemanticResult> {
    const resolved = await this.resolveRefTarget(sid, ref);
    if (!resolved.ok) {
      return { ok: false, errorCode: "REF_STALE_OR_OBSCURED", reason: resolved.reason, snapshot: await this.captureSnapshot(sid, "viewport") };
    }
    await this.x11.leftClick(resolved.x11.x, resolved.x11.y);
    if (clearFirst) {
      await this.x11.keypress(["Control", "a"]);
      await this.x11.keypress(["Backspace"]);
    }
    await this.transport.send("Input.insertText", { text }, sid);
    if (submit) await this.x11.keypress(["Enter"]);
    await this.waitAfterInteraction(sid, waitMs, submit);
    const snapshot = await this.captureSnapshot(sid, "viewport");
    return { ok: true, url: snapshot.url, title: snapshot.title, snapshot };
  }

  private async selectRef(sid: string, ref: string, value: string): Promise<BrowserSemanticResult> {
    const resolved = await this.resolveRefTarget(sid, ref);
    if (!resolved.ok) {
      return { ok: false, errorCode: "REF_STALE_OR_OBSCURED", reason: resolved.reason, snapshot: await this.captureSnapshot(sid, "viewport") };
    }
    if (resolved.nodeName === "SELECT") {
      const obj = await this.transport.send<{ object?: { objectId?: string } }>("DOM.resolveNode", { backendNodeId: resolved.backendDOMNodeId }, sid);
      if (obj.object?.objectId) {
        await this.transport.send("Runtime.callFunctionOn", {
          objectId: obj.object.objectId,
          arguments: [{ value }],
          functionDeclaration: "function(v) { const opt = Array.from(this.options || []).find(o => o.value === v || (o.textContent||'').trim() === v); if (opt) { this.value = opt.value; this.dispatchEvent(new Event('input',{bubbles:true})); this.dispatchEvent(new Event('change',{bubbles:true})); return true; } return false; }",
          returnByValue: true,
        }, sid);
      }
    } else {
      await this.x11.leftClick(resolved.x11.x, resolved.x11.y);
    }
    await this.x11.sleep(450);
    const snapshot = await this.captureSnapshot(sid, "viewport");
    return { ok: true, url: snapshot.url, title: snapshot.title, snapshot };
  }

  private async fillSecret(sid: string, cmd: Extract<BrowserSemanticCommand, { type: "fill_secret" }>): Promise<BrowserSemanticResult> {
    const meta = await this.readPageMeta(sid);
    const resolved = await this.resolveRefTarget(sid, cmd.ref);
    if (!resolved.ok) {
      return { ok: false, errorCode: "REF_STALE_OR_OBSCURED", reason: resolved.reason };
    }
    const targetFrameUrl = (resolved.frameId && meta.frameUrls.get(resolved.frameId)) || meta.url;
    const topOrigin = meta.origin;
    const targetFrameOrigin = safeOriginFromUrl(targetFrameUrl);
    if (!topOrigin || !targetFrameOrigin || !cmd.allowedOrigins.includes(topOrigin) || !cmd.allowedOrigins.includes(targetFrameOrigin)) {
      return { ok: false, errorCode: "SECRET_ORIGIN_MISMATCH", origin: topOrigin || targetFrameOrigin };
    }
    if (cmd.field === "password") {
      if (resolved.nodeName !== "INPUT") {
        return { ok: false, errorCode: "REF_STALE_OR_OBSCURED", reason: "not_password_input" };
      }
    } else if (resolved.nodeName !== "INPUT" && resolved.nodeName !== "TEXTAREA") {
      return { ok: false, errorCode: "REF_STALE_OR_OBSCURED", reason: "not_input_control" };
    }
    await this.transport.send("DOM.focus", { backendNodeId: resolved.backendDOMNodeId }, sid);
    // 聚焦后强制复核：目标节点必须为当前 activeElement、未禁用、非只读，且 password 字段必须为 <input type="password">。
    const resolvedObj = await this.transport.send<{ object?: { objectId?: string } }>(
      "DOM.resolveNode", { backendNodeId: resolved.backendDOMNodeId }, sid,
    ).catch(() => undefined);
    if (!resolvedObj?.object?.objectId) {
      return { ok: false, errorCode: "REF_STALE_OR_OBSCURED", reason: "stale_after_focus" };
    }
    const verifyRes = await this.transport.send<{ result?: { value?: { ok?: boolean; reason?: string } } }>("Runtime.callFunctionOn", {
      objectId: resolvedObj.object.objectId,
      arguments: [{ value: cmd.field === "password" }],
      functionDeclaration: "function(requirePassword) { const tag = String(this.tagName || '').toUpperCase(); if (requirePassword && (tag !== 'INPUT' || String(this.type || '').toLowerCase() !== 'password')) return { ok: false, reason: 'not_password_input' }; if (this.disabled || this.readOnly) return { ok: false, reason: 'disabled_or_readonly' }; if (document.activeElement !== this) return { ok: false, reason: 'not_focused' }; return { ok: true }; }",
      returnByValue: true,
    }, sid).catch(() => undefined);
    if (verifyRes?.result?.value?.ok !== true) {
      return {
        ok: false,
        errorCode: "REF_STALE_OR_OBSCURED",
        reason: verifyRes?.result?.value?.reason || "focus_verify_failed",
      };
    }
    await this.x11.keypress(["Control", "a"]);
    await this.x11.keypress(["Backspace"]);
    await this.transport.send("Input.insertText", { text: cmd.secretValue }, sid);
    if (cmd.submit) await this.x11.keypress(["Enter"]);
    return { ok: true, field: cmd.field, origin: topOrigin };
  }
}
