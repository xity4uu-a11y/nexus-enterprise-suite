import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Pool } from "pg";
import { computeAuditEntryHash, GENESIS_HASH, signHash, type DreamForgeSigner } from "./crypto";
import type { DatasetLicenseRecord, ProvenanceAuditEntry, SyntheticDatasetRecord } from "./types";

export interface PgClientLike {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  release(): void;
}

export interface PgPoolLike {
  connect(): Promise<PgClientLike>;
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  end(): Promise<void>;
}

export interface DreamForgeStore {
  readonly backend: "sqlite" | "postgres";
  init(): Promise<void>;
  close(): Promise<void>;
  saveDataset(ds: SyntheticDatasetRecord): Promise<void>;
  getDataset(datasetId: string): Promise<SyntheticDatasetRecord | null>;
  listDatasets(limit?: number): Promise<SyntheticDatasetRecord[]>;
  saveLicense(lic: DatasetLicenseRecord): Promise<void>;
  getLicenseForBuyer(datasetId: string, buyerDid: string): Promise<DatasetLicenseRecord | null>;
  listLicenses(limit?: number): Promise<DatasetLicenseRecord[]>;
  appendAuditEntry(input: {
    entryId: string;
    eventType: ProvenanceAuditEntry["eventType"];
    actorDid: string;
    datasetId: string | null;
    payload: Record<string, unknown>;
    signer: DreamForgeSigner;
    createdAt?: string;
  }): Promise<ProvenanceAuditEntry>;
  listAuditEntries(): Promise<ProvenanceAuditEntry[]>;
}

const PG_AUDIT_LOCK_KEY = 7281946507;

function sanitizeSchemaName(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(cleaned)) {
    throw new Error(`Invalid PostgreSQL schema identifier: '${raw}'`);
  }
  return cleaned;
}

function rowToDataset(r: Record<string, unknown>): SyntheticDatasetRecord {
  return {
    datasetId: String(r.dataset_id),
    name: String(r.name),
    description: String(r.description),
    creatorDid: String(r.creator_did),
    creatorName: String(r.creator_name),
    scenarioType: String(r.scenario_type) as SyntheticDatasetRecord["scenarioType"],
    seed: String(r.seed),
    configJson: String(r.config_json),
    episodeCount: Number(r.episode_count),
    totalFrames: Number(r.total_frames),
    merkleRootSha256: String(r.merkle_root_sha256),
    quality: JSON.parse(String(r.quality_json)),
    sourceSynapseNodeIds: JSON.parse(String(r.source_synapse_nodes_json)),
    defaultLicensePriceMicroUsd: Number(r.default_license_price_micro_usd),
    licenseCount: Number(r.license_count),
    totalRevenueMicroUsd: Number(r.total_revenue_micro_usd),
    manifest: JSON.parse(String(r.manifest_json)),
    episodesPreview: JSON.parse(String(r.episodes_preview_json)),
    allEpisodesJson: String(r.all_episodes_json),
    createdAt: String(r.created_at),
  };
}

function rowToLicense(r: Record<string, unknown>): DatasetLicenseRecord {
  return {
    licenseId: String(r.license_id),
    datasetId: String(r.dataset_id),
    datasetName: String(r.dataset_name),
    buyerOrg: String(r.buyer_org),
    buyerDid: String(r.buyer_did),
    tier: String(r.tier) as DatasetLicenseRecord["tier"],
    feeMicroUsd: Number(r.fee_micro_usd),
    treasuryRevenueMicroUsd: Number(r.treasury_revenue_micro_usd),
    creatorRoyaltyMicroUsd: Number(r.creator_royalty_micro_usd),
    a2aFeeMicroUsd: Number(r.a2a_fee_micro_usd),
    escrowId: r.escrow_id ? String(r.escrow_id) : null,
    licenseHash: String(r.license_hash),
    signatureHex: String(r.signature_hex),
    issuedAt: String(r.issued_at),
  };
}

function rowToAudit(r: Record<string, unknown>): ProvenanceAuditEntry {
  return {
    seq: Number(r.seq),
    entryId: String(r.entry_id),
    eventType: String(r.event_type) as ProvenanceAuditEntry["eventType"],
    actorDid: String(r.actor_did),
    datasetId: r.dataset_id ? String(r.dataset_id) : null,
    payloadJson: String(r.payload_json),
    previousHash: String(r.previous_hash),
    entryHash: String(r.entry_hash),
    signerKeyId: String(r.signer_key_id),
    signatureHex: String(r.signature_hex),
    createdAt: String(r.created_at),
  };
}

