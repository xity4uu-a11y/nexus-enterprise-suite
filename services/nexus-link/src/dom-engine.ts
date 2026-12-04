import { sha256Hex } from "./crypto";
import { validateEgressUrl } from "./security";
import type {
  AccessibilityNode,
  ActInput,
  BrowserDriverKind,
  ExtractedTable,
  PageSnapshot,
  SessionPolicy,
} from "./types";

interface ParsedForm {
  index: number;
  action: string;
  method: "GET" | "POST";
  fields: Record<string, string>;
}

interface SessionRuntimeContext {
  cookies: Map<string, string>;
  currentHtml: string;
  currentUrl: string;
  lastSnapshot: PageSnapshot | null;
  forms: ParsedForm[];
  elementMap: Map<string, AccessibilityNode>;
}

export interface BrowserDriver {
  readonly kind: BrowserDriverKind;
  navigate(
    sessionId: string,
    url: string,
    policy: SessionPolicy,
    headers?: Record<string, string>
  ): Promise<PageSnapshot>;
  act(
    sessionId: string,
    action: ActInput,
    policy: SessionPolicy
  ): Promise<{ snapshot: PageSnapshot; extracted?: Record<string, unknown> }>;
  disposeSession(sessionId: string): void;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  );
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(attrText)) !== null) {
    const key = match[1]?.toLowerCase();
    if (!key) continue;
    const val = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = decodeHtmlEntities(val);
  }
  return attrs;
}

