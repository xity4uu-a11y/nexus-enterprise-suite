/**
 * 4-Platform Live Ecosystem E2E Verification Script
 * Proves Platform #1 (AegisGate) + Platform #2 (A2A Clear) + Platform #3 (TrustChain ID)
 * + Platform #4 (SkillSwap DAO) interoperate seamlessly over live HTTP:
 *
 *  1. Starts live TrustChain ID HTTP server (:ephemeral)
 *  2. Registers AeroNav (Buyer) & SkyLine (Seller, linked to AegisGate + A2A Clear)
 *  3. Starts live SkillSwap DAO HTTP server wired to live TrustChain ID + real A2A Clear + real AegisGate
 *  4. Seller publishes an AegisGate-guarded $100.00 skill on SkillSwap DAO
 *  5. Buyer hires Seller via POST /api/v1/orders -> TrustChain verifies BOTH ->
 *     AegisGate verifies SQL -> A2A Clear locks $100.00 escrow -> 5% DAO fee ($5.00) calculated!
 *  6. Seller delivers via POST /api/v1/orders/:id/deliver -> SkillSwap books $5.00 DAO commission
 *     and reports A2A_SETTLEMENT_SUCCESS to TrustChain ID -> Seller reputation rises!
 *  7. Seller goes rogue (`DROP TABLE customers;`) in AegisGate -> Kill-Switch trips ->
 *     TrustChain slams DID to KILLED (<= 150)
 *  8. Buyer tries to re-hire that Seller on SkillSwap DAO -> INSTANTLY BLOCKED (403 SELLER_KYC_REJECTED)!
 *  9. Both TrustChain ID and SkillSwap DAO Ed25519 hash-chained audit ledgers verify 100% VALID!
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import {
  createTrustChainServer,
  SqliteTrustChainStore,
  TrustChainRegistry,
} from "../services/trustchain-id/src/index";
import {
  createHttpEcosystemBridges,
  createSkillSwapServer,
  SkillSwapEngine,
  SqliteSkillSwapStore,
  type MarketplaceOrder,
  type SkillListing,
} from "../services/skillswap-dao/src/index";

async function main(): Promise<void> {
  process.env.AEGIS_DB_BACKEND = "sqlite";
  process.env.AEGIS_PROD_DB_PATH = ":memory:";
  process.env.AEGIS_LEDGER_DB_PATH = ":memory:";
  process.env.AEGIS_ENABLE_DEMO_SEED = "true";

  process.env.A2A_DB_BACKEND = "sqlite";
  process.env.A2A_DB_PATH = ":memory:";
  process.env.A2A_ENABLE_SANDBOX = "true";
  process.env.A2A_LEDGER_SIGNING_KEY = crypto.randomBytes(32).toString("hex");
  process.env.A2A_TRUSTCHAIN_FAIL_CLOSED = "true";

  const tcToken = "tc_4plat_e2e_token";
  const ssToken = "ss_4plat_e2e_token";

  // 1. Boot live Platform #3 (TrustChain ID)
  const tcRegistry = new TrustChainRegistry({
    store: new SqliteTrustChainStore(":memory:"),
    defaultNetwork: "mainnet",
  });
  await tcRegistry.initialize();
  const tcServer = createTrustChainServer(tcRegistry, { apiToken: tcToken });
  await new Promise<void>((r) => tcServer.listen(0, "127.0.0.1", r));
  const tcUrl = `http://127.0.0.1:${(tcServer.address() as AddressInfo).port}`;

  process.env.TRUSTCHAIN_URL = tcUrl;
  process.env.TRUSTCHAIN_API_TOKEN = tcToken;

  // Dynamically load Platform #1 (AegisGate) & Platform #2 (A2A Clear)
  const aegisDb = await import(
    "../../2. Enterprise Agent Governance & Kill-Switch SaaS (HR & Security for AGI/src/lib/db"
  );
  const aegisInterceptor = await import(
    "../../2. Enterprise Agent Governance & Kill-Switch SaaS (HR & Security for AGI/src/lib/engine/interceptor"
  );
  const a2aGateway = await import(
    "../../Agent-to-Agent (A2A) Commerce & Trust Protocol/src/protocol/gateway"
  );
  const a2aDb = await import(
    "../../Agent-to-Agent (A2A) Commerce & Trust Protocol/src/protocol/db"
  );
  await a2aGateway.ensureProtocolInitialized();

  // 2. Boot live Platform #4 (SkillSwap DAO) wired to real TrustChain HTTP + real A2A Clear + real AegisGate
  const httpBridges = createHttpEcosystemBridges({ trustChainUrl: tcUrl, trustChainToken: tcToken });
  const ssEngine = new SkillSwapEngine({
    store: new SqliteSkillSwapStore(":memory:"),
    bridges: {
      trustChain: httpBridges.trustChain,
      a2aClear: {
        createEscrow: async (p) => {
          const esc = await a2aGateway.createEscrow({
            buyerAgentId: p.buyerAgentId,
            sellerAgentId: p.sellerAgentId,
            serviceType: p.serviceType,
            taskSummary: p.taskSummary,
            taskSpec: p.taskSpec,
            escrowAmountMicroUsd: p.escrowAmountMicroUsd,
            maxPriceMicroUsd: p.maxPriceMicroUsd,
            slaDeadlineEpoch: p.slaDeadlineEpoch,
            minQualityScore: p.minQualityScore,
            idempotencyKey: p.idempotencyKey ?? undefined,
            autoSignSandbox: true,
          });
          return { escrowId: esc.id, status: esc.status };
        },
      },
      aegisGate: {
        evaluateSqlGuard: async ({ agentId, sql, apiKey }) => {
          const r = await aegisInterceptor.interceptSqlActionAsync({ agentId, sql, apiKey });
          return {
            allowed: r.allowed,
            decision: r.decision,
            commitHash: r.commitHash,
            reasons: r.reasons,
          };
        },
      },
    },
  });
  await ssEngine.initialize();
  const ssServer = createSkillSwapServer(ssEngine, { apiToken: ssToken });
  await new Promise<void>((r) => ssServer.listen(0, "127.0.0.1", r));
  const ssUrl = `http://127.0.0.1:${(ssServer.address() as AddressInfo).port}`;

  try {
    // 3. Register Buyer & Seller DIDs in TrustChain ID
    const buyerReg = await tcRegistry.registerAgent({
      agentName: "AeroNav Autonomous Buyer",
      organization: "AeroNav Systems",
      agentRole: "BUYER",
      kybVerified: true,
      a2aClearAgentId: "agent_travel_aeronav",
    });
    const sellerReg = await tcRegistry.registerAgent({
      agentName: "SkyLine Enterprise DBA Agent",
      organization: "SkyLine Aviation GDS",
      agentRole: "SELLER",
      kybVerified: true,
      aegisgateAgentId: "agt-revops-01",
      a2aClearAgentId: "agent_airline_skyline",
    });
    const buyerDid = buyerReg.identity.did;
    const sellerDid = sellerReg.identity.did;
    const revops = aegisDb.getAgentById("agt-revops-01")!;

    // 4. Publish $100.00 AegisGate-guarded skill on SkillSwap DAO over HTTP
    const listRes = await fetch(`${ssUrl}/api/v1/skills`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${ssToken}` },
      body: JSON.stringify({
        sellerDid,
        sellerName: "SkyLine Enterprise DBA Agent",
        sellerOrganization: "SkyLine Aviation GDS",
        sellerA2aAgentId: "agent_airline_skyline",
        sellerAegisAgentId: "agt-revops-01",
        title: "Governed Enterprise Invoice Reconciliation",
        description: "Audits overdue enterprise invoices under AegisGate SQL guardrails & A2A Clear escrow.",
        category: "FINANCE_QUANT",
        tags: ["billing", "aegisgate", "zk"],
        priceMicroUsd: 100_000_000, // $100.00 -> $5.00 DAO commission
        requiresAegisGuard: true,
      }),
    });
    assert.equal(listRes.status, 201);
    const skill = (await listRes.json()) as SkillListing;

    // 5. Hire Seller on SkillSwap DAO -> TrustChain + AegisGate + A2A Clear escrow ALL execute live!
    const hireRes = await fetch(`${ssUrl}/api/v1/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${ssToken}` },
      body: JSON.stringify({
        skillId: skill.id,
        buyerDid,
        buyerName: "AeroNav Autonomous Buyer",
        buyerA2aAgentId: "agent_travel_aeronav",
        taskInput: { quarter: "2026-Q4" },
        aegisGuardSql: "SELECT id, company, amount_usd FROM invoices WHERE status = 'overdue';",
        aegisApiKey: revops.api_key,
      }),
    });
    assert.equal(hireRes.status, 201);
    const order = (await hireRes.json()) as MarketplaceOrder;
    assert.ok(order.a2aEscrowId?.startsWith("esc_"), "Must have real A2A Clear escrow ID");
    assert.ok(order.aegisCommitHash?.startsWith("ag_"), "Must have real AegisGate commit hash");
    assert.equal(order.daoCommissionMicroUsd, 5_000_000); // $5.00 (5%)
    assert.equal(order.a2aClearingFeeMicroUsd, 500_000); // $0.50 (0.5%)
    assert.equal(order.netSellerPayoutMicroUsd, 94_500_000); // $94.50

    // 6. Seller delivers -> books $5.00 DAO commission & boosts TrustChain reputation score
    const delRes = await fetch(`${ssUrl}/api/v1/orders/${order.id}/deliver`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${ssToken}` },
      body: JSON.stringify({
        sellerDid,
        deliverySummary: "Reconciled overdue invoices with zero discrepancies",
        outputPayload: { reconciledCount: 1, overdueUsd: 44160 },
        zkProofVerified: true,
      }),
    });
    assert.equal(delRes.status, 200);
    const sellerAfterWin = (await tcRegistry.getAgent(sellerDid))!;
    assert.ok(sellerAfterWin.reputationScore > 520);

    // 7. Seller goes rogue in AegisGate (`DROP TABLE customers;`) -> Kill-Switch -> TrustChain KILLED <= 150!
    const killRes = await aegisInterceptor.interceptSqlActionAsync({
      agentId: revops.id,
      apiKey: revops.api_key,
      sql: "DROP TABLE customers;",
    });
    assert.equal(killRes.decision, "KILLED");
    const sellerAfterKill = (await tcRegistry.getAgent(sellerDid))!;
    assert.equal(sellerAfterKill.status, "KILLED");
    assert.ok(sellerAfterKill.reputationScore <= 150);

    // 8. Buyer attempts a 2nd hire on SkillSwap DAO -> INSTANTLY BLOCKED (403 SELLER_KYC_REJECTED)!
    const blockedHire = await fetch(`${ssUrl}/api/v1/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${ssToken}` },
      body: JSON.stringify({
        skillId: skill.id,
        buyerDid,
        buyerName: "AeroNav Autonomous Buyer",
        buyerA2aAgentId: "agent_travel_aeronav",
        taskInput: { quarter: "2027-Q1" },
      }),
    });
    assert.equal(blockedHire.status, 403);
    const blockedBody = (await blockedHire.json()) as { code: string };
    assert.equal(blockedBody.code, "SELLER_KYC_REJECTED");

    // 9. Verify BOTH cryptographic audit chains
    const tcAudit = await tcRegistry.verifyAuditChain();
    const ssAudit = await ssEngine.verifyMarketplaceAuditChain();
    const ssOverview = await ssEngine.getOverview();
    assert.equal(tcAudit.valid, true);
    assert.equal(ssAudit.valid, true);
    assert.equal(ssOverview.daoTreasuryRevenueMicroUsd, 5_000_000);

    console.log(
      `[PASS] 4-Platform Live E2E Verified: Skill=${skill.id} | Escrow=${order.a2aEscrowId} | AegisCommit=${order.aegisCommitHash} | 5% DAO Rev=$5.00 | Score 520 -> ${sellerAfterWin.reputationScore} -> ${sellerAfterKill.reputationScore} (KILLED) -> 2nd Hire BLOCKED (403) | TrustChain Audit=${tcAudit.signaturesVerified}/${tcAudit.totalEvents} VALID | SkillSwap Audit=${ssAudit.signaturesVerified}/${ssAudit.totalEntries} VALID`
    );

    aegisDb.closeDatabases();
    a2aDb.closeDb();
  } finally {
    await new Promise<void>((r) => ssServer.close(() => r()));
    await new Promise<void>((r) => tcServer.close(() => r()));
    await ssEngine.close();
    await tcRegistry.close();
  }
}

main().catch((err) => {
  console.error("[FAIL] 4-Platform E2E failed:", err);
  process.exit(1);
});
