import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeSecretEqual } from "./crypto";
import { renderSkillSwapDashboardHtml } from "./dashboard";
import { SkillSwapError, type SkillSwapEngine } from "./marketplace";
import { renderSkillSwapPrometheusMetrics } from "./metrics";
import type {
  DisputeDecision,
  HireAgentInput,
  ListSkillInput,
  SkillCategory,
  SkillStatus,
} from "./types";

export interface SkillSwapHttpOptions {
  apiToken?: string;
  metricsToken?: string;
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
  for await (const c of req) {
    const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
    total += buf.length;
    if (total > maxBytes) throw new SkillSwapError("PAYLOAD_TOO_LARGE", "Body too large", 413);
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) throw new SkillSwapError("EMPTY_BODY", "JSON body required", 400);
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new SkillSwapError("INVALID_JSON", "Malformed JSON body", 400);
  }
}

function authorize(req: IncomingMessage, expectedToken: string | undefined): boolean {
  const token = expectedToken?.trim();
  if (!token) return true;
  const headerKey = req.headers["x-skillswap-api-key"];
  if (typeof headerKey === "string" && timingSafeSecretEqual(headerKey.trim(), token)) return true;
  const auth = req.headers.authorization;
  if (typeof auth === "string") {
    const trimmed = auth.trim();
    const supplied = trimmed.toLowerCase().startsWith("bearer ") ? trimmed.slice(7).trim() : trimmed;
    return timingSafeSecretEqual(supplied, token);
  }
  return false;
}

/**
 * Production REST API & Live Dashboard Handler for Platform #4 (SkillSwap DAO):
 *  - GET  /                              -> Live Marketplace Control Plane Dashboard
 *  - GET  /api/health                    -> Liveness & DB readiness
 *  - GET  /api/metrics                   -> Prometheus 0.0.4 metrics (GMV, 5% DAO revenue, orders)
 *  - GET  /api/v1/overview               -> Aggregated marketplace overview
 *  - GET  /api/v1/skills                 -> Search/filter listed agent skills
 *  - POST /api/v1/skills                 -> List a new agent skill (TrustChain reputation-gated)
 *  - PATCH /api/v1/skills/:id/status     -> Pause / reactivate / deprecate skill
 *  - POST /api/v1/orders                 -> Hire agent (TrustChain KYC + AegisGate + A2A Clear escrow)
 *  - GET  /api/v1/orders                 -> List recent orders
 *  - GET  /api/v1/orders/:id             -> Get single order details
 *  - POST /api/v1/orders/:id/deliver     -> Deliver output & book 5% DAO commission
 *  - POST /api/v1/disputes               -> Open DAO arbitration dispute
 *  - POST /api/v1/disputes/:id/vote      -> Cast TrustChain-weighted arbitrator vote
 *  - GET  /api/v1/audit/verify-chain     -> Verify SHA-256 + Ed25519 marketplace ledger
 */
