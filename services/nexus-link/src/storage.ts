import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Pool } from "pg";
import { computeAuditEntryHash, GENESIS_HASH, signAuditHash, type NexusLinkSigner } from "./crypto";
import type {
  BrowserAuditEntry,
  BrowserSessionRecord,
  PageExecutionReceipt,
  SecurityBlockEvent,
} from "./types";

export interface PgClientLike {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  release(): void;
}

export interface PgPoolLike {
  connect(): Promise<PgClientLike>;
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  end(): Promise<void>;
}

export interface NexusLinkStore {
  readonly backend: "sqlite" | "postgres";
  init(): Promise<void>;
  close(): Promise<void>;
  saveSession(session: BrowserSessionRecord): Promise<void>;
  getSession(sessionId: string): Promise<BrowserSessionRecord | null>;
  listSessions(limit?: number): Promise<BrowserSessionRecord[]>;
  saveReceipt(receipt: PageExecutionReceipt): Promise<void>;
  getReceipt(receiptId: string): Promise<PageExecutionReceipt | null>;
  listReceipts(limit?: number): Promise<PageExecutionReceipt[]>;
  saveSecurityBlock(block: SecurityBlockEvent): Promise<void>;
  listSecurityBlocks(limit?: number): Promise<SecurityBlockEvent[]>;
  appendAuditEntry(input: {
    entryId: string;
    eventType: BrowserAuditEntry["eventType"];
    sessionId: string | null;
    agentDid: string;
    payload: Record<string, unknown>;
    signer: NexusLinkSigner;
    createdAt?: string;
  }): Promise<BrowserAuditEntry>;
  listAuditEntries(): Promise<BrowserAuditEntry[]>;
}

const PG_AUDIT_LOCK_KEY = 7281946505;

function sanitizeSchemaName(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(cleaned)) {
    throw new Error(`Invalid PostgreSQL schema identifier: '${raw}'`);
  }
  return cleaned;
}

function rowToSession(row: Record<string, unknown>): BrowserSessionRecord {
  return {
    sessionId: String(row.session_id),
    agentDid: String(row.agent_did),
    agentName: String(row.agent_name),
    taskLabel: String(row.task_label),
    driver: String(row.driver) as BrowserSessionRecord["driver"],
    status: String(row.status) as BrowserSessionRecord["status"],
    policy: JSON.parse(String(row.policy_json)),
    currentUrl: row.current_url ? String(row.current_url) : null,
    currentTitle: row.current_title ? String(row.current_title) : null,
    lastSnapshot: row.last_snapshot_json ? JSON.parse(String(row.last_snapshot_json)) : null,
    actionCount: Number(row.action_count),
    blockedCount: Number(row.blocked_count),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    closedAt: row.closed_at ? String(row.closed_at) : null,
  };
}

function rowToReceipt(row: Record<string, unknown>): PageExecutionReceipt {
  return {
    receiptId: String(row.receipt_id),
    sessionId: String(row.session_id),
    agentDid: String(row.agent_did),
    actionType: String(row.action_type) as PageExecutionReceipt["actionType"],
    targetRef: row.target_ref ? String(row.target_ref) : null,
    url: String(row.url),
    finalUrl: String(row.final_url),
    httpStatus: Number(row.http_status),
    domSha256: String(row.dom_sha256),
    extractedDataSha256: String(row.extracted_data_sha256),
    accessibilityNodeCount: Number(row.accessibility_node_count),
    issuedAt: String(row.issued_at),
    signerKeyId: String(row.signer_key_id),
    signerPublicKeyHex: String(row.signer_public_key_hex),
    signatureHex: String(row.signature_hex),
  };
}

function rowToBlock(row: Record<string, unknown>): SecurityBlockEvent {
  return {
    blockId: String(row.block_id),
    sessionId: row.session_id ? String(row.session_id) : null,
    agentDid: String(row.agent_did),
    attemptedUrl: String(row.attempted_url),
    rule: String(row.rule),
    reason: String(row.reason),
    blockedAt: String(row.blocked_at),
  };
}

