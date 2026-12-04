import crypto from "node:crypto";
import http from "node:http";
import {
  GatewayAuthError,
  ReplayNonceStore,
  SlidingWindowRateLimiter,
  verifyA2ASignedEnvelope,
  verifyEnterpriseJwt,
  verifyEnterpriseLicenseHeader,
  verifyGroth16Envelope,
} from "./auth";
import type { AccessLayer, GatewayTelemetry, Groth16ProofEnvelope, RoutePolicy } from "./types";

export interface HybridGatewayOptions {
  jwtSecret?: string;
  licensePublicKeyHex?: string;
  metricsToken?: string;
  sanctionedCountries?: string[];
  publicRateLimitPerMinute?: number;
  routes?: RoutePolicy[];
  zkCryptoVerifier?: (env: Groth16ProofEnvelope) => Promise<boolean>;
}

const DEFAULT_SANCTIONED_COUNTRIES = new Set(["KP", "IR", "SY", "CU"]);

function buildDefaultRoutes(publicRateLimit: number): RoutePolicy[] {
  const aegis = process.env.AEGISGATE_URL?.trim() || "http://127.0.0.1:3000";
  const a2a = process.env.A2A_CLEAR_GATEWAY_URL?.trim() || "http://127.0.0.1:3001";
  const tc = process.env.TRUSTCHAIN_URL?.trim() || "http://127.0.0.1:3003";
  const ss = process.env.SKILLSWAP_URL?.trim() || "http://127.0.0.1:3004";
  const nx = process.env.NEXUS_LINK_URL?.trim() || "http://127.0.0.1:3005";
  const syn = process.env.SYNAPSE_NET_URL?.trim() || "http://127.0.0.1:3006";
  const df = process.env.DREAMFORGE_URL?.trim() || "http://127.0.0.1:3007";

  return [
    // Layer 1: Public Open-Core APIs (Rate-limited, globally accessible)
    { prefix: "/public/aegis", layer: "PUBLIC_OPEN_CORE", upstreamBaseUrl: aegis, stripPrefix: true, rateLimitPerMinute: publicRateLimit },
    { prefix: "/public/trustchain", layer: "PUBLIC_OPEN_CORE", upstreamBaseUrl: tc, stripPrefix: true, rateLimitPerMinute: publicRateLimit },
    // Layer 2: Enterprise Authenticated APIs (JWT + Ed25519 License Key + Geo/KYC)
    {
      prefix: "/enterprise/aegis",
      layer: "ENTERPRISE_LICENSED",
      upstreamBaseUrl: aegis,
      stripPrefix: true,
      requiredEnterpriseFeature: "SOC2_COMPLIANCE_EXPORT",
    },
    {
      prefix: "/enterprise/dreamforge",
      layer: "ENTERPRISE_LICENSED",
      upstreamBaseUrl: df,
      stripPrefix: true,
    },
    // Layer 3: Decentralized Agent-to-Agent APIs (Ed25519 Signature + Anti-Replay + ZK Proof)
    { prefix: "/a2a/clear", layer: "DECENTRALIZED_A2A", upstreamBaseUrl: a2a, stripPrefix: true, requireZkProof: true },
    { prefix: "/a2a/trustchain", layer: "DECENTRALIZED_A2A", upstreamBaseUrl: tc, stripPrefix: true, requireZkProof: false },
    { prefix: "/a2a/skillswap", layer: "DECENTRALIZED_A2A", upstreamBaseUrl: ss, stripPrefix: true, requireZkProof: false },
    { prefix: "/a2a/nexus", layer: "DECENTRALIZED_A2A", upstreamBaseUrl: nx, stripPrefix: true, requireZkProof: false },
    { prefix: "/a2a/synapse", layer: "DECENTRALIZED_A2A", upstreamBaseUrl: syn, stripPrefix: true, requireZkProof: false },
  ];
}

function constantTimeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown, extraHeaders?: Record<string, string>): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...(extraHeaders ?? {}),
  });
  res.end(JSON.stringify(payload));
}

