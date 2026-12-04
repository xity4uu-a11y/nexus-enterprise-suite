import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";
import {
  createNexusLinkServer,
  NexusLinkEngine,
  NexusLinkError,
  PostgresNexusLinkStore,
  SqliteNexusLinkStore,
  type NexusTrustChainBridge,
  type PgClientLike,
  type PgPoolLike,
} from "../src/index";

/**
 * In-memory SQLite-backed PgPoolLike harness with strict async mutex
 * to test PostgresNexusLinkStore transactional advisory locking & SQL queries.
 */
class InMemoryPgPool implements PgPoolLike {
  private readonly db = new DatabaseSync(":memory:");
  private checkedOut = false;
  private readonly waiters: Array<() => void> = [];

  private normalizeSql(sql: string): string {
    return sql
      .replace(/nexus_link\./g, "")
      .replace(/\$\d+/g, "?")
      .replace(/BIGINT PRIMARY KEY/gi, "INTEGER PRIMARY KEY");
  }

  private execQuery(sql: string, params: unknown[] = []): { rows: Record<string, unknown>[] } {
    const trimmed = sql.trim();
    if (/^CREATE SCHEMA/i.test(trimmed)) return { rows: [] };
    if (/pg_advisory_xact_lock/i.test(trimmed)) return { rows: [{ pg_advisory_xact_lock: "" }] };
    if (/CREATE OR REPLACE FUNCTION/i.test(trimmed)) throw new Error("plpgsql not emulated");
    if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(trimmed)) {
      this.db.exec(trimmed);
      return { rows: [] };
    }
    const normalized = this.normalizeSql(trimmed);
    const stmt = this.db.prepare(normalized);
    if (/^SELECT/i.test(normalized)) {
      return { rows: stmt.all(...(params as never[])) as Record<string, unknown>[] };
    }
    stmt.run(...(params as never[]));
    return { rows: [] };
  }

  async query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
    return this.execQuery(text, params);
  }

  async connect(): Promise<PgClientLike> {
    while (this.checkedOut) {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    this.checkedOut = true;
    return {
      query: async (text: string, params?: unknown[]) => this.execQuery(text, params),
      release: () => {
        this.checkedOut = false;
        const next = this.waiters.shift();
        if (next) next();
      },
    };
  }

  async end(): Promise<void> {
    this.db.close();
  }
}