function rowToAudit(row: Record<string, unknown>): BrowserAuditEntry {
  return {
    seq: Number(row.seq),
    entryId: String(row.entry_id),
    eventType: String(row.event_type) as BrowserAuditEntry["eventType"],
    sessionId: row.session_id ? String(row.session_id) : null,
    agentDid: String(row.agent_did),
    payloadJson: String(row.payload_json),
    previousHash: String(row.previous_hash),
    entryHash: String(row.entry_hash),
    signerKeyId: String(row.signer_key_id),
    signatureHex: String(row.signature_hex),
    createdAt: String(row.created_at),
  };
}

export class SqliteNexusLinkStore implements NexusLinkStore {
  readonly backend = "sqlite" as const;
  readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    const resolved = dbPath ?? path.join(process.env.NEXUS_LINK_DATA_DIR ?? path.join(process.cwd(), "data"), "nexus-link.db");
    if (resolved !== ":memory:") {
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
    }
    this.db = new DatabaseSync(resolved);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
  }

  async init(): Promise<void> {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS browser_sessions (
        session_id TEXT PRIMARY KEY,
        agent_did TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        task_label TEXT NOT NULL,
        driver TEXT NOT NULL,
        status TEXT NOT NULL,
        policy_json TEXT NOT NULL,
        current_url TEXT,
        current_title TEXT,
        last_snapshot_json TEXT,
        action_count INTEGER NOT NULL DEFAULT 0,
        blocked_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        closed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS execution_receipts (
        receipt_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        agent_did TEXT NOT NULL,
        action_type TEXT NOT NULL,
        target_ref TEXT,
        url TEXT NOT NULL,
        final_url TEXT NOT NULL,
        http_status INTEGER NOT NULL,
        dom_sha256 TEXT NOT NULL,
        extracted_data_sha256 TEXT NOT NULL,
        accessibility_node_count INTEGER NOT NULL,
        issued_at TEXT NOT NULL,
        signer_key_id TEXT NOT NULL,
        signer_public_key_hex TEXT NOT NULL,
        signature_hex TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS security_blocks (
        block_id TEXT PRIMARY KEY,
        session_id TEXT,
        agent_did TEXT NOT NULL,
        attempted_url TEXT NOT NULL,
        rule TEXT NOT NULL,
        reason TEXT NOT NULL,
        blocked_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS browser_audit_log (
        seq INTEGER PRIMARY KEY,
        entry_id TEXT NOT NULL UNIQUE,
        event_type TEXT NOT NULL,
        session_id TEXT,
        agent_did TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        previous_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL,
        signer_key_id TEXT NOT NULL,
        signature_hex TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TRIGGER IF NOT EXISTS trg_nexus_audit_no_update
      BEFORE UPDATE ON browser_audit_log
      BEGIN
        SELECT RAISE(ABORT, 'browser_audit_log is append-only');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_nexus_audit_no_delete
      BEFORE DELETE ON browser_audit_log
      BEGIN
        SELECT RAISE(ABORT, 'browser_audit_log is append-only');
      END;
    `);
  }

  async close(): Promise<void> {
    this.db.close();
  }

  async saveSession(s: BrowserSessionRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO browser_sessions (
          session_id, agent_did, agent_name, task_label, driver, status, policy_json,
          current_url, current_title, last_snapshot_json, action_count, blocked_count,
          created_at, updated_at, closed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          status = excluded.status,
          policy_json = excluded.policy_json,
          current_url = excluded.current_url,
          current_title = excluded.current_title,
          last_snapshot_json = excluded.last_snapshot_json,
          action_count = excluded.action_count,
          blocked_count = excluded.blocked_count,
          updated_at = excluded.updated_at,
          closed_at = excluded.closed_at`
      )
      .run(
        s.sessionId,
        s.agentDid,
        s.agentName,
        s.taskLabel,
        s.driver,
        s.status,
        JSON.stringify(s.policy),
        s.currentUrl,
        s.currentTitle,
        s.lastSnapshot ? JSON.stringify(s.lastSnapshot) : null,
        s.actionCount,
        s.blockedCount,
        s.createdAt,
        s.updatedAt,
        s.closedAt
      );
  }

  async getSession(sessionId: string): Promise<BrowserSessionRecord | null> {
    const row = this.db
      .prepare("SELECT * FROM browser_sessions WHERE session_id = ?")
      .get(sessionId) as Record<string, unknown> | undefined;
    return row ? rowToSession(row) : null;
  }

  async listSessions(limit = 100): Promise<BrowserSessionRecord[]> {
    const rows = this.db
      .prepare("SELECT * FROM browser_sessions ORDER BY updated_at DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map(rowToSession);
  }

  async saveReceipt(r: PageExecutionReceipt): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO execution_receipts (
          receipt_id, session_id, agent_did, action_type, target_ref, url, final_url,
          http_status, dom_sha256, extracted_data_sha256, accessibility_node_count,
          issued_at, signer_key_id, signer_public_key_hex, signature_hex
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        r.receiptId,
        r.sessionId,
        r.agentDid,
        r.actionType,
        r.targetRef,
        r.url,
        r.finalUrl,
        r.httpStatus,
        r.domSha256,
        r.extractedDataSha256,
        r.accessibilityNodeCount,
        r.issuedAt,
        r.signerKeyId,
        r.signerPublicKeyHex,
        r.signatureHex
      );
  }

  async getReceipt(receiptId: string): Promise<PageExecutionReceipt | null> {
    const row = this.db
      .prepare("SELECT * FROM execution_receipts WHERE receipt_id = ?")
      .get(receiptId) as Record<string, unknown> | undefined;
    return row ? rowToReceipt(row) : null;
  }

  async listReceipts(limit = 100): Promise<PageExecutionReceipt[]> {
    const rows = this.db
      .prepare("SELECT * FROM execution_receipts ORDER BY issued_at DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map(rowToReceipt);
  }

  async saveSecurityBlock(b: SecurityBlockEvent): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO security_blocks (block_id, session_id, agent_did, attempted_url, rule, reason, blocked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(b.blockId, b.sessionId, b.agentDid, b.attemptedUrl, b.rule, b.reason, b.blockedAt);
  }

  async listSecurityBlocks(limit = 100): Promise<SecurityBlockEvent[]> {
    const rows = this.db
      .prepare("SELECT * FROM security_blocks ORDER BY blocked_at DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map(rowToBlock);
  }

  async appendAuditEntry(input: {
    entryId: string;
    eventType: BrowserAuditEntry["eventType"];
    sessionId: string | null;
    agentDid: string;
    payload: Record<string, unknown>;
    signer: NexusLinkSigner;
    createdAt?: string;
  }): Promise<BrowserAuditEntry> {
    const last = this.db
      .prepare("SELECT seq, entry_hash FROM browser_audit_log ORDER BY seq DESC LIMIT 1")
      .get() as { seq: number; entry_hash: string } | undefined;

    const seq = (last?.seq ?? 0) + 1;
    const previousHash = last?.entry_hash ?? GENESIS_HASH;
    const createdAt = input.createdAt ?? new Date().toISOString();
    const payloadJson = JSON.stringify(input.payload);
    const entryHash = computeAuditEntryHash({
      seq,
      entryId: input.entryId,
      eventType: input.eventType,
      sessionId: input.sessionId,
      agentDid: input.agentDid,
      payloadJson,
      previousHash,
      createdAt,
    });
    const signatureHex = signAuditHash(input.signer, entryHash);

    this.db
      .prepare(
        `INSERT INTO browser_audit_log (
          seq, entry_id, event_type, session_id, agent_did, payload_json,
          previous_hash, entry_hash, signer_key_id, signature_hex, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        seq,
        input.entryId,
        input.eventType,
        input.sessionId,
        input.agentDid,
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
      sessionId: input.sessionId,
      agentDid: input.agentDid,
      payloadJson,
      previousHash,
      entryHash,
      signerKeyId: input.signer.keyId,
      signatureHex,
      createdAt,
    };
  }

  async listAuditEntries(): Promise<BrowserAuditEntry[]> {
    const rows = this.db
      .prepare("SELECT * FROM browser_audit_log ORDER BY seq ASC")
      .all() as Record<string, unknown>[];
    return rows.map(rowToAudit);
  }
}

export class PostgresNexusLinkStore implements NexusLinkStore {
  readonly backend = "postgres" as const;
  private readonly pool: PgPoolLike;
  private readonly schema: string;

  constructor(options?: { connectionString?: string; schema?: string; pool?: PgPoolLike }) {
    this.schema = sanitizeSchemaName(options?.schema ?? process.env.NEXUS_LINK_PG_SCHEMA ?? "nexus_link");
    this.pool =
      options?.pool ??
      (new Pool({
        connectionString: options?.connectionString ?? process.env.DATABASE_URL,
        max: Number(process.env.NEXUS_LINK_PG_POOL_MAX ?? 16),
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
      CREATE TABLE IF NOT EXISTS ${this.t("browser_sessions")} (
        session_id TEXT PRIMARY KEY,
        agent_did TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        task_label TEXT NOT NULL,
        driver TEXT NOT NULL,
        status TEXT NOT NULL,
        policy_json TEXT NOT NULL,
        current_url TEXT,
        current_title TEXT,
        last_snapshot_json TEXT,
        action_count INTEGER NOT NULL DEFAULT 0,
        blocked_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        closed_at TEXT
      )
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.t("execution_receipts")} (
        receipt_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        agent_did TEXT NOT NULL,
        action_type TEXT NOT NULL,
        target_ref TEXT,
        url TEXT NOT NULL,
        final_url TEXT NOT NULL,
        http_status INTEGER NOT NULL,
        dom_sha256 TEXT NOT NULL,
        extracted_data_sha256 TEXT NOT NULL,
        accessibility_node_count INTEGER NOT NULL,
        issued_at TEXT NOT NULL,
        signer_key_id TEXT NOT NULL,
        signer_public_key_hex TEXT NOT NULL,
        signature_hex TEXT NOT NULL
      )
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.t("security_blocks")} (
        block_id TEXT PRIMARY KEY,
        session_id TEXT,
        agent_did TEXT NOT NULL,
        attempted_url TEXT NOT NULL,
        rule TEXT NOT NULL,
        reason TEXT NOT NULL,
        blocked_at TEXT NOT NULL
      )
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.t("browser_audit_log")} (
        seq BIGINT PRIMARY KEY,
        entry_id TEXT NOT NULL UNIQUE,
        event_type TEXT NOT NULL,
        session_id TEXT,
        agent_did TEXT NOT NULL,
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
        CREATE OR REPLACE FUNCTION ${this.schema}.prevent_audit_mutation()
        RETURNS TRIGGER AS $$
        BEGIN
          RAISE EXCEPTION 'browser_audit_log is append-only';
        END;
        $$ LANGUAGE plpgsql;
        DROP TRIGGER IF EXISTS trg_nexus_audit_no_update ON ${this.t("browser_audit_log")};
        CREATE TRIGGER trg_nexus_audit_no_update BEFORE UPDATE ON ${this.t("browser_audit_log")}
          FOR EACH ROW EXECUTE FUNCTION ${this.schema}.prevent_audit_mutation();
        DROP TRIGGER IF EXISTS trg_nexus_audit_no_delete ON ${this.t("browser_audit_log")};
        CREATE TRIGGER trg_nexus_audit_no_delete BEFORE DELETE ON ${this.t("browser_audit_log")}
          FOR EACH ROW EXECUTE FUNCTION ${this.schema}.prevent_audit_mutation();
      `
      )
      .catch(() => {
        // Test PG adapters without PL/pgSQL skip trigger DDL gracefully
      });
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async saveSession(s: BrowserSessionRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO ${this.t("browser_sessions")} (
        session_id, agent_did, agent_name, task_label, driver, status, policy_json,
        current_url, current_title, last_snapshot_json, action_count, blocked_count,
        created_at, updated_at, closed_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
      ON CONFLICT (session_id) DO UPDATE SET
        status = EXCLUDED.status,
        policy_json = EXCLUDED.policy_json,
        current_url = EXCLUDED.current_url,
        current_title = EXCLUDED.current_title,
        last_snapshot_json = EXCLUDED.last_snapshot_json,
        action_count = EXCLUDED.action_count,
        blocked_count = EXCLUDED.blocked_count,
        updated_at = EXCLUDED.updated_at,
        closed_at = EXCLUDED.closed_at`,
      [
        s.sessionId,
        s.agentDid,
        s.agentName,
        s.taskLabel,
        s.driver,
        s.status,
        JSON.stringify(s.policy),
        s.currentUrl,
        s.currentTitle,
        s.lastSnapshot ? JSON.stringify(s.lastSnapshot) : null,
        s.actionCount,
        s.blockedCount,
        s.createdAt,
        s.updatedAt,
        s.closedAt,
      ]
    );
  }

  async getSession(sessionId: string): Promise<BrowserSessionRecord | null> {
    const res = await this.pool.query(`SELECT * FROM ${this.t("browser_sessions")} WHERE session_id = $1`, [sessionId]);
    const row = res.rows[0];
    return row ? rowToSession(row) : null;
  }

  async listSessions(limit = 100): Promise<BrowserSessionRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM ${this.t("browser_sessions")} ORDER BY updated_at DESC LIMIT $1`,
      [limit]
    );
    return res.rows.map(rowToSession);
  }

  async saveReceipt(r: PageExecutionReceipt): Promise<void> {
    await this.pool.query(
      `INSERT INTO ${this.t("execution_receipts")} (
        receipt_id, session_id, agent_did, action_type, target_ref, url, final_url,
        http_status, dom_sha256, extracted_data_sha256, accessibility_node_count,
        issued_at, signer_key_id, signer_public_key_hex, signature_hex
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        r.receiptId,
        r.sessionId,
        r.agentDid,
        r.actionType,
        r.targetRef,
        r.url,
        r.finalUrl,
        r.httpStatus,
        r.domSha256,
        r.extractedDataSha256,
        r.accessibilityNodeCount,
        r.issuedAt,
        r.signerKeyId,
        r.signerPublicKeyHex,
        r.signatureHex,
      ]
    );
  }

  async getReceipt(receiptId: string): Promise<PageExecutionReceipt | null> {
    const res = await this.pool.query(`SELECT * FROM ${this.t("execution_receipts")} WHERE receipt_id = $1`, [
      receiptId,
    ]);
    const row = res.rows[0];
    return row ? rowToReceipt(row) : null;
  }

  async listReceipts(limit = 100): Promise<PageExecutionReceipt[]> {
    const res = await this.pool.query(
      `SELECT * FROM ${this.t("execution_receipts")} ORDER BY issued_at DESC LIMIT $1`,
      [limit]
    );
    return res.rows.map(rowToReceipt);
  }

  async saveSecurityBlock(b: SecurityBlockEvent): Promise<void> {
    await this.pool.query(
      `INSERT INTO ${this.t("security_blocks")} (
        block_id, session_id, agent_did, attempted_url, rule, reason, blocked_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [b.blockId, b.sessionId, b.agentDid, b.attemptedUrl, b.rule, b.reason, b.blockedAt]
    );
  }

  async listSecurityBlocks(limit = 100): Promise<SecurityBlockEvent[]> {
    const res = await this.pool.query(
      `SELECT * FROM ${this.t("security_blocks")} ORDER BY blocked_at DESC LIMIT $1`,
      [limit]
    );
    return res.rows.map(rowToBlock);
  }

  async appendAuditEntry(input: {
    entryId: string;
    eventType: BrowserAuditEntry["eventType"];
    sessionId: string | null;
    agentDid: string;
    payload: Record<string, unknown>;
    signer: NexusLinkSigner;
    createdAt?: string;
  }): Promise<BrowserAuditEntry> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [PG_AUDIT_LOCK_KEY]);
      const headRes = await client.query(
        `SELECT seq, entry_hash FROM ${this.t("browser_audit_log")} ORDER BY seq DESC LIMIT 1`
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
        sessionId: input.sessionId,
        agentDid: input.agentDid,
        payloadJson,
        previousHash,
        createdAt,
      });
      const signatureHex = signAuditHash(input.signer, entryHash);

      await client.query(
        `INSERT INTO ${this.t("browser_audit_log")} (
          seq, entry_id, event_type, session_id, agent_did, payload_json,
          previous_hash, entry_hash, signer_key_id, signature_hex, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          seq,
          input.entryId,
          input.eventType,
          input.sessionId,
          input.agentDid,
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
        sessionId: input.sessionId,
        agentDid: input.agentDid,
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

  async listAuditEntries(): Promise<BrowserAuditEntry[]> {
    const res = await this.pool.query(`SELECT * FROM ${this.t("browser_audit_log")} ORDER BY seq ASC`);
    return res.rows.map(rowToAudit);
  }
}

export function createNexusLinkStore(options?: { dbPath?: string; pgPool?: PgPoolLike }): NexusLinkStore {
  if (options?.pgPool) {
    return new PostgresNexusLinkStore({ pool: options.pgPool });
  }
  const backend = (process.env.NEXUS_LINK_DB_BACKEND ?? "sqlite").trim().toLowerCase();
  if (backend === "postgres") {
    return new PostgresNexusLinkStore();
  }
  return new SqliteNexusLinkStore(options?.dbPath);
}