export function extractDomSnapshot(params: {
  url: string;
  finalUrl: string;
  httpStatus: number;
  contentType: string;
  bodyText: string;
  latencyMs: number;
}): {
  snapshot: PageSnapshot;
  forms: ParsedForm[];
  elementMap: Map<string, AccessibilityNode>;
} {
  const { url, finalUrl, httpStatus, contentType, bodyText, latencyMs } = params;
  const domSha256 = sha256Hex(bodyText);
  const byteLength = Buffer.byteLength(bodyText, "utf8");
  const capturedAt = new Date().toISOString();

  const accessibilityTree: AccessibilityNode[] = [];
  const elementMap = new Map<string, AccessibilityNode>();
  const forms: ParsedForm[] = [];
  const links: Array<{ ref: string; text: string; href: string }> = [];
  const headings: string[] = [];
  const tables: ExtractedTable[] = [];
  const structuredJsonLd: unknown[] = [];

  let refCounter = 0;
  const nextRef = (): string => {
    refCounter += 1;
    return `@e${refCounter}`;
  };

  // Non-HTML JSON/plain responses still yield structured accessibility snapshots
  if (!contentType.toLowerCase().includes("html") && !/<html|<body|<h1|<a\s/i.test(bodyText)) {
    let parsedJson: unknown = null;
    try {
      parsedJson = JSON.parse(bodyText);
      if (parsedJson !== null) structuredJsonLd.push(parsedJson);
    } catch {
      // plain text
    }
    return {
      snapshot: {
        url,
        finalUrl,
        httpStatus,
        contentType,
        title: parsedJson ? "JSON Document" : "Plain Text Document",
        description: "",
        textExcerpt: bodyText.slice(0, 1200),
        headings: [],
        links: [],
        tables: [],
        structuredJsonLd,
        accessibilityTree,
        domSha256,
        byteLength,
        latencyMs,
        capturedAt,
      },
      forms,
      elementMap,
    };
  }

  const titleMatch = bodyText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1] ? decodeHtmlEntities(titleMatch[1]) : new URL(finalUrl).hostname;

  let description = "";
  const metaRegex = /<meta\s+([^>]*?)>/gi;
  let metaMatch: RegExpExecArray | null;
  while ((metaMatch = metaRegex.exec(bodyText)) !== null) {
    const attrs = parseAttributes(metaMatch[1] ?? "");
    if ((attrs.name?.toLowerCase() === "description" || attrs.property?.toLowerCase() === "og:description") && attrs.content) {
      description = attrs.content;
      break;
    }
  }

  // Extract JSON-LD structured metadata
  const ldRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let ldMatch: RegExpExecArray | null;
  while ((ldMatch = ldRegex.exec(bodyText)) !== null) {
    try {
      const parsed = JSON.parse((ldMatch[1] ?? "").trim());
      structuredJsonLd.push(parsed);
    } catch {
      // ignore malformed json-ld
    }
  }

  // Extract headings
  const headingRegex = /<(h[1-6])[^>]*>([\s\S]*?)<\/\1>/gi;
  let hMatch: RegExpExecArray | null;
  while ((hMatch = headingRegex.exec(bodyText)) !== null) {
    const tag = (hMatch[1] ?? "h1").toLowerCase();
    const text = stripTags(hMatch[2] ?? "");
    if (!text) continue;
    headings.push(text);
    const ref = nextRef();
    const node: AccessibilityNode = { ref, role: "heading", tag, name: text };
    accessibilityTree.push(node);
    elementMap.set(ref, node);
  }

  // Extract links
  const linkRegex = /<a\s+([^>]*?)>([\s\S]*?)<\/a>/gi;
  let aMatch: RegExpExecArray | null;
  while ((aMatch = linkRegex.exec(bodyText)) !== null) {
    const attrs = parseAttributes(aMatch[1] ?? "");
    const rawHref = attrs.href?.trim();
    if (!rawHref || rawHref.startsWith("#") || rawHref.toLowerCase().startsWith("javascript:")) continue;
    let resolvedHref: string;
    try {
      resolvedHref = new URL(rawHref, finalUrl).toString();
    } catch {
      continue;
    }
    const text = stripTags(aMatch[2] ?? "") || attrs["aria-label"] || resolvedHref;
    const ref = nextRef();
    const node: AccessibilityNode = { ref, role: "link", tag: "a", name: text, href: resolvedHref };
    accessibilityTree.push(node);
    elementMap.set(ref, node);
    links.push({ ref, text, href: resolvedHref });
  }

  // Extract forms & their interactive controls
  const formRegex = /<form([^>]*)>([\s\S]*?)<\/form>/gi;
  let fMatch: RegExpExecArray | null;
  let formIndex = 0;
  while ((fMatch = formRegex.exec(bodyText)) !== null) {
    const fAttrs = parseAttributes(fMatch[1] ?? "");
    const method = (fAttrs.method?.toUpperCase() === "POST" ? "POST" : "GET") as "GET" | "POST";
    let actionUrl = finalUrl;
    if (fAttrs.action) {
      try {
        actionUrl = new URL(fAttrs.action, finalUrl).toString();
      } catch {
        actionUrl = finalUrl;
      }
    }
    const formRec: ParsedForm = { index: formIndex, action: actionUrl, method, fields: {} };
    const formBody = fMatch[2] ?? "";

    const fRef = nextRef();
    const formNode: AccessibilityNode = {
      ref: fRef,
      role: "form",
      tag: "form",
      name: fAttrs["aria-label"] || fAttrs.name || `Form #${formIndex + 1} (${method})`,
      href: actionUrl,
      formIndex,
    };
    accessibilityTree.push(formNode);
    elementMap.set(fRef, formNode);

    const inputRegex = /<(input|textarea|select)\s*([^>]*?)>/gi;
    let iMatch: RegExpExecArray | null;
    while ((iMatch = inputRegex.exec(formBody)) !== null) {
      const tag = (iMatch[1] ?? "input").toLowerCase();
      const attrs = parseAttributes(iMatch[2] ?? "");
      const inputType = (attrs.type ?? (tag === "select" ? "select" : "text")).toLowerCase();
      const fieldName = attrs.name || attrs.id || `field_${refCounter + 1}`;
      const val = attrs.value ?? "";
      if (inputType === "submit") {
        const bRef = nextRef();
        const bNode: AccessibilityNode = {
          ref: bRef,
          role: "button",
          tag: "input",
          name: val || attrs["aria-label"] || "Submit",
          inputType: "submit",
          formIndex,
        };
        accessibilityTree.push(bNode);
        elementMap.set(bRef, bNode);
      } else if (inputType === "hidden") {
        formRec.fields[fieldName] = val;
      } else {
        formRec.fields[fieldName] = val;
        const iRef = nextRef();
        const iNode: AccessibilityNode = {
          ref: iRef,
          role: tag === "select" ? "select" : "textbox",
          tag,
          name: attrs["aria-label"] || attrs.placeholder || fieldName,
          inputName: fieldName,
          inputType,
          formIndex,
          value: val,
        };
        accessibilityTree.push(iNode);
        elementMap.set(iRef, iNode);
      }
    }

    const buttonRegex = /<button([^>]*)>([\s\S]*?)<\/button>/gi;
    let bMatch: RegExpExecArray | null;
    while ((bMatch = buttonRegex.exec(formBody)) !== null) {
      const attrs = parseAttributes(bMatch[1] ?? "");
      const bText = stripTags(bMatch[2] ?? "") || attrs["aria-label"] || "Button";
      const bRef = nextRef();
      const bNode: AccessibilityNode = {
        ref: bRef,
        role: "button",
        tag: "button",
        name: bText,
        inputType: attrs.type ?? "submit",
        formIndex,
      };
      accessibilityTree.push(bNode);
      elementMap.set(bRef, bNode);
    }

    forms.push(formRec);
    formIndex += 1;
  }

  // Extract standalone buttons outside forms
  const bodyWithoutForms = bodyText.replace(/<form[\s\S]*?<\/form>/gi, " ");
  const standaloneBtnRegex = /<button([^>]*)>([\s\S]*?)<\/button>/gi;
  let sbMatch: RegExpExecArray | null;
  while ((sbMatch = standaloneBtnRegex.exec(bodyWithoutForms)) !== null) {
    const attrs = parseAttributes(sbMatch[1] ?? "");
    const bText = stripTags(sbMatch[2] ?? "") || attrs["aria-label"] || "Button";
    const bRef = nextRef();
    const bNode: AccessibilityNode = { ref: bRef, role: "button", tag: "button", name: bText };
    accessibilityTree.push(bNode);
    elementMap.set(bRef, bNode);
  }

  // Extract HTML tables into clean structured rows
  const tableRegex = /<table[^>]*>([\s\S]*?)<\/table>/gi;
  let tMatch: RegExpExecArray | null;
  while ((tMatch = tableRegex.exec(bodyText)) !== null) {
    const tableBody = tMatch[1] ?? "";
    const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let rMatch: RegExpExecArray | null;
    const headers: string[] = [];
    const rows: string[][] = [];
    while ((rMatch = rowRegex.exec(tableBody)) !== null) {
      const rowHtml = rMatch[1] ?? "";
      const ths = [...rowHtml.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)].map((m) => stripTags(m[1] ?? ""));
      const tds = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => stripTags(m[1] ?? ""));
      if (ths.length > 0 && headers.length === 0) {
        headers.push(...ths);
      } else if (tds.length > 0) {
        rows.push(tds);
      }
    }
    if (headers.length > 0 || rows.length > 0) {
      tables.push({ headers, rows });
      const tRef = nextRef();
      const tNode: AccessibilityNode = {
        ref: tRef,
        role: "table",
        tag: "table",
        name: `Table (${headers.length} cols, ${rows.length} rows)`,
      };
      accessibilityTree.push(tNode);
      elementMap.set(tRef, tNode);
    }
  }

  const textExcerpt = stripTags(bodyText).slice(0, 1500);

  return {
    snapshot: {
      url,
      finalUrl,
      httpStatus,
      contentType,
      title,
      description,
      textExcerpt,
      headings,
      links,
      tables,
      structuredJsonLd,
      accessibilityTree,
      domSha256,
      byteLength,
      latencyMs,
      capturedAt,
    },
    forms,
    elementMap,
  };
}