async function readBodyBytes(req: http.IncomingMessage, maxBytes = 1_000_000): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
    total += buf.byteLength;
    if (total > maxBytes) throw new GatewayAuthError("PAYLOAD_TOO_LARGE", "Request body exceeds 1MB limit.", 413);
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function renderHybridGatewayDashboardHtml(routes: RoutePolicy[]): string {
  const routeRows = routes
    .map(
      (r) =>
        `<tr><td class="mono">${r.prefix}/*</td><td><span class="badge">${r.layer}</span></td><td class="mono">${r.upstreamBaseUrl}</td><td>${r.requireZkProof ? "Ed25519 + Groth16 ZK" : r.layer === "ENTERPRISE_LICENSED" ? "JWT + License + Geo/KYC" : `Rate Limit (${r.rateLimitPerMinute ?? 60}/m)`}</td></tr>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>Nexus 3-Layer Hybrid Access Gateway</title>
<style>
  body { font-family: ui-sans-serif, system-ui, sans-serif; background: #070b14; color: #e2e8f0; padding: 24px; }
  .wrap { max-width: 1220px; margin: 0 auto; }
  h1 { font-size: 1.5rem; margin-bottom: 6px; }
  .sub { color: #94a3b8; font-size: 0.9rem; margin-bottom: 20px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; margin-bottom: 20px; }
  .card { background: #0f172a; border: 1px solid #1e293b; border-radius: 12px; padding: 16px; }
  .lbl { font-size: 0.75rem; color: #94a3b8; text-transform: uppercase; }
  .val { font-size: 1.5rem; font-weight: 700; margin-top: 6px; }
  table { width: 100%; border-collapse: collapse; font-size: 0.84rem; margin-top: 10px; }
  th, td { text-align: left; padding: 9px 8px; border-bottom: 1px solid #1e293b; }
  th { color: #94a3b8; font-size: 0.74rem; text-transform: uppercase; }
  .mono { font-family: ui-monospace, Consolas, monospace; font-size: 0.78rem; }
  .badge { padding: 3px 8px; border-radius: 999px; font-size: 0.72rem; font-weight: 600; background: rgba(56,189,248,0.16); color: #38bdf8; }
</style></head><body>
<div class="wrap">
  <h1>Nexus 3-Layer Hybrid Access Middleware Gateway <span class="badge">Ethereum + Red Hat Hybrid</span></h1>
  <div class="sub">Layer 1: Public Open-Core (Rate-Limited) · Layer 2: Enterprise SaaS/Data (JWT + Ed25519 License + Geo/KYC) · Layer 3: Decentralized A2A (Ed25519 + Groth16 ZK)</div>
  <div class="grid">
    <div class="card"><div class="lbl">Total Routed</div><div class="val" id="k-tot">-</div></div>
    <div class="card"><div class="lbl">L1 Public Open-Core</div><div class="val" id="k-l1" style="color:#38bdf8">-</div></div>
    <div class="card"><div class="lbl">L2 Enterprise Licensed</div><div class="val" id="k-l2" style="color:#10b981">-</div></div>
    <div class="card"><div class="lbl">L3 Decentralized A2A</div><div class="val" id="k-l3" style="color:#a78bfa">-</div></div>
  </div>
  <div class="card" style="margin-bottom:18px;">
    <h2 style="font-size:1rem;">Active 3-Layer Routing Table</h2>
    <table><thead><tr><th>Route Prefix</th><th>Access Layer</th><th>Upstream Service</th><th>Enforcement Policy</th></tr></thead>
    <tbody>${routeRows}</tbody></table>
  </div>
  <div class="card">
    <h2 style="font-size:1rem;">Live Access Control Decisions</h2>
    <table><thead><tr><th>Time</th><th>Layer</th><th>Request</th><th>Decision</th><th>Actor</th></tr></thead>
    <tbody id="decBody"></tbody></table>
  </div>
</div>
<script>
  async function load() {
    const r = await fetch("/api/telemetry");
    const d = await r.json();
    document.getElementById("k-tot").textContent = d.totalRequests;
    document.getElementById("k-l1").textContent = d.byLayer.PUBLIC_OPEN_CORE.allowed + " ok / " + d.byLayer.PUBLIC_OPEN_CORE.blocked + " blk";
    document.getElementById("k-l2").textContent = d.byLayer.ENTERPRISE_LICENSED.allowed + " ok / " + d.byLayer.ENTERPRISE_LICENSED.blocked + " blk";
    document.getElementById("k-l3").textContent = d.byLayer.DECENTRALIZED_A2A.allowed + " ok / " + d.byLayer.DECENTRALIZED_A2A.blocked + " blk";
    document.getElementById("decBody").innerHTML = d.recentDecisions.map((x) =>
      "<tr><td class='mono'>" + x.timestamp.slice(11,19) + "Z</td><td>" + x.layer + "</td><td class='mono'>" + x.method + " " + x.path + "</td><td>" + x.decision + " (" + x.statusCode + " " + x.code + ")</td><td class='mono'>" + x.actor + "</td></tr>"
    ).join("") || "<tr><td colspan='5' style='color:#94a3b8'>No requests routed yet.</td></tr>";
  }
  load();
</script></body></html>`;
}

export class HybridAccessGateway {
  readonly routes: RoutePolicy[];
  readonly jwtSecret: string;
  readonly licensePublicKeyHex?: string;
  readonly metricsToken?: string;
  readonly sanctionedCountries: Set<string>;
  readonly rateLimiter = new SlidingWindowRateLimiter();
  readonly nonceStore = new ReplayNonceStore();
  private readonly zkCryptoVerifier?: (env: Groth16ProofEnvelope) => Promise<boolean>;

  readonly telemetry: GatewayTelemetry = {
    totalRequests: 0,
    byLayer: {
      PUBLIC_OPEN_CORE: { allowed: 0, blocked: 0 },
      ENTERPRISE_LICENSED: { allowed: 0, blocked: 0 },
      DECENTRALIZED_A2A: { allowed: 0, blocked: 0 },
    },
    blocksByCode: {},
    recentDecisions: [],
  };

  constructor(options?: HybridGatewayOptions) {
    const defaultRate = options?.publicRateLimitPerMinute ?? Number(process.env.PUBLIC_RATE_LIMIT_PER_MIN ?? 60);
    this.routes = (options?.routes ?? buildDefaultRoutes(defaultRate)).sort((a, b) => b.prefix.length - a.prefix.length);
    this.jwtSecret = options?.jwtSecret ?? process.env.HYBRID_GATEWAY_JWT_SECRET ?? "nexus-enterprise-jwt-dev-secret-v1";
    this.licensePublicKeyHex = options?.licensePublicKeyHex ?? process.env.AEGIS_LICENSE_PUBLIC_KEY;
    this.metricsToken = options?.metricsToken ?? process.env.METRICS_TOKEN;
    this.sanctionedCountries = new Set(
      (options?.sanctionedCountries ?? (process.env.SANCTIONED_COUNTRIES ?? "KP,IR,SY,CU").split(","))
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean)
    );
    if (this.sanctionedCountries.size === 0) {
      for (const c of DEFAULT_SANCTIONED_COUNTRIES) this.sanctionedCountries.add(c);
    }
    this.zkCryptoVerifier = options?.zkCryptoVerifier;
  }

  private recordDecision(
    layer: AccessLayer,
    method: string,
    path: string,
    decision: "ALLOWED" | "BLOCKED",
    statusCode: number,
    code: string,
    actor: string
  ): void {
    this.telemetry.totalRequests += 1;
    if (decision === "ALLOWED") {
      this.telemetry.byLayer[layer].allowed += 1;
    } else {
      this.telemetry.byLayer[layer].blocked += 1;
      this.telemetry.blocksByCode[code] = (this.telemetry.blocksByCode[code] ?? 0) + 1;
    }
    this.telemetry.recentDecisions.unshift({
      timestamp: new Date().toISOString(),
      layer,
      method,
      path,
      decision,
      statusCode,
      code,
      actor,
    });
    if (this.telemetry.recentDecisions.length > 40) this.telemetry.recentDecisions.pop();
  }

  renderPrometheusMetrics(): string {
    const t = this.telemetry;
    return [
      "# HELP hybrid_gateway_requests_total Total requests evaluated by the 3-layer hybrid gateway",
      "# TYPE hybrid_gateway_requests_total counter",
      `hybrid_gateway_requests_total ${t.totalRequests}`,
      "# HELP hybrid_gateway_layer_requests_total Requests by access layer and decision",
      "# TYPE hybrid_gateway_layer_requests_total counter",
      `hybrid_gateway_layer_requests_total{layer="PUBLIC_OPEN_CORE",decision="allowed"} ${t.byLayer.PUBLIC_OPEN_CORE.allowed}`,
      `hybrid_gateway_layer_requests_total{layer="PUBLIC_OPEN_CORE",decision="blocked"} ${t.byLayer.PUBLIC_OPEN_CORE.blocked}`,
      `hybrid_gateway_layer_requests_total{layer="ENTERPRISE_LICENSED",decision="allowed"} ${t.byLayer.ENTERPRISE_LICENSED.allowed}`,
      `hybrid_gateway_layer_requests_total{layer="ENTERPRISE_LICENSED",decision="blocked"} ${t.byLayer.ENTERPRISE_LICENSED.blocked}`,
      `hybrid_gateway_layer_requests_total{layer="DECENTRALIZED_A2A",decision="allowed"} ${t.byLayer.DECENTRALIZED_A2A.allowed}`,
      `hybrid_gateway_layer_requests_total{layer="DECENTRALIZED_A2A",decision="blocked"} ${t.byLayer.DECENTRALIZED_A2A.blocked}`,
    ].join("\n") + "\n";
  }

  createHttpServer(): http.Server {
    return http.createServer(async (req, res) => {
      const method = req.method ?? "GET";
      const parsed = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      const pathname = parsed.pathname;

      if (method === "GET" && pathname === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY" });
        res.end(renderHybridGatewayDashboardHtml(this.routes));
        return;
      }

      if (method === "GET" && pathname === "/api/health") {
        sendJson(res, 200, {
          status: "healthy",
          service: "nexus-hybrid-access-gateway",
          layers: ["PUBLIC_OPEN_CORE", "ENTERPRISE_LICENSED", "DECENTRALIZED_A2A"],
          routesConfigured: this.routes.length,
          timestamp: new Date().toISOString(),
        });
        return;
      }

      if (method === "GET" && pathname === "/api/telemetry") {
        sendJson(res, 200, this.telemetry);
        return;
      }

      if (method === "GET" && pathname === "/api/metrics") {
        if (this.metricsToken?.trim()) {
          const auth = req.headers.authorization ?? "";
          const supplied = auth.startsWith("Bearer ") ? auth.slice(7).trim() : String(req.headers["x-metrics-token"] ?? "").trim();
          if (!constantTimeMatch(supplied, this.metricsToken.trim())) {
            sendJson(res, 401, { error: "Unauthorized metrics scrape" });
            return;
          }
        }
        res.writeHead(200, { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" });
        res.end(this.renderPrometheusMetrics());
        return;
      }

      const route = this.routes.find((r) => pathname === r.prefix || pathname.startsWith(`${r.prefix}/`));
      if (!route) {
        sendJson(res, 404, { error: `No 3-layer route matched '${pathname}'` });
        return;
      }

      let bodyBytes: Buffer;
      try {
        bodyBytes = method === "GET" || method === "HEAD" ? Buffer.alloc(0) : await readBodyBytes(req);
      } catch (err) {
        const ge = err instanceof GatewayAuthError ? err : new GatewayAuthError("BAD_REQUEST", String(err), 400);
        this.recordDecision(route.layer, method, pathname, "BLOCKED", ge.statusCode, ge.code, "unknown");
        sendJson(res, ge.statusCode, { error: ge.message, code: ge.code, layer: route.layer });
        return;
      }

      const forwardedHeaders: Record<string, string> = {
        "x-nexus-access-layer": route.layer,
      };
      if (req.headers["content-type"]) forwardedHeaders["content-type"] = String(req.headers["content-type"]);

      let actor = "anonymous";
      const responseExtraHeaders: Record<string, string> = {
        "X-Nexus-Access-Layer": route.layer,
      };

      try {
        if (route.layer === "PUBLIC_OPEN_CORE") {
          const clientIp =
            String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "unknown")
              .split(",")[0]!
              .trim();
          actor = `ip:${clientIp}`;
          const limit = route.rateLimitPerMinute ?? 60;
          const rate = this.rateLimiter.consume(`${route.prefix}:${clientIp}`, limit);
          responseExtraHeaders["X-RateLimit-Limit"] = String(limit);
          responseExtraHeaders["X-RateLimit-Remaining"] = String(rate.remaining);
          if (!rate.allowed) {
            responseExtraHeaders["Retry-After"] = String(rate.retryAfterSec);
            throw new GatewayAuthError(
              "RATE_LIMIT_EXCEEDED",
              `Public Open-Core rate limit (${limit}/min) exceeded. Upgrade to Enterprise Tier for dedicated SLA.`,
              429
            );
          }
        } else if (route.layer === "ENTERPRISE_LICENSED") {
          // 1. Geo-Compliance & Sanctions Check
          const geo = String(req.headers["x-geo-country"] ?? req.headers["cf-ipcountry"] ?? "")
            .trim()
            .toUpperCase();
          if (geo && this.sanctionedCountries.has(geo)) {
            throw new GatewayAuthError(
              "GEO_COMPLIANCE_BLOCKED",
              `Enterprise Layer 2 access is restricted in jurisdiction '${geo}' under OFAC/AML compliance policy.`,
              451
            );
          }

          // 2. Enterprise JWT + Verified KYB Check
          const authHeader = String(req.headers.authorization ?? "").trim();
          if (!authHeader.startsWith("Bearer ")) {
            throw new GatewayAuthError("INVALID_ENTERPRISE_JWT", "Enterprise Layer 2 requires Authorization: Bearer <jwt>.", 401);
          }
          const claims = verifyEnterpriseJwt(authHeader.slice(7), this.jwtSecret);
          actor = `${claims.org}:${claims.sub}`;

          // 3. Ed25519 Signed Enterprise License Check
          const licenseKey = String(req.headers["x-aegis-license-key"] ?? "").trim();
          const lic = verifyEnterpriseLicenseHeader(licenseKey, {
            publicKeyHex: this.licensePublicKeyHex,
            requiredFeature: route.requiredEnterpriseFeature,
          });
          forwardedHeaders["x-enterprise-org"] = lic.organization;
          forwardedHeaders["x-enterprise-license-id"] = lic.licenseId;
          forwardedHeaders["x-enterprise-subject"] = claims.sub;
        } else if (route.layer === "DECENTRALIZED_A2A") {
          // Globally accessible (Tor/VPN friendly — NO geo-block, NO enterprise JWT)
          const verified = verifyA2ASignedEnvelope({
            headers: req.headers,
            method,
            path: pathname + parsed.search,
            bodyBytes,
            nonceStore: this.nonceStore,
          });
          actor = verified.agentDid;
          forwardedHeaders["x-verified-agent-did"] = verified.agentDid;
          forwardedHeaders["x-verified-agent-pubkey"] = verified.publicKeyHex;

          if (route.requireZkProof) {
            let zkEnvelope: Groth16ProofEnvelope | null = null;
            const rawHeader = req.headers["x-zk-proof"];
            if (typeof rawHeader === "string" && rawHeader.trim()) {
              try {
                const decoded = rawHeader.trim().startsWith("{")
                  ? rawHeader.trim()
                  : Buffer.from(rawHeader.trim(), "base64url").toString("utf8");
                zkEnvelope = JSON.parse(decoded) as Groth16ProofEnvelope;
              } catch {
                throw new GatewayAuthError("INVALID_ZK_PROOF", "Malformed JSON/base64url in x-zk-proof header.", 403);
              }
            } else if (bodyBytes.byteLength > 0) {
              try {
                const parsedBody = JSON.parse(bodyBytes.toString("utf8")) as { zkProof?: Groth16ProofEnvelope };
                zkEnvelope = parsedBody.zkProof ?? null;
              } catch {
                zkEnvelope = null;
              }
            }
            await verifyGroth16Envelope(zkEnvelope, this.zkCryptoVerifier);
            forwardedHeaders["x-zk-proof-verified"] = "true";
          }
        }
      } catch (err) {
        const ge = err instanceof GatewayAuthError ? err : new GatewayAuthError("AUTH_ERROR", String(err), 403);
        this.recordDecision(route.layer, method, pathname, "BLOCKED", ge.statusCode, ge.code, actor);
        sendJson(res, ge.statusCode, { error: ge.message, code: ge.code, layer: route.layer }, responseExtraHeaders);
        return;
      }

      // Forward authenticated request to upstream microservice
      const upstreamSuffix = route.stripPrefix ? pathname.slice(route.prefix.length) || "/" : pathname;
      const upstreamUrl = `${route.upstreamBaseUrl.replace(/\/+$/, "")}${upstreamSuffix}${parsed.search}`;

      try {
        const upstreamRes = await fetch(upstreamUrl, {
          method,
          headers: forwardedHeaders,
          body: method === "GET" || method === "HEAD" ? undefined : new Uint8Array(bodyBytes),
          signal: AbortSignal.timeout(12_000),
        });
        const upstreamBuf = Buffer.from(await upstreamRes.arrayBuffer());
        this.recordDecision(route.layer, method, pathname, "ALLOWED", upstreamRes.status, "OK", actor);
        res.writeHead(upstreamRes.status, {
          "Content-Type": upstreamRes.headers.get("content-type") ?? "application/json; charset=utf-8",
          ...responseExtraHeaders,
        });
        res.end(upstreamBuf);
      } catch (err) {
        this.recordDecision(route.layer, method, pathname, "BLOCKED", 502, "UPSTREAM_UNAVAILABLE", actor);
        sendJson(
          res,
          502,
          {
            error: `Upstream service unreachable (${route.upstreamBaseUrl}): ${err instanceof Error ? err.message : String(err)}`,
            code: "UPSTREAM_UNAVAILABLE",
            layer: route.layer,
          },
          responseExtraHeaders
        );
      }
    });
  }
}