export function createSkillSwapRequestHandler(
  engine: SkillSwapEngine,
  options: SkillSwapHttpOptions = {}
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const maxBodyBytes = options.maxBodyBytes ?? 262_144;
  const apiToken = options.apiToken ?? process.env.SKILLSWAP_API_TOKEN;
  const metricsToken = options.metricsToken ?? process.env.METRICS_TOKEN;
  const dashboardHtml = renderSkillSwapDashboardHtml();

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const method = (req.method ?? "GET").toUpperCase();
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const pathname = url.pathname;

      if (method === "GET" && (pathname === "/" || pathname === "/dashboard")) {
        sendHtml(res, dashboardHtml);
        return;
      }

      if (method === "GET" && pathname === "/api/health") {
        const health = await engine.store.healthCheck();
        sendJson(res, health.ok ? 200 : 503, {
          status: health.ok ? "ok" : "degraded",
          service: "skillswap-dao-marketplace",
          dbBackend: health.backend,
          signerKeyId: engine.signer.keyId,
          live: true,
          ready: health.ok,
          ...(health.error ? { error: health.error } : {}),
          checkedAt: new Date().toISOString(),
        });
        return;
      }

      if (method === "GET" && pathname === "/api/metrics") {
        if (!authorize(req, metricsToken)) {
          sendJson(res, 401, { error: "Unauthorized metrics scrape", code: "UNAUTHORIZED" });
          return;
        }
        const text = await renderSkillSwapPrometheusMetrics(engine);
        res.writeHead(200, {
          "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
          "Cache-Control": "no-store",
          "Content-Length": Buffer.byteLength(text, "utf8"),
        });
        res.end(text);
        return;
      }

      if (method === "GET" && pathname === "/api/v1/overview") {
        sendJson(res, 200, await engine.getOverview());
        return;
      }

      if (method === "GET" && pathname === "/api/v1/skills") {
        const skills = await engine.searchSkills({
          query: url.searchParams.get("q") ?? undefined,
          category: (url.searchParams.get("category") as SkillCategory | null) ?? undefined,
          tag: url.searchParams.get("tag") ?? undefined,
          maxPriceMicroUsd: url.searchParams.get("maxPriceMicroUsd")
            ? Number(url.searchParams.get("maxPriceMicroUsd"))
            : undefined,
          minSellerScore: url.searchParams.get("minSellerScore")
            ? Number(url.searchParams.get("minSellerScore"))
            : undefined,
          status: (url.searchParams.get("status") as SkillStatus | null) ?? "ACTIVE",
        });
        sendJson(res, 200, { skills, total: skills.length });
        return;
      }

      if (method === "GET" && pathname === "/api/v1/orders") {
        const orders = await engine.listOrders(100);
        sendJson(res, 200, { orders, total: orders.length });
        return;
      }

      if (method === "GET" && pathname.startsWith("/api/v1/orders/") && !pathname.endsWith("/deliver")) {
        const id = decodeURIComponent(pathname.slice("/api/v1/orders/".length));
        const order = await engine.getOrder(id);
        if (!order) {
          sendJson(res, 404, { error: `Order '${id}' not found`, code: "ORDER_NOT_FOUND" });
          return;
        }
        sendJson(res, 200, order);
        return;
      }

      // Authenticated write & audit endpoints
      if (
        (method === "POST" || method === "PATCH" || pathname === "/api/v1/audit/verify-chain") &&
        !authorize(req, apiToken)
      ) {
        sendJson(res, 401, { error: "Unauthorized API request", code: "UNAUTHORIZED" });
        return;
      }

      if (method === "GET" && pathname === "/api/v1/audit/verify-chain") {
        const report = await engine.verifyMarketplaceAuditChain();
        sendJson(res, report.valid ? 200 : 409, {
          ...report,
          signerKeyId: engine.signer.keyId,
          verifiedAt: new Date().toISOString(),
        });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/skills") {
        const body = await readJsonBody<ListSkillInput>(req, maxBodyBytes);
        const skill = await engine.listSkill(body);
        sendJson(res, 201, skill);
        return;
      }

      if (method === "PATCH" && pathname.startsWith("/api/v1/skills/") && pathname.endsWith("/status")) {
        const id = decodeURIComponent(pathname.slice("/api/v1/skills/".length, -"/status".length));
        const body = await readJsonBody<{ status?: SkillStatus }>(req, maxBodyBytes);
        if (!body.status) throw new SkillSwapError("INVALID_STATUS", "status is required", 400);
        sendJson(res, 200, await engine.updateSkillStatus(id, body.status));
        return;
      }

      if (method === "POST" && pathname === "/api/v1/orders") {
        const body = await readJsonBody<HireAgentInput>(req, maxBodyBytes);
        const order = await engine.hireAgent(body);
        sendJson(res, 201, order);
        return;
      }

      if (method === "POST" && pathname.startsWith("/api/v1/orders/") && pathname.endsWith("/deliver")) {
        const orderId = decodeURIComponent(pathname.slice("/api/v1/orders/".length, -"/deliver".length));
        const body = await readJsonBody<{
          sellerDid: string;
          deliverySummary: string;
          outputPayload: Record<string, unknown>;
          zkProofVerified?: boolean;
          autoSettle?: boolean;
        }>(req, maxBodyBytes);
        const order = await engine.deliverOrder({ ...body, orderId });
        sendJson(res, 200, order);
        return;
      }

      if (method === "POST" && pathname === "/api/v1/disputes") {
        const body = await readJsonBody<{
          orderId: string;
          openedByDid: string;
          reason: string;
          evidenceSummary: string;
          quorumWeight?: number;
        }>(req, maxBodyBytes);
        const dispute = await engine.openDispute(body);
        sendJson(res, 201, dispute);
        return;
      }

      if (method === "POST" && pathname.startsWith("/api/v1/disputes/") && pathname.endsWith("/vote")) {
        const disputeId = decodeURIComponent(pathname.slice("/api/v1/disputes/".length, -"/vote".length));
        const body = await readJsonBody<{
          arbitratorDid: string;
          decision: DisputeDecision;
          rationale: string;
          arbitratorScoreOverride?: number;
        }>(req, maxBodyBytes);
        const resVote = await engine.castDisputeVote({ ...body, disputeId });
        sendJson(res, 200, resVote);
        return;
      }

      sendJson(res, 404, { error: `Route not found: ${method} ${pathname}`, code: "NOT_FOUND" });
    } catch (err) {
      if (err instanceof SkillSwapError) {
        sendJson(res, err.statusCode, { error: err.message, code: err.code });
        return;
      }
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : "Internal SkillSwap DAO error",
        code: "INTERNAL_ERROR",
      });
    }
  };
}

export function createSkillSwapServer(
  engine: SkillSwapEngine,
  options: SkillSwapHttpOptions = {}
): http.Server {
  const handler = createSkillSwapRequestHandler(engine, options);
  return http.createServer((req, res) => {
    void handler(req, res);
  });
}