export class BuiltInHttpDomDriver implements BrowserDriver {
  readonly kind: BrowserDriverKind = "http-dom";
  private readonly contexts = new Map<string, SessionRuntimeContext>();

  private getOrCreateContext(sessionId: string): SessionRuntimeContext {
    let ctx = this.contexts.get(sessionId);
    if (!ctx) {
      ctx = {
        cookies: new Map<string, string>(),
        currentHtml: "",
        currentUrl: "",
        lastSnapshot: null,
        forms: [],
        elementMap: new Map<string, AccessibilityNode>(),
      };
      this.contexts.set(sessionId, ctx);
    }
    return ctx;
  }

  private async fetchWithSafeRedirects(
    sessionId: string,
    startUrl: string,
    policy: SessionPolicy,
    init: { method: string; headers?: Record<string, string>; body?: string }
  ): Promise<{ finalUrl: string; status: number; contentType: string; bodyText: string; latencyMs: number }> {
    const ctx = this.getOrCreateContext(sessionId);
    let currentUrl = startUrl;
    let method = init.method;
    let body = init.body;
    const maxRedirects = 5;
    const startedAt = Date.now();

    for (let hop = 0; hop <= maxRedirects; hop++) {
      const check = await validateEgressUrl(currentUrl, policy);
      if (!check.allowed) {
        const err = new Error(check.reason) as Error & { securityRule?: string; attemptedUrl?: string };
        err.securityRule = check.rule;
        err.attemptedUrl = currentUrl;
        throw err;
      }

      const reqHeaders: Record<string, string> = {
        "User-Agent": "NexusLink-Headless/1.0 (Autonomous-Agent-Browser; +https://nexus-enterprise.internal)",
        Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
        ...(init.headers ?? {}),
      };
      if (ctx.cookies.size > 0) {
        reqHeaders.Cookie = [...ctx.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
      }

      const res = await fetch(currentUrl, {
        method,
        headers: reqHeaders,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(12_000),
      });

      const setCookie = res.headers.get("set-cookie");
      if (setCookie) {
        const firstPair = setCookie.split(";")[0]?.trim();
        if (firstPair && firstPair.includes("=")) {
          const idx = firstPair.indexOf("=");
          ctx.cookies.set(firstPair.slice(0, idx).trim(), firstPair.slice(idx + 1).trim());
        }
      }

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) break;
        currentUrl = new URL(location, currentUrl).toString();
        if (res.status === 303 || res.status === 302 || res.status === 301) {
          method = "GET";
          body = undefined;
        }
        continue;
      }

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > policy.maxResponseBytes) {
        throw new Error(
          `Response size (${buf.byteLength} bytes) exceeded session limit (${policy.maxResponseBytes} bytes)`
        );
      }

