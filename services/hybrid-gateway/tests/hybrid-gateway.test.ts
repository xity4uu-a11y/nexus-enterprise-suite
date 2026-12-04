import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import {
  BN254_SNARK_SCALAR_FIELD,
  createAgentEd25519Keypair,
  HybridAccessGateway,
  issueEnterpriseJwt,
  issueSignedEnterpriseLicense,
  signA2ARequest,
} from "../src/index";

describe("Phase 4: 3-Layer Hybrid Access Middleware Gateway", () => {
  let upstreamServer: http.Server;
  let upstreamUrl = "";
  let gateway: HybridAccessGateway;
  let gatewayServer: http.Server;
  let gatewayUrl = "";
  const jwtSecret = "unit-test-enterprise-jwt-secret";

  before(async () => {
    upstreamServer = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          upstreamPath: req.url,
          layer: req.headers["x-nexus-access-layer"],
          enterpriseOrg: req.headers["x-enterprise-org"] ?? null,
          verifiedAgentDid: req.headers["x-verified-agent-did"] ?? null,
          zkVerified: req.headers["x-zk-proof-verified"] ?? null,
        })
      );
    });
    await new Promise<void>((r) => upstreamServer.listen(0, "127.0.0.1", r));
    upstreamUrl = `http://127.0.0.1:${(upstreamServer.address() as AddressInfo).port}`;

    gateway = new HybridAccessGateway({
      jwtSecret,
      metricsToken: "prom-gw-secret",
      publicRateLimitPerMinute: 3,
      routes: [
        {
          prefix: "/public/open",
          layer: "PUBLIC_OPEN_CORE",
          upstreamBaseUrl: upstreamUrl,
          stripPrefix: true,
          rateLimitPerMinute: 3,
        },
        {
          prefix: "/enterprise/soc2",
          layer: "ENTERPRISE_LICENSED",
          upstreamBaseUrl: upstreamUrl,
          stripPrefix: true,
          requiredEnterpriseFeature: "SOC2_COMPLIANCE_EXPORT",
        },
        {
          prefix: "/a2a/clear",
          layer: "DECENTRALIZED_A2A",
          upstreamBaseUrl: upstreamUrl,
          stripPrefix: true,
          requireZkProof: true,
        },
      ],
    });
    gatewayServer = gateway.createHttpServer();
    await new Promise<void>((r) => gatewayServer.listen(0, "127.0.0.1", r));
    gatewayUrl = `http://127.0.0.1:${(gatewayServer.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((r) => gatewayServer.close(() => r()));
    await new Promise<void>((r) => upstreamServer.close(() => r()));
  });

  test("1. Layer 1 (Public Open-Core): Allows anonymous access up to rate limit, then enforces 429 with Retry-After", async () => {
    for (let i = 1; i <= 3; i++) {
      const r = await fetch(`${gatewayUrl}/public/open/ping`, {
        headers: { "x-forwarded-for": "203.0.113.10" },
      });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("x-nexus-access-layer"), "PUBLIC_OPEN_CORE");
    }

    const blocked = await fetch(`${gatewayUrl}/public/open/ping`, {
      headers: { "x-forwarded-for": "203.0.113.10" },
    });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
    const body = (await blocked.json()) as { code: string };
    assert.equal(body.code, "RATE_LIMIT_EXCEEDED");
  });

  test("2. Layer 2 (Enterprise SaaS & Data): Enforces Geo-Compliance (451), Verified KYB JWT (401/403) & Ed25519 License (402)", async () => {
    const validJwt = issueEnterpriseJwt(
      { sub: "ciso@citadel.example", org: "Citadel AI", role: "admin", kycVerified: true },
      jwtSecret
    );
    const unverifiedKycJwt = issueEnterpriseJwt(
      { sub: "anon@shell.example", org: "Unverified LLC", role: "operator", kycVerified: false },
      jwtSecret
    );
    const { licenseKey } = issueSignedEnterpriseLicense({ organization: "Citadel AI" });

    // Geo-sanctioned jurisdiction blocked with 451
    const geoBlocked = await fetch(`${gatewayUrl}/enterprise/soc2/report`, {
      headers: { Authorization: `Bearer ${validJwt}`, "x-aegis-license-key": licenseKey, "x-geo-country": "KP" },
    });
    assert.equal(geoBlocked.status, 451);

    // Missing JWT -> 401
    const noJwt = await fetch(`${gatewayUrl}/enterprise/soc2/report`, {
      headers: { "x-aegis-license-key": licenseKey },
    });
    assert.equal(noJwt.status, 401);

    // Unverified KYC JWT -> 403
    const noKyc = await fetch(`${gatewayUrl}/enterprise/soc2/report`, {
      headers: { Authorization: `Bearer ${unverifiedKycJwt}`, "x-aegis-license-key": licenseKey },
    });
    assert.equal(noKyc.status, 403);

    // Valid JWT without Enterprise License -> 402
    const noLic = await fetch(`${gatewayUrl}/enterprise/soc2/report`, {
      headers: { Authorization: `Bearer ${validJwt}` },
    });
    assert.equal(noLic.status, 402);

    // Valid Geo + Verified JWT + Signed Ed25519 Enterprise License -> 200 Proxied!
    const ok = await fetch(`${gatewayUrl}/enterprise/soc2/report`, {
      headers: { Authorization: `Bearer ${validJwt}`, "x-aegis-license-key": licenseKey, "x-geo-country": "US" },
    });
    assert.equal(ok.status, 200);
    const json = (await ok.json()) as { enterpriseOrg: string; upstreamPath: string };
    assert.equal(json.enterpriseOrg, "Citadel AI");
    assert.equal(json.upstreamPath, "/report");
  });

  test("3. Layer 3 (Decentralized A2A): Permissionless global access via Ed25519 Signed Envelope + Anti-Replay (409) + Groth16 ZK Proof (403)", async () => {
    const { privateKey, publicKeyHex } = createAgentEd25519Keypair();
    const agentDid = "did:trustchain:mainnet:AutonomousBot007";

    const validZkEnvelope = {
      proof: {
        pi_a: ["123456789", "987654321", "1"],
        pi_b: [
          ["11111", "22222"],
          ["33333", "44444"],
          ["1", "0"],
        ],
        pi_c: ["55555", "66666", "1"],
      },
      publicSignals: ["1", "999", "888", "100000000", "1800000000", "85", "777", "666"],
    };

    // Unsigned request rejected 401
    const unsigned = await fetch(`${gatewayUrl}/a2a/clear/settle`, { method: "POST", body: "{}" });
    assert.equal(unsigned.status, 401);

    // Signed Ed25519 request WITHOUT Groth16 ZK proof rejected 403 ZK_PROOF_REQUIRED
    const bodyNoZk = JSON.stringify({ escrowId: "esc_1" });
    const sigNoZk = signA2ARequest({
      privateKey,
      publicKeyHex,
      agentDid,
      method: "POST",
      path: "/a2a/clear/settle",
      body: bodyNoZk,
    });
    const noZkRes = await fetch(`${gatewayUrl}/a2a/clear/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...sigNoZk },
      body: bodyNoZk,
    });
    assert.equal(noZkRes.status, 403);
    assert.equal(((await noZkRes.json()) as { code: string }).code, "ZK_PROOF_REQUIRED");

    // Field-overflow ZK proof rejected 403 INVALID_ZK_PROOF
    const badZkBody = JSON.stringify({
      zkProof: { ...validZkEnvelope, publicSignals: ["1", BN254_SNARK_SCALAR_FIELD.toString()] },
    });
    const sigBadZk = signA2ARequest({
      privateKey,
      publicKeyHex,
      agentDid,
      method: "POST",
      path: "/a2a/clear/settle",
      body: badZkBody,
    });
    const badZkRes = await fetch(`${gatewayUrl}/a2a/clear/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...sigBadZk },
      body: badZkBody,
    });
    assert.equal(badZkRes.status, 403);

    // Valid Ed25519 Signed Envelope + Valid Groth16 ZK Proof succeeds globally (even with Tor/VPN/arbitrary geo header!)
    const goodBody = JSON.stringify({ escrowId: "esc_live_01", zkProof: validZkEnvelope });
    const goodHeaders = signA2ARequest({
      privateKey,
      publicKeyHex,
      agentDid,
      method: "POST",
      path: "/a2a/clear/settle",
      body: goodBody,
      nonce: "unique-nonce-001",
    });
    const goodRes = await fetch(`${gatewayUrl}/a2a/clear/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-geo-country": "TOR", ...goodHeaders },
      body: goodBody,
    });
    assert.equal(goodRes.status, 200);
    const out = (await goodRes.json()) as { verifiedAgentDid: string; zkVerified: string };
    assert.equal(out.verifiedAgentDid, agentDid);
    assert.equal(out.zkVerified, "true");

    // Replaying exact same signed request nonce -> 409 NONCE_REPLAY_DETECTED!
    const replayRes = await fetch(`${gatewayUrl}/a2a/clear/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...goodHeaders },
      body: goodBody,
    });
    assert.equal(replayRes.status, 409);
  });

  test("4. Hybrid Gateway Dashboard (GET /), /api/health & Prometheus /api/metrics", async () => {
    const dash = await fetch(`${gatewayUrl}/`);
    assert.equal(dash.status, 200);
    const html = await dash.text();
    assert.match(html, /Nexus 3-Layer Hybrid Access Middleware Gateway/);
    assert.doesNotMatch(html, /https:\/\/cdn\./i);

    assert.equal((await fetch(`${gatewayUrl}/api/metrics`)).status, 401);
    const prom = await fetch(`${gatewayUrl}/api/metrics`, { headers: { Authorization: "Bearer prom-gw-secret" } });
    assert.equal(prom.status, 200);
    const mText = await prom.text();
    assert.match(mText, /hybrid_gateway_requests_total/);
    assert.match(mText, /DECENTRALIZED_A2A/);
  });
});
