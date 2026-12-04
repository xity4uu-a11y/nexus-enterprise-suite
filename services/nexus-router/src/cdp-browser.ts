import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Real Headless Chrome CDP AI Browser Engine
 * Synthesizes core architectural innovations from the top GitHub AI browser repositories:
 *  - `browser-use/browser-use` (122k★): Raw CDP + DomService interactive element indexing [1..N] +
 *    exact viewport bounding boxes (Set-of-Mark overlays) + replayable AgentHistoryList
 *  - `browserbase/stagehand` (26k★): `act()`, `observe()`, and structured `extract()` primitives
 *  - `microsoft/playwright-mcp` (40k★): Compact Accessibility Tree (`AXTree`) snapshots
 *  - `firecrawl/firecrawl` (216k★): Clean LLM-ready Markdown + JSON schema extraction
 *  - `steel-dev/steel-browser` (8k★) & `lightpanda-io/browser` (42k★): Persistent browser sessions
 *    + live rendered screenshots + zero-token deterministic action replay
 */

const BLOCKED_HOSTS = new Set([
  "169.254.169.254",
  "metadata.google.internal",
  "100.100.100.200",
  "localhost",
  "127.0.0.1",
  "::1",
  "0.0.0.0",
]);

function isBlockedPrivateIp(host: string): boolean {
  if (BLOCKED_HOSTS.has(host.toLowerCase())) return true;
  if (/^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(host)) return true;
  return false;
}