      return {
        finalUrl: currentUrl,
        status: res.status,
        contentType: res.headers.get("content-type") ?? "text/html",
        bodyText: buf.toString("utf8"),
        latencyMs: Date.now() - startedAt,
      };
    }

    throw new Error(`Exceeded maximum redirect hops (${maxRedirects}) navigating ${startUrl}`);
  }

  async navigate(
    sessionId: string,
    url: string,
    policy: SessionPolicy,
    headers?: Record<string, string>
  ): Promise<PageSnapshot> {
    const fetched = await this.fetchWithSafeRedirects(sessionId, url, policy, { method: "GET", headers });
    const extracted = extractDomSnapshot({
      url,
      finalUrl: fetched.finalUrl,
      httpStatus: fetched.status,
      contentType: fetched.contentType,
      bodyText: fetched.bodyText,
      latencyMs: fetched.latencyMs,
    });
    const ctx = this.getOrCreateContext(sessionId);
    ctx.currentHtml = fetched.bodyText;
    ctx.currentUrl = fetched.finalUrl;
    ctx.lastSnapshot = extracted.snapshot;
    ctx.forms = extracted.forms;
    ctx.elementMap = extracted.elementMap;
    return extracted.snapshot;
  }

  async act(
    sessionId: string,
    action: ActInput,
    policy: SessionPolicy
  ): Promise<{ snapshot: PageSnapshot; extracted?: Record<string, unknown> }> {
    const ctx = this.contexts.get(sessionId);
    if (!ctx || !ctx.lastSnapshot) {
      throw new Error("Session has not navigated to any page yet. Call navigate() first.");
    }

    if (action.type === "snapshot") {
      return { snapshot: ctx.lastSnapshot };
    }

    if (action.type === "extract") {
      const selector = action.selector?.trim().toLowerCase() ?? "all";
      const snap = ctx.lastSnapshot;
      const extracted: Record<string, unknown> =
        selector === "tables"
          ? { tables: snap.tables }
          : selector === "links"
            ? { links: snap.links }
            : selector === "headings"
              ? { headings: snap.headings }
              : selector === "jsonld"
                ? { structuredJsonLd: snap.structuredJsonLd }
                : {
                    title: snap.title,
                    description: snap.description,
                    headings: snap.headings,
                    linksCount: snap.links.length,
                    tables: snap.tables,
                    structuredJsonLd: snap.structuredJsonLd,
                    textExcerpt: snap.textExcerpt,
                  };
      return { snapshot: snap, extracted };
    }

    if (!action.ref) {
      throw new Error(`Action '${action.type}' requires an accessibility element ref (e.g. '@e1').`);
    }
    const target = ctx.elementMap.get(action.ref);
    if (!target) {
      throw new Error(`Element ref '${action.ref}' not found in current page accessibility tree.`);
    }

    if (action.type === "fill") {
      if (target.role !== "textbox" && target.role !== "select") {
        throw new Error(`Ref '${action.ref}' is a '${target.role}', not a fillable form input.`);
      }
      const nextVal = action.value ?? "";
      target.value = nextVal;
      if (target.formIndex !== undefined && target.inputName) {
        const form = ctx.forms[target.formIndex];
        if (form) form.fields[target.inputName] = nextVal;
      }
      return {
        snapshot: ctx.lastSnapshot,
        extracted: { filledRef: action.ref, inputName: target.inputName ?? target.name, value: nextVal },
      };
    }

    if (action.type === "click") {
      if (target.role === "link" && target.href) {
        const nextSnap = await this.navigate(sessionId, target.href, policy);
        return { snapshot: nextSnap, extracted: { clickedRef: action.ref, navigatedTo: nextSnap.finalUrl } };
      }

      if ((target.role === "button" || target.role === "form") && target.formIndex !== undefined) {
        const form = ctx.forms[target.formIndex];
        if (!form) {
          throw new Error(`Associated form #${target.formIndex} not found for ref '${action.ref}'.`);
        }
        const params = new URLSearchParams(form.fields);
        let fetched: { finalUrl: string; status: number; contentType: string; bodyText: string; latencyMs: number };
        if (form.method === "POST") {
          fetched = await this.fetchWithSafeRedirects(sessionId, form.action, policy, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: params.toString(),
          });
        } else {
          const targetUrl = new URL(form.action);
          for (const [k, v] of params.entries()) {
            targetUrl.searchParams.set(k, v);
          }
          fetched = await this.fetchWithSafeRedirects(sessionId, targetUrl.toString(), policy, { method: "GET" });
        }

        const extracted = extractDomSnapshot({
          url: form.action,
          finalUrl: fetched.finalUrl,
          httpStatus: fetched.status,
          contentType: fetched.contentType,
          bodyText: fetched.bodyText,
          latencyMs: fetched.latencyMs,
        });
        ctx.currentHtml = fetched.bodyText;
        ctx.currentUrl = fetched.finalUrl;
        ctx.lastSnapshot = extracted.snapshot;
        ctx.forms = extracted.forms;
        ctx.elementMap = extracted.elementMap;
        return {
          snapshot: extracted.snapshot,
          extracted: {
            submittedForm: form.index,
            method: form.method,
            fields: { ...form.fields },
            finalUrl: extracted.snapshot.finalUrl,
          },
        };
      }

      return {
        snapshot: ctx.lastSnapshot,
        extracted: { clickedRef: action.ref, role: target.role, note: "Non-navigating button acknowledged." },
      };
    }

    throw new Error(`Unsupported action type: ${String(action.type)}`);
  }

  disposeSession(sessionId: string): void {
    this.contexts.delete(sessionId);
  }
}

