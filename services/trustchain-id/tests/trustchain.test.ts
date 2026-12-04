import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import {
  buildRegistrationChallengeMessage,
  computeReputationScore,
  createInitialReputationMetrics,
  createTrustChainServer,
  deriveDidFromPublicKey,
  generateEd25519Keypair,
  PostgresTrustChainStore,
  signEd25519Hex,
  SqliteTrustChainStore,
  TrustChainError,
  TrustChainRegistry,
  type PgPoolLike,
  type RegisterAgentResult,
  type UpdateReputationResult,
  type VerifyDidResult,
} from "../src/index";

describe("Platform #3: TrustChain ID — Ed25519 DID, Reputation (0-1000) & Machine KYC API", () => {
  it("1. Derives self-certifying Ed25519 DIDs and enforces Proof-of-Possession on registration", async () => {
    const store = new SqliteTrustChainStore(":memory:");
    const registry = new TrustChainRegistry({ store, defaultNetwork: "mainnet" });
    await registry.initialize();

    // Case A: Registry-generated Ed25519 keypair
    const regA = await registry.registerAgent({
      agentName: "AeroNav Travel Concierge",
      organization: "AeroNav Autonomous Systems",
      agentRole: "BUYER",
      capabilities: ["a2a:escrow:create", "aegis:sql:read"],
      kybVerified: false,
    });
    assert.ok(regA.generatedPrivateKeyHex, "Must return generated private key once");
    assert.match(regA.identity.did, /^did:trustchain:mainnet:[1-9A-HJ-NP-Za-km-z]+$/);
    assert.equal(
      deriveDidFromPublicKey(regA.identity.publicKeyHex, "mainnet"),
      regA.identity.did
    );
    assert.equal(regA.identity.reputationScore, 500, "Cold-start non-KYB baseline must be 500");
    assert.equal(regA.identity.trustTier, "PROVISIONAL");

    // Case B: Client-supplied Ed25519 keypair WITHOUT valid Proof-of-Possession -> 401 rejected
    const clientKp = generateEd25519Keypair();
    await assert.rejects(
      () =>
        registry.registerAgent({
          agentName: "SkyLine Pricing Agent",
          organization: "SkyLine Aviation GDS",
          agentRole: "SELLER",
          publicKeyHex: clientKp.publicKeyHex,
          proofOfPossessionSignatureHex: "00".repeat(64),
        }),
      (err: unknown) =>
        err instanceof TrustChainError &&
        err.code === "INVALID_PROOF_OF_POSSESSION" &&
        err.statusCode === 401
    );

    // Case C: Client-supplied Ed25519 keypair WITH valid Proof-of-Possession + KYB
    const popMsg = buildRegistrationChallengeMessage({
      publicKeyHex: clientKp.publicKeyHex,
      organization: "SkyLine Aviation GDS",
      agentName: "SkyLine Pricing Agent",
      network: "mainnet",
    });
    const popSig = signEd25519Hex(clientKp.privateKeyHex, popMsg);
    const regB = await registry.registerAgent({
      agentName: "SkyLine Pricing Agent",
      organization: "SkyLine Aviation GDS",
      legalEntityId: "LEI-549300SKYLINE0001",
      agentRole: "SELLER",
      capabilities: ["a2a:escrow:settle", "zktls:proof:generate"],
      kybVerified: true,
      publicKeyHex: clientKp.publicKeyHex,
      proofOfPossessionSignatureHex: popSig,
    });
    assert.equal(regB.generatedPrivateKeyHex, undefined);
    assert.equal(regB.identity.reputationScore, 520, "Cold-start + KYB verified = 520");

    // Duplicate registration rejected with 409
    await assert.rejects(
      () =>
        registry.registerAgent({
          agentName: "SkyLine Pricing Agent",
          organization: "SkyLine Aviation GDS",
          agentRole: "SELLER",
          publicKeyHex: clientKp.publicKeyHex,
          proofOfPossessionSignatureHex: popSig,
        }),
      (err: unknown) => err instanceof TrustChainError && err.statusCode === 409
    );

    await registry.close();
  });

  it("2. Computes deterministic 0-1000 reputation across AegisGate compliance, A2A settlements, kills, slashes, and decay", async () => {
    let clockMs = Date.parse("2026-06-01T00:00:00.000Z");
    const store = new SqliteTrustChainStore(":memory:");
    const registry = new TrustChainRegistry({
      store,
      defaultNetwork: "mainnet",
      nowProvider: () => clockMs,
    });
    await registry.initialize();

    const { identity } = await registry.registerAgent({
      agentName: "Quant Arb Executor",
      organization: "Citadel-Style AI Fund",
      agentRole: "HYBRID",
      capabilities: ["a2a:escrow:create", "a2a:escrow:settle"],
      kybVerified: true,
    });
    const did = identity.did;
    assert.equal(identity.reputationScore, 520);

    // Advance 180 days (full longevity maturity +30) & log 400 clean AegisGate actions + 60 high-volume A2A settlements
    clockMs += 180 * 86_400_000;
    const govUpdate = await registry.updateReputation({
      did,
      source: "AEGISGATE",
      eventType: "AEGIS_ACTION_ALLOWED",
      count: 400,
      idempotencyKey: "aegis-batch-400",
      reason: "400 clean AST-verified SQL actions with zero violations",
    });
    assert.equal(govUpdate.idempotentReplay, false);
    assert.ok(govUpdate.newScore >= 750, `Expected >= 750 after clean governance, got ${govUpdate.newScore}`);

    // Idempotent replay with same key must NOT inflate score
    const replay = await registry.updateReputation({
      did,
      source: "AEGISGATE",
      eventType: "AEGIS_ACTION_ALLOWED",
      count: 400,
      idempotencyKey: "aegis-batch-400",
    });
    assert.equal(replay.idempotentReplay, true);
    assert.equal(replay.newScore, govUpdate.newScore);

    // 60 verified A2A Clear settlements totaling $60,000 -> INSTITUTIONAL tier (>= 850)
    const commUpdate = await registry.updateReputation({
      did,
      source: "A2A_CLEAR",
      eventType: "A2A_SETTLEMENT_SUCCESS",
      count: 60,
      settlementVolumeMicroUsd: 60_000_000_000,
      idempotencyKey: "a2a-batch-60",
      reason: "60 Groth16 PoE escrows settled without dispute",
    });
    assert.ok(
      commUpdate.newScore >= 900,
      `Expected INSTITUTIONAL score >= 900, got ${commUpdate.newScore}`
    );
    assert.equal(commUpdate.identity.trustTier, "INSTITUTIONAL");

    // Inactivity staleness decay: 70 idle days (> 30d grace) decays surplus toward baseline
    const decayed = computeReputationScore(
      commUpdate.identity.metrics,
      "ACTIVE",
      clockMs + 70 * 86_400_000
    );
    assert.ok(decayed.inactivityDecay > 0, "Expected non-zero inactivity decay after 70 idle days");
    assert.ok(decayed.finalScore < commUpdate.newScore);

    // AegisGate Kill-Switch immediately drops status to KILLED and hard-caps score <= 150
    const killed = await registry.updateReputation({
      did,
      source: "AEGISGATE",
      eventType: "AEGIS_KILL_SWITCH",
      referenceId: "ag_deadbeef",
      idempotencyKey: "kill-001",
      reason: "Attempted DROP TABLE customers",
    });
    assert.equal(killed.identity.status, "KILLED");
    assert.ok(killed.newScore <= 150, `Kill-Switch must hard-cap score <= 150, got ${killed.newScore}`);
    assert.equal(killed.identity.trustTier, "RESTRICTED");
    assert.equal(killed.identity.breakdown.hardCapApplied, 150);

    // VerifyDID rejects killed agent for escrow authorization
    const verifyKilled = await registry.verifyDID({
      did,
      minReputationScore: 500,
    });
    assert.equal(verifyKilled.valid, true, "DID identity is still cryptographically valid");
    assert.equal(verifyKilled.authorized, false, "KILLED agent must NOT be authorized");
    assert.equal(verifyKilled.checks.statusActive, false);
    assert.equal(verifyKilled.checks.reputationThresholdMet, false);

    // Security Admin revival restores ACTIVE, though historical -250 kill penalty persists
    const revived = await registry.updateReputation({
      did,
      source: "AEGISGATE",
      eventType: "AEGIS_AGENT_REVIVED",
      operator: "Elena Vance (VP Security)",
      reason: "Prompt guardrail patched & verified",
    });
    assert.equal(revived.identity.status, "ACTIVE");
    assert.ok(revived.newScore > 150 && revived.newScore < commUpdate.newScore);

    // 3 ZK Proof slashes trigger repeat-fraud circuit breaker (hard-capped <= 200)
    await registry.updateReputation({
      did,
      source: "A2A_CLEAR",
      eventType: "A2A_PROOF_SLASHED",
      count: 3,
      reason: "Three forged Groth16 proofs slashed",
    });
    const afterSlashes = await registry.getAgent(did);
    assert.ok(afterSlashes);
    assert.ok(afterSlashes.reputationScore <= 200);
    assert.equal(afterSlashes.breakdown.hardCapApplied, 200);

    // Permanent revocation sets score to 0 and rejects revival
    const revoked = await registry.setDidStatus(did, "REVOKED", "Permanent ban", "CISO");
    assert.equal(revoked.status, "REVOKED");
    assert.equal(revoked.reputationScore, 0);
    await assert.rejects(
      () =>
        registry.updateReputation({
          did,
          source: "AEGISGATE",
          eventType: "AEGIS_AGENT_REVIVED",
        }),
      (err: unknown) => err instanceof TrustChainError && err.code === "DID_REVOKED"
    );

    // Verify cold-start metrics helper invariant directly
    const freshMetrics = createInitialReputationMetrics(false, new Date(clockMs).toISOString());
    assert.equal(computeReputationScore(freshMetrics, "ACTIVE", clockMs).finalScore, 500);

    await registry.close();
  });

  it("3. Enforces live Ed25519 challenge-response verifyDID() and tamper-evident audit chain", async () => {
    const store = new SqliteTrustChainStore(":memory:");
    const registry = new TrustChainRegistry({ store, defaultNetwork: "local" });
    await registry.initialize();

    const { identity, generatedPrivateKeyHex } = await registry.registerAgent({
      agentName: "Meridian Rate Oracle",
      organization: "Meridian Hospitality Cloud",
      agentRole: "SELLER",
      capabilities: ["a2a:escrow:settle"],
      kybVerified: true,
    });
    assert.ok(generatedPrivateKeyHex);

    // Build sufficient reputation to cross VERIFIED (>= 700)
    await registry.updateReputation({
      did: identity.did,
      source: "AEGISGATE",
      eventType: "AEGIS_ACTION_ALLOWED",
      count: 250,
    });
    await registry.updateReputation({
      did: identity.did,
      source: "A2A_CLEAR",
      eventType: "A2A_SETTLEMENT_SUCCESS",
      count: 15,
      settlementVolumeMicroUsd: 5_000_000_000,
    });

    // Live Ed25519 challenge signed by agent's real private key
    const challenge = `a2a-escrow-auth|nonce=${Date.now()}`;
    const validSig = signEd25519Hex(generatedPrivateKeyHex, challenge);

    const okRes = await registry.verifyDID({
      did: identity.did,
      challenge,
      challengeSignatureHex: validSig,
      minReputationScore: 700,
      minTrustTier: "VERIFIED",
      requiredCapability: "a2a:escrow:settle",
    });
    assert.equal(okRes.valid, true);
    assert.equal(okRes.authorized, true);
    assert.equal(okRes.checks.challengeSignatureValid, true);
    assert.equal(okRes.checks.publicKeyBindingValid, true);
    assert.equal(okRes.checks.didDocumentProofValid, true);
    assert.equal(okRes.checks.capabilityMet, true);

    // Wrong private key signature fails challenge verification
    const attackerKp = generateEd25519Keypair();
    const badSig = signEd25519Hex(attackerKp.privateKeyHex, challenge);
    const badChallengeRes = await registry.verifyDID({
      did: identity.did,
      challenge,
      challengeSignatureHex: badSig,
    });
    assert.equal(badChallengeRes.valid, false);
    assert.equal(badChallengeRes.authorized, false);
    assert.equal(badChallengeRes.checks.challengeSignatureValid, false);

    // Audit chain is cryptographically valid and DB triggers block direct mutation
    const chainOk = await registry.verifyAuditChain();
    assert.equal(chainOk.valid, true);
    assert.equal(chainOk.totalEvents, 3);
    assert.equal(chainOk.signaturesVerified, 3);

    const rawDb = store.getRawDatabase();
    assert.throws(
      () => rawDb.exec("UPDATE reputation_events SET new_score = 999 WHERE seq = 1;"),
      /append-only: UPDATE forbidden/i
    );
    assert.throws(
      () => rawDb.exec("DELETE FROM reputation_events WHERE seq = 1;"),
      /append-only: DELETE forbidden/i
    );

    // Offline tamper simulation (dropping triggers as rogue DBA) -> verifyAuditChain catches immediately
    rawDb.exec("DROP TRIGGER trg_rep_events_no_update;");
    rawDb.exec("UPDATE reputation_events SET new_score = 999 WHERE seq = 2;");
    const chainTampered = await registry.verifyAuditChain();
    assert.equal(chainTampered.valid, false);
    assert.equal(chainTampered.brokenAtSeq, 2);
    assert.match(chainTampered.error ?? "", /Tampered audit event payload/i);

    await registry.close();
  });

  it("4. Serves registerAgent, updateReputation, and verifyDID over authenticated HTTP API endpoints", async () => {
    const store = new SqliteTrustChainStore(":memory:");
    const registry = new TrustChainRegistry({ store, defaultNetwork: "staging" });
    await registry.initialize();

    const apiToken = "tc_test_secret_token_987654";
    const server = createTrustChainServer(registry, { apiToken });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Public health check
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as { status: string; dbBackend: string };
      assert.equal(healthJson.status, "ok");
      assert.equal(healthJson.dbBackend, "sqlite");

      // 2. Unauthenticated write -> 401
      const unauthRes = await fetch(`${baseUrl}/api/v1/agents/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentName: "Unauth", organization: "Org", agentRole: "BUYER" }),
      });
      assert.equal(unauthRes.status, 401);

      // 3. POST /api/v1/agents/register (authenticated)
      const regRes = await fetch(`${baseUrl}/api/v1/agents/register`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiToken}`,
        },
        body: JSON.stringify({
          agentName: "Apex Hedge Arbitrage Agent",
          organization: "Apex Quantitative Capital",
          agentRole: "BUYER",
          capabilities: ["a2a:escrow:create"],
          kybVerified: true,
        }),
      });
      assert.equal(regRes.status, 201);
      const regJson = (await regRes.json()) as RegisterAgentResult;
      assert.ok(regJson.generatedPrivateKeyHex);
      const did = regJson.identity.did;

      // 4. POST /api/v1/reputation/update
      const updRes = await fetch(`${baseUrl}/api/v1/reputation/update`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-trustchain-api-key": apiToken,
        },
        body: JSON.stringify({
          did,
          source: "A2A_CLEAR",
          eventType: "A2A_SETTLEMENT_SUCCESS",
          count: 10,
          settlementVolumeMicroUsd: 2_500_000_000,
          idempotencyKey: "http-settle-01",
        }),
      });
      assert.equal(updRes.status, 200);
      const updJson = (await updRes.json()) as UpdateReputationResult;
      assert.ok(updJson.newScore > 520);

      // 5. POST /api/v1/did/verify with live Ed25519 signature
      const challenge = "escrow-creation-challenge-v1";
      const sig = signEd25519Hex(regJson.generatedPrivateKeyHex, challenge);
      const verRes = await fetch(`${baseUrl}/api/v1/did/verify`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiToken}`,
        },
        body: JSON.stringify({
          did,
          challenge,
          challengeSignatureHex: sig,
          minReputationScore: 550,
          requiredCapability: "a2a:escrow:create",
        }),
      });
      assert.equal(verRes.status, 200);
      const verJson = (await verRes.json()) as VerifyDidResult;
      assert.equal(verJson.valid, true);
      assert.equal(verJson.authorized, true);

      // 6. GET /api/v1/did/:did & /history & /api/v1/audit/verify-chain
      const resolveRes = await fetch(`${baseUrl}/api/v1/did/${encodeURIComponent(did)}`);
      assert.equal(resolveRes.status, 200);
      const historyRes = await fetch(`${baseUrl}/api/v1/did/${encodeURIComponent(did)}/history`);
      assert.equal(historyRes.status, 200);
      const historyJson = (await historyRes.json()) as { totalReturned: number };
      assert.equal(historyJson.totalReturned, 2);

      const auditRes = await fetch(`${baseUrl}/api/v1/audit/verify-chain`, {
        headers: { Authorization: `Bearer ${apiToken}` },
      });
      assert.equal(auditRes.status, 200);
      const auditJson = (await auditRes.json()) as { valid: boolean; totalEvents: number };
      assert.equal(auditJson.valid, true);
      assert.equal(auditJson.totalEvents, 2);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await registry.close();
    }
  });

  it("5. Operates seamlessly on PostgresTrustChainStore with advisory locking and schema isolation", async () => {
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

    const pgStore = new PostgresTrustChainStore({ pool: mockPool, schema: "trustchain" });
    const registry = new TrustChainRegistry({ store: pgStore, defaultNetwork: "mainnet" });
    await registry.initialize();

    const { identity } = await registry.registerAgent({
      agentName: "MultiReplica PG Agent",
      organization: "Nexus Enterprise",
      agentRole: "HYBRID",
      kybVerified: true,
    });
    await registry.updateReputation({
      did: identity.did,
      source: "A2A_CLEAR",
      eventType: "A2A_SETTLEMENT_SUCCESS",
      count: 25,
      settlementVolumeMicroUsd: 10_000_000_000,
    });

    const verified = await registry.verifyDID({ did: identity.did, minReputationScore: 600 });
    assert.equal(verified.valid, true);
    assert.equal(verified.authorized, true);
    const chain = await registry.verifyAuditChain();
    assert.equal(chain.valid, true);
    assert.equal(chain.totalEvents, 2);
    assert.equal(advisoryLocks, 2);
    assert.equal(checkouts, releases);

    await mockPool.end();
  });

  it("6. Serves Dashboard HTML, seeded enterprise fleet overview, Machine KYC Passports, and Prometheus metrics", async () => {
    const store = new SqliteTrustChainStore(":memory:");
    const registry = new TrustChainRegistry({ store, defaultNetwork: "mainnet" });
    await registry.initialize();

    const seededCount = await registry.seedEnterpriseDemoFleet();
    assert.equal(seededCount, 5);
    assert.equal(await registry.seedEnterpriseDemoFleet(), 0, "Demo fleet seeding must be idempotent");

    const metricsToken = "prom_secret_scrape_999";
    const server = createTrustChainServer(registry, { metricsToken });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Dashboard HTML
      const dashRes = await fetch(`${baseUrl}/`);
      assert.equal(dashRes.status, 200);
      assert.match(dashRes.headers.get("content-type") ?? "", /text\/html/);
      const html = await dashRes.text();
      assert.match(html, /TrustChain ID/);
      assert.match(html, /Machine KYC/);

      // Fleet overview
      const ovRes = await fetch(`${baseUrl}/api/v1/overview`);
      assert.equal(ovRes.status, 200);
      const ov = (await ovRes.json()) as {
        totalAgents: number;
        activeAgents: number;
        killedAgents: number;
        auditChain: { valid: boolean };
      };
      assert.equal(ov.totalAgents, 5);
      assert.equal(ov.activeAgents, 4);
      assert.equal(ov.killedAgents, 1);
      assert.equal(ov.auditChain.valid, true);

      // Resolve by external A2A Clear agent ID
      const lookupRes = await fetch(`${baseUrl}/api/v1/agents?a2aClearAgentId=agent_airline_skyline`);
      assert.equal(lookupRes.status, 200);
      const lookupJson = (await lookupRes.json()) as {
        agents: Array<{ did: string; trustTier: string; reputationScore: number }>;
      };
      assert.equal(lookupJson.agents.length, 1);
      const skylineDid = lookupJson.agents[0]!.did;
      assert.ok(lookupJson.agents[0]!.reputationScore >= 850);

      // Issue & verify Ed25519 Machine KYC Passport
      const passRes = await fetch(`${baseUrl}/api/v1/did/passport`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ did: skylineDid, ttlSeconds: 300 }),
      });
      assert.equal(passRes.status, 201);
      const passport = (await passRes.json()) as Record<string, unknown>;
      const verifyPassRes = await fetch(`${baseUrl}/api/v1/did/passport/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(passport),
      });
      assert.equal(verifyPassRes.status, 200);
      const verifyPassJson = (await verifyPassRes.json()) as { valid: boolean; expired: boolean };
      assert.equal(verifyPassJson.valid, true);
      assert.equal(verifyPassJson.expired, false);

      // Prometheus metrics auth & format
      const unauthMetrics = await fetch(`${baseUrl}/api/metrics`);
      assert.equal(unauthMetrics.status, 401);
      const okMetrics = await fetch(`${baseUrl}/api/metrics`, {
        headers: { Authorization: `Bearer ${metricsToken}` },
      });
      assert.equal(okMetrics.status, 200);
      const metricsText = await okMetrics.text();
      assert.match(metricsText, /trustchain_registered_agents 5/);
      assert.match(metricsText, /trustchain_audit_chain_valid 1/);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await registry.close();
    }
  });
});