export function findLocalChromeBinary(): string | null {
  const candidates = [
    process.env.NEXUS_CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter((x): x is string => Boolean(x));

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export interface IndexedInteractiveElement {
  index: number;
  tag: string;
  role: string;
  name: string;
  href?: string;
  inputType?: string;
  placeholder?: string;
  value?: string;
  rect: { x: number; y: number; width: number; height: number };
}

export interface RecordedBrowserStep {
  stepIndex: number;
  action: "navigate" | "click" | "click_xy" | "type" | "scroll" | "back" | "forward" | "reload" | "act";
  detail: string;
  targetIndex?: number;
  text?: string;
  x?: number;
  y?: number;
  direction?: "up" | "down";
  urlAfter: string;
  domSha256: string;
  latencyMs: number;
  timestamp: string;
}

export interface CdpBrowserSnapshot {
  sessionId: string;
  engine: "chrome-cdp-live" | "http-fallback";
  chromeBinary: string | null;
  url: string;
  title: string;
  viewport: { width: number; height: number };
  screenshotDataUrl: string | null;
  interactiveElements: IndexedInteractiveElement[];
  axTreeText: string;
  markdown: string;
  metaDescription: string;
  domSha256: string;
  scrollY: number;
  scrollHeight: number;
  canGoBack: boolean;
  canGoForward: boolean;
  latencyMs: number;
  recordedSteps: RecordedBrowserStep[];
  capturedAt: string;
}

interface PendingRpc {
  resolve: (val: unknown) => void;
  reject: (err: Error) => void;
}

class RawCdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRpc>();
  private closed = false;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (evt) => {
      try {
        const msg = JSON.parse(String(evt.data)) as { id?: number; result?: unknown; error?: { message?: string } };
        if (msg.id && this.pending.has(msg.id)) {
          const p = this.pending.get(msg.id)!;
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message ?? "CDP error"));
          else p.resolve(msg.result);
        }
      } catch {
        // ignore non-json frames
      }
    });
    ws.addEventListener("close", () => {
      this.closed = true;
      for (const [, p] of this.pending) p.reject(new Error("CDP WebSocket closed"));
      this.pending.clear();
    });
  }

  static async connect(wsUrl: string): Promise<RawCdpClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => reject(new Error("CDP WebSocket connect timeout")), 8_000);
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve(new RawCdpClient(ws));
      });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("CDP WebSocket error"));
      });
    });
  }

  isOpen(): boolean {
    return !this.closed && this.ws.readyState === WebSocket.OPEN;
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (!this.isOpen()) return Promise.reject(new Error("CDP WebSocket is not open"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout calling ${method}`));
      }, 15_000);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    this.closed = true;
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

const DOM_EXTRACTION_SCRIPT = `(() => {
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 720;
  const sel = 'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [onclick]';
  const nodes = Array.from(document.querySelectorAll(sel));
  const elements = [];
  let idx = 1;
  for (const el of nodes) {
    if (elements.length >= 65) break;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) continue;
    if (r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) continue;
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'button' ? 'button' : tag === 'input' ? 'textbox' : tag === 'select' ? 'combobox' : tag);
    const aria = el.getAttribute('aria-label') || el.getAttribute('title') || '';
    const text = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
    const placeholder = el.getAttribute('placeholder') || '';
    const name = (aria || text || placeholder || el.getAttribute('name') || tag).slice(0, 90);
    el.setAttribute('data-nexus-idx', String(idx));
    elements.push({
      index: idx,
      tag,
      role,
      name,
      href: tag === 'a' ? (el.href || undefined) : undefined,
      inputType: tag === 'input' ? (el.getAttribute('type') || 'text') : undefined,
      placeholder: placeholder || undefined,
      value: ('value' in el && typeof el.value === 'string' && el.value) ? el.value.slice(0, 60) : undefined,
      rect: {
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      },
    });
    idx++;
  }

  // Build Playwright-MCP style compact Accessibility Tree + Firecrawl style clean Markdown
  const axLines = ['[document] ' + (document.title || location.href)];
  const mdLines = ['# ' + (document.title || location.hostname), ''];
  const metaDesc = document.querySelector('meta[name="description"]')?.getAttribute('content') || '';
  if (metaDesc) mdLines.push('> ' + metaDesc.trim(), '');

  const contentNodes = Array.from(document.querySelectorAll('h1,h2,h3,h4,p,li,pre,blockquote'));
  const seenText = new Set();
  for (const cn of contentNodes) {
    if (mdLines.length > 90) break;
    const t = (cn.innerText || '').replace(/\\s+/g, ' ').trim();
    if (t.length < 4 || seenText.has(t)) continue;
    seenText.add(t);
    const tg = cn.tagName.toLowerCase();
    if (tg === 'h1') mdLines.push('## ' + t, '');
    else if (tg === 'h2') mdLines.push('### ' + t, '');
    else if (tg === 'h3' || tg === 'h4') mdLines.push('#### ' + t, '');
    else if (tg === 'li') mdLines.push('- ' + t.slice(0, 260));
    else if (t.length >= 20) mdLines.push(t.slice(0, 500), '');
  }

  for (const item of elements) {
    const extra = item.href ? ' -> ' + item.href : item.placeholder ? ' placeholder="' + item.placeholder + '"' : '';
    axLines.push('  [' + item.index + '] ' + item.role + ' "' + item.name.replace(/"/g, "'") + '"' + extra);
  }

  const rawText = (document.body?.innerText || '').slice(0, 6000);
  return {
    url: location.href,
    title: document.title || location.hostname,
    metaDescription: metaDesc.slice(0, 300),
    elements,
    axTreeText: axLines.join('\\n'),
    markdown: mdLines.join('\\n').slice(0, 10000),
    rawText,
    scrollY: Math.round(window.scrollY || 0),
    scrollHeight: Math.round(document.documentElement?.scrollHeight || 720),
    viewport: { width: vw, height: vh },
  };
})()`;

interface ActiveCdpSession {
  sessionId: string;
  chromeProc: ChildProcess;
  userDataDir: string;
  client: RawCdpClient;
  recordedSteps: RecordedBrowserStep[];
  lastSnapshot: CdpBrowserSnapshot | null;
  lastUsedMs: number;
}

export class NexusCdpAiBrowserManager {
  private readonly sessions = new Map<string, ActiveCdpSession>();
  private readonly chromeBinary: string | null;
  private readonly allowLocalhost: boolean;
  private reapTimer: NodeJS.Timeout | null = null;

  constructor(options?: { allowLocalhost?: boolean }) {
    this.chromeBinary = findLocalChromeBinary();
    this.allowLocalhost = options?.allowLocalhost ?? false;
    this.reapTimer = setInterval(() => this.reapIdleSessions(), 60_000);
    this.reapTimer.unref?.();
  }

  getEngineInfo(): { available: boolean; chromeBinary: string | null; activeSessions: number } {
    return {
      available: Boolean(this.chromeBinary),
      chromeBinary: this.chromeBinary,
      activeSessions: this.sessions.size,
    };
  }

  private validateUrl(rawUrl: string): string {
    const trimmed = rawUrl.trim();
    const normalized = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : /^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed)
        ? `https://${trimmed}`
        : `https://en.wikipedia.org/wiki/${encodeURIComponent(trimmed.replace(/\s+/g, "_"))}`;
    let parsed: URL;
    try {
      parsed = new URL(normalized);
    } catch {
      throw new Error(`Invalid browser URL: ${rawUrl}`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Disallowed URL scheme: ${parsed.protocol}`);
    }
    if (!this.allowLocalhost && isBlockedPrivateIp(parsed.hostname)) {
      throw new Error(`SSRF Shield blocked private/loopback host: ${parsed.hostname}`);
    }
    return parsed.toString();
  }

  private async getOrCreateSession(requestedSessionId?: string): Promise<ActiveCdpSession> {
    if (requestedSessionId && this.sessions.has(requestedSessionId)) {
      const existing = this.sessions.get(requestedSessionId)!;
      if (existing.client.isOpen()) {
        existing.lastUsedMs = Date.now();
        return existing;
      }
      await this.closeSession(requestedSessionId);
    }

    if (!this.chromeBinary) {
      throw new Error("Local Chrome/Edge binary not found for CDP session.");
    }

    // Bound total concurrent headless Chrome instances to protect host RAM
    if (this.sessions.size >= 3) {
      const oldest = [...this.sessions.values()].sort((a, b) => a.lastUsedMs - b.lastUsedMs)[0];
      if (oldest) await this.closeSession(oldest.sessionId);
    }

    const sessionId = requestedSessionId?.trim() || `cdp_${crypto.randomBytes(5).toString("hex")}`;
    const debugPort = 41000 + crypto.randomInt(0, 8000);
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-cdp-"));

    const chromeProc = spawn(
      this.chromeBinary,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-networking",
        "--disable-sync",
        "--metrics-recording-only",
        "--window-size=1280,720",
        `--remote-debugging-port=${debugPort}`,
        `--user-data-dir=${userDataDir}`,
        "about:blank",
      ],
      { stdio: "ignore", windowsHide: true }
    );

    // Poll Chrome DevTools JSON target list until ready
    let wsUrl = "";
    const deadline = Date.now() + 9_000;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`, { signal: AbortSignal.timeout(1200) });
        if (res.ok) {
          const targets = (await res.json()) as Array<{ type: string; webSocketDebuggerUrl?: string }>;
          const pageTarget = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
          if (pageTarget?.webSocketDebuggerUrl) {
            wsUrl = pageTarget.webSocketDebuggerUrl;
            break;
          }
        }
      } catch {
        // waiting for Chrome boot
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    if (!wsUrl) {
      try {
        chromeProc.kill();
      } catch {
        // ignore
      }
      fs.rmSync(userDataDir, { recursive: true, force: true });
      throw new Error("Headless Chrome failed to expose CDP debugger WebSocket.");
    }

    const client = await RawCdpClient.connect(wsUrl);
    await client.send("Page.enable");
    await client.send("Runtime.enable");
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const session: ActiveCdpSession = {
      sessionId,
      chromeProc,
      userDataDir,
      client,
      recordedSteps: [],
      lastSnapshot: null,
      lastUsedMs: Date.now(),
    };
    this.sessions.set(sessionId, session);
    return session;
  }

  private async captureSnapshot(session: ActiveCdpSession, startedMs: number): Promise<CdpBrowserSnapshot> {
    const evalRes = await session.client.send<{ result?: { value?: Record<string, unknown> } }>("Runtime.evaluate", {
      expression: DOM_EXTRACTION_SCRIPT,
      returnByValue: true,
    });
    const extracted = evalRes.result?.value ?? {};

    const navHist = await session.client
      .send<{ currentIndex: number; entries: unknown[] }>("Page.getNavigationHistory")
      .catch(() => ({ currentIndex: 0, entries: [] }));

    const shotRes = await session.client
      .send<{ data?: string }>("Page.captureScreenshot", { format: "jpeg", quality: 78 })
      .catch(() => ({ data: undefined }));

    const url = String(extracted.url ?? "about:blank");
    const title = String(extracted.title ?? url);
    const rawText = String(extracted.rawText ?? "");
    const domSha256 = crypto.createHash("sha256").update(`${url}|${title}|${rawText}`).digest("hex");

    const snap: CdpBrowserSnapshot = {
      sessionId: session.sessionId,
      engine: "chrome-cdp-live",
      chromeBinary: this.chromeBinary,
      url,
      title,
      viewport: (extracted.viewport as { width: number; height: number }) ?? { width: 1280, height: 720 },
      screenshotDataUrl: shotRes.data ? `data:image/jpeg;base64,${shotRes.data}` : null,
      interactiveElements: (extracted.elements as IndexedInteractiveElement[]) ?? [],
      axTreeText: String(extracted.axTreeText ?? ""),
      markdown: String(extracted.markdown ?? ""),
      metaDescription: String(extracted.metaDescription ?? ""),
      domSha256,
      scrollY: Number(extracted.scrollY ?? 0),
      scrollHeight: Number(extracted.scrollHeight ?? 720),
      canGoBack: navHist.currentIndex > 0,
      canGoForward: navHist.currentIndex < navHist.entries.length - 1,
      latencyMs: Math.max(1, Date.now() - startedMs),
      recordedSteps: [...session.recordedSteps],
      capturedAt: new Date().toISOString(),
    };
    session.lastSnapshot = snap;
    session.lastUsedMs = Date.now();
    return snap;
  }

  async navigate(params: { sessionId?: string; url: string; record?: boolean }): Promise<CdpBrowserSnapshot> {
    const started = Date.now();
    const safeUrl = this.validateUrl(params.url);
    const session = await this.getOrCreateSession(params.sessionId);

    await session.client.send("Page.navigate", { url: safeUrl });
    // Wait briefly for network & client-side JS hydration
    await this.waitForLoad(session.client);

    const snap = await this.captureSnapshot(session, started);
    if (params.record !== false) {
      session.recordedSteps.push({
        stepIndex: session.recordedSteps.length + 1,
        action: "navigate",
        detail: `Navigate -> ${safeUrl}`,
        urlAfter: snap.url,
        domSha256: snap.domSha256,
        latencyMs: snap.latencyMs,
        timestamp: snap.capturedAt,
      });
      snap.recordedSteps = [...session.recordedSteps];
    }
    return snap;
  }

  private async waitForLoad(client: RawCdpClient, maxMs = 4500): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < maxMs) {
      try {
        const res = await client.send<{ result?: { value?: string } }>("Runtime.evaluate", {
          expression: "document.readyState",
          returnByValue: true,
        });
        if (res.result?.value === "complete") {
          await new Promise((r) => setTimeout(r, 350));
          return;
        }
      } catch {
        // page transitioning
      }
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  /**
   * Executes Stagehand / browser-use atomic primitives against the live Headless Chrome session:
   *   click(index), click_xy(x,y), type(index, text, submit), scroll(down|up), back, forward, reload, act(instruction)
   */
  async executeAction(params: {
    sessionId: string;
    action: "click" | "click_xy" | "type" | "scroll" | "back" | "forward" | "reload" | "act";
    index?: number;
    x?: number;
    y?: number;
    text?: string;
    submit?: boolean;
    direction?: "up" | "down";
    instruction?: string;
    record?: boolean;
  }): Promise<CdpBrowserSnapshot> {
    const started = Date.now();
    const session = this.sessions.get(params.sessionId);
    if (!session || !session.client.isOpen()) {
      throw new Error(`CDP session '${params.sessionId}' is not active. Navigate to a URL first.`);
    }

    let actionLabel = params.action;
    let detail = "";
    let resolvedIndex = params.index;

    // Stagehand-style natural-language `act(instruction)` resolver
    if (params.action === "act" && params.instruction?.trim()) {
      const instr = params.instruction.trim();
      const lower = instr.toLowerCase();
      if (/^scroll\s+up/.test(lower)) {
        return this.executeAction({ ...params, action: "scroll", direction: "up" });
      }
      if (/^scroll(\s+down)?$/.test(lower) || lower.includes("scroll down")) {
        return this.executeAction({ ...params, action: "scroll", direction: "down" });
      }
      const typeMatch = instr.match(/^(?:type|enter|search|fill)\s+["']?(.+?)["']?(?:\s+(?:into|in)\s+(.+))?$/i);
      if (typeMatch?.[1]) {
        const textToType = typeMatch[1].trim();
        const hint = (typeMatch[2] ?? "").toLowerCase();
        const inputs = (session.lastSnapshot?.interactiveElements ?? []).filter(
          (e) => e.tag === "input" || e.tag === "textarea" || e.role === "textbox"
        );
        const match =
          inputs.find((e) => hint && `${e.name} ${e.placeholder ?? ""}`.toLowerCase().includes(hint)) ?? inputs[0];
        if (!match) throw new Error(`Stagehand act() could not find an input element matching "${instr}".`);
        return this.executeAction({
          ...params,
          action: "type",
          index: match.index,
          text: textToType,
          submit: true,
        });
      }
      // Otherwise semantic click match across indexed interactive elements
      const queryWords = lower
        .replace(/^(click|open|press|go to|select)\s+/i, "")
        .split(/\s+/)
        .filter((w) => w.length > 1);
      const scored = (session.lastSnapshot?.interactiveElements ?? [])
        .map((el) => {
          const hay = `${el.name} ${el.href ?? ""} ${el.role}`.toLowerCase();
          const score = queryWords.reduce((s, w) => s + (hay.includes(w) ? 10 : 0), 0);
          return { el, score };
        })
        .sort((a, b) => b.score - a.score);
      if (!scored[0] || scored[0].score === 0) {
        throw new Error(`Stagehand act() found no interactive element matching "${instr}".`);
      }
      return this.executeAction({ ...params, action: "click", index: scored[0].el.index });
    }

    if (params.action === "click" && resolvedIndex !== undefined) {
      const el = session.lastSnapshot?.interactiveElements.find((e) => e.index === resolvedIndex);
      if (!el) throw new Error(`Interactive element [${resolvedIndex}] not found in current viewport.`);
      const cx = Math.round(el.rect.x + el.rect.width / 2);
      const cy = Math.round(el.rect.y + el.rect.height / 2);
      await this.dispatchClick(session.client, cx, cy);
      detail = `Click [${el.index}] ${el.role} "${el.name.slice(0, 42)}"`;
      await this.waitForLoad(session.client, 2200);
    } else if (params.action === "click_xy" && params.x !== undefined && params.y !== undefined) {
      await this.dispatchClick(session.client, Math.round(params.x), Math.round(params.y));
      detail = `Click viewport (${Math.round(params.x)}, ${Math.round(params.y)})`;
      await this.waitForLoad(session.client, 2000);
    } else if (params.action === "type" && resolvedIndex !== undefined) {
      const text = params.text ?? "";
      const el = session.lastSnapshot?.interactiveElements.find((e) => e.index === resolvedIndex);
      if (!el) throw new Error(`Input element [${resolvedIndex}] not found in current viewport.`);
      const cx = Math.round(el.rect.x + el.rect.width / 2);
      const cy = Math.round(el.rect.y + el.rect.height / 2);
      await this.dispatchClick(session.client, cx, cy);
      await session.client.send("Runtime.evaluate", {
        expression: `(() => {
          const el = document.querySelector('[data-nexus-idx="${resolvedIndex}"]');
          if (el) { el.focus(); if ('value' in el) el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
        })()`,
      });
      if (params.submit) {
        await session.client.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await session.client.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await this.waitForLoad(session.client, 2400);
      }
      detail = `Type "${text.slice(0, 40)}" into [${el.index}] ${el.name.slice(0, 30)}${params.submit ? " + Enter" : ""}`;
    } else if (params.action === "scroll") {
      const delta = params.direction === "up" ? -520 : 520;
      await session.client.send("Runtime.evaluate", { expression: `window.scrollBy(0, ${delta})` });
      await new Promise((r) => setTimeout(r, 250));
      detail = `Scroll ${params.direction === "up" ? "up" : "down"} (${delta}px)`;
    } else if (params.action === "back") {
      await session.client.send("Runtime.evaluate", { expression: "window.history.back()" });
      await this.waitForLoad(session.client, 2200);
      detail = "History Back";
    } else if (params.action === "forward") {
      await session.client.send("Runtime.evaluate", { expression: "window.history.forward()" });
      await this.waitForLoad(session.client, 2200);
      detail = "History Forward";
    } else if (params.action === "reload") {
      await session.client.send("Page.reload", { ignoreCache: false });
      await this.waitForLoad(session.client, 3000);
      detail = "Reload Page";
    }

    const snap = await this.captureSnapshot(session, started);
    if (params.record !== false) {
      session.recordedSteps.push({
        stepIndex: session.recordedSteps.length + 1,
        action: actionLabel,
        detail,
        targetIndex: resolvedIndex,
        text: params.text,
        x: params.x,
        y: params.y,
        direction: params.direction,
        urlAfter: snap.url,
        domSha256: snap.domSha256,
        latencyMs: snap.latencyMs,
        timestamp: snap.capturedAt,
      });
      snap.recordedSteps = [...session.recordedSteps];
    }
    return snap;
  }

  /**
   * Stagehand `observe(query)` primitive — semantically ranks matching interactive DOM handles.
   */
  observeSession(sessionId: string, query: string): { sessionId: string; query: string; matches: IndexedInteractiveElement[] } {
    const session = this.sessions.get(sessionId);
    if (!session?.lastSnapshot) throw new Error(`No active snapshot for session '${sessionId}'.`);
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const all = session.lastSnapshot.interactiveElements;
    const matches = words.length === 0
      ? all.slice(0, 20)
      : all.filter((e) => {
          const hay = `${e.role} ${e.name} ${e.href ?? ""} ${e.placeholder ?? ""}`.toLowerCase();
          return words.some((w) => hay.includes(w));
        });
    return { sessionId, query, matches };
  }

  /**
   * Firecrawl + Stagehand `extract(schemaFields)` primitive — extracts structured JSON fields from live DOM.
   */
  extractStructured(sessionId: string, fields: string[]): Record<string, unknown> {
    const session = this.sessions.get(sessionId);
    if (!session?.lastSnapshot) throw new Error(`No active snapshot for session '${sessionId}'.`);
    const s = session.lastSnapshot;
    const out: Record<string, unknown> = {
      url: s.url,
      title: s.title,
      domSha256: s.domSha256,
      extractedAt: new Date().toISOString(),
    };
    const requested = fields.length > 0 ? fields : ["title", "summary", "links", "buttons", "inputs"];
    for (const f of requested) {
      const k = f.trim().toLowerCase();
      if (k === "title") out[f] = s.title;
      else if (k === "summary" || k === "description") out[f] = s.metaDescription || s.markdown.slice(0, 350);
      else if (k === "links") out[f] = s.interactiveElements.filter((e) => e.href).map((e) => ({ index: e.index, text: e.name, href: e.href }));
      else if (k === "buttons") out[f] = s.interactiveElements.filter((e) => e.role === "button").map((e) => ({ index: e.index, label: e.name }));
      else if (k === "inputs") out[f] = s.interactiveElements.filter((e) => e.tag === "input" || e.tag === "textarea").map((e) => ({ index: e.index, name: e.name, type: e.inputType }));
      else if (k === "markdown") out[f] = s.markdown;
      else out[f] = s.markdown.slice(0, 280);
    }
    return out;
  }

  /**
   * browser-use / Lightpanda deterministic workflow replay (zero LLM tokens burned!)
   */
  async replaySession(sessionId: string): Promise<{ replayedSteps: number; finalSnapshot: CdpBrowserSnapshot }> {
    const session = this.sessions.get(sessionId);
    if (!session || session.recordedSteps.length === 0) {
      throw new Error("No recorded steps available to replay.");
    }
    const stepsCopy = [...session.recordedSteps];
    let lastSnap = session.lastSnapshot!;
    for (const step of stepsCopy) {
      if (step.action === "navigate") {
        lastSnap = await this.navigate({ sessionId, url: step.urlAfter, record: false });
      } else if (step.action === "click" && step.targetIndex !== undefined) {
        lastSnap = await this.executeAction({ sessionId, action: "click", index: step.targetIndex, record: false });
      } else if (step.action === "type" && step.targetIndex !== undefined) {
        lastSnap = await this.executeAction({ sessionId, action: "type", index: step.targetIndex, text: step.text ?? "", submit: true, record: false });
      } else if (step.action === "scroll") {
        lastSnap = await this.executeAction({ sessionId, action: "scroll", direction: step.direction ?? "down", record: false });
      }
    }
    return { replayedSteps: stepsCopy.length, finalSnapshot: lastSnap };
  }

  private async dispatchClick(client: RawCdpClient, x: number, y: number): Promise<void> {
    await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", clickCount: 0 });
    await client.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await client.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  }

  async closeSession(sessionId: string): Promise<void> {
    const s = this.sessions.get(sessionId);
    if (!s) return;
    this.sessions.delete(sessionId);
    s.client.close();
    try {
      s.chromeProc.kill();
    } catch {
      // ignore
    }
    setTimeout(() => {
      try {
        fs.rmSync(s.userDataDir, { recursive: true, force: true });
      } catch {
        // ignore Windows temp cleanup delay
      }
    }, 500);
  }

  private reapIdleSessions(): void {
    const cutoff = Date.now() - 10 * 60_000;
    for (const [id, s] of this.sessions.entries()) {
      if (s.lastUsedMs < cutoff) {
        void this.closeSession(id);
      }
    }
  }

  async closeAll(): Promise<void> {
    if (this.reapTimer) {
      clearInterval(this.reapTimer);
      this.reapTimer = null;
    }
    await Promise.all([...this.sessions.keys()].map((id) => this.closeSession(id)));
  }
}
