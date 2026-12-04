import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Pool, type PoolConfig } from "pg";
import type {
  DidStatus,
  ReputationAuditEvent,
  ReputationEventType,
  ReputationMetrics,
  TelemetrySource,
  TrustChainDidDocument,
  TrustChainNetwork,
  TrustTier,
} from "./types";

export interface StoredIdentityRow {
  did: string;
  network: TrustChainNetwork;
  status: DidStatus;
  publicKeyHex: string;
  didDocument: TrustChainDidDocument;
  metrics: ReputationMetrics;
  reputationScore: number;
  trustTier: TrustTier;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface AppendAuditEventRecord {
  id: string;
  did: string;
  source: TelemetrySource;
  eventType: ReputationEventType;
  referenceId: string | null;
  idempotencyKey: string | null;
  reason: string;
  operator: string;
  previousScore: number;
  newScore: number;
  scoreDelta: number;
  payloadJson: string;
  prevHash: string;
  eventHash: string;
  registryKeyId: string;
  registrySignature: string;
  createdAt: string;
}

export interface TrustChainTxContext {
  getIdentity(did: string): Promise<StoredIdentityRow | null>;
  getIdentityByPublicKey(publicKeyHex: string): Promise<StoredIdentityRow | null>;
  insertIdentity(row: StoredIdentityRow): Promise<void>;
  updateIdentity(row: StoredIdentityRow): Promise<void>;
  findEventByIdempotencyKey(did: string, key: string): Promise<ReputationAuditEvent | null>;
  getLastAuditHead(): Promise<{ seq: number; eventHash: string } | null>;
  insertAuditEvent(seq: number, event: AppendAuditEventRecord): Promise<ReputationAuditEvent>;
}

export interface TrustChainStore {
  readonly backend: "sqlite" | "postgres";
  initialize(): Promise<void>;
  withWriteTransaction<T>(fn: (tx: TrustChainTxContext) => Promise<T>): Promise<T>;
  getIdentity(did: string): Promise<StoredIdentityRow | null>;
  listIdentities(limit?: number): Promise<StoredIdentityRow[]>;
  listEventsForDid(did: string, limit?: number): Promise<ReputationAuditEvent[]>;
  listAllEventsAsc(): Promise<ReputationAuditEvent[]>;
  healthCheck(): Promise<{ ok: boolean; backend: "sqlite" | "postgres"; error: string | null }>;
  close(): Promise<void>;
}

function mapIdentityRow(raw: Record<string, unknown>): StoredIdentityRow {
  return {
    did: String(raw.did),
    network: String(raw.network) as TrustChainNetwork,
    status: String(raw.status) as DidStatus,
    publicKeyHex: String(raw.public_key_hex),
    didDocument: JSON.parse(String(raw.did_document_json)) as TrustChainDidDocument,
    metrics: JSON.parse(String(raw.metrics_json)) as ReputationMetrics,
    reputationScore: Number(raw.reputation_score),
    trustTier: String(raw.trust_tier) as TrustTier,
    version: Number(raw.version),
    createdAt: String(raw.created_at),
    updatedAt: String(raw.updated_at),
  };
}

function mapEventRow(raw: Record<string, unknown>): ReputationAuditEvent {
  return {
    seq: Number(raw.seq),
    id: String(raw.id),
    did: String(raw.did),
    source: String(raw.source) as TelemetrySource,
    eventType: String(raw.event_type) as ReputationEventType,
    referenceId: raw.reference_id ? String(raw.reference_id) : null,
    idempotencyKey: raw.idempotency_key ? String(raw.idempotency_key) : null,
    reason: String(raw.reason),
    operator: String(raw.operator),
    previousScore: Number(raw.previous_score),
    newScore: Number(raw.new_score),
    scoreDelta: Number(raw.score_delta),
    payloadJson: String(raw.payload_json),
    prevHash: String(raw.prev_hash),
    eventHash: String(raw.event_hash),
    registryKeyId: String(raw.registry_key_id),
    registrySignature: String(raw.registry_signature),
    createdAt: String(raw.created_at),
  };
}

const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS did_identities (
  did TEXT PRIMARY KEY,
  network TEXT NOT NULL,
  status TEXT NOT NULL,
  public_key_hex TEXT NOT NULL UNIQUE,
  did_document_json TEXT NOT NULL,
  metrics_json TEXT NOT NULL,
  reputation_score INTEGER NOT NULL CHECK (reputation_score >= 0 AND reputation_score <= 1000),
  trust_tier TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reputation_events (
  seq INTEGER PRIMARY KEY,
  id TEXT UNIQUE NOT NULL,
  did TEXT NOT NULL REFERENCES did_identities(did),
  source TEXT NOT NULL,
  event_type TEXT NOT NULL,
  reference_id TEXT,
  idempotency_key TEXT,
  reason TEXT NOT NULL,
  operator TEXT NOT NULL,
  previous_score INTEGER NOT NULL,
  new_score INTEGER NOT NULL,
  score_delta INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  event_hash TEXT NOT NULL,
  registry_key_id TEXT NOT NULL,
  registry_signature TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_rep_events_idempotency
  ON reputation_events(did, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rep_events_did_seq
  ON reputation_events(did, seq DESC);

CREATE TRIGGER IF NOT EXISTS trg_rep_events_no_update
BEFORE UPDATE ON reputation_events
BEGIN
  SELECT RAISE(ABORT, 'reputation_events is append-only: UPDATE forbidden');
END;

CREATE TRIGGER IF NOT EXISTS trg_rep_events_no_delete
BEFORE DELETE ON reputation_events
BEGIN
  SELECT RAISE(ABORT, 'reputation_events is append-only: DELETE forbidden');
END;
`;

/**
 * Local v1 TrustChain Ledger backed by `node:sqlite` (WAL + FULL sync + append-only triggers).
 */
export class SqliteTrustChainStore implements TrustChainStore {
  public readonly backend = "sqlite" as const;
  private db: DatabaseSync | null = null;
  private readonly dbPath: string;
  private writeChain: Promise<unknown> = Promise.resolve();

  constructor(dbPath = ":memory:") {
    this.dbPath = dbPath;
  }

  public getRawDatabase(): DatabaseSync {
    if (!this.db) {
      throw new Error("SqliteTrustChainStore is not initialized. Call initialize() first.");
    }
    return this.db;
  }

  public async initialize(): Promise<void> {
    if (this.db) return;
    if (this.dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    }
    const db = new DatabaseSync(this.dbPath);
    if (this.dbPath !== ":memory:") {
      db.exec("PRAGMA journal_mode = WAL;");
      db.exec("PRAGMA synchronous = FULL;");
    }
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("PRAGMA busy_timeout = 10000;");
    db.exec(SQLITE_SCHEMA);
    this.db = db;
  }

  public async withWriteTransaction<T>(fn: (tx: TrustChainTxContext) => Promise<T>): Promise<T> {
    await this.initialize();
    const run = async (): Promise<T> => {
      const db = this.getRawDatabase();
      const tx: TrustChainTxContext = {
        getIdentity: async (did) => {
          const row = db.prepare("SELECT * FROM did_identities WHERE did = ?").get(did) as
            | Record<string, unknown>
            | undefined;
          return row ? mapIdentityRow(row) : null;
        },
        getIdentityByPublicKey: async (pubHex) => {
          const row = db
            .prepare("SELECT * FROM did_identities WHERE public_key_hex = ?")
            .get(pubHex.toLowerCase()) as Record<string, unknown> | undefined;
          return row ? mapIdentityRow(row) : null;
        },
        insertIdentity: async (row) => {
          db.prepare(
            `INSERT INTO did_identities (
              did, network, status, public_key_hex, did_document_json, metrics_json,
              reputation_score, trust_tier, version, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            row.did,
            row.network,
            row.status,
            row.publicKeyHex.toLowerCase(),
            JSON.stringify(row.didDocument),
            JSON.stringify(row.metrics),
            row.reputationScore,
            row.trustTier,
            row.version,
            row.createdAt,
            row.updatedAt
          );
        },
        updateIdentity: async (row) => {
          db.prepare(
            `UPDATE did_identities
             SET status = ?, did_document_json = ?, metrics_json = ?,
                 reputation_score = ?, trust_tier = ?, version = ?, updated_at = ?
             WHERE did = ?`
          ).run(
            row.status,
            JSON.stringify(row.didDocument),
            JSON.stringify(row.metrics),
            row.reputationScore,
            row.trustTier,
            row.version,
            row.updatedAt,
            row.did
          );
        },
        findEventByIdempotencyKey: async (did, key) => {
          const row = db
            .prepare("SELECT * FROM reputation_events WHERE did = ? AND idempotency_key = ?")
            .get(did, key) as Record<string, unknown> | undefined;
          return row ? mapEventRow(row) : null;
        },
        getLastAuditHead: async () => {
          const row = db
            .prepare("SELECT seq, event_hash FROM reputation_events ORDER BY seq DESC LIMIT 1")
            .get() as { seq: number; event_hash: string } | undefined;
          return row ? { seq: Number(row.seq), eventHash: String(row.event_hash) } : null;
        },
        insertAuditEvent: async (seq, ev) => {
          db.prepare(
            `INSERT INTO reputation_events (
              seq, id, did, source, event_type, reference_id, idempotency_key,
              reason, operator, previous_score, new_score, score_delta,
              payload_json, prev_hash, event_hash, registry_key_id, registry_signature, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            seq,
            ev.id,
            ev.did,
            ev.source,
            ev.eventType,
            ev.referenceId,
            ev.idempotencyKey,
            ev.reason,
            ev.operator,
            ev.previousScore,
            ev.newScore,
            ev.scoreDelta,
            ev.payloadJson,
            ev.prevHash,
            ev.eventHash,
            ev.registryKeyId,
            ev.registrySignature,
            ev.createdAt
          );
          return { seq, ...ev };
        },
      };

      db.exec("BEGIN IMMEDIATE");
      try {
        const result = await fn(tx);
        db.exec("COMMIT");
        return result;
      } catch (err) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // ignore
        }
        throw err;
      }
    };

    // Serialize async callers against single local SQLite writer
    const next = this.writeChain.then(run, run);
    this.writeChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  public async getIdentity(did: string): Promise<StoredIdentityRow | null> {
    await this.initialize();
    const row = this.getRawDatabase()
      .prepare("SELECT * FROM did_identities WHERE did = ?")
      .get(did) as Record<string, unknown> | undefined;
    return row ? mapIdentityRow(row) : null;
  }

  public async listIdentities(limit = 100): Promise<StoredIdentityRow[]> {
    await this.initialize();
    const rows = this.getRawDatabase()
      .prepare("SELECT * FROM did_identities ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map(mapIdentityRow);
  }

  public async listEventsForDid(did: string, limit = 100): Promise<ReputationAuditEvent[]> {
    await this.initialize();
    const rows = this.getRawDatabase()
      .prepare("SELECT * FROM reputation_events WHERE did = ? ORDER BY seq DESC LIMIT ?")
      .all(did, limit) as Array<Record<string, unknown>>;
    return rows.map(mapEventRow);
  }

  public async listAllEventsAsc(): Promise<ReputationAuditEvent[]> {
    await this.initialize();
    const rows = this.getRawDatabase()
      .prepare("SELECT * FROM reputation_events ORDER BY seq ASC")
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapEventRow);
  }

  public async healthCheck(): Promise<{ ok: boolean; backend: "sqlite"; error: string | null }> {
    try {
      await this.initialize();
      const row = this.getRawDatabase().prepare("SELECT 1 AS ok").get() as { ok: number } | undefined;
      return { ok: Number(row?.ok) === 1, backend: "sqlite", error: null };
    } catch (err) {
      return {
        ok: false,
        backend: "sqlite",
        error: err instanceof Error ? err.message : "SQLite health check failed",
      };
    }
  }

  public async close(): Promise<void> {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // ignore
      }
      this.db = null;
    }
  }
}

export interface PgPoolLike {
  query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<{ rows: Row[]; rowCount: number | null }>;
  connect(): Promise<{
    query<Row extends Record<string, unknown> = Record<string, unknown>>(
      text: string,
      values?: readonly unknown[]
    ): Promise<{ rows: Row[]; rowCount: number | null }>;
    release(err?: Error | boolean): void;
  }>;
  end(): Promise<void>;
}

const TRUSTCHAIN_PG_LOCK_KEY = "8492017365";
const SAFE_SCHEMA_RE = /^[a-z_][a-z0-9_]{0,62}$/i;

/**
 * Multi-Replica HA PostgreSQL Store for TrustChain ID (`trustchain` schema).
 */
export class PostgresTrustChainStore implements TrustChainStore {
  public readonly backend = "postgres" as const;
  private readonly pool: PgPoolLike;
  private readonly ownsPool: boolean;
  private readonly schema: string;
  private initialized = false;

  constructor(options: { connectionString?: string; pool?: PgPoolLike; schema?: string }) {
    const schema = options.schema ?? "trustchain";
    if (!SAFE_SCHEMA_RE.test(schema)) {
      throw new Error(`Invalid PostgreSQL schema name '${schema}'`);
    }
    this.schema = schema;

    if (options.pool) {
      this.pool = options.pool;
      this.ownsPool = false;
    } else if (options.connectionString) {
      const cfg: PoolConfig = {
        connectionString: options.connectionString,
        max: Number(process.env.PG_POOL_MAX ?? 20),
        min: Number(process.env.PG_POOL_MIN ?? 2),
        idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS ?? 30_000),
        connectionTimeoutMillis: Number(process.env.PG_CONNECTION_TIMEOUT_MS ?? 5_000),
        application_name: "trustchain-id-registry",
      };
      this.pool = new Pool(cfg);
      this.ownsPool = true;
    } else {
      throw new Error("PostgresTrustChainStore requires either connectionString or pool");
    }
  }

  private quotedSchema(): string {
    return `"${this.schema.replace(/"/g, '""')}"`;
  }

  public async initialize(): Promise<void> {
    if (this.initialized) return;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`CREATE SCHEMA IF NOT EXISTS ${this.quotedSchema()}`);
      await client.query(`SET LOCAL search_path TO ${this.quotedSchema()}, public`);
      await client.query(`
        CREATE TABLE IF NOT EXISTS did_identities (
          did TEXT PRIMARY KEY,
          network TEXT NOT NULL,
          status TEXT NOT NULL,
          public_key_hex TEXT NOT NULL UNIQUE,
          did_document_json TEXT NOT NULL,
          metrics_json TEXT NOT NULL,
          reputation_score INTEGER NOT NULL CHECK (reputation_score >= 0 AND reputation_score <= 1000),
          trust_tier TEXT NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS reputation_events (
          seq BIGINT PRIMARY KEY,
          id TEXT UNIQUE NOT NULL,
          did TEXT NOT NULL REFERENCES did_identities(did),
          source TEXT NOT NULL,
          event_type TEXT NOT NULL,
          reference_id TEXT,
          idempotency_key TEXT,
          reason TEXT NOT NULL,
          operator TEXT NOT NULL,
          previous_score INTEGER NOT NULL,
          new_score INTEGER NOT NULL,
          score_delta INTEGER NOT NULL,
          payload_json TEXT NOT NULL,
          prev_hash TEXT NOT NULL,
          event_hash TEXT NOT NULL,
          registry_key_id TEXT NOT NULL,
          registry_signature TEXT NOT NULL,
          created_at TEXT NOT NULL
        )
      `);
      await client.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_rep_events_idempotency
         ON reputation_events(did, idempotency_key) WHERE idempotency_key IS NOT NULL`
      );
      await client.query(
        `CREATE INDEX IF NOT EXISTS idx_rep_events_did_seq ON reputation_events(did, seq DESC)`
      );
      await client.query("COMMIT");
      this.initialized = true;
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // ignore
      }
      throw err;
    } finally {
      client.release();
    }
  }

  public async withWriteTransaction<T>(fn: (tx: TrustChainTxContext) => Promise<T>): Promise<T> {
    await this.initialize();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`SET LOCAL search_path TO ${this.quotedSchema()}, public`);
      await client.query(`SELECT pg_advisory_xact_lock(${TRUSTCHAIN_PG_LOCK_KEY})`);

      const tx: TrustChainTxContext = {
        getIdentity: async (did) => {
          const res = await client.query("SELECT * FROM did_identities WHERE did = $1 FOR UPDATE", [did]);
          return res.rows[0] ? mapIdentityRow(res.rows[0]) : null;
        },
        getIdentityByPublicKey: async (pubHex) => {
          const res = await client.query(
            "SELECT * FROM did_identities WHERE public_key_hex = $1",
            [pubHex.toLowerCase()]
          );
          return res.rows[0] ? mapIdentityRow(res.rows[0]) : null;
        },
        insertIdentity: async (row) => {
          await client.query(
            `INSERT INTO did_identities (
              did, network, status, public_key_hex, did_document_json, metrics_json,
              reputation_score, trust_tier, version, created_at, updated_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [
              row.did,
              row.network,
              row.status,
              row.publicKeyHex.toLowerCase(),
              JSON.stringify(row.didDocument),
              JSON.stringify(row.metrics),
              row.reputationScore,
              row.trustTier,
              row.version,
              row.createdAt,
              row.updatedAt,
            ]
          );
        },
        updateIdentity: async (row) => {
          await client.query(
            `UPDATE did_identities
             SET status = $1, did_document_json = $2, metrics_json = $3,
                 reputation_score = $4, trust_tier = $5, version = $6, updated_at = $7
             WHERE did = $8`,
            [
              row.status,
              JSON.stringify(row.didDocument),
              JSON.stringify(row.metrics),
              row.reputationScore,
              row.trustTier,
              row.version,
              row.updatedAt,
              row.did,
            ]
          );
        },
        findEventByIdempotencyKey: async (did, key) => {
          const res = await client.query(
            "SELECT * FROM reputation_events WHERE did = $1 AND idempotency_key = $2",
            [did, key]
          );
          return res.rows[0] ? mapEventRow(res.rows[0]) : null;
        },
        getLastAuditHead: async () => {
          const res = await client.query<{ seq: string | number; event_hash: string }>(
            "SELECT seq, event_hash FROM reputation_events ORDER BY seq DESC LIMIT 1"
          );
          return res.rows[0]
            ? { seq: Number(res.rows[0].seq), eventHash: String(res.rows[0].event_hash) }
            : null;
        },
        insertAuditEvent: async (seq, ev) => {
          await client.query(
            `INSERT INTO reputation_events (
              seq, id, did, source, event_type, reference_id, idempotency_key,
              reason, operator, previous_score, new_score, score_delta,
              payload_json, prev_hash, event_hash, registry_key_id, registry_signature, created_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
            [
              seq,
              ev.id,
              ev.did,
              ev.source,
              ev.eventType,
              ev.referenceId,
              ev.idempotencyKey,
              ev.reason,
              ev.operator,
              ev.previousScore,
              ev.newScore,
              ev.scoreDelta,
              ev.payloadJson,
              ev.prevHash,
              ev.eventHash,
              ev.registryKeyId,
              ev.registrySignature,
              ev.createdAt,
            ]
          );
          return { seq, ...ev };
        },
      };

      const result = await fn(tx);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // ignore
      }
      throw err;
    } finally {
      client.release();
    }
  }

  private async runRead<T>(fn: (client: { query: PgPoolLike["query"] }) => Promise<T>): Promise<T> {
    await this.initialize();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN READ ONLY");
      await client.query(`SET LOCAL search_path TO ${this.quotedSchema()}, public`);
      const res = await fn(client);
      await client.query("COMMIT");
      return res;
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // ignore
      }
      throw err;
    } finally {
      client.release();
    }
  }

  public async getIdentity(did: string): Promise<StoredIdentityRow | null> {
    return this.runRead(async (client) => {
      const res = await client.query("SELECT * FROM did_identities WHERE did = $1", [did]);
      return res.rows[0] ? mapIdentityRow(res.rows[0]) : null;
    });
  }

  public async listIdentities(limit = 100): Promise<StoredIdentityRow[]> {
    return this.runRead(async (client) => {
      const res = await client.query(
        "SELECT * FROM did_identities ORDER BY created_at DESC LIMIT $1",
        [limit]
      );
      return res.rows.map(mapIdentityRow);
    });
  }

  public async listEventsForDid(did: string, limit = 100): Promise<ReputationAuditEvent[]> {
    return this.runRead(async (client) => {
      const res = await client.query(
        "SELECT * FROM reputation_events WHERE did = $1 ORDER BY seq DESC LIMIT $2",
        [did, limit]
      );
      return res.rows.map(mapEventRow);
    });
  }

  public async listAllEventsAsc(): Promise<ReputationAuditEvent[]> {
    return this.runRead(async (client) => {
      const res = await client.query("SELECT * FROM reputation_events ORDER BY seq ASC");
      return res.rows.map(mapEventRow);
    });
  }

  public async healthCheck(): Promise<{ ok: boolean; backend: "postgres"; error: string | null }> {
    try {
      const res = await this.pool.query<{ ok: number }>("SELECT 1 AS ok");
      return { ok: Number(res.rows[0]?.ok) === 1, backend: "postgres", error: null };
    } catch (err) {
      return {
        ok: false,
        backend: "postgres",
        error: err instanceof Error ? err.message : "PostgreSQL health check failed",
      };
    }
  }

  public async close(): Promise<void> {
    if (this.ownsPool) {
      await this.pool.end();
    }
  }
}

export function createDefaultTrustChainStore(): TrustChainStore {
  const backend = process.env.TRUSTCHAIN_DB_BACKEND?.trim().toLowerCase();
  const pgUrl = process.env.TRUSTCHAIN_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
  const isPg = pgUrl && (pgUrl.startsWith("postgres://") || pgUrl.startsWith("postgresql://"));

  if (backend === "postgres" || (!backend && isPg)) {
    if (!isPg) {
      throw new Error("TRUSTCHAIN_DB_BACKEND=postgres requires TRUSTCHAIN_DATABASE_URL or DATABASE_URL");
    }
    return new PostgresTrustChainStore({
      connectionString: pgUrl,
      schema: process.env.TRUSTCHAIN_PG_SCHEMA?.trim() || "trustchain",
    });
  }

  const dbPath =
    process.env.TRUSTCHAIN_DB_PATH?.trim() ||
    path.join(process.env.TRUSTCHAIN_DATA_DIR?.trim() || path.join(process.cwd(), "data"), "trustchain.db");
  return new SqliteTrustChainStore(dbPath);
}
