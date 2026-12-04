import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeSecretEqual } from "./crypto";
import { renderTrustChainDashboardHtml } from "./dashboard";
import {
  recordPassportIssuedMetric,
  recordReputationUpdateMetric,
  recordVerificationMetric,
  renderTrustChainPrometheusMetrics,
} from "./metrics";
import { TrustChainError, type TrustChainRegistry } from "./registry";
import type {
  DidStatus,
  MachineKycPassport,
  RegisterAgentInput,
  UpdateReputationInput,
  VerifyDidInput,
} from "./types";

export interface TrustChainHttpOptions {
  /** Optional static Bearer / x-trustchain-api-key token for write/admin routes. */
  apiToken?: string;
  /** Optional Bearer token protecting GET /api/metrics. */
  metricsToken?: string;
  /** Maximum JSON request body size in bytes (default 256 KB). */
  maxBodyBytes?: number;
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Length": Buffer.byteLength(payload, "utf8"),
  });
  res.end(payload);
}

function sendHtml(res: ServerResponse, html: string): void {
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Content-Length": Buffer.byteLength(html, "utf8"),
  });
  res.end(html);
}

async function readJsonBody<T>(req: IncomingMessage, maxBytes: number): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new TrustChainError("PAYLOAD_TOO_LARGE", `Request body exceeds ${maxBytes} bytes`, 413);
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) {
    throw new TrustChainError("EMPTY_BODY", "JSON request body is required", 400);
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new TrustChainError("INVALID_JSON", "Malformed JSON request body", 400);
  }
}

function authorizeApiRequest(req: IncomingMessage, expectedToken: string | undefined): boolean {
  const token = expectedToken?.trim();
  if (!token) return true;
  const headerKey = req.headers["x-trustchain-api-key"];
  if (typeof headerKey === "string" && timingSafeSecretEqual(headerKey.trim(), token)) {
    return true;
  }
  const auth = req.headers.authorization;
  if (typeof auth === "string") {
    const trimmed = auth.trim();
    const supplied = trimmed.toLowerCase().startsWith("bearer ")
      ? trimmed.slice(7).trim()
      : trimmed;
    return timingSafeSecretEqual(supplied, token);
  }
  return false;
}

/**
 * Production HTTP handler exposing TrustChain ID Control Plane Dashboard & REST API v1:
 *  - GET  /                          -> Live Machine KYC & Reputation Control Plane Dashboard
 *  - GET  /api/v1/overview           -> Fleet KPIs, tier distribution, agents & audit chain
 *  - GET  /api/v1/agents             -> Filterable agent registry (?status, ?tier, ?aegisgateAgentId, ?a2aClearAgentId)
 *  - POST /api/v1/agents/register    -> registerAgent (Ed25519 DID + PoP)
 *  - POST /api/v1/reputation/update  -> updateReputation (AegisGate / A2A Clear telemetry)
 *  - POST /api/v1/did/verify         -> verifyDID (cryptographic DID + live challenge + reputation gate)
 *  - POST /api/v1/did/status         -> Administrative status transition (SUSPENDED / REVOKED / ACTIVE)
 *  - POST /api/v1/did/passport       -> Issue Ed25519-signed short-lived Machine KYC Passport
 *  - POST /api/v1/did/passport/verify -> Verify Ed25519 Machine KYC Passport offline
 *  - GET  /api/v1/did/:did           -> Resolve W3C DID Document & live reputation breakdown
 *  - GET  /api/v1/did/:did/history   -> Signed hash-chained reputation audit log
 *  - GET  /api/v1/audit/verify-chain -> Full SHA-256 + Ed25519 audit chain verification
 *  - GET  /api/metrics               -> Prometheus 0.0.4 metrics exposition
 *  - GET  /api/health                -> Liveness & storage readiness
 */
