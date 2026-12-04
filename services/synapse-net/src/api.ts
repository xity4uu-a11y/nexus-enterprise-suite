import crypto from "node:crypto";
import http from "node:http";
import { renderSynapseDashboardHtml } from "./dashboard";
import { renderSynapseMetrics } from "./metrics";
import { SynapseNetEngine, SynapseNetError } from "./network";
import type { AttestNodeInput, LinkNodesInput, PublishNodeInput, UnlockInsightInput } from "./types";

function constantTimeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody<T>(req: http.IncomingMessage, maxBytes = 512_000): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) throw new SynapseNetError("PAYLOAD_TOO_LARGE", "Request body too large.", 413);
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new SynapseNetError("INVALID_JSON", "Malformed JSON request body.", 400);
  }
}

function checkToken(req: http.IncomingMessage, expectedToken?: string, altHeader?: string): boolean {
  const expected = expectedToken?.trim();
  if (!expected) return true;
  const auth = req.headers.authorization;
  if (auth && auth.startsWith("Bearer ") && constantTimeMatch(auth.slice(7).trim(), expected)) return true;
  if (altHeader) {
    const val = req.headers[altHeader];
    if (typeof val === "string" && constantTimeMatch(val.trim(), expected)) return true;
  }
  return false;
}

export interface SynapseServerOptions {
  apiToken?: string;
  metricsToken?: string;
}

export function createSynapseServer(engine: SynapseNetEngine, options?: SynapseServerOptions): http.Server {
  const apiToken = options?.apiToken ?? process.env.SYNAPSE_NET_API_TOKEN;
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
        res.end(renderSynapseDashboardHtml());
        return;
      }

      if (method === "GET" && pathname === "/api/health") {
        const audit = await engine.verifyAuditChain();
        sendJson(res, 200, {
          status: audit.valid ? "healthy" : "degraded",
          platform: "Synapse Net",
          platformNumber: 6,
          backend: engine.store.backend,
          signerKeyId: engine.signer.keyId,
          auditChainValid: audit.valid,
          auditEntries: audit.checkedEntries,
          timestamp: new Date().toISOString(),
        });
        return;
      }

      if (method === "GET" && pathname === "/api/metrics") {
        if (!checkToken(req, metricsToken, "x-metrics-token")) {
          sendJson(res, 401, { error: "Unauthorized metrics scrape" });
          return;
        }
        res.writeHead(200, { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" });
        res.end(await renderSynapseMetrics(engine));
        return;
      }

      if (pathname.startsWith("/api/v1/")) {
        if (!checkToken(req, apiToken, "x-synapse-api-key")) {
          sendJson(res, 401, { error: "Unauthorized Synapse Net API request" });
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

      if (method === "GET" && pathname === "/api/v1/nodes") {
        const nodes = await engine.queryGraph({
          query: parsed.searchParams.get("q") ?? undefined,
          domain: parsed.searchParams.get("domain") ?? undefined,
          tag: parsed.searchParams.get("tag") ?? undefined,
          minConfidence: parsed.searchParams.get("minConfidence")
            ? Number(parsed.searchParams.get("minConfidence"))
            : undefined,
        });
        sendJson(res, 200, { nodes });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/nodes") {
        const body = await readJsonBody<PublishNodeInput>(req);
        const node = await engine.publishNode(body);
        sendJson(res, 201, node);
        return;
      }

      if (method === "POST" && pathname === "/api/v1/edges") {
        const body = await readJsonBody<LinkNodesInput>(req);
        sendJson(res, 201, await engine.linkNodes(body));
        return;
      }

      const nodeMatch = pathname.match(/^\/api\/v1\/nodes\/([^/]+)$/);
      if (method === "GET" && nodeMatch?.[1]) {
        const nodeId = decodeURIComponent(nodeMatch[1]);
        const viewerDid = parsed.searchParams.get("viewerDid") ?? undefined;
        const node = await engine.getNodePublic(nodeId, viewerDid);
        if (!node) {
          sendJson(res, 404, { error: "Knowledge node not found" });
          return;
        }
        sendJson(res, 200, node);
        return;
      }

      const attestMatch = pathname.match(/^\/api\/v1\/nodes\/([^/]+)\/attest$/);
      if (method === "POST" && attestMatch?.[1]) {
        const nodeId = decodeURIComponent(attestMatch[1]);
        const body = await readJsonBody<AttestNodeInput>(req);
        sendJson(res, 200, await engine.attestNode(nodeId, body));
        return;
      }

      const subMatch = pathname.match(/^\/api\/v1\/nodes\/([^/]+)\/subgraph$/);
      if (method === "GET" && subMatch?.[1]) {
        const nodeId = decodeURIComponent(subMatch[1]);
        const depth = Number(parsed.searchParams.get("depth") ?? 2);
        sendJson(res, 200, await engine.traverseSubgraph(nodeId, depth));
        return;
      }

      const unlockMatch = pathname.match(/^\/api\/v1\/nodes\/([^/]+)\/unlock$/);
      if (method === "POST" && unlockMatch?.[1]) {
        const nodeId = decodeURIComponent(unlockMatch[1]);
        const body = await readJsonBody<UnlockInsightInput>(req);
        sendJson(res, 200, await engine.unlockPremiumInsight(nodeId, body));
        return;
      }

      sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
    } catch (err) {
      if (err instanceof SynapseNetError) {
        sendJson(res, err.statusCode, { error: err.message, code: err.code });
        return;
      }
      sendJson(res, 500, { error: err instanceof Error ? err.message : "Internal server error" });
    }
  });
}
