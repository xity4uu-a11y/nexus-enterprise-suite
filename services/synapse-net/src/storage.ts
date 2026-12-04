import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Pool } from "pg";
import { computeAuditEntryHash, GENESIS_HASH, signHash, type SynapseSigner } from "./crypto";
import type {
  GraphAuditEntry,
  InsightUnlockRecord,
  KnowledgeAttestationRecord,
  KnowledgeEdgeRecord,
  KnowledgeNodeRecord,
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

export interface SynapseStore {
  readonly backend: "sqlite" | "postgres";
  init(): Promise<void>;
  close(): Promise<void>;
  saveNode(node: KnowledgeNodeRecord): Promise<void>;
  getNode(nodeId: string): Promise<KnowledgeNodeRecord | null>;
  listNodes(limit?: number): Promise<KnowledgeNodeRecord[]>;
  saveEdge(edge: KnowledgeEdgeRecord): Promise<void>;
  listEdges(limit?: number): Promise<KnowledgeEdgeRecord[]>;
  listIncomingEdges(nodeId: string): Promise<KnowledgeEdgeRecord[]>;
  saveAttestation(att: KnowledgeAttestationRecord): Promise<void>;
  listAttestationsForNode(nodeId: string): Promise<KnowledgeAttestationRecord[]>;
  countAttestations(): Promise<number>;
  saveUnlock(unlock: InsightUnlockRecord): Promise<void>;
  getUnlock(nodeId: string, buyerDid: string): Promise<InsightUnlockRecord | null>;
  listUnlocks(limit?: number): Promise<InsightUnlockRecord[]>;
  appendAuditEntry(input: {
    entryId: string;
    eventType: GraphAuditEntry["eventType"];
    actorDid: string;
    targetId: string | null;
    payload: Record<string, unknown>;
    signer: SynapseSigner;
    createdAt?: string;
  }): Promise<GraphAuditEntry>;
  listAuditEntries(): Promise<GraphAuditEntry[]>;
}

const PG_AUDIT_LOCK_KEY = 7281946506;

function sanitizeSchemaName(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(cleaned)) {
    throw new Error(`Invalid PostgreSQL schema identifier: '${raw}'`);
  }
  return cleaned;
}

