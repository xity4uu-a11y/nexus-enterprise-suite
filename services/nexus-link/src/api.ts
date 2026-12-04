import crypto from "node:crypto";
import http from "node:http";
import { renderNexusLinkDashboardHtml } from "./dashboard";
import { NexusLinkEngine, NexusLinkError } from "./engine";
import { renderNexusLinkMetrics } from "./metrics";
import type { ActInput, CreateSessionInput, NavigateInput, PageExecutionReceipt } from "./types";

function constantTimeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

async function readJsonBody<T>(req: http.IncomingMessage, maxBytes = 512_000): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) {
      throw new NexusLinkError("PAYLOAD_TOO_LARGE", "Request body exceeds maximum size.", 413);
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new NexusLinkError("INVALID_JSON", "Malformed JSON request body.", 400);
  }
}

function checkBearerToken(req: http.IncomingMessage, expectedToken?: string, altHeader?: string): boolean {
  const expected = expectedToken?.trim();
  if (!expected) return true;
  const auth = req.headers.authorization;
  if (auth && auth.startsWith("Bearer ")) {
    if (constantTimeMatch(auth.slice(7).trim(), expected)) return true;
  }
  if (altHeader) {
    const val = req.headers[altHeader];
    if (typeof val === "string" && constantTimeMatch(val.trim(), expected)) return true;
  }
  return false;
}

export interface NexusLinkServerOptions {
  apiToken?: string;
  metricsToken?: string;
}

export function createNexusLinkServer(engine: NexusLinkEngine, options?: NexusLinkServerOptions): http.Server {
  const apiToken = options?.apiToken ?? process.env.NEXUS_LINK_API_TOKEN;
  const metricsToken = options?.metricsToken ?? process.env.METRICS_TOKEN;

  return http.createServer(async (req, res) => {
    try {
      const method = req.method ?? "GET";
      const parsed = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      const pathname = parsed.pathname;

      if (method === "GET" && pathname === "/") {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
        });
        res.end(renderNexusLinkDashboardHtml());
        return;
      }

      if (method === "GET" && pathname === "/api/health") {
        const audit = await engine.verifyAuditChain();
        sendJson(res, 200, {
          status: audit.valid ? "healthy" : "degraded",
          platform: "Nexus Link",
          platformNumber: 5,
          backend: engine.store.backend,
          defaultDriver: engine.defaultDriver,
          signerKeyId: engine.signer.keyId,
          auditChainValid: audit.valid,
          auditEntries: audit.checkedEntries,
          timestamp: new Date().toISOString(),
        });
        return;
      }

      if (method === "GET" && pathname === "/api/metrics") {
        if (!checkBearerToken(req, metricsToken, "x-metrics-token")) {
          sendJson(res, 401, { error: "Unauthorized metrics scrape" });
          return;
        }
        const metricsText = await renderNexusLinkMetrics(engine);
        res.writeHead(200, { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" });
        res.end(metricsText);
        return;
      }

      if (pathname.startsWith("/api/v1/")) {
        if (!checkBearerToken(req, apiToken, "x-nexus-api-key")) {
          sendJson(res, 401, { error: "Unauthorized Nexus Link API request" });
          return;
        }
      }

      if (method === "GET" && pathname === "/api/v1/overview") {
        sendJson(res, 200, await engine.getOverview());
        return;
      }

      if (method === "GET" && pathname === "/api/v1/audit/verify") {
        sendJson(res, 200, await engine.verifyAuditChain());
        return;
      }

      if (method === "GET" && pathname === "/api/v1/sessions") {
        const limit = Math.min(200, Math.max(1, Number(parsed.searchParams.get("limit") ?? 50)));
        sendJson(res, 200, { sessions: await engine.store.listSessions(limit) });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/sessions") {
        const body = await readJsonBody<CreateSessionInput>(req);
        const session = await engine.createSession(body);
        sendJson(res, 201, session);
        return;
      }

      const sessionMatch = pathname.match(/^\/api\/v1\/sessions\/([^/]+)$/);
      if (sessionMatch?.[1]) {
        const sessionId = decodeURIComponent(sessionMatch[1]);
        if (method === "GET") {
          const session = await engine.store.getSession(sessionId);
          if (!session) {
            sendJson(res, 404, { error: "Session not found" });
            return;
          }
          sendJson(res, 200, session);
          return;
        }
        if (method === "DELETE") {
          const closed = await engine.closeSession(sessionId);
          sendJson(res, 200, closed);
          return;
        }
      }

      const navMatch = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/navigate$/);
      if (method === "POST" && navMatch?.[1]) {
        const sessionId = decodeURIComponent(navMatch[1]);
        const body = await readJsonBody<NavigateInput>(req);
        if (!body.url) {
          sendJson(res, 400, { error: "url is required" });
          return;
        }
        const result = await engine.navigate(sessionId, body);
        sendJson(res, 200, result);
        return;
      }

      const actMatch = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/act$/);
      if (method === "POST" && actMatch?.[1]) {
        const sessionId = decodeURIComponent(actMatch[1]);
        const body = await readJsonBody<ActInput>(req);
        const result = await engine.act(sessionId, body);
        sendJson(res, 200, result);
        return;
      }

      if (method === "GET" && pathname === "/api/v1/receipts") {
        const limit = Math.min(200, Math.max(1, Number(parsed.searchParams.get("limit") ?? 50)));
        sendJson(res, 200, { receipts: await engine.store.listReceipts(limit) });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/receipts/verify") {
        const body = await readJsonBody<{ receipt?: PageExecutionReceipt; expectedPublicKeyHex?: string }>(req);
        if (!body.receipt) {
          sendJson(res, 400, { error: "receipt object is required" });
          return;
        }
        sendJson(res, 200, engine.verifyReceipt(body.receipt, body.expectedPublicKeyHex));
        return;
      }

      if (method === "GET" && pathname === "/api/v1/security/blocks") {
        const limit = Math.min(200, Math.max(1, Number(parsed.searchParams.get("limit") ?? 50)));
        sendJson(res, 200, { blocks: await engine.store.listSecurityBlocks(limit) });
        return;
      }

      if (method === "GET" && pathname === "/api/v1/pool/stats") {
        sendJson(res, 200, engine.getPoolStats());
        return;
      }

      if (method === "POST" && pathname === "/api/v1/pool/reap") {
        const reaped = await engine.reapIdleSessions();
        sendJson(res, 200, { reapedCount: reaped.length, reapedSessionIds: reaped, stats: engine.getPoolStats() });
        return;
      }

      sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
    } catch (err) {
      if (err instanceof NexusLinkError) {
        sendJson(res, err.statusCode, { error: err.message, code: err.code });
        return;
      }
      sendJson(res, 500, { error: err instanceof Error ? err.message : "Internal server error" });
    }
  });
}
