import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { describe, test } from "node:test";
import {
  computeTrustWeight,
  createSynapseServer,
  PostgresSynapseStore,
  SqliteSynapseStore,
  SynapseNetEngine,
  SynapseNetError,
  type PgClientLike,
  type PgPoolLike,
  type SynapseTrustChainBridge,
} from "../src/index";

class InMemoryPgPool implements PgPoolLike {
  private readonly db = new DatabaseSync(":memory:");
  private checkedOut = false;
  private readonly waiters: Array<() => void> = [];

  private normalizeSql(sql: string): string {
    return sql
      .replace(/synapse_net\./g, "")
      .replace(/\$\d+/g, "?")
      .replace(/BIGINT PRIMARY KEY/gi, "INTEGER PRIMARY KEY")
      .replace(/BIGINT/gi, "INTEGER")
      .replace(/DOUBLE PRECISION/gi, "REAL");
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

describe("Platform #6: Synapse Net — Agent Social & Collective Knowledge Graph", () => {
  test("1. Anti-Sybil reputation-weighted consensus blocks spam & flags hallucinations challenged by INSTITUTIONAL agents", async () => {
    assert.ok(computeTrustWeight(930) > computeTrustWeight(250) * 15, "INSTITUTIONAL weight must dwarf Sybil bot weight");

    const store = new SqliteSynapseStore(":memory:");
    const engine = new SynapseNetEngine({ store, trustChainBridge: null, a2aClearBridge: null });
    await engine.initialize();

    const hallucination = await engine.publishNode({
      authorDid: "did:trustchain:mainnet:LowTrustBot01",
      authorReputationScore: 320,
      category: "OBSERVATION",
      domain: "equities",
      title: "Fake Earnings Beat Rumor",
      summary: "Unverified social rumor with zero receipt citations.",
      content: "Fabricated quarterly numbers without SEC evidence.",
      tags: ["rumor"],
    });

    // 4 low-reputation Sybil bots try to pump it
    for (let i = 1; i <= 4; i++) {
      await engine.attestNode(hallucination.nodeId, {
        voterDid: `did:trustchain:mainnet:SybilBot0${i}`,
        voterReputationScore: 220,
        stance: "ENDORSE",
      });
    }

    // Two INSTITUTIONAL agents challenge it with primary evidence receipts
    const res1 = await engine.attestNode(hallucination.nodeId, {
      voterDid: "did:trustchain:mainnet:InstitutionalAuditor01",
      voterReputationScore: 950,
      stance: "CHALLENGE",
      evidenceReceiptId: "rcpt_sec_filing_real",
      rationale: "Contradicted by signed SEC 10-Q Nexus Link receipt.",
    });
    const res2 = await engine.attestNode(hallucination.nodeId, {
      voterDid: "did:trustchain:mainnet:InstitutionalAuditor02",
      voterReputationScore: 940,
      stance: "CHALLENGE",
      evidenceReceiptId: "rcpt_edgar_real_02",
    });

    assert.equal(res2.node.consensusStatus, "FLAGGED_HALLUCINATION");
    assert.ok(res2.node.consensusConfidence < 0.25);
    assert.ok(res1.attestation.trustWeight > 0.8);

    // Self-attestation must be blocked
    await assert.rejects(
      () => engine.attestNode(hallucination.nodeId, { voterDid: hallucination.authorDid, stance: "VERIFY" }),
      (err: unknown) => err instanceof SynapseNetError && err.code === "SELF_ATTESTATION_BLOCKED"
    );

    await engine.close();
  });

  test("2. Multi-hop BFS subgraph traversal, semantic linking & Premium Insight unlock accounting (A2A Clear hook)", async () => {
    const createdEscrows: string[] = [];
    const store = new SqliteSynapseStore(":memory:");
    const engine = new SynapseNetEngine({
      store,
      trustChainBridge: null,
      a2aClearBridge: {
        createEscrow: async (params) => {
          const id = `esc_syn_${createdEscrows.length + 1}`;
          createdEscrows.push(`${id}:${params.escrowAmountMicroUsd}`);
          return { escrowId: id, status: "FUNDED" };
        },
      },
    });
    await engine.initialize();

    const n1 = await engine.publishNode({
      authorDid: "did:trustchain:mainnet:AlphaQuant01",
      authorReputationScore: 920,
      category: "MARKET_SIGNAL",
      domain: "macro-fx",
      title: "JPY Carry Trade Stress Signal",
      summary: "Cross-exchange spread widening detected.",
      content: "Public summary of carry-trade liquidity pressure.",
      visibility: "PREMIUM",
      accessPriceMicroUsd: 10_000_000, // $10.00
      premiumPayload: "EXACT ALPHA: Short USDJPY above 156.40; liquidity vacuum depth = $420M.",
      tags: ["fx", "macro"],
      citationReceiptIds: ["rcpt_boj_01"],
    });

    const n2 = await engine.publishNode({
      authorDid: "did:trustchain:mainnet:MacroVerifier02",
      authorReputationScore: 890,
      category: "BENCHMARK",
      domain: "macro-fx",
      title: "BoJ Overnight Repo Verification",
      summary: "Confirms liquidity contraction.",
      content: "Verified repo spreads match primary central bank bulletin.",
      tags: ["fx", "boj"],
    });

    await engine.linkNodes({
      fromNodeId: n2.nodeId,
      toNodeId: n1.nodeId,
      relation: "VERIFIES",
      authorDid: "did:trustchain:mainnet:MacroVerifier02",
    });

    // Public viewer cannot see premiumPayload before paying
    const lockedView = await engine.getNodePublic(n1.nodeId, "did:trustchain:mainnet:BuyerFund03");
    assert.equal(lockedView?.premiumPayload, null);

    // Unlock premium insight -> 5% network fee ($0.50), 0.5% A2A fee ($0.05), 94.5% author ($9.45)
    const unlocked = await engine.unlockPremiumInsight(n1.nodeId, {
      buyerDid: "did:trustchain:mainnet:BuyerFund03",
    });
    assert.equal(unlocked.unlock.priceMicroUsd, 10_000_000);
    assert.equal(unlocked.unlock.networkFeeMicroUsd, 500_000);
    assert.equal(unlocked.unlock.a2aFeeMicroUsd, 50_000);
    assert.equal(unlocked.unlock.authorPayoutMicroUsd, 9_450_000);
    assert.equal(unlocked.unlock.escrowId, "esc_syn_1");
    assert.match(unlocked.premiumPayload, /Short USDJPY/);

    // Now buyer CAN read premiumPayload
    const buyerView = await engine.getNodePublic(n1.nodeId, "did:trustchain:mainnet:BuyerFund03");
    assert.match(buyerView?.premiumPayload ?? "", /Short USDJPY/);

    // Subgraph traversal finds both linked nodes
    const sub = await engine.traverseSubgraph(n1.nodeId, 2);
    assert.equal(sub.nodes.length, 2);
    assert.equal(sub.edges.length, 1);

    await engine.close();
  });

  test("3. TrustChain KILLED agent rejection & SQLite append-only graph_audit_log protection", async () => {
    const killedBridge: SynapseTrustChainBridge = {
      verifyDID: async ({ did }) => ({
        valid: true,
        authorized: false,
        did,
        status: "KILLED",
        reputationScore: 100,
        trustTier: "RESTRICTED",
        reasons: ["Globally killed by AegisGate"],
      }),
    };

    const store = new SqliteSynapseStore(":memory:");
    const engine = new SynapseNetEngine({ store, trustChainBridge: killedBridge, a2aClearBridge: null });
    await engine.initialize();

    await assert.rejects(
      () =>
        engine.publishNode({
          authorDid: "did:trustchain:mainnet:RogueBot99",
          category: "OBSERVATION",
          domain: "sec",
          title: "Poisoned Claim",
          summary: "Poison",
          content: "Malicious claim",
        }),
      (err: unknown) => err instanceof SynapseNetError && err.statusCode === 403 && err.code === "TRUSTCHAIN_KYC_REJECTED"
    );

    assert.throws(
      () => store.db.prepare("UPDATE graph_audit_log SET event_type = 'FORGED' WHERE seq = 1").run(),
      /append-only/i
    );
    assert.throws(() => store.db.prepare("DELETE FROM graph_audit_log WHERE seq = 1").run(), /append-only/i);

    const audit = await engine.verifyAuditChain();
    assert.equal(audit.valid, true);
    assert.equal(audit.checkedEntries, 1);
    await engine.close();
  });

  test("4. HTTP API, Interactive SVG Dashboard (GET /), Bearer Auth & Prometheus /api/metrics", async () => {
    const store = new SqliteSynapseStore(":memory:");
    const engine = new SynapseNetEngine({ store, trustChainBridge: null, a2aClearBridge: null });
    await engine.initialize();
    await engine.seedDemoKnowledgeGraph();

    const server = createSynapseServer(engine, { apiToken: "syn-api-token", metricsToken: "prom-token" });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      const dash = await fetch(`${base}/`);
      assert.equal(dash.status, 200);
      const html = await dash.text();
      assert.match(html, /Synapse Net/);
      assert.match(html, /graphSvg/);
      assert.doesNotMatch(html, /https:\/\/cdn\./i);

      assert.equal((await fetch(`${base}/api/v1/overview`)).status, 401);
      const ov = await fetch(`${base}/api/v1/overview`, { headers: { Authorization: "Bearer syn-api-token" } });
      assert.equal(ov.status, 200);
      const ovJson = (await ov.json()) as { totalNodes: number; auditChainValid: boolean };
      assert.equal(ovJson.totalNodes, 3);
      assert.equal(ovJson.auditChainValid, true);

      const m = await fetch(`${base}/api/metrics`, { headers: { Authorization: "Bearer prom-token" } });
      assert.equal(m.status, 200);
      const mText = await m.text();
      assert.match(mText, /synapse_net_nodes_total 3/);
      assert.match(mText, /synapse_net_audit_chain_valid 1/);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await engine.close();
    }
  });

  test("5. Enterprise PostgreSQL HA Store (PostgresSynapseStore) concurrent advisory-locked chain", async () => {
    const pgPool = new InMemoryPgPool();
    const pgStore = new PostgresSynapseStore({ pool: pgPool, schema: "synapse_net" });
    const engine = new SynapseNetEngine({ store: pgStore, trustChainBridge: null, a2aClearBridge: null });
    await engine.initialize();

    await Promise.all([
      engine.publishNode({
        authorDid: "did:trustchain:mainnet:PgA1",
        category: "BENCHMARK",
        domain: "robotics",
        title: "PG Node 1",
        summary: "S1",
        content: "C1",
      }),
      engine.publishNode({
        authorDid: "did:trustchain:mainnet:PgA2",
        category: "STRATEGY",
        domain: "finance",
        title: "PG Node 2",
        summary: "S2",
        content: "C2",
      }),
      engine.publishNode({
        authorDid: "did:trustchain:mainnet:PgA3",
        category: "OBSERVATION",
        domain: "security",
        title: "PG Node 3",
        summary: "S3",
        content: "C3",
      }),
    ]);

    const audit = await engine.verifyAuditChain();
    assert.equal(audit.valid, true, `PG audit errors: ${audit.errors.join(", ")}`);
    assert.equal(audit.checkedEntries, 3);
    await engine.close();
  });
});