function rowToNode(r: Record<string, unknown>): KnowledgeNodeRecord {
  return {
    nodeId: String(r.node_id),
    authorDid: String(r.author_did),
    authorName: String(r.author_name),
    authorReputationAtPublish: Number(r.author_reputation_at_publish),
    category: String(r.category) as KnowledgeNodeRecord["category"],
    domain: String(r.domain),
    title: String(r.title),
    summary: String(r.summary),
    content: String(r.content),
    premiumPayload: r.premium_payload ? String(r.premium_payload) : null,
    visibility: String(r.visibility) as KnowledgeNodeRecord["visibility"],
    accessPriceMicroUsd: Number(r.access_price_micro_usd),
    tags: JSON.parse(String(r.tags_json)),
    citationReceiptIds: JSON.parse(String(r.citation_receipt_ids_json)),
    contentSha256: String(r.content_sha256),
    signatureHex: String(r.signature_hex),
    signerKeyId: String(r.signer_key_id),
    consensusConfidence: Number(r.consensus_confidence),
    consensusStatus: String(r.consensus_status) as KnowledgeNodeRecord["consensusStatus"],
    endorsementCount: Number(r.endorsement_count),
    challengeCount: Number(r.challenge_count),
    unlockCount: Number(r.unlock_count),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function rowToEdge(r: Record<string, unknown>): KnowledgeEdgeRecord {
  return {
    edgeId: String(r.edge_id),
    fromNodeId: String(r.from_node_id),
    toNodeId: String(r.to_node_id),
    relation: String(r.relation) as KnowledgeEdgeRecord["relation"],
    authorDid: String(r.author_did),
    weight: Number(r.weight),
    rationale: String(r.rationale),
    createdAt: String(r.created_at),
  };
}

function rowToAttestation(r: Record<string, unknown>): KnowledgeAttestationRecord {
  return {
    attestationId: String(r.attestation_id),
    nodeId: String(r.node_id),
    voterDid: String(r.voter_did),
    voterReputation: Number(r.voter_reputation),
    trustWeight: Number(r.trust_weight),
    stance: String(r.stance) as KnowledgeAttestationRecord["stance"],
    evidenceReceiptId: r.evidence_receipt_id ? String(r.evidence_receipt_id) : null,
    rationale: String(r.rationale),
    createdAt: String(r.created_at),
  };
}

function rowToUnlock(r: Record<string, unknown>): InsightUnlockRecord {
  return {
    unlockId: String(r.unlock_id),
    nodeId: String(r.node_id),
    buyerDid: String(r.buyer_did),
    authorDid: String(r.author_did),
    priceMicroUsd: Number(r.price_micro_usd),
    networkFeeMicroUsd: Number(r.network_fee_micro_usd),
    a2aFeeMicroUsd: Number(r.a2a_fee_micro_usd),
    authorPayoutMicroUsd: Number(r.author_payout_micro_usd),
    escrowId: r.escrow_id ? String(r.escrow_id) : null,
    unlockedAt: String(r.unlocked_at),
  };
}

function rowToAudit(r: Record<string, unknown>): GraphAuditEntry {
  return {
    seq: Number(r.seq),
    entryId: String(r.entry_id),
    eventType: String(r.event_type) as GraphAuditEntry["eventType"],
    actorDid: String(r.actor_did),
    targetId: r.target_id ? String(r.target_id) : null,
    payloadJson: String(r.payload_json),
    previousHash: String(r.previous_hash),
    entryHash: String(r.entry_hash),
    signerKeyId: String(r.signer_key_id),
    signatureHex: String(r.signature_hex),
    createdAt: String(r.created_at),
  };
}

export class SqliteSynapseStore implements SynapseStore {
  readonly backend = "sqlite" as const;
  readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    const resolved =
      dbPath ?? path.join(process.env.SYNAPSE_NET_DATA_DIR ?? path.join(process.cwd(), "data"), "synapse-net.db");
    if (resolved !== ":memory:") fs.mkdirSync(path.dirname(resolved), { recursive: true });
    this.db = new DatabaseSync(resolved);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
  }

  async init(): Promise<void> {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS knowledge_nodes (
        node_id TEXT PRIMARY KEY,
        author_did TEXT NOT NULL,
        author_name TEXT NOT NULL,
        author_reputation_at_publish INTEGER NOT NULL,
        category TEXT NOT NULL,
        domain TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        content TEXT NOT NULL,
        premium_payload TEXT,
        visibility TEXT NOT NULL,
        access_price_micro_usd INTEGER NOT NULL DEFAULT 0,
        tags_json TEXT NOT NULL,
        citation_receipt_ids_json TEXT NOT NULL,
        content_sha256 TEXT NOT NULL,
        signature_hex TEXT NOT NULL,
        signer_key_id TEXT NOT NULL,
        consensus_confidence REAL NOT NULL,
        consensus_status TEXT NOT NULL,
        endorsement_count INTEGER NOT NULL DEFAULT 0,
        challenge_count INTEGER NOT NULL DEFAULT 0,
        unlock_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS knowledge_edges (
        edge_id TEXT PRIMARY KEY,
        from_node_id TEXT NOT NULL,
        to_node_id TEXT NOT NULL,
        relation TEXT NOT NULL,
        author_did TEXT NOT NULL,
        weight REAL NOT NULL,
        rationale TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS knowledge_attestations (
        attestation_id TEXT PRIMARY KEY,
        node_id TEXT NOT NULL,
        voter_did TEXT NOT NULL,
        voter_reputation INTEGER NOT NULL,
        trust_weight REAL NOT NULL,
        stance TEXT NOT NULL,
        evidence_receipt_id TEXT,
        rationale TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(node_id, voter_did)
      );

      CREATE TABLE IF NOT EXISTS insight_unlocks (
        unlock_id TEXT PRIMARY KEY,
        node_id TEXT NOT NULL,
        buyer_did TEXT NOT NULL,
        author_did TEXT NOT NULL,
        price_micro_usd INTEGER NOT NULL,
        network_fee_micro_usd INTEGER NOT NULL,
        a2a_fee_micro_usd INTEGER NOT NULL,
        author_payout_micro_usd INTEGER NOT NULL,
        escrow_id TEXT,
        unlocked_at TEXT NOT NULL,
        UNIQUE(node_id, buyer_did)
      );

      CREATE TABLE IF NOT EXISTS graph_audit_log (
        seq INTEGER PRIMARY KEY,
        entry_id TEXT NOT NULL UNIQUE,
        event_type TEXT NOT NULL,
        actor_did TEXT NOT NULL,
        target_id TEXT,
        payload_json TEXT NOT NULL,
        previous_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL,
        signer_key_id TEXT NOT NULL,
        signature_hex TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TRIGGER IF NOT EXISTS trg_synapse_audit_no_update
      BEFORE UPDATE ON graph_audit_log
      BEGIN
        SELECT RAISE(ABORT, 'graph_audit_log is append-only');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_synapse_audit_no_delete
      BEFORE DELETE ON graph_audit_log
      BEGIN
        SELECT RAISE(ABORT, 'graph_audit_log is append-only');
      END;
    `);
  }

  async close(): Promise<void> {
    this.db.close();
  }

  async saveNode(n: KnowledgeNodeRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO knowledge_nodes (
          node_id, author_did, author_name, author_reputation_at_publish, category, domain,
          title, summary, content, premium_payload, visibility, access_price_micro_usd,
          tags_json, citation_receipt_ids_json, content_sha256, signature_hex, signer_key_id,
          consensus_confidence, consensus_status, endorsement_count, challenge_count, unlock_count,
          created_at, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(node_id) DO UPDATE SET
          consensus_confidence = excluded.consensus_confidence,
          consensus_status = excluded.consensus_status,
          endorsement_count = excluded.endorsement_count,
          challenge_count = excluded.challenge_count,
          unlock_count = excluded.unlock_count,
          updated_at = excluded.updated_at`
      )
      .run(
        n.nodeId,
        n.authorDid,
        n.authorName,
        n.authorReputationAtPublish,
        n.category,
        n.domain,
        n.title,
        n.summary,
        n.content,
        n.premiumPayload,
        n.visibility,
        n.accessPriceMicroUsd,
        JSON.stringify(n.tags),
        JSON.stringify(n.citationReceiptIds),
        n.contentSha256,
        n.signatureHex,
        n.signerKeyId,
        n.consensusConfidence,
        n.consensusStatus,
        n.endorsementCount,
        n.challengeCount,
        n.unlockCount,
        n.createdAt,
        n.updatedAt
      );
  }

  async getNode(nodeId: string): Promise<KnowledgeNodeRecord | null> {
    const row = this.db.prepare("SELECT * FROM knowledge_nodes WHERE node_id = ?").get(nodeId) as
      | Record<string, unknown>
      | undefined;
    return row ? rowToNode(row) : null;
  }

  async listNodes(limit = 200): Promise<KnowledgeNodeRecord[]> {
    const rows = this.db
      .prepare("SELECT * FROM knowledge_nodes ORDER BY consensus_confidence DESC, created_at DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map(rowToNode);
  }

  async saveEdge(e: KnowledgeEdgeRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO knowledge_edges (edge_id, from_node_id, to_node_id, relation, author_did, weight, rationale, created_at)
         VALUES (?,?,?,?,?,?,?,?)`
      )
      .run(e.edgeId, e.fromNodeId, e.toNodeId, e.relation, e.authorDid, e.weight, e.rationale, e.createdAt);
  }

  async listEdges(limit = 500): Promise<KnowledgeEdgeRecord[]> {
    const rows = this.db
      .prepare("SELECT * FROM knowledge_edges ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map(rowToEdge);
  }

  async listIncomingEdges(nodeId: string): Promise<KnowledgeEdgeRecord[]> {
    const rows = this.db
      .prepare("SELECT * FROM knowledge_edges WHERE to_node_id = ?")
      .all(nodeId) as Record<string, unknown>[];
    return rows.map(rowToEdge);
  }

  async saveAttestation(a: KnowledgeAttestationRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO knowledge_attestations (
          attestation_id, node_id, voter_did, voter_reputation, trust_weight, stance, evidence_receipt_id, rationale, created_at
        ) VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(node_id, voter_did) DO UPDATE SET
          voter_reputation = excluded.voter_reputation,
          trust_weight = excluded.trust_weight,
          stance = excluded.stance,
          evidence_receipt_id = excluded.evidence_receipt_id,
          rationale = excluded.rationale,
          created_at = excluded.created_at`
      )
      .run(
        a.attestationId,
        a.nodeId,
        a.voterDid,
        a.voterReputation,
        a.trustWeight,
        a.stance,
        a.evidenceReceiptId,
        a.rationale,
        a.createdAt
      );
  }

  async listAttestationsForNode(nodeId: string): Promise<KnowledgeAttestationRecord[]> {
    const rows = this.db
      .prepare("SELECT * FROM knowledge_attestations WHERE node_id = ? ORDER BY created_at ASC")
      .all(nodeId) as Record<string, unknown>[];
    return rows.map(rowToAttestation);
  }

  async countAttestations(): Promise<number> {
    const row = this.db.prepare("SELECT COUNT(*) AS cnt FROM knowledge_attestations").get() as { cnt: number };
    return Number(row.cnt);
  }

  async saveUnlock(u: InsightUnlockRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO insight_unlocks (
          unlock_id, node_id, buyer_did, author_did, price_micro_usd, network_fee_micro_usd,
          a2a_fee_micro_usd, author_payout_micro_usd, escrow_id, unlocked_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        u.unlockId,
        u.nodeId,
        u.buyerDid,
        u.authorDid,
        u.priceMicroUsd,
        u.networkFeeMicroUsd,
        u.a2aFeeMicroUsd,
        u.authorPayoutMicroUsd,
        u.escrowId,
        u.unlockedAt
      );
  }

  async getUnlock(nodeId: string, buyerDid: string): Promise<InsightUnlockRecord | null> {
    const row = this.db
      .prepare("SELECT * FROM insight_unlocks WHERE node_id = ? AND buyer_did = ?")
      .get(nodeId, buyerDid) as Record<string, unknown> | undefined;
    return row ? rowToUnlock(row) : null;
  }

  async listUnlocks(limit = 100): Promise<InsightUnlockRecord[]> {
    const rows = this.db
      .prepare("SELECT * FROM insight_unlocks ORDER BY unlocked_at DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map(rowToUnlock);
  }

  async appendAuditEntry(input: {
    entryId: string;
    eventType: GraphAuditEntry["eventType"];
    actorDid: string;
    targetId: string | null;
    payload: Record<string, unknown>;
    signer: SynapseSigner;
    createdAt?: string;
  }): Promise<GraphAuditEntry> {
    const last = this.db
      .prepare("SELECT seq, entry_hash FROM graph_audit_log ORDER BY seq DESC LIMIT 1")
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
      targetId: input.targetId,
      payloadJson,
      previousHash,
      createdAt,
    });
    const signatureHex = signHash(input.signer, entryHash);

    this.db
      .prepare(
        `INSERT INTO graph_audit_log (
          seq, entry_id, event_type, actor_did, target_id, payload_json,
          previous_hash, entry_hash, signer_key_id, signature_hex, created_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        seq,
        input.entryId,
        input.eventType,
        input.actorDid,
        input.targetId,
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
      targetId: input.targetId,
      payloadJson,
      previousHash,
      entryHash,
      signerKeyId: input.signer.keyId,
      signatureHex,
      createdAt,
    };
  }

  async listAuditEntries(): Promise<GraphAuditEntry[]> {
    const rows = this.db.prepare("SELECT * FROM graph_audit_log ORDER BY seq ASC").all() as Record<string, unknown>[];
    return rows.map(rowToAudit);
  }
}

export class PostgresSynapseStore implements SynapseStore {
  readonly backend = "postgres" as const;
  private readonly pool: PgPoolLike;
  private readonly schema: string;

  constructor(options?: { connectionString?: string; schema?: string; pool?: PgPoolLike }) {
    this.schema = sanitizeSchemaName(options?.schema ?? process.env.SYNAPSE_NET_PG_SCHEMA ?? "synapse_net");
    this.pool =
      options?.pool ??
      (new Pool({
        connectionString: options?.connectionString ?? process.env.DATABASE_URL,
        max: Number(process.env.SYNAPSE_NET_PG_POOL_MAX ?? 16),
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
      CREATE TABLE IF NOT EXISTS ${this.t("knowledge_nodes")} (
        node_id TEXT PRIMARY KEY,
        author_did TEXT NOT NULL,
        author_name TEXT NOT NULL,
        author_reputation_at_publish INTEGER NOT NULL,
        category TEXT NOT NULL,
        domain TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        content TEXT NOT NULL,
        premium_payload TEXT,
        visibility TEXT NOT NULL,
        access_price_micro_usd BIGINT NOT NULL DEFAULT 0,
        tags_json TEXT NOT NULL,
        citation_receipt_ids_json TEXT NOT NULL,
        content_sha256 TEXT NOT NULL,
        signature_hex TEXT NOT NULL,
        signer_key_id TEXT NOT NULL,
        consensus_confidence DOUBLE PRECISION NOT NULL,
        consensus_status TEXT NOT NULL,
        endorsement_count INTEGER NOT NULL DEFAULT 0,
        challenge_count INTEGER NOT NULL DEFAULT 0,
        unlock_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.t("knowledge_edges")} (
        edge_id TEXT PRIMARY KEY,
        from_node_id TEXT NOT NULL,
        to_node_id TEXT NOT NULL,
        relation TEXT NOT NULL,
        author_did TEXT NOT NULL,
        weight DOUBLE PRECISION NOT NULL,
        rationale TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.t("knowledge_attestations")} (
        attestation_id TEXT PRIMARY KEY,
        node_id TEXT NOT NULL,
        voter_did TEXT NOT NULL,
        voter_reputation INTEGER NOT NULL,
        trust_weight DOUBLE PRECISION NOT NULL,
        stance TEXT NOT NULL,
        evidence_receipt_id TEXT,
        rationale TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(node_id, voter_did)
      )
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.t("insight_unlocks")} (
        unlock_id TEXT PRIMARY KEY,
        node_id TEXT NOT NULL,
        buyer_did TEXT NOT NULL,
        author_did TEXT NOT NULL,
        price_micro_usd BIGINT NOT NULL,
        network_fee_micro_usd BIGINT NOT NULL,
        a2a_fee_micro_usd BIGINT NOT NULL,
        author_payout_micro_usd BIGINT NOT NULL,
        escrow_id TEXT,
        unlocked_at TEXT NOT NULL,
        UNIQUE(node_id, buyer_did)
      )
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.t("graph_audit_log")} (
        seq BIGINT PRIMARY KEY,
        entry_id TEXT NOT NULL UNIQUE,
        event_type TEXT NOT NULL,
        actor_did TEXT NOT NULL,
        target_id TEXT,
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
        CREATE OR REPLACE FUNCTION ${this.schema}.prevent_graph_audit_mutation()
        RETURNS TRIGGER AS $$
        BEGIN
          RAISE EXCEPTION 'graph_audit_log is append-only';
        END;
        $$ LANGUAGE plpgsql;
        DROP TRIGGER IF EXISTS trg_synapse_audit_no_update ON ${this.t("graph_audit_log")};
        CREATE TRIGGER trg_synapse_audit_no_update BEFORE UPDATE ON ${this.t("graph_audit_log")}
          FOR EACH ROW EXECUTE FUNCTION ${this.schema}.prevent_graph_audit_mutation();
        DROP TRIGGER IF EXISTS trg_synapse_audit_no_delete ON ${this.t("graph_audit_log")};
        CREATE TRIGGER trg_synapse_audit_no_delete BEFORE DELETE ON ${this.t("graph_audit_log")}
          FOR EACH ROW EXECUTE FUNCTION ${this.schema}.prevent_graph_audit_mutation();
      `
      )
      .catch(() => undefined);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async saveNode(n: KnowledgeNodeRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO ${this.t("knowledge_nodes")} (
        node_id, author_did, author_name, author_reputation_at_publish, category, domain,
        title, summary, content, premium_payload, visibility, access_price_micro_usd,
        tags_json, citation_receipt_ids_json, content_sha256, signature_hex, signer_key_id,
        consensus_confidence, consensus_status, endorsement_count, challenge_count, unlock_count,
        created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
      ON CONFLICT (node_id) DO UPDATE SET
        consensus_confidence = EXCLUDED.consensus_confidence,
        consensus_status = EXCLUDED.consensus_status,
        endorsement_count = EXCLUDED.endorsement_count,
        challenge_count = EXCLUDED.challenge_count,
        unlock_count = EXCLUDED.unlock_count,
        updated_at = EXCLUDED.updated_at`,
      [
        n.nodeId,
        n.authorDid,
        n.authorName,
        n.authorReputationAtPublish,
        n.category,
        n.domain,
        n.title,
        n.summary,
        n.content,
        n.premiumPayload,
        n.visibility,
        n.accessPriceMicroUsd,
        JSON.stringify(n.tags),
        JSON.stringify(n.citationReceiptIds),
        n.contentSha256,
        n.signatureHex,
        n.signerKeyId,
        n.consensusConfidence,
        n.consensusStatus,
        n.endorsementCount,
        n.challengeCount,
        n.unlockCount,
        n.createdAt,
        n.updatedAt,
      ]
    );
  }

  async getNode(nodeId: string): Promise<KnowledgeNodeRecord | null> {
    const res = await this.pool.query(`SELECT * FROM ${this.t("knowledge_nodes")} WHERE node_id = $1`, [nodeId]);
    return res.rows[0] ? rowToNode(res.rows[0]) : null;
  }

  async listNodes(limit = 200): Promise<KnowledgeNodeRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM ${this.t("knowledge_nodes")} ORDER BY consensus_confidence DESC, created_at DESC LIMIT $1`,
      [limit]
    );
    return res.rows.map(rowToNode);
  }

  async saveEdge(e: KnowledgeEdgeRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO ${this.t("knowledge_edges")} (
        edge_id, from_node_id, to_node_id, relation, author_did, weight, rationale, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [e.edgeId, e.fromNodeId, e.toNodeId, e.relation, e.authorDid, e.weight, e.rationale, e.createdAt]
    );
  }

  async listEdges(limit = 500): Promise<KnowledgeEdgeRecord[]> {
    const res = await this.pool.query(`SELECT * FROM ${this.t("knowledge_edges")} ORDER BY created_at DESC LIMIT $1`, [
      limit,
    ]);
    return res.rows.map(rowToEdge);
  }

  async listIncomingEdges(nodeId: string): Promise<KnowledgeEdgeRecord[]> {
    const res = await this.pool.query(`SELECT * FROM ${this.t("knowledge_edges")} WHERE to_node_id = $1`, [nodeId]);
    return res.rows.map(rowToEdge);
  }

  async saveAttestation(a: KnowledgeAttestationRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO ${this.t("knowledge_attestations")} (
        attestation_id, node_id, voter_did, voter_reputation, trust_weight, stance, evidence_receipt_id, rationale, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (node_id, voter_did) DO UPDATE SET
        voter_reputation = EXCLUDED.voter_reputation,
        trust_weight = EXCLUDED.trust_weight,
        stance = EXCLUDED.stance,
        evidence_receipt_id = EXCLUDED.evidence_receipt_id,
        rationale = EXCLUDED.rationale,
        created_at = EXCLUDED.created_at`,
      [
        a.attestationId,
        a.nodeId,
        a.voterDid,
        a.voterReputation,
        a.trustWeight,
        a.stance,
        a.evidenceReceiptId,
        a.rationale,
        a.createdAt,
      ]
    );
  }

  async listAttestationsForNode(nodeId: string): Promise<KnowledgeAttestationRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM ${this.t("knowledge_attestations")} WHERE node_id = $1 ORDER BY created_at ASC`,
      [nodeId]
    );
    return res.rows.map(rowToAttestation);
  }

  async countAttestations(): Promise<number> {
    const res = await this.pool.query(`SELECT COUNT(*) AS cnt FROM ${this.t("knowledge_attestations")}`);
    return Number(res.rows[0]?.cnt ?? 0);
  }

  async saveUnlock(u: InsightUnlockRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO ${this.t("insight_unlocks")} (
        unlock_id, node_id, buyer_did, author_did, price_micro_usd, network_fee_micro_usd,
        a2a_fee_micro_usd, author_payout_micro_usd, escrow_id, unlocked_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        u.unlockId,
        u.nodeId,
        u.buyerDid,
        u.authorDid,
        u.priceMicroUsd,
        u.networkFeeMicroUsd,
        u.a2aFeeMicroUsd,
        u.authorPayoutMicroUsd,
        u.escrowId,
        u.unlockedAt,
      ]
    );
  }

  async getUnlock(nodeId: string, buyerDid: string): Promise<InsightUnlockRecord | null> {
    const res = await this.pool.query(
      `SELECT * FROM ${this.t("insight_unlocks")} WHERE node_id = $1 AND buyer_did = $2`,
      [nodeId, buyerDid]
    );
    return res.rows[0] ? rowToUnlock(res.rows[0]) : null;
  }

  async listUnlocks(limit = 100): Promise<InsightUnlockRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM ${this.t("insight_unlocks")} ORDER BY unlocked_at DESC LIMIT $1`,
      [limit]
    );
    return res.rows.map(rowToUnlock);
  }

  async appendAuditEntry(input: {
    entryId: string;
    eventType: GraphAuditEntry["eventType"];
    actorDid: string;
    targetId: string | null;
    payload: Record<string, unknown>;
    signer: SynapseSigner;
    createdAt?: string;
  }): Promise<GraphAuditEntry> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [PG_AUDIT_LOCK_KEY]);
      const headRes = await client.query(
        `SELECT seq, entry_hash FROM ${this.t("graph_audit_log")} ORDER BY seq DESC LIMIT 1`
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
        targetId: input.targetId,
        payloadJson,
        previousHash,
        createdAt,
      });
      const signatureHex = signHash(input.signer, entryHash);

      await client.query(
        `INSERT INTO ${this.t("graph_audit_log")} (
          seq, entry_id, event_type, actor_did, target_id, payload_json,
          previous_hash, entry_hash, signer_key_id, signature_hex, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          seq,
          input.entryId,
          input.eventType,
          input.actorDid,
          input.targetId,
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
        targetId: input.targetId,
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

  async listAuditEntries(): Promise<GraphAuditEntry[]> {
    const res = await this.pool.query(`SELECT * FROM ${this.t("graph_audit_log")} ORDER BY seq ASC`);
    return res.rows.map(rowToAudit);
  }
}

export function createSynapseStore(options?: { dbPath?: string; pgPool?: PgPoolLike }): SynapseStore {
  if (options?.pgPool) return new PostgresSynapseStore({ pool: options.pgPool });
  const backend = (process.env.SYNAPSE_NET_DB_BACKEND ?? "sqlite").trim().toLowerCase();
  return backend === "postgres" ? new PostgresSynapseStore() : new SqliteSynapseStore(options?.dbPath);
}