export class SqliteDreamForgeStore implements DreamForgeStore {
  readonly backend = "sqlite" as const;
  readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    const resolved =
      dbPath ?? path.join(process.env.DREAMFORGE_DATA_DIR ?? path.join(process.cwd(), "data"), "dreamforge.db");
    if (resolved !== ":memory:") fs.mkdirSync(path.dirname(resolved), { recursive: true });
    this.db = new DatabaseSync(resolved);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
  }

  async init(): Promise<void> {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS synthetic_datasets (
        dataset_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        creator_did TEXT NOT NULL,
        creator_name TEXT NOT NULL,
        scenario_type TEXT NOT NULL,
        seed TEXT NOT NULL,
        config_json TEXT NOT NULL,
        episode_count INTEGER NOT NULL,
        total_frames INTEGER NOT NULL,
        merkle_root_sha256 TEXT NOT NULL,
        quality_json TEXT NOT NULL,
        source_synapse_nodes_json TEXT NOT NULL,
        default_license_price_micro_usd INTEGER NOT NULL,
        license_count INTEGER NOT NULL DEFAULT 0,
        total_revenue_micro_usd INTEGER NOT NULL DEFAULT 0,
        manifest_json TEXT NOT NULL,
        episodes_preview_json TEXT NOT NULL,
        all_episodes_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dataset_licenses (
        license_id TEXT PRIMARY KEY,
        dataset_id TEXT NOT NULL,
        dataset_name TEXT NOT NULL,
        buyer_org TEXT NOT NULL,
        buyer_did TEXT NOT NULL,
        tier TEXT NOT NULL,
        fee_micro_usd INTEGER NOT NULL,
        treasury_revenue_micro_usd INTEGER NOT NULL,
        creator_royalty_micro_usd INTEGER NOT NULL,
        a2a_fee_micro_usd INTEGER NOT NULL,
        escrow_id TEXT,
        license_hash TEXT NOT NULL,
        signature_hex TEXT NOT NULL,
        issued_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS provenance_ledger (
        seq INTEGER PRIMARY KEY,
        entry_id TEXT NOT NULL UNIQUE,
        event_type TEXT NOT NULL,
        actor_did TEXT NOT NULL,
        dataset_id TEXT,
        payload_json TEXT NOT NULL,
        previous_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL,
        signer_key_id TEXT NOT NULL,
        signature_hex TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TRIGGER IF NOT EXISTS trg_dreamforge_ledger_no_update
      BEFORE UPDATE ON provenance_ledger
      BEGIN
        SELECT RAISE(ABORT, 'provenance_ledger is append-only');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_dreamforge_ledger_no_delete
      BEFORE DELETE ON provenance_ledger
      BEGIN
        SELECT RAISE(ABORT, 'provenance_ledger is append-only');
      END;
    `);
  }

  async close(): Promise<void> {
    this.db.close();
  }

  async saveDataset(d: SyntheticDatasetRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO synthetic_datasets (
          dataset_id, name, description, creator_did, creator_name, scenario_type, seed, config_json,
          episode_count, total_frames, merkle_root_sha256, quality_json, source_synapse_nodes_json,
          default_license_price_micro_usd, license_count, total_revenue_micro_usd, manifest_json,
          episodes_preview_json, all_episodes_json, created_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(dataset_id) DO UPDATE SET
          license_count = excluded.license_count,
          total_revenue_micro_usd = excluded.total_revenue_micro_usd`
      )
      .run(
        d.datasetId,
        d.name,
        d.description,
        d.creatorDid,
        d.creatorName,
        d.scenarioType,
        d.seed,
        d.configJson,
        d.episodeCount,
        d.totalFrames,
        d.merkleRootSha256,
        JSON.stringify(d.quality),
        JSON.stringify(d.sourceSynapseNodeIds),
        d.defaultLicensePriceMicroUsd,
        d.licenseCount,
        d.totalRevenueMicroUsd,
        JSON.stringify(d.manifest),
        JSON.stringify(d.episodesPreview),
        d.allEpisodesJson,
        d.createdAt
      );
  }

  async getDataset(datasetId: string): Promise<SyntheticDatasetRecord | null> {
    const row = this.db.prepare("SELECT * FROM synthetic_datasets WHERE dataset_id = ?").get(datasetId) as
      | Record<string, unknown>
      | undefined;
    return row ? rowToDataset(row) : null;
  }

  async listDatasets(limit = 100): Promise<SyntheticDatasetRecord[]> {
    const rows = this.db
      .prepare("SELECT * FROM synthetic_datasets ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map(rowToDataset);
  }

  async saveLicense(l: DatasetLicenseRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO dataset_licenses (
          license_id, dataset_id, dataset_name, buyer_org, buyer_did, tier,
          fee_micro_usd, treasury_revenue_micro_usd, creator_royalty_micro_usd, a2a_fee_micro_usd,
          escrow_id, license_hash, signature_hex, issued_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        l.licenseId,
        l.datasetId,
        l.datasetName,
        l.buyerOrg,
        l.buyerDid,
        l.tier,
        l.feeMicroUsd,
        l.treasuryRevenueMicroUsd,
        l.creatorRoyaltyMicroUsd,
        l.a2aFeeMicroUsd,
        l.escrowId,
        l.licenseHash,
        l.signatureHex,
        l.issuedAt
      );
  }

  async getLicenseForBuyer(datasetId: string, buyerDid: string): Promise<DatasetLicenseRecord | null> {
    const row = this.db
      .prepare("SELECT * FROM dataset_licenses WHERE dataset_id = ? AND buyer_did = ? ORDER BY issued_at DESC LIMIT 1")
      .get(datasetId, buyerDid) as Record<string, unknown> | undefined;
    return row ? rowToLicense(row) : null;
  }

  async listLicenses(limit = 100): Promise<DatasetLicenseRecord[]> {
    const rows = this.db
      .prepare("SELECT * FROM dataset_licenses ORDER BY issued_at DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map(rowToLicense);
  }

  async appendAuditEntry(input: {
    entryId: string;
    eventType: ProvenanceAuditEntry["eventType"];
    actorDid: string;
    datasetId: string | null;
    payload: Record<string, unknown>;
    signer: DreamForgeSigner;
    createdAt?: string;
  }): Promise<ProvenanceAuditEntry> {
    const last = this.db
      .prepare("SELECT seq, entry_hash FROM provenance_ledger ORDER BY seq DESC LIMIT 1")
      .get() as { seq: number; entry_hash: string } | undefined;
    const seq = (last?.seq ?? 0) + 1;
    const previousHash = last?.entry_hash ?? GENESIS_HASH;
    const createdAt = input.createdAt ?? new Date().toISOString();
    const payloadJson = JSON.stringify(input.payload);
    const entryHash = computeAuditEntryHash({
      seq,
      entryId: input.entryId,
      eventType: input.eventType,
      actorDid: input.actorDid,
      datasetId: input.datasetId,
      payloadJson,
      previousHash,
      createdAt,
    });
    const signatureHex = signHash(input.signer, entryHash);

    this.db
      .prepare(
        `INSERT INTO provenance_ledger (
          seq, entry_id, event_type, actor_did, dataset_id, payload_json,
          previous_hash, entry_hash, signer_key_id, signature_hex, created_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        seq,
        input.entryId,
        input.eventType,
        input.actorDid,
        input.datasetId,
        payloadJson,
        previousHash,
        entryHash,
        input.signer.keyId,
        signatureHex,
        createdAt
      );

    return {
      seq,
      entryId: input.entryId,
      eventType: input.eventType,
      actorDid: input.actorDid,
      datasetId: input.datasetId,
      payloadJson,
      previousHash,
      entryHash,
      signerKeyId: input.signer.keyId,
      signatureHex,
      createdAt,
    };
  }

  async listAuditEntries(): Promise<ProvenanceAuditEntry[]> {
    const rows = this.db.prepare("SELECT * FROM provenance_ledger ORDER BY seq ASC").all() as Record<string, unknown>[];
    return rows.map(rowToAudit);
  }
}

export class PostgresDreamForgeStore implements DreamForgeStore {
  readonly backend = "postgres" as const;
  private readonly pool: PgPoolLike;
  private readonly schema: string;

  constructor(options?: { connectionString?: string; schema?: string; pool?: PgPoolLike }) {
    this.schema = sanitizeSchemaName(options?.schema ?? process.env.DREAMFORGE_PG_SCHEMA ?? "dreamforge");
    this.pool =
      options?.pool ??
      (new Pool({
        connectionString: options?.connectionString ?? process.env.DATABASE_URL,
        max: Number(process.env.DREAMFORGE_PG_POOL_MAX ?? 16),
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 5_000,
      }) as unknown as PgPoolLike);
  }

  private t(name: string): string {
    return `${this.schema}.${name}`;
  }

  async init(): Promise<void> {
    await this.pool.query(`CREATE SCHEMA IF NOT EXISTS ${this.schema}`);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.t("synthetic_datasets")} (
        dataset_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        creator_did TEXT NOT NULL,
        creator_name TEXT NOT NULL,
        scenario_type TEXT NOT NULL,
        seed TEXT NOT NULL,
        config_json TEXT NOT NULL,
        episode_count INTEGER NOT NULL,
        total_frames INTEGER NOT NULL,
        merkle_root_sha256 TEXT NOT NULL,
        quality_json TEXT NOT NULL,
        source_synapse_nodes_json TEXT NOT NULL,
        default_license_price_micro_usd BIGINT NOT NULL,
        license_count INTEGER NOT NULL DEFAULT 0,
        total_revenue_micro_usd BIGINT NOT NULL DEFAULT 0,
        manifest_json TEXT NOT NULL,
        episodes_preview_json TEXT NOT NULL,
        all_episodes_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.t("dataset_licenses")} (
        license_id TEXT PRIMARY KEY,
        dataset_id TEXT NOT NULL,
        dataset_name TEXT NOT NULL,
        buyer_org TEXT NOT NULL,
        buyer_did TEXT NOT NULL,
        tier TEXT NOT NULL,
        fee_micro_usd BIGINT NOT NULL,
        treasury_revenue_micro_usd BIGINT NOT NULL,
        creator_royalty_micro_usd BIGINT NOT NULL,
        a2a_fee_micro_usd BIGINT NOT NULL,
        escrow_id TEXT,
        license_hash TEXT NOT NULL,
        signature_hex TEXT NOT NULL,
        issued_at TEXT NOT NULL
      )
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.t("provenance_ledger")} (
        seq BIGINT PRIMARY KEY,
        entry_id TEXT NOT NULL UNIQUE,
        event_type TEXT NOT NULL,
        actor_did TEXT NOT NULL,
        dataset_id TEXT,
        payload_json TEXT NOT NULL,
        previous_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL,
        signer_key_id TEXT NOT NULL,
        signature_hex TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `);
    await this.pool
      .query(
        `
        CREATE OR REPLACE FUNCTION ${this.schema}.prevent_provenance_mutation()
        RETURNS TRIGGER AS $$
        BEGIN
          RAISE EXCEPTION 'provenance_ledger is append-only';
        END;
        $$ LANGUAGE plpgsql;
        DROP TRIGGER IF EXISTS trg_dreamforge_ledger_no_update ON ${this.t("provenance_ledger")};
        CREATE TRIGGER trg_dreamforge_ledger_no_update BEFORE UPDATE ON ${this.t("provenance_ledger")}
          FOR EACH ROW EXECUTE FUNCTION ${this.schema}.prevent_provenance_mutation();
        DROP TRIGGER IF EXISTS trg_dreamforge_ledger_no_delete ON ${this.t("provenance_ledger")};
        CREATE TRIGGER trg_dreamforge_ledger_no_delete BEFORE DELETE ON ${this.t("provenance_ledger")}
          FOR EACH ROW EXECUTE FUNCTION ${this.schema}.prevent_provenance_mutation();
      `
      )
      .catch(() => undefined);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async saveDataset(d: SyntheticDatasetRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO ${this.t("synthetic_datasets")} (
        dataset_id, name, description, creator_did, creator_name, scenario_type, seed, config_json,
        episode_count, total_frames, merkle_root_sha256, quality_json, source_synapse_nodes_json,
        default_license_price_micro_usd, license_count, total_revenue_micro_usd, manifest_json,
        episodes_preview_json, all_episodes_json, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
      ON CONFLICT (dataset_id) DO UPDATE SET
        license_count = EXCLUDED.license_count,
        total_revenue_micro_usd = EXCLUDED.total_revenue_micro_usd`,
      [
        d.datasetId,
        d.name,
        d.description,
        d.creatorDid,
        d.creatorName,
        d.scenarioType,
        d.seed,
        d.configJson,
        d.episodeCount,
        d.totalFrames,
        d.merkleRootSha256,
        JSON.stringify(d.quality),
        JSON.stringify(d.sourceSynapseNodeIds),
        d.defaultLicensePriceMicroUsd,
        d.licenseCount,
        d.totalRevenueMicroUsd,
        JSON.stringify(d.manifest),
        JSON.stringify(d.episodesPreview),
        d.allEpisodesJson,
        d.createdAt,
      ]
    );
  }

  async getDataset(datasetId: string): Promise<SyntheticDatasetRecord | null> {
    const res = await this.pool.query(`SELECT * FROM ${this.t("synthetic_datasets")} WHERE dataset_id = $1`, [
      datasetId,
    ]);
    return res.rows[0] ? rowToDataset(res.rows[0]) : null;
  }

  async listDatasets(limit = 100): Promise<SyntheticDatasetRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM ${this.t("synthetic_datasets")} ORDER BY created_at DESC LIMIT $1`,
      [limit]
    );
    return res.rows.map(rowToDataset);
  }

  async saveLicense(l: DatasetLicenseRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO ${this.t("dataset_licenses")} (
        license_id, dataset_id, dataset_name, buyer_org, buyer_did, tier,
        fee_micro_usd, treasury_revenue_micro_usd, creator_royalty_micro_usd, a2a_fee_micro_usd,
        escrow_id, license_hash, signature_hex, issued_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        l.licenseId,
        l.datasetId,
        l.datasetName,
        l.buyerOrg,
        l.buyerDid,
        l.tier,
        l.feeMicroUsd,
        l.treasuryRevenueMicroUsd,
        l.creatorRoyaltyMicroUsd,
        l.a2aFeeMicroUsd,
        l.escrowId,
        l.licenseHash,
        l.signatureHex,
        l.issuedAt,
      ]
    );
  }

  async getLicenseForBuyer(datasetId: string, buyerDid: string): Promise<DatasetLicenseRecord | null> {
    const res = await this.pool.query(
      `SELECT * FROM ${this.t("dataset_licenses")} WHERE dataset_id = $1 AND buyer_did = $2 ORDER BY issued_at DESC LIMIT 1`,
      [datasetId, buyerDid]
    );
    return res.rows[0] ? rowToLicense(res.rows[0]) : null;
  }

  async listLicenses(limit = 100): Promise<DatasetLicenseRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM ${this.t("dataset_licenses")} ORDER BY issued_at DESC LIMIT $1`,
      [limit]
    );
    return res.rows.map(rowToLicense);
  }

  async appendAuditEntry(input: {
    entryId: string;
    eventType: ProvenanceAuditEntry["eventType"];
    actorDid: string;
    datasetId: string | null;
    payload: Record<string, unknown>;
    signer: DreamForgeSigner;
    createdAt?: string;
  }): Promise<ProvenanceAuditEntry> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [PG_AUDIT_LOCK_KEY]);
      const headRes = await client.query(
        `SELECT seq, entry_hash FROM ${this.t("provenance_ledger")} ORDER BY seq DESC LIMIT 1`
      );
      const last = headRes.rows[0];
      const seq = last ? Number(last.seq) + 1 : 1;
      const previousHash = last ? String(last.entry_hash) : GENESIS_HASH;
      const createdAt = input.createdAt ?? new Date().toISOString();
      const payloadJson = JSON.stringify(input.payload);
      const entryHash = computeAuditEntryHash({
        seq,
        entryId: input.entryId,
        eventType: input.eventType,
        actorDid: input.actorDid,
        datasetId: input.datasetId,
        payloadJson,
        previousHash,
        createdAt,
      });
      const signatureHex = signHash(input.signer, entryHash);

      await client.query(
        `INSERT INTO ${this.t("provenance_ledger")} (
          seq, entry_id, event_type, actor_did, dataset_id, payload_json,
          previous_hash, entry_hash, signer_key_id, signature_hex, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          seq,
          input.entryId,
          input.eventType,
          input.actorDid,
          input.datasetId,
          payloadJson,
          previousHash,
          entryHash,
          input.signer.keyId,
          signatureHex,
          createdAt,
        ]
      );
      await client.query("COMMIT");

      return {
        seq,
        entryId: input.entryId,
        eventType: input.eventType,
        actorDid: input.actorDid,
        datasetId: input.datasetId,
        payloadJson,
        previousHash,
        entryHash,
        signerKeyId: input.signer.keyId,
        signatureHex,
        createdAt,
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async listAuditEntries(): Promise<ProvenanceAuditEntry[]> {
    const res = await this.pool.query(`SELECT * FROM ${this.t("provenance_ledger")} ORDER BY seq ASC`);
    return res.rows.map(rowToAudit);
  }
}

export function createDreamForgeStore(options?: { dbPath?: string; pgPool?: PgPoolLike }): DreamForgeStore {
  if (options?.pgPool) return new PostgresDreamForgeStore({ pool: options.pgPool });
  const backend = (process.env.DREAMFORGE_DB_BACKEND ?? "sqlite").trim().toLowerCase();
  return backend === "postgres" ? new PostgresDreamForgeStore() : new SqliteDreamForgeStore(options?.dbPath);
}