/**
 * Production CDP / Playwright Chromium adapter.
 * Connects to a remote Chromium CDP server (`NEXUS_CDP_URL`) when available;
 * transparently delegates DOM parsing to the same deterministic Accessibility Tree pipeline.
 */
export class CdpPlaywrightDriver implements BrowserDriver {
  readonly kind: BrowserDriverKind = "cdp-playwright";
  private readonly fallback = new BuiltInHttpDomDriver();

  private async tryCdpFetchHtml(url: string): Promise<{ html: string; finalUrl: string; status: number } | null> {
    const cdpUrl = process.env.NEXUS_CDP_URL?.trim();
    if (!cdpUrl) return null;
    try {
      // Dynamically probe optional playwright-core if provisioned in container
      const dynamicImport = new Function("m", "return import(m)") as (m: string) => Promise<{
        chromium?: {
          connectOverCDP(endpoint: string): Promise<{
            newContext(): Promise<{
              newPage(): Promise<{
                goto(u: string, opts: { waitUntil: string; timeout: number }): Promise<{ status(): number } | null>;
                content(): Promise<string>;
                url(): string;
              }>;
              close(): Promise<void>;
            }>;
            close(): Promise<void>;
          }>;
        };
      }>;
      const pw = await dynamicImport("playwright-core").catch(() => null);
      if (!pw?.chromium) return null;
      const browser = await pw.chromium.connectOverCDP(cdpUrl);
      try {
        const context = await browser.newContext();
        try {
          const page = await context.newPage();
          const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15_000 });
          const html = await page.content();
          return { html, finalUrl: page.url(), status: resp?.status() ?? 200 };
        } finally {
          await context.close();
        }
      } finally {
        await browser.close();
      }
    } catch {
      return null;
    }
  }

  async navigate(
    sessionId: string,
    url: string,
    policy: SessionPolicy,
    headers?: Record<string, string>
  ): Promise<PageSnapshot> {
    const check = await validateEgressUrl(url, policy);
    if (!check.allowed) {
      const err = new Error(check.reason) as Error & { securityRule?: string; attemptedUrl?: string };
      err.securityRule = check.rule;
      err.attemptedUrl = url;
      throw err;
    }
    const startedAt = Date.now();
    const cdpResult = await this.tryCdpFetchHtml(url);
    if (cdpResult) {
      return extractDomSnapshot({
        url,
        finalUrl: cdpResult.finalUrl,
        httpStatus: cdpResult.status,
        contentType: "text/html",
        bodyText: cdpResult.html,
        latencyMs: Date.now() - startedAt,
      }).snapshot;
    }
    return this.fallback.navigate(sessionId, url, policy, headers);
  }

  async act(
    sessionId: string,
    action: ActInput,
    policy: SessionPolicy
  ): Promise<{ snapshot: PageSnapshot; extracted?: Record<string, unknown> }> {
    return this.fallback.act(sessionId, action, policy);
  }

  disposeSession(sessionId: string): void {
    this.fallback.disposeSession(sessionId);
  }
}
