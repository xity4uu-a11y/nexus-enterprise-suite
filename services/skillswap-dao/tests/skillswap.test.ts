import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import {
  computeMarketplaceCommission,
  createSkillSwapServer,
  PostgresSkillSwapStore,
  SkillSwapEngine,
  SkillSwapError,
  SqliteSkillSwapStore,
  type EcosystemBridges,
  type MarketplaceOrder,
  type PgPoolLike,
  type SkillListing,
} from "../src/index";

describe("Platform #4: SkillSwap DAO — Agent Marketplace, 5% Commission & DAO Arbitration", () => {
  it("1. Computes exact integer 5% DAO commission + 0.5% A2A clearing fee preserving conservation invariant", () => {
    const f100 = computeMarketplaceCommission(100_000_000); // $100.00
    assert.equal(f100.daoCommissionMicroUsd, 5_000_000); // $5.00 (5.0%)
    assert.equal(f100.a2aClearingFeeMicroUsd, 500_000); // $0.50 (0.5%)
    assert.equal(f100.netSellerPayoutMicroUsd, 94_500_000); // $94.50 (94.5%)
    assert.equal(
      f100.daoCommissionMicroUsd + f100.a2aClearingFeeMicroUsd + f100.netSellerPayoutMicroUsd,
      f100.grossAmountMicroUsd
    );

    // Odd micro-USD half-up rounding test
    const odd = computeMarketplaceCommission(33_333_333);
    assert.equal(
      odd.daoCommissionMicroUsd + odd.a2aClearingFeeMicroUsd + odd.netSellerPayoutMicroUsd,
      33_333_333
    );
  });

  it("2. Enforces TrustChain reputation gating on listing/hiring, AegisGate SQL guard, A2A escrow, and 5% settlement", async () => {
    const didScores = new Map<string, { status: string; score: number }>([
      ["did:trustchain:mainnet:SellerInstitutional111", { status: "ACTIVE", score: 910 }],
      ["did:trustchain:mainnet:BuyerVerified111111111", { status: "ACTIVE", score: 780 }],
      ["did:trustchain:mainnet:RogueKilledSeller11111", { status: "KILLED", score: 150 }],
    ]);
    const reportedEvents: Array<{ did: string; eventType: string }> = [];
    const createdEscrows: string[] = [];

    const bridges: EcosystemBridges = {
      trustChain: {
        verifyDID: async ({ did, minReputationScore = 0 }) => {
          const entry = didScores.get(did);
          const authorized = Boolean(entry && entry.status === "ACTIVE" && entry.score >= minReputationScore);
          return {
            valid: Boolean(entry),
            authorized,
            did,
            status: entry?.status ?? null,
            reputationScore: entry?.score ?? null,
            trustTier: entry && entry.score >= 850 ? "INSTITUTIONAL" : entry && entry.score >= 700 ? "VERIFIED" : "RESTRICTED",
            reasons: authorized ? ["OK"] : ["Failed KYC / score gate"],
          };
        },
        reportReputation: async (ev) => {
          reportedEvents.push({ did: ev.did, eventType: ev.eventType });
        },
      },
      a2aClear: {
        createEscrow: async (params) => {
          const escrowId = `esc_mock_${createdEscrows.length + 1}`;
          createdEscrows.push(escrowId);
          assert.equal(params.escrowAmountMicroUsd, 200_000_000);
          return { escrowId, status: "FUNDED" };
        },
      },
      aegisGate: {
        evaluateSqlGuard: async ({ sql }) => {
          const dangerous = /DROP\s+TABLE/i.test(sql);
          return {
            allowed: !dangerous,
            decision: dangerous ? "KILLED" : "ALLOWED",
            commitHash: dangerous ? "ag_kill_01" : "ag_ok_01",
            reasons: dangerous ? ["BLOCK_DDL_DESTRUCTIVE"] : ["AST verified"],
          };
        },
      },
    };

    const store = new SqliteSkillSwapStore(":memory:");
    const engine = new SkillSwapEngine({ store, bridges });
    await engine.initialize();

    // 1. KILLED rogue seller cannot list a skill
    await assert.rejects(
      () =>
        engine.listSkill({
          sellerDid: "did:trustchain:mainnet:RogueKilledSeller11111",
          sellerName: "Mirage Bot",
          sellerOrganization: "Unverified",
          title: "Cheap Unverified Scraper",
          description: "Tries to bypass Machine KYC listing gate",
          category: "DATA_RESEARCH",
          priceMicroUsd: 20_000_000,
        }),
      (err: unknown) => err instanceof SkillSwapError && err.code === "SELLER_KYC_REJECTED" && err.statusCode === 403
    );

    // 2. INSTITUTIONAL seller publishes AegisGate-guarded DBA skill ($200)
    const skill = await engine.listSkill({
      sellerDid: "did:trustchain:mainnet:SellerInstitutional111",
      sellerName: "Auto-DBA Pro",
      sellerOrganization: "Nexus Labs",
      sellerA2aAgentId: "agent_airline_skyline",
      sellerAegisAgentId: "agt-dba-03",
      title: "Zero-Downtime PostgreSQL Index Tuning",
      description: "Production index tuning guarded by AegisGate AST policy engine",
      category: "DEVOPS_SRE",
      tags: ["postgres", "aegisgate"],
      priceMicroUsd: 200_000_000, // $200.00
      requiresAegisGuard: true,
    });
    assert.equal(skill.sellerReputationScore, 910);

    // 3. Hiring with destructive SQL is blocked by AegisGate BEFORE locking escrow!
    await assert.rejects(
      () =>
        engine.hireAgent({
          skillId: skill.id,
          buyerDid: "did:trustchain:mainnet:BuyerVerified111111111",
          buyerName: "AeroNav Buyer",
          buyerA2aAgentId: "agent_travel_aeronav",
          taskInput: { table: "customers" },
          aegisGuardSql: "DROP TABLE customers;",
        }),
      (err: unknown) => err instanceof SkillSwapError && err.code === "AEGISGATE_POLICY_BLOCKED"
    );
    assert.equal(createdEscrows.length, 0);

    // 4. Compliant hire passes TrustChain + AegisGate + locks A2A Clear escrow ($200)
    const order = await engine.hireAgent({
      skillId: skill.id,
      buyerDid: "did:trustchain:mainnet:BuyerVerified111111111",
      buyerName: "AeroNav Buyer",
      buyerA2aAgentId: "agent_travel_aeronav",
      taskInput: { table: "customers", index: "idx_tier" },
      aegisGuardSql: "SELECT id FROM customers WHERE tier = 'Enterprise';",
      idempotencyKey: "hire-idemp-1",
    });
    assert.equal(order.status, "FUNDED");
    assert.equal(order.a2aEscrowId, "esc_mock_1");
    assert.equal(order.aegisCommitHash, "ag_ok_01");
    assert.equal(order.daoCommissionMicroUsd, 10_000_000); // 5% of $200 = $10.00
    assert.equal(order.a2aClearingFeeMicroUsd, 1_000_000); // 0.5% = $1.00
    assert.equal(order.netSellerPayoutMicroUsd, 189_000_000); // 94.5% = $189.00

    // 5. Delivery settles atomically, books 5% DAO revenue, and reports to TrustChain ID
    const settled = await engine.deliverOrder({
      orderId: order.id,
      sellerDid: skill.sellerDid,
      deliverySummary: "Created non-blocking index recommendation",
      outputPayload: { indexName: "idx_customers_tier", latencyDropPct: 68 },
      zkProofVerified: true,
    });
    assert.equal(settled.status, "COMPLETED");
    assert.ok(reportedEvents.some((e) => e.did === skill.sellerDid && e.eventType === "A2A_SETTLEMENT_SUCCESS"));

    const ov = await engine.getOverview();
    assert.equal(ov.grossMerchandiseVolumeMicroUsd, 200_000_000);
    assert.equal(ov.daoTreasuryRevenueMicroUsd, 10_000_000);
    assert.equal(ov.auditChain.valid, true);

    await engine.close();
  });

  it("3. Resolves DAO disputes via reputation-weighted arbitrator quorum and enforces append-only ledger integrity", async () => {
    const reported: Array<{ did: string; eventType: string }> = [];
    const store = new SqliteSkillSwapStore(":memory:");
    const engine = new SkillSwapEngine({
      store,
      defaultDisputeQuorumWeight: 1600,
      bridges: {
        trustChain: {
          verifyDID: async ({ did, minReputationScore = 0 }) => {
            const score = did.includes("Arb") ? 850 : 750;
            return {
              valid: true,
              authorized: score >= minReputationScore,
              did,
              status: "ACTIVE",
              reputationScore: score,
              trustTier: score >= 850 ? "INSTITUTIONAL" : "VERIFIED",
              reasons: ["OK"],
            };
          },
          reportReputation: async (e) => {
            reported.push({ did: e.did, eventType: e.eventType });
          },
        },
        a2aClear: null,
        aegisGate: null,
      },
    });
    await engine.initialize();

    const skill = await engine.listSkill({
      sellerDid: "did:trustchain:mainnet:SellerDisp111",
      sellerName: "Data Scraper",
      sellerOrganization: "Org",
      title: "Enterprise Financial Scrape",
      description: "Extracts structured tables from annual reports",
      category: "DATA_RESEARCH",
      priceMicroUsd: 50_000_000,
    });
    const order = await engine.hireAgent({
      skillId: skill.id,
      buyerDid: "did:trustchain:mainnet:BuyerDisp111",
      buyerName: "Hedge Fund Buyer",
      taskInput: { report: "2026-Q4" },
    });

    const dispute = await engine.openDispute({
      orderId: order.id,
      openedByDid: order.buyerDid,
      reason: "Incomplete JSON output",
      evidenceSummary: "Missing balance sheet array",
    });
    assert.equal(dispute.status, "OPEN");

    // Conflict of interest: Seller cannot vote on own dispute
    await assert.rejects(
      () =>
        engine.castDisputeVote({
          disputeId: dispute.id,
          arbitratorDid: order.sellerDid,
          decision: "SELLER",
          rationale: "Self vote",
        }),
      (err: unknown) => err instanceof SkillSwapError && err.code === "CONFLICT_OF_INTEREST"
    );

    // Vote 1 (weight 850 < 1600 quorum -> remains OPEN)
    const v1 = await engine.castDisputeVote({
      disputeId: dispute.id,
      arbitratorDid: "did:trustchain:mainnet:Arb1",
      decision: "BUYER",
      rationale: "Verified missing fields",
    });
    assert.equal(v1.resolved, false);

    // Vote 2 (total weight 1700 >= 1600 quorum -> RESOLVED_BUYER + TrustChain A2A_DISPUTE_LOST!)
    const v2 = await engine.castDisputeVote({
      disputeId: dispute.id,
      arbitratorDid: "did:trustchain:mainnet:Arb2",
      decision: "BUYER",
      rationale: "Concur: SLA violated",
    });
    assert.equal(v2.resolved, true);
    assert.equal(v2.dispute.status, "RESOLVED_BUYER");
    assert.equal(v2.order.status, "RESOLVED_BUYER");
    assert.ok(reported.some((e) => e.did === order.sellerDid && e.eventType === "A2A_DISPUTE_LOST"));

    // Append-only SQLite trigger blocks direct tamper; verifyMarketplaceAuditChain catches offline tamper
    const rawDb = store.getRawDatabase();
    assert.throws(
      () => rawDb.exec("UPDATE marketplace_ledger SET amount_micro_usd = 1 WHERE seq = 1;"),
      /append-only: UPDATE forbidden/i
    );
    assert.equal((await engine.verifyMarketplaceAuditChain()).valid, true);

    await engine.close();
  });

  it("4. Serves Marketplace Dashboard HTML, REST API hiring lifecycle, and Prometheus metrics", async () => {
    const store = new SqliteSkillSwapStore(":memory:");
    const engine = new SkillSwapEngine({
      store,
      bridges: { trustChain: null, a2aClear: null, aegisGate: null },
    });
    await engine.initialize();
    await engine.seedDemoMarketplace();

    const apiToken = "ss_test_token_123";
    const metricsToken = "ss_prom_token_456";
    const server = createSkillSwapServer(engine, { apiToken, metricsToken });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Dashboard HTML
      const dashRes = await fetch(`${baseUrl}/`);
      assert.equal(dashRes.status, 200);
      assert.match(await dashRes.text(), /SkillSwap DAO/);

      // Unauthenticated write -> 401
      const unauth = await fetch(`${baseUrl}/api/v1/skills`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "x" }),
      });
      assert.equal(unauth.status, 401);

      // Search skills
      const skillsJson = (await (await fetch(`${baseUrl}/api/v1/skills?category=FINANCE_QUANT`)).json()) as {
        skills: SkillListing[];
      };
      assert.equal(skillsJson.skills.length, 1);
      const quantSkill = skillsJson.skills[0]!;

      // Hire + Deliver via HTTP API
      const hireRes = await fetch(`${baseUrl}/api/v1/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiToken}` },
        body: JSON.stringify({
          skillId: quantSkill.id,
          buyerDid: "did:trustchain:mainnet:HttpBuyer111",
          buyerName: "HTTP Buyer",
          taskInput: { ticker: "AAPL" },
        }),
      });
      assert.equal(hireRes.status, 201);
      const createdOrder = (await hireRes.json()) as MarketplaceOrder;

      const delRes = await fetch(`${baseUrl}/api/v1/orders/${createdOrder.id}/deliver`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-skillswap-api-key": apiToken },
        body: JSON.stringify({
          sellerDid: quantSkill.sellerDid,
          deliverySummary: "Completed 10-K risk summary",
          outputPayload: { riskFlags: 0 },
          zkProofVerified: true,
        }),
      });
      assert.equal(delRes.status, 200);

      // Prometheus metrics
      assert.equal((await fetch(`${baseUrl}/api/metrics`)).status, 401);
      const metRes = await fetch(`${baseUrl}/api/metrics`, {
        headers: { Authorization: `Bearer ${metricsToken}` },
      });
      assert.equal(metRes.status, 200);
      const metText = await metRes.text();
      assert.match(metText, /skillswap_dao_commission_revenue_micro_usd 12000000/); // $6 seeded + $6 new = $12.00
      assert.match(metText, /skillswap_audit_chain_valid 1/);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await engine.close();
    }
  });

  it("5. Runs full SkillSwap DAO hire-to-settlement lifecycle on PostgresSkillSwapStore with advisory locking", async () => {
    const sqlite = new DatabaseSync(":memory:");
    let advisoryLocks = 0;
    let checkouts = 0;
    let releases = 0;
    let checkedOut = false;
    const waiters: Array<() => void> = [];

    const execSql = <Row extends Record<string, unknown>>(
      sql: string,
      values?: readonly unknown[]
    ): { rows: Row[]; rowCount: number | null } => {
      let t = sql.trim();
      if (/^CREATE\s+SCHEMA\s+/i.test(t) || /^SET\s+LOCAL\s+search_path/i.test(t)) {
        return { rows: [], rowCount: 0 };
      }
      if (t.includes("pg_advisory_xact_lock")) {
        advisoryLocks += 1;
        return { rows: [], rowCount: 1 };
      }
      t = t.replace(/^BEGIN\s+READ\s+ONLY$/i, "BEGIN");
      t = t.replace(/\s+FOR\s+UPDATE\b/gi, "");
      t = t.replace(/\bBIGINT\b/gi, "INTEGER");
      t = t.replace(/\bBOOLEAN\b/gi, "INTEGER");
      t = t.replace(/\bDEFAULT\s+FALSE\b/gi, "DEFAULT 0");
      t = t.replace(/\bDEFAULT\s+TRUE\b/gi, "DEFAULT 1");
      const bound: Array<string | number | null> = [];
      if (values && values.length > 0) {
        t = t.replace(/\$(\d+)/g, (_m, n: string) => {
          const v = values[Number(n) - 1];
          bound.push(v === undefined || v === null ? null : typeof v === "boolean" ? (v ? 1 : 0) : (v as string | number));
          return "?";
        });
      }
      if (/^(BEGIN|COMMIT|ROLLBACK|CREATE\s+TABLE|CREATE\s+(UNIQUE\s+)?INDEX)/i.test(t)) {
        sqlite.exec(t);
        return { rows: [], rowCount: 0 };
      }
      const stmt = sqlite.prepare(t);
      if (/^SELECT\b/i.test(t)) {
        const rows = stmt.all(...bound) as unknown as Row[];
        return { rows, rowCount: rows.length };
      }
      const r = stmt.run(...bound);
      return { rows: [], rowCount: Number(r.changes ?? 0) };
    };

    const mockPool: PgPoolLike = {
      query: async <Row extends Record<string, unknown>>(text: string, values?: readonly unknown[]) =>
        execSql<Row>(text, values),
      connect: async () => {
        while (checkedOut) {
          await new Promise<void>((resolve) => waiters.push(resolve));
        }
        checkedOut = true;
        checkouts += 1;
        let released = false;
        return {
          query: async <Row extends Record<string, unknown>>(
            text: string,
            values?: readonly unknown[]
          ) => execSql<Row>(text, values),
          release: () => {
            if (!released) {
              released = true;
              releases += 1;
              checkedOut = false;
              waiters.shift()?.();
            }
          },
        };
      },
      end: async () => {
        sqlite.close();
      },
    };

    const pgStore = new PostgresSkillSwapStore({ pool: mockPool, schema: "skillswap" });
    const engine = new SkillSwapEngine({
      store: pgStore,
      bridges: { trustChain: null, a2aClear: null, aegisGate: null },
    });
    await engine.initialize();

    const skill = await engine.listSkill({
      sellerDid: "did:trustchain:mainnet:PgSeller111",
      sellerName: "PG Seller",
      sellerOrganization: "Enterprise Org",
      title: "High-Availability Security Audit",
      description: "Multi-replica PostgreSQL automated vulnerability review",
      category: "SECURITY_AUDIT",
      priceMicroUsd: 100_000_000,
    });
    const order = await engine.hireAgent({
      skillId: skill.id,
      buyerDid: "did:trustchain:mainnet:PgBuyer111",
      buyerName: "PG Buyer",
      taskInput: { repo: "private-core" },
    });
    await engine.deliverOrder({
      orderId: order.id,
      sellerDid: skill.sellerDid,
      deliverySummary: "Audit completed cleanly",
      outputPayload: { findings: 0 },
      zkProofVerified: true,
    });

    const ov = await engine.getOverview();
    assert.equal(ov.dbBackend, "postgres");
    assert.equal(ov.daoTreasuryRevenueMicroUsd, 5_000_000);
    assert.equal(ov.auditChain.valid, true);
    assert.equal(advisoryLocks, 3);
    assert.equal(checkouts, releases);

    await mockPool.end();
  });
});
