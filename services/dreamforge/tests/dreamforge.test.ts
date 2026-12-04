import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { describe, test } from "node:test";
import {
  createDreamForgeServer,
  DreamForgeEngine,
  DreamForgeError,
  PostgresDreamForgeStore,
  SqliteDreamForgeStore,
  type DreamForgeTrustChainBridge,
  type PgClientLike,
  type PgPoolLike,
} from "../src/index";

class InMemoryPgPool implements PgPoolLike {
  private readonly db = new DatabaseSync(":memory:");
  private checkedOut = false;
  private readonly waiters: Array<() => void> = [];

  private normalizeSql(sql: string): string {
    return sql
      .replace(/dreamforge\./g, "")
      .replace(/\$\d+/g, "?")
      .replace(/BIGINT PRIMARY KEY/gi, "INTEGER PRIMARY KEY")
      .replace(/BIGINT/gi, "INTEGER");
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

describe("Platform #7: DreamForge — Synthetic Data & Physics Simulation Foundry", () => {
  test("1. Deterministic seeded robotics physics produces bit-for-bit identical Merkle roots & valid Ed25519 provenance", async () => {
    const store = new SqliteDreamForgeStore(":memory:");
    const engine = new DreamForgeEngine({ store, trustChainBridge: null, a2aClearBridge: null });
    await engine.initialize();

    const runA = await engine.runSimulationJob({
      name: "ArmSim-RunA",
      creatorDid: "did:trustchain:mainnet:RoboAgent01",
      scenarioType: "ROBOTICS_ARM_MANIPULATION",
      seed: "deterministic-robotics-seed-42",
      episodeCount: 8,
      stepsPerEpisode: 50,
    });
    const runB = await engine.runSimulationJob({
      name: "ArmSim-RunB",
      creatorDid: "did:trustchain:mainnet:RoboAgent01",
      scenarioType: "ROBOTICS_ARM_MANIPULATION",
      seed: "deterministic-robotics-seed-42",
      episodeCount: 8,
      stepsPerEpisode: 50,
    });

    assert.equal(runA.merkleRootSha256, runB.merkleRootSha256, "Identical seeds must produce identical Merkle roots");
    assert.equal(runA.totalFrames, 400);
    assert.ok(runA.quality.overallQualityScore > 50);

    assert.equal(engine.verifyManifest(runA.manifest).valid, true);
    const tampered = { ...runA.manifest, merkleRootSha256: "f".repeat(64) };
    assert.equal(engine.verifyManifest(tampered).valid, false);

    // Also validate 2D autonomous obstacle-avoidance navigation mode
    const navDs = await engine.runSimulationJob({
      name: "MobileNav-2D",
      creatorDid: "did:trustchain:mainnet:RoboAgent01",
      scenarioType: "AUTONOMOUS_NAVIGATION_RIGID_BODY",
      seed: "nav-seed-7",
      episodeCount: 6,
      stepsPerEpisode: 45,
    });
    assert.equal(navDs.totalFrames, 270);
    assert.equal(engine.verifyManifest(navDs.manifest).valid, true);

    await engine.close();
  });

  test("2. Synthetic RLVR Reasoning Dataset licensing ($2.5M-$50M integer micro-USD splits), A2A Clear hook & license-gated JSONL export", async () => {
    const escrows: Array<{ amount: number; id: string }> = [];
    const store = new SqliteDreamForgeStore(":memory:");
    const engine = new DreamForgeEngine({
      store,
      trustChainBridge: null,
      a2aClearBridge: {
        createEscrow: async (p) => {
          const id = `esc_df_${escrows.length + 1}`;
          escrows.push({ amount: p.escrowAmountMicroUsd, id });
          return { escrowId: id, status: "FUNDED" };
        },
      },
    });
    await engine.initialize();

    const reasoningDs = await engine.runSimulationJob({
      name: "Frontier-Synthetic-Reasoning-Corpus-v1",
      creatorDid: "did:trustchain:mainnet:AlphaSynthesizer01",
      scenarioType: "SYNTHETIC_REASONING_TRACE",
      seed: "reasoning-rlvr-99",
      episodeCount: 10,
      sourceSynapseNodeIds: ["syn_node_abc123"],
    });

    // Unlicensed buyer cannot export JSONL
    await assert.rejects(
      () => engine.exportDatasetJsonl(reasoningDs.datasetId, "did:trustchain:mainnet:UnlicensedBuyer"),
      (err: unknown) => err instanceof DreamForgeError && err.statusCode === 403 && err.code === "LICENSE_REQUIRED"
    );

    // Issue $10,000,000 Sovereign Robotics / AI Lab license -> 85% Treasury, 14.5% Creator Royalty, 0.5% A2A Clear
    const license = await engine.issueLicense(reasoningDs.datasetId, {
      buyerOrg: "Apex Frontier AI & Robotics Corp",
      buyerDid: "did:trustchain:mainnet:ApexLabBuyer",
      tier: "SOVEREIGN_ROBOTICS_OEM",
      customFeeMicroUsd: 10_000_000_000_000, // $10,000,000.00
    });

    assert.equal(license.feeMicroUsd, 10_000_000_000_000);
    assert.equal(license.treasuryRevenueMicroUsd, 8_500_000_000_000); // $8.50M
    assert.equal(license.creatorRoyaltyMicroUsd, 1_450_000_000_000); // $1.45M
    assert.equal(license.a2aFeeMicroUsd, 50_000_000_000); // $50,000
    assert.equal(
      license.treasuryRevenueMicroUsd + license.creatorRoyaltyMicroUsd + license.a2aFeeMicroUsd,
      license.feeMicroUsd
    );
    assert.equal(license.escrowId, "esc_df_1");

    // Licensed buyer can now export valid JSONL training rows
    const jsonl = await engine.exportDatasetJsonl(reasoningDs.datasetId, "did:trustchain:mainnet:ApexLabBuyer");
    const lines = jsonl.trim().split("\n");
    assert.equal(lines.length, 10);
    const firstRow = JSON.parse(lines[0]!) as { merkleRootSha256: string; reasoningTrace: { steps: unknown[] } };
    assert.equal(firstRow.merkleRootSha256, reasoningDs.merkleRootSha256);
    assert.equal(firstRow.reasoningTrace.steps.length, 3);

    await engine.close();
  });

  test("3. TrustChain KILLED agent blocked from minting & SQLite provenance_ledger is append-only", async () => {
    const killedBridge: DreamForgeTrustChainBridge = {
      verifyDID: async ({ did }) => ({
        valid: true,
        authorized: false,
        did,
        status: "KILLED",
        reputationScore: 110,
        trustTier: "RESTRICTED",
        reasons: ["Globally killed by AegisGate"],
      }),
    };

    const store = new SqliteDreamForgeStore(":memory:");
    const engine = new DreamForgeEngine({ store, trustChainBridge: killedBridge, a2aClearBridge: null });
    await engine.initialize();

    await assert.rejects(
      () =>
        engine.runSimulationJob({
          name: "PoisonedDataset",
          creatorDid: "did:trustchain:mainnet:RogueSim99",
          scenarioType: "SYNTHETIC_REASONING_TRACE",
        }),
      (err: unknown) => err instanceof DreamForgeError && err.statusCode === 403 && err.code === "TRUSTCHAIN_KYC_REJECTED"
    );

    assert.throws(
      () => store.db.prepare("UPDATE provenance_ledger SET event_type = 'TAMPERED' WHERE seq = 1").run(),
      /append-only/i
    );
    assert.throws(() => store.db.prepare("DELETE FROM provenance_ledger WHERE seq = 1").run(), /append-only/i);

    const audit = await engine.verifyAuditChain();
    assert.equal(audit.valid, true);
    assert.equal(audit.checkedEntries, 1);
    await engine.close();
  });

  test("4. HTTP API, Trajectory Dashboard (GET /), Bearer Auth, JSONL Export & Prometheus /api/metrics", async () => {
    const store = new SqliteDreamForgeStore(":memory:");
    const engine = new DreamForgeEngine({ store, trustChainBridge: null, a2aClearBridge: null });
    await engine.initialize();
    await engine.seedDemoFoundry();

    const server = createDreamForgeServer(engine, { apiToken: "df-secret", metricsToken: "prom-secret" });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      const dash = await fetch(`${base}/`);
      assert.equal(dash.status, 200);
      const html = await dash.text();
      assert.match(html, /DreamForge/);
      assert.match(html, /simSvg/);
      assert.doesNotMatch(html, /https:\/\/cdn\./i);

      assert.equal((await fetch(`${base}/api/v1/overview`)).status, 401);
      const ov = await fetch(`${base}/api/v1/overview`, { headers: { Authorization: "Bearer df-secret" } });
      assert.equal(ov.status, 200);
      const ovJson = (await ov.json()) as { totalDatasets: number; totalLicensingVolumeMicroUsd: number };
      assert.equal(ovJson.totalDatasets, 2);
      assert.equal(ovJson.totalLicensingVolumeMicroUsd, 12_500_000_000_000); // $12.5M seeded

      const m = await fetch(`${base}/api/metrics`, { headers: { Authorization: "Bearer prom-secret" } });
      assert.equal(m.status, 200);
      const mText = await m.text();
      assert.match(mText, /dreamforge_licensing_volume_micro_usd 12500000000000/);
      assert.match(mText, /dreamforge_provenance_chain_valid 1/);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await engine.close();
    }
  });

  test("5. Enterprise PostgreSQL HA Store (PostgresDreamForgeStore) concurrent advisory-locked provenance ledger", async () => {
    const pgPool = new InMemoryPgPool();
    const pgStore = new PostgresDreamForgeStore({ pool: pgPool, schema: "dreamforge" });
    const engine = new DreamForgeEngine({ store: pgStore, trustChainBridge: null, a2aClearBridge: null });
    await engine.initialize();

    await Promise.all([
      engine.runSimulationJob({
        name: "PG-Robotics-1",
        creatorDid: "did:trustchain:mainnet:PgSim1",
        scenarioType: "ROBOTICS_ARM_MANIPULATION",
        episodeCount: 4,
        stepsPerEpisode: 20,
      }),
      engine.runSimulationJob({
        name: "PG-Nav-2",
        creatorDid: "did:trustchain:mainnet:PgSim2",
        scenarioType: "AUTONOMOUS_NAVIGATION_RIGID_BODY",
        episodeCount: 4,
        stepsPerEpisode: 20,
      }),
      engine.runSimulationJob({
        name: "PG-Reasoning-3",
        creatorDid: "did:trustchain:mainnet:PgSim3",
        scenarioType: "SYNTHETIC_REASONING_TRACE",
        episodeCount: 4,
      }),
    ]);

    const audit = await engine.verifyAuditChain();
    assert.equal(audit.valid, true, `PG audit errors: ${audit.errors.join(", ")}`);
    assert.equal(audit.checkedEntries, 3);
    await engine.close();
  });
});
