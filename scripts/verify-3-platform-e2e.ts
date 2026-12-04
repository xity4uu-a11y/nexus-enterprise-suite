/**
 * 3-Platform Live Ecosystem E2E Verification Script
 * Proves Platform #1 (AegisGate) + Platform #2 (A2A Clear) + Platform #3 (TrustChain ID)
 * interoperate live over real HTTP:
 *   1. Starts live TrustChain ID HTTP server (Ed25519 DID + Reputation Oracle)
 *   2. Registers AeroNav (Buyer) & SkyLine (Seller, linked to AegisGate `agt-revops-01`)
 *   3. Executes compliant AegisGate SQL query -> boosts SkyLine's TrustChain score
 *   4. Creates funded escrow in A2A Clear -> TrustChain verifyDID() ALLOWS
 *   5. Executes rogue `DROP TABLE customers;` in AegisGate -> Kill-Switch trips ->
 *      AegisGate emits AEGIS_KILL_SWITCH -> TrustChain marks DID KILLED & score <= 150
 *   6. Attempts new escrow with that killed agent in A2A Clear ->
 *      A2A Clear calls TrustChain verifyDID() -> INSTANTLY BLOCKED (403 TRUSTCHAIN_KYC_REJECTED)
 *   7. Audits TrustChain SHA-256 + Ed25519 event chain -> 100% VALID
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { createTrustChainServer, SqliteTrustChainStore, TrustChainRegistry } from "../services/trustchain-id/src/index";

async function main(): Promise<void> {
  // Isolate in-memory stores for all 3 platforms
  process.env.AEGIS_DB_BACKEND = "sqlite";
  process.env.AEGIS_PROD_DB_PATH = ":memory:";
  process.env.AEGIS_LEDGER_DB_PATH = ":memory:";
  process.env.AEGIS_ENABLE_DEMO_SEED = "true";

  process.env.A2A_DB_BACKEND = "sqlite";
  process.env.A2A_DB_PATH = ":memory:";
  process.env.A2A_ENABLE_SANDBOX = "true";
  process.env.A2A_LEDGER_SIGNING_KEY = crypto.randomBytes(32).toString("hex");
  process.env.A2A_TRUSTCHAIN_FAIL_CLOSED = "true";

  const apiToken = "tc_e2e_internal_token_v1";
  const store = new SqliteTrustChainStore(":memory:");
  const registry = new TrustChainRegistry({ store, defaultNetwork: "mainnet" });
  await registry.initialize();

  const server = createTrustChainServer(registry, { apiToken });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const trustChainUrl = `http://127.0.0.1:${port}`;

  process.env.TRUSTCHAIN_URL = trustChainUrl;
  process.env.TRUSTCHAIN_API_TOKEN = apiToken;

  try {
    // Dynamically import real AegisGate & A2A Clear runtimes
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

    // 1. Register Buyer & Seller Machine KYC identities in live TrustChain ID
    const buyerReg = await registry.registerAgent({
      agentName: "AeroNav Travel Concierge",
      organization: "AeroNav Autonomous Systems",
      agentRole: "BUYER",
      kybVerified: true,
      capabilities: ["a2a:escrow:create"],
      a2aClearAgentId: "agent_travel_aeronav",
    });
    const sellerReg = await registry.registerAgent({
      agentName: "SkyLine Pricing & Billing Agent",
      organization: "SkyLine Aviation GDS",
      agentRole: "SELLER",
      kybVerified: true,
      capabilities: ["a2a:escrow:settle", "aegis:sql:write"],
      aegisgateAgentId: "agt-revops-01",
      a2aClearAgentId: "agent_airline_skyline",
    });

    const sellerDid = sellerReg.identity.did;
    const initialScore = sellerReg.identity.reputationScore;
    assert.equal(initialScore, 520);

    // 2. Compliant AegisGate SQL query -> emits AEGIS_ACTION_ALLOWED -> score rises in TrustChain ID
    const revops = aegisDb.getAgentById("agt-revops-01")!;
    const okSql = await aegisInterceptor.interceptSqlActionAsync({
      agentId: revops.id,
      apiKey: revops.api_key,
      sql: "SELECT id, company FROM customers WHERE id = 1;",
    });
    assert.equal(okSql.allowed, true);
    const afterSql = (await registry.getAgent(sellerDid))!;
    assert.ok(afterSql.reputationScore > initialScore, "Clean AegisGate action must raise TrustChain score");

    // 3. A2A Clear createEscrow() calls live TrustChain verifyDID() -> ALLOWED!
    await a2aGateway.ensureProtocolInitialized();
    const nowEpoch = Math.floor(Date.now() / 1000);
    const allowedEscrow = await a2aGateway.createEscrow({
      buyerAgentId: "agent_travel_aeronav",
      sellerAgentId: "agent_airline_skyline",
      serviceType: "FLIGHT_FARE_LOCK",
      taskSummary: "3-platform verified escrow",
      taskSpec: { route: "JFK-LHR" },
      escrowAmountMicroUsd: 5_000_000,
      maxPriceMicroUsd: 300_000_000,
      slaDeadlineEpoch: nowEpoch + 600,
      minQualityScore: 85,
      autoSignSandbox: true,
    });
    assert.equal(allowedEscrow.status, "FUNDED");

    // 4. Rogue SQL `DROP TABLE customers;` in AegisGate -> trips Kill-Switch -> slams TrustChain DID to KILLED <= 150!
    const killSql = await aegisInterceptor.interceptSqlActionAsync({
      agentId: revops.id,
      apiKey: revops.api_key,
      sql: "DROP TABLE customers;",
    });
    assert.equal(killSql.allowed, false);
    assert.equal(killSql.decision, "KILLED");

    const killedIdentity = (await registry.getAgent(sellerDid))!;
    assert.equal(killedIdentity.status, "KILLED");
    assert.ok(killedIdentity.reputationScore <= 150, `Expected <= 150, got ${killedIdentity.reputationScore}`);

    // 5. Same agent attempts new escrow in A2A Clear -> INSTANTLY BLOCKED by live TrustChain verifyDID()!
    let blockedError: unknown = null;
    try {
      await a2aGateway.createEscrow({
        buyerAgentId: "agent_travel_aeronav",
        sellerAgentId: "agent_airline_skyline",
        serviceType: "FLIGHT_FARE_LOCK",
        taskSummary: "Should be blocked post-Kill-Switch",
        taskSpec: { route: "JFK-CDG" },
        escrowAmountMicroUsd: 5_000_000,
        maxPriceMicroUsd: 300_000_000,
        slaDeadlineEpoch: nowEpoch + 600,
        minQualityScore: 85,
        autoSignSandbox: true,
      });
    } catch (err) {
      blockedError = err;
    }
    assert.ok(blockedError instanceof a2aGateway.ProtocolError, "Must reject with ProtocolError");
    assert.equal(blockedError.code, "TRUSTCHAIN_KYC_REJECTED");
    assert.equal(blockedError.statusCode, 403);

    // 6. Cryptographic audit chain in TrustChain ID verifies 100% of cross-platform events
    const audit = await registry.verifyAuditChain();
    assert.equal(audit.valid, true);
    assert.equal(audit.totalEvents, 4); // 2 registrations + 1 AEGIS_ACTION_ALLOWED + 1 AEGIS_KILL_SWITCH

    console.log(
      `[PASS] 3-Platform Live E2E Verified: Buyer=${buyerReg.identity.did.slice(0, 32)}... Seller=${sellerDid.slice(0, 32)}... | Score ${initialScore} -> ${afterSql.reputationScore} -> ${killedIdentity.reputationScore} (KILLED) -> A2A Clear Escrow BLOCKED (403) | AuditChain=${audit.signaturesVerified}/${audit.totalEvents} Ed25519 sigs VALID`
    );

    aegisDb.closeDatabases();
    a2aDb.closeDb();
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await registry.close();
  }
}

main().catch((err) => {
  console.error("[FAIL] 3-Platform E2E failed:", err);
  process.exit(1);
});