describe("Platform #5: Nexus Link — Headless Browser Engine", () => {
  let targetServer: http.Server;
  let targetBaseUrl = "";

  before(async () => {
    // Local mock enterprise web portal with forms, tables, JSON-LD, links, and SSRF redirect trap
    targetServer = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/flights") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Set-Cookie": "nx_sess=ok123; Path=/" });
        res.end(`<!doctype html><html><head>
          <title>SkyLedger Flight Portal</title>
          <meta name="description" content="Live commercial flight fares for AI travel agents.">
          <script type="application/ld+json">{"@type":"FlightOffer","route":"SFO-NYC","priceUsd":349}</script>
        </head><body>
          <h1>Available Commercial Flights</h1>
          <form action="/book" method="GET">
            <input name="route" placeholder="Route Code" value="SFO-NYC" />
            <input name="passenger" placeholder="Passenger ID" value="" />
            <button type="submit">Book Flight</button>
          </form>
          <table>
            <tr><th>Flight</th><th>Route</th><th>Fare</th></tr>
            <tr><td>SL-402</td><td>SFO-NYC</td><td>$349</td></tr>
          </table>
          <a href="/details">Fare Rules</a>
        </body></html>`);
        return;
      }
      if (url.pathname === "/book") {
        const route = url.searchParams.get("route") ?? "";
        const passenger = url.searchParams.get("passenger") ?? "";
        const cookieOk = (req.headers.cookie ?? "").includes("nx_sess=ok123");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><html><head><title>Booking Confirmed</title></head><body>
          <h1>Reservation Confirmed</h1>
          <p>Route: ${route} | Passenger: ${passenger} | Cookie: ${cookieOk ? "VALID" : "MISSING"}</p>
        </body></html>`);
        return;
      }
      if (url.pathname === "/ssrf-redirect") {
        res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
        res.end();
        return;
      }
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
    });

    await new Promise<void>((resolve) => targetServer.listen(0, "127.0.0.1", resolve));
    const addr = targetServer.address() as AddressInfo;
    targetBaseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => targetServer.close(() => resolve()));
  });

  test("1. Live navigation, DOM Accessibility Tree (@eN), form fill/submit, cookie persistence & Ed25519 receipt verification", async () => {
    const store = new SqliteNexusLinkStore(":memory:");
    const engine = new NexusLinkEngine({ store, trustChainBridge: null });
    await engine.initialize();

    const session = await engine.createSession({
      agentDid: "did:trustchain:mainnet:TravelAgent01",
      agentName: "TravelBooker-AI",
      taskLabel: "Book SFO-NYC commercial fare",
      allowLocalhost: true,
    });

    const nav = await engine.navigate(session.sessionId, { url: `${targetBaseUrl}/flights` });
    assert.equal(nav.snapshot.httpStatus, 200);
    assert.equal(nav.snapshot.title, "SkyLedger Flight Portal");
    assert.equal(nav.snapshot.tables.length, 1);
    assert.deepEqual(nav.snapshot.tables[0]?.rows[0], ["SL-402", "SFO-NYC", "$349"]);
    assert.equal(nav.snapshot.structuredJsonLd.length, 1);

    const verifyOk = engine.verifyReceipt(nav.receipt);
    assert.equal(verifyOk.valid, true);

    // Tampered receipt MUST fail Ed25519 verification
    const tampered = { ...nav.receipt, httpStatus: 500 };
    assert.equal(engine.verifyReceipt(tampered).valid, false);

    // Find passenger textbox & submit button by role in Accessibility Tree
    const passengerInput = nav.snapshot.accessibilityTree.find((n) => n.inputName === "passenger");
    const submitBtn = nav.snapshot.accessibilityTree.find((n) => n.role === "button");
    assert.ok(passengerInput && submitBtn);

    await engine.act(session.sessionId, { type: "fill", ref: passengerInput.ref, value: "AG-9001" });
    const booked = await engine.act(session.sessionId, { type: "click", ref: submitBtn.ref });
    assert.equal(booked.snapshot.title, "Booking Confirmed");
    assert.match(booked.snapshot.textExcerpt, /Route: SFO-NYC \| Passenger: AG-9001 \| Cookie: VALID/);
    assert.equal(engine.verifyReceipt(booked.receipt).valid, true);

    const audit = await engine.verifyAuditChain();
    assert.equal(audit.valid, true);
    assert.ok(audit.checkedEntries >= 4);

    await engine.close();
  });

  test("2. Enterprise SSRF firewall blocks cloud metadata, RFC1918, non-HTTP schemes, domain allowlist misses & SSRF redirects", async () => {
    const violationsReported: string[] = [];
    const mockBridge: NexusTrustChainBridge = {
      verifyDID: async ({ did }) => ({
        valid: true,
        authorized: true,
        did,
        status: "ACTIVE",
        reputationScore: 810,
        trustTier: "VERIFIED",
        reasons: [],
      }),
      reportViolation: async ({ reason }) => {
        violationsReported.push(reason);
      },
    };

    const store = new SqliteNexusLinkStore(":memory:");
    const engine = new NexusLinkEngine({ store, trustChainBridge: mockBridge });
    await engine.initialize();

    const strictSession = await engine.createSession({
      agentDid: "did:trustchain:mainnet:Crawler02",
      allowLocalhost: false,
    });

    await assert.rejects(
      () => engine.navigate(strictSession.sessionId, { url: "http://169.254.169.254/latest/meta-data/" }),
      (err: unknown) => err instanceof NexusLinkError && err.statusCode === 403 && err.code === "SSRF_CLOUD_METADATA"
    );

    await assert.rejects(
      () => engine.navigate(strictSession.sessionId, { url: "http://10.0.0.5/admin" }),
      (err: unknown) => err instanceof NexusLinkError && err.statusCode === 403 && err.code === "SSRF_RFC1918"
    );

    await assert.rejects(
      () => engine.navigate(strictSession.sessionId, { url: "file:///etc/passwd" }),
      (err: unknown) => err instanceof NexusLinkError && err.statusCode === 403 && err.code === "BLOCKED_SCHEME"
    );

    await assert.rejects(
      () => engine.navigate(strictSession.sessionId, { url: `${targetBaseUrl}/flights` }),
      (err: unknown) => err instanceof NexusLinkError && err.statusCode === 403 && err.code === "SSRF_LOOPBACK"
    );

    // Even when localhost is allowed, a 302 redirect to AWS metadata MUST be blocked!
    const localSession = await engine.createSession({
      agentDid: "did:trustchain:mainnet:Crawler02",
      allowLocalhost: true,
    });
    await assert.rejects(
      () => engine.navigate(localSession.sessionId, { url: `${targetBaseUrl}/ssrf-redirect` }),
      (err: unknown) => err instanceof NexusLinkError && err.statusCode === 403 && err.code === "SSRF_CLOUD_METADATA"
    );

    assert.ok(violationsReported.length >= 3, "SSRF violations should report back to TrustChain oracle");
    const blocks = await store.listSecurityBlocks();
    assert.equal(blocks.length, 5);
    await engine.close();
  });

  test("3. TrustChain ID KILLED agent is rejected immediately & SQLite audit log is append-only", async () => {
    const killedBridge: NexusTrustChainBridge = {
      verifyDID: async ({ did }) => ({
        valid: true,
        authorized: false,
        did,
        status: "KILLED",
        reputationScore: 95,
        trustTier: "RESTRICTED",
        reasons: ["Agent DID has been globally killed by AegisGate"],
      }),
    };

    const store = new SqliteNexusLinkStore(":memory:");
    const engine = new NexusLinkEngine({ store, trustChainBridge: killedBridge });
    await engine.initialize();

    await assert.rejects(
      () => engine.createSession({ agentDid: "did:trustchain:mainnet:RogueAgent99" }),
      (err: unknown) => err instanceof NexusLinkError && err.statusCode === 403 && err.code === "TRUSTCHAIN_KYC_REJECTED"
    );

    // Verify DB-level append-only trigger prevents tampering with browser_audit_log
    assert.throws(
      () => store.db.prepare("UPDATE browser_audit_log SET event_type = 'TAMPERED' WHERE seq = 1").run(),
      /append-only/i
    );
    assert.throws(() => store.db.prepare("DELETE FROM browser_audit_log WHERE seq = 1").run(), /append-only/i);

    const audit = await engine.verifyAuditChain();
    assert.equal(audit.valid, true);
    assert.equal(audit.checkedEntries, 1);
    await engine.close();
  });

  test("4. HTTP API, Control Plane Dashboard (GET /), Bearer Auth & Prometheus /api/metrics", async () => {
    const store = new SqliteNexusLinkStore(":memory:");
    const engine = new NexusLinkEngine({ store, trustChainBridge: null, allowLocalhostByDefault: true });
    await engine.initialize();
    await engine.seedDemoFleet();

    const server = createNexusLinkServer(engine, { apiToken: "nxlk-test-token", metricsToken: "prom-secret" });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      const dash = await fetch(`${base}/`);
      assert.equal(dash.status, 200);
      const html = await dash.text();
      assert.match(html, /Nexus Link/);
      assert.doesNotMatch(html, /https:\/\/cdn\./i);

      const unauthApi = await fetch(`${base}/api/v1/overview`);
      assert.equal(unauthApi.status, 401);

      const health = await fetch(`${base}/api/health`);
      assert.equal(health.status, 200);
      const hJson = (await health.json()) as { status: string; platformNumber: number };
      assert.equal(hJson.status, "healthy");
      assert.equal(hJson.platformNumber, 5);

      const created = await fetch(`${base}/api/v1/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer nxlk-test-token" },
        body: JSON.stringify({ agentDid: "did:trustchain:mainnet:ApiTestAgent", allowLocalhost: true }),
      });
      assert.equal(created.status, 201);
      const sess = (await created.json()) as { sessionId: string };

      const navRes = await fetch(`${base}/api/v1/sessions/${sess.sessionId}/navigate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer nxlk-test-token" },
        body: JSON.stringify({ url: `${targetBaseUrl}/flights` }),
      });
      assert.equal(navRes.status, 200);

      const unauthMetrics = await fetch(`${base}/api/metrics`);
      assert.equal(unauthMetrics.status, 401);

      const metricsRes = await fetch(`${base}/api/metrics`, {
        headers: { Authorization: "Bearer prom-secret" },
      });
      assert.equal(metricsRes.status, 200);
      const mText = await metricsRes.text();
      assert.match(mText, /nexus_link_receipts_total/);
      assert.match(mText, /nexus_link_audit_chain_valid 1/);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await engine.close();
    }
  });

  test("5. Enterprise PostgreSQL HA Store (PostgresNexusLinkStore) concurrent advisory-locked audit integrity", async () => {
    const pgPool = new InMemoryPgPool();
    const pgStore = new PostgresNexusLinkStore({ pool: pgPool, schema: "nexus_link" });
    const engine = new NexusLinkEngine({ store: pgStore, trustChainBridge: null, allowLocalhostByDefault: true });
    await engine.initialize();

    const sessions = await Promise.all([
      engine.createSession({ agentDid: "did:trustchain:mainnet:PgAgent1", allowLocalhost: true }),
      engine.createSession({ agentDid: "did:trustchain:mainnet:PgAgent2", allowLocalhost: true }),
      engine.createSession({ agentDid: "did:trustchain:mainnet:PgAgent3", allowLocalhost: true }),
    ]);

    assert.equal(sessions.length, 3);
    await Promise.all(sessions.map((s) => engine.navigate(s.sessionId, { url: `${targetBaseUrl}/flights` })));

    const audit = await engine.verifyAuditChain();
    assert.equal(audit.valid, true, `PG audit errors: ${audit.errors.join(", ")}`);
    assert.equal(audit.checkedEntries, 6);

    await engine.close();
  });
});