export function createTrustChainRequestHandler(
  registry: TrustChainRegistry,
  options: TrustChainHttpOptions = {}
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const maxBodyBytes = options.maxBodyBytes ?? 262_144;
  const apiToken = options.apiToken ?? process.env.TRUSTCHAIN_API_TOKEN;
  const metricsToken = options.metricsToken ?? process.env.METRICS_TOKEN;
  const dashboardHtml = renderTrustChainDashboardHtml();

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const method = (req.method ?? "GET").toUpperCase();
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const pathname = url.pathname;

      // Dashboard UI
      if (method === "GET" && (pathname === "/" || pathname === "/dashboard")) {
        sendHtml(res, dashboardHtml);
        return;
      }

      // Health endpoint (public for Docker / Kubernetes probes)
      if (method === "GET" && pathname === "/api/health") {
        const health = await registry.store.healthCheck();
        sendJson(res, health.ok ? 200 : 503, {
          status: health.ok ? "ok" : "degraded",
          service: "trustchain-id-registry",
          dbBackend: health.backend,
          registryKeyId: registry.registryKeyId,
          registryPublicKeyHex: registry.registryPublicKeyHex,
          live: true,
          ready: health.ok,
          ...(health.error ? { error: health.error } : {}),
          checkedAt: new Date().toISOString(),
        });
        return;
      }

      // Prometheus metrics endpoint (protected by METRICS_TOKEN if configured)
      if (method === "GET" && pathname === "/api/metrics") {
        if (!authorizeApiRequest(req, metricsToken)) {
          sendJson(res, 401, { error: "Unauthorized metrics scrape", code: "UNAUTHORIZED" });
          return;
        }
        const text = await renderTrustChainPrometheusMetrics(registry);
        res.writeHead(200, {
          "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
          "Cache-Control": "no-store",
          "Content-Length": Buffer.byteLength(text, "utf8"),
        });
        res.end(text);
        return;
      }

      // Fleet overview for dashboard & executive reporting
      if (method === "GET" && pathname === "/api/v1/overview") {
        const overview = await registry.getFleetOverview();
        sendJson(res, 200, overview);
        return;
      }

      // Filterable agents directory
      if (method === "GET" && pathname === "/api/v1/agents") {
        const aegisId = url.searchParams.get("aegisgateAgentId")?.trim();
        const a2aId = url.searchParams.get("a2aClearAgentId")?.trim();
        const statusFilter = url.searchParams.get("status")?.trim().toUpperCase();
        const tierFilter = url.searchParams.get("tier")?.trim().toUpperCase();

        if (aegisId) {
          const found = await registry.findByExternalAgentId("aegisgate", aegisId);
          sendJson(res, 200, { agents: found ? [found] : [], total: found ? 1 : 0 });
          return;
        }
        if (a2aId) {
          const found = await registry.findByExternalAgentId("a2aClear", a2aId);
          sendJson(res, 200, { agents: found ? [found] : [], total: found ? 1 : 0 });
          return;
        }

        let agents = await registry.listAgents(200);
        if (statusFilter) agents = agents.filter((a) => a.status === statusFilter);
        if (tierFilter) agents = agents.filter((a) => a.trustTier === tierFilter);
        sendJson(res, 200, { agents, total: agents.length });
        return;
      }

      // Mutating & privileged endpoints respect TRUSTCHAIN_API_TOKEN if configured
      if (
        (method === "POST" || pathname === "/api/v1/audit/verify-chain") &&
        !authorizeApiRequest(req, apiToken)
      ) {
        sendJson(res, 401, {
          error: "Unauthorized: valid Bearer token or x-trustchain-api-key required",
          code: "UNAUTHORIZED",
        });
        return;
      }

      // POST /api/v1/agents/register
      if (method === "POST" && pathname === "/api/v1/agents/register") {
        const body = await readJsonBody<RegisterAgentInput>(req, maxBodyBytes);
        const result = await registry.registerAgent(body);
        sendJson(res, 201, result);
        return;
      }

      // POST /api/v1/reputation/update
      if (method === "POST" && pathname === "/api/v1/reputation/update") {
        const body = await readJsonBody<UpdateReputationInput>(req, maxBodyBytes);
        const result = await registry.updateReputation(body);
        if (!result.idempotentReplay) {
          recordReputationUpdateMetric(body.source);
        }
        sendJson(res, 200, result);
        return;
      }

      // POST /api/v1/did/verify
      if (method === "POST" && pathname === "/api/v1/did/verify") {
        const body = await readJsonBody<VerifyDidInput>(req, maxBodyBytes);
        const result = await registry.verifyDID(body);
        recordVerificationMetric(result.authorized);
        sendJson(res, 200, result);
        return;
      }

      // POST /api/v1/did/status
      if (method === "POST" && pathname === "/api/v1/did/status") {
        const body = await readJsonBody<{
          did?: string;
          status?: DidStatus;
          reason?: string;
          operator?: string;
        }>(req, maxBodyBytes);
        if (!body.did || !body.status) {
          throw new TrustChainError("INVALID_REQUEST", "did and status are required", 400);
        }
        const identity = await registry.setDidStatus(
          body.did,
          body.status,
          body.reason ?? `Status changed to ${body.status}`,
          body.operator ?? "Security Admin"
        );
        sendJson(res, 200, { identity });
        return;
      }

      // POST /api/v1/did/passport
      if (method === "POST" && pathname === "/api/v1/did/passport") {
        const body = await readJsonBody<{ did?: string; ttlSeconds?: number }>(req, maxBodyBytes);
        if (!body.did) {
          throw new TrustChainError("INVALID_REQUEST", "did is required", 400);
        }
        const passport = await registry.issueMachinePassport(body.did, body.ttlSeconds);
        recordPassportIssuedMetric();
        sendJson(res, 201, passport);
        return;
      }

      // POST /api/v1/did/passport/verify
      if (method === "POST" && pathname === "/api/v1/did/passport/verify") {
        const body = await readJsonBody<MachineKycPassport>(req, maxBodyBytes);
        const verification = registry.verifyMachinePassport(body);
        sendJson(res, 200, verification);
        return;
      }

      // GET /api/v1/audit/verify-chain
      if (method === "GET" && pathname === "/api/v1/audit/verify-chain") {
        const report = await registry.verifyAuditChain();
        sendJson(res, report.valid ? 200 : 409, {
          ...report,
          registryKeyId: registry.registryKeyId,
          registryPublicKeyHex: registry.registryPublicKeyHex,
          verifiedAt: new Date().toISOString(),
        });
        return;
      }

      // GET /api/v1/did/:did/history
      if (method === "GET" && pathname.startsWith("/api/v1/did/") && pathname.endsWith("/history")) {
        const encodedDid = pathname.slice("/api/v1/did/".length, -"/history".length);
        const did = decodeURIComponent(encodedDid);
        const identity = await registry.getAgent(did);
        if (!identity) {
          sendJson(res, 404, { error: `DID '${did}' not found`, code: "DID_NOT_FOUND" });
          return;
        }
        const rawLimit = Number(url.searchParams.get("limit") ?? 100);
        const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(500, Math.floor(rawLimit))) : 100;
        const events = await registry.getReputationHistory(did, limit);
        sendJson(res, 200, { did, totalReturned: events.length, events });
        return;
      }

      // GET /api/v1/did/:did
      if (method === "GET" && pathname.startsWith("/api/v1/did/")) {
        const encodedDid = pathname.slice("/api/v1/did/".length);
        const did = decodeURIComponent(encodedDid);
        const identity = await registry.getAgent(did);
        if (!identity) {
          sendJson(res, 404, { error: `DID '${did}' not found`, code: "DID_NOT_FOUND" });
          return;
        }
        sendJson(res, 200, identity);
        return;
      }

      sendJson(res, 404, { error: `Route not found: ${method} ${pathname}`, code: "NOT_FOUND" });
    } catch (err) {
      if (err instanceof TrustChainError) {
        sendJson(res, err.statusCode, { error: err.message, code: err.code });
        return;
      }
      const message = err instanceof Error ? err.message : "Internal TrustChain server error";
      sendJson(res, 500, { error: message, code: "INTERNAL_ERROR" });
    }
  };
}

export function createTrustChainServer(
  registry: TrustChainRegistry,
  options: TrustChainHttpOptions = {}
): http.Server {
  const handler = createTrustChainRequestHandler(registry, options);
  return http.createServer((req, res) => {
    void handler(req, res);
  });
}
