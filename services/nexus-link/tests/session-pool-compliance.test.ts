import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import {
  NexusLinkEngine,
  NexusLinkError,
  SqliteNexusLinkStore,
} from "../src/index";

describe("Nexus Link Production Polish: 120+ Concurrent Session Pool & Compliant Web Access", () => {
  let portal: http.Server;
  let portalBase = "";
  let observedVerifiedHeaders = 0;

  before(async () => {
    portal = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/robots.txt") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("User-agent: *\nDisallow: /private-admin/\nCrawl-delay: 0\n");
        return;
      }
      if (url.pathname === "/public-feed") {
        if (req.headers["x-nexus-agent-did"] && req.headers["x-nexus-bot-signature"]) {
          observedVerifiedHeaders += 1;
        }
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end("<!doctype html><html><head><title>Public Market Feed</title></head><body><h1>Live Feed OK</h1></body></html>");
        return;
      }
      if (url.pathname === "/private-admin/secrets") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end("<html><body>Should never be fetched due to robots.txt</body></html>");
        return;
      }
      if (url.pathname === "/captcha-gate") {
        res.writeHead(403, { "Content-Type": "text/html" });
        res.end("<html><head><title>Just a moment...</title></head><body><div class='cf-turnstile'>Verify you are human</div></body></html>");
        return;
      }
      if (url.pathname === "/rate-limited") {
        res.writeHead(429, { "Content-Type": "text/plain" });
        res.end("Too Many Requests");
        return;
      }
      res.writeHead(404);
      res.end("Not Found");
    });
    await new Promise<void>((r) => portal.listen(0, "127.0.0.1", r));
    portalBase = `http://127.0.0.1:${(portal.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((r) => portal.close(() => r()));
  });

  test("1. Stress test: 120 concurrent agents execute safely inside bounded concurrency semaphore (peak <= 16) with zero crashes", async () => {
    const engine = new NexusLinkEngine({
      store: new SqliteNexusLinkStore(":memory:"),
      trustChainBridge: null,
      allowLocalhostByDefault: true,
      poolConfig: {
        maxActiveSessions: 150,
        maxSessionsPerAgent: 2,
        maxConcurrentActions: 16,
        maxQueuedActions: 150,
        idleSessionTtlMs: 60_000,
      },
    });
    await engine.initialize();

    const agentCount = 120;
    const sessions = await Promise.all(
      Array.from({ length: agentCount }, (_, i) =>
        engine.createSession({
          agentDid: `did:trustchain:mainnet:StressAgent${String(i).padStart(3, "0")}`,
          allowLocalhost: true,
        })
      )
    );
    assert.equal(sessions.length, agentCount);

    // Fire 120 simultaneous navigations through the 16-slot concurrency semaphore
    const results = await Promise.all(
      sessions.map((s) => engine.navigate(s.sessionId, { url: `${portalBase}/public-feed` }))
    );

    assert.equal(results.length, agentCount);
    assert.ok(results.every((r) => r.snapshot.httpStatus === 200));
    assert.ok(observedVerifiedHeaders >= agentCount, "Transparent Ed25519 bot-auth headers must be sent");

    const stats = engine.getPoolStats();
    assert.equal(stats.activeSessions, agentCount);
    assert.equal(stats.inFlightActions, 0);
    assert.ok(stats.peakConcurrentActions <= 16, `Peak concurrency ${stats.peakConcurrentActions} exceeded 16`);
    assert.equal(stats.totalActionsCompleted, agentCount);

    // Idle reaper reclaims all 120 stale sessions cleanly when idle TTL passes
    const reaped = await engine.reapIdleSessions(Date.now() + 120_000);
    assert.equal(reaped.length, agentCount);
    assert.equal(engine.getPoolStats().activeSessions, 0);

    const audit = await engine.verifyAuditChain();
    assert.equal(audit.valid, true);
    assert.equal(audit.checkedEntries, agentCount * 3); // 120 created + 120 navigated + 120 reaped/closed

    await engine.close();
  });

  test("2. Per-agent fair-share cap (429) & V8 heap circuit breaker (503 RESOURCE_PRESSURE) protect stability", async () => {
    const engine = new NexusLinkEngine({
      store: new SqliteNexusLinkStore(":memory:"),
      trustChainBridge: null,
      poolConfig: { maxSessionsPerAgent: 2, maxActiveSessions: 10 },
    });
    await engine.initialize();

    await engine.createSession({ agentDid: "did:trustchain:mainnet:NoisyAgent" });
    await engine.createSession({ agentDid: "did:trustchain:mainnet:NoisyAgent" });
    await assert.rejects(
      () => engine.createSession({ agentDid: "did:trustchain:mainnet:NoisyAgent" }),
      (err: unknown) => err instanceof NexusLinkError && err.statusCode === 429 && err.code === "AGENT_SESSION_QUOTA_EXCEEDED"
    );
    await engine.close();

    // Heap circuit breaker rejects gracefully when threshold is tight
    const tightEngine = new NexusLinkEngine({
      store: new SqliteNexusLinkStore(":memory:"),
      trustChainBridge: null,
      poolConfig: { maxHeapUsedMb: 1 },
    });
    await tightEngine.initialize();
    await assert.rejects(
      () => tightEngine.createSession({ agentDid: "did:trustchain:mainnet:MemTest" }),
      (err: unknown) => err instanceof NexusLinkError && err.statusCode === 503 && err.code === "RESOURCE_PRESSURE"
    );
    await tightEngine.close();
  });

  test("3. Compliant Web Access: Enforces robots.txt Disallow (403) & fails closed on CAPTCHA/Cloudflare gates (428 HUMAN_HANDOFF_REQUIRED) + 429 Backoff", async () => {
    const engine = new NexusLinkEngine({
      store: new SqliteNexusLinkStore(":memory:"),
      trustChainBridge: null,
      allowLocalhostByDefault: true,
      respectRobotsTxt: true,
    });
    await engine.initialize();

    const s = await engine.createSession({
      agentDid: "did:trustchain:mainnet:CompliantAgent01",
      allowLocalhost: true,
    });

    // Disallowed by robots.txt -> blocked 403 ROBOTS_DISALLOWED
    await assert.rejects(
      () => engine.navigate(s.sessionId, { url: `${portalBase}/private-admin/secrets` }),
      (err: unknown) => err instanceof NexusLinkError && err.statusCode === 403 && err.code === "ROBOTS_DISALLOWED"
    );

    // Cloudflare/CAPTCHA challenge -> halts fail-closed 428 HUMAN_HANDOFF_REQUIRED (no evasion!)
    await assert.rejects(
      () => engine.navigate(s.sessionId, { url: `${portalBase}/captcha-gate` }),
      (err: unknown) => err instanceof NexusLinkError && err.statusCode === 428 && err.code === "HUMAN_HANDOFF_REQUIRED"
    );

    // Origin HTTP 429 -> halts with 429 BACKOFF_RETRY
    await assert.rejects(
      () => engine.navigate(s.sessionId, { url: `${portalBase}/rate-limited` }),
      (err: unknown) => err instanceof NexusLinkError && err.statusCode === 429 && err.code === "BACKOFF_RETRY"
    );

    await engine.close();
  });
});
