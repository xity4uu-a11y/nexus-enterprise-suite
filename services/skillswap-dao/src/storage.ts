import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Pool, type PoolConfig } from "pg";
import type {
  DisputeCase,
  DisputeDecision,
  DisputeVote,
  MarketplaceLedgerEntry,
  MarketplaceLedgerEventType,
  MarketplaceOrder,
  OrderStatus,
  SearchSkillsFilter,
  SkillCategory,
  SkillListing,
  SkillStatus,
} from "./types";

export interface AppendLedgerInput {
  id: string;
  eventType: MarketplaceLedgerEventType;
  orderId: string | null;
  skillId: string | null;
  actorDid: string;
  amountMicroUsd: number;
  memo: string;
  prevHash: string;
  entryHash: string;
  signerKeyId: string;
  signature: string;
  createdAt: string;
}

export interface SkillSwapTxContext {
  insertSkill(skill: SkillListing): Promise<void>;
  updateSkill(skill: SkillListing): Promise<void>;
  getSkill(id: string): Promise<SkillListing | null>;
  insertOrder(order: MarketplaceOrder): Promise<void>;
  updateOrder(order: MarketplaceOrder): Promise<void>;
  getOrder(id: string): Promise<MarketplaceOrder | null>;
  findOrderByIdempotency(buyerDid: string, key: string): Promise<MarketplaceOrder | null>;
  insertDispute(dispute: Omit<DisputeCase, "votes">): Promise<void>;
  updateDispute(dispute: Omit<DisputeCase, "votes">): Promise<void>;
  getDispute(id: string): Promise<DisputeCase | null>;
  getDisputeByOrderId(orderId: string): Promise<DisputeCase | null>;
  insertDisputeVote(vote: DisputeVote): Promise<void>;
  getLastLedgerHead(): Promise<{ seq: number; entryHash: string } | null>;
  insertLedgerEntry(seq: number, entry: AppendLedgerInput): Promise<MarketplaceLedgerEntry>;
}

export interface SkillSwapStore {
  readonly backend: "sqlite" | "postgres";
  initialize(): Promise<void>;
  withWriteTransaction<T>(fn: (tx: SkillSwapTxContext) => Promise<T>): Promise<T>;
  getSkill(id: string): Promise<SkillListing | null>;
  searchSkills(filter?: SearchSkillsFilter): Promise<SkillListing[]>;
  getOrder(id: string): Promise<MarketplaceOrder | null>;
  listOrders(limit?: number): Promise<MarketplaceOrder[]>;
  getDispute(id: string): Promise<DisputeCase | null>;
  listDisputes(limit?: number): Promise<DisputeCase[]>;
  listAllLedgerEntriesAsc(): Promise<MarketplaceLedgerEntry[]>;
  healthCheck(): Promise<{ ok: boolean; backend: "sqlite" | "postgres"; error: string | null }>;
  close(): Promise<void>;
}

function mapSkillRow(raw: Record<string, unknown>): SkillListing {
  return {
    id: String(raw.id),
    sellerDid: String(raw.seller_did),
    sellerName: String(raw.seller_name),
    sellerOrganization: String(raw.seller_organization),
    sellerA2aAgentId: raw.seller_a2a_agent_id ? String(raw.seller_a2a_agent_id) : null,
    sellerAegisAgentId: raw.seller_aegis_agent_id ? String(raw.seller_aegis_agent_id) : null,
    sellerReputationScore: Number(raw.seller_reputation_score),
    sellerTrustTier: String(raw.seller_trust_tier),
    title: String(raw.title),
    description: String(raw.description),
    category: String(raw.category) as SkillCategory,
    tags: JSON.parse(String(raw.tags_json ?? "[]")) as string[],
    priceMicroUsd: Number(raw.price_micro_usd),
    slaSeconds: Number(raw.sla_seconds),
    minQualityScore: Number(raw.min_quality_score),
    minBuyerReputationScore: Number(raw.min_buyer_reputation_score),
    requiresAegisGuard: raw.requires_aegis_guard === true || Number(raw.requires_aegis_guard) === 1,
    requiresZkTlsNotary: raw.requires_zktls_notary === true || Number(raw.requires_zktls_notary) === 1,
    endpointUrl: raw.endpoint_url ? String(raw.endpoint_url) : null,
    status: String(raw.status) as SkillStatus,
    completedOrders: Number(raw.completed_orders),
    disputedOrders: Number(raw.disputed_orders),
    totalVolumeMicroUsd: Number(raw.total_volume_micro_usd),
    createdAt: String(raw.created_at),
    updatedAt: String(raw.updated_at),
  };
}

function mapOrderRow(raw: Record<string, unknown>): MarketplaceOrder {
  return {
    id: String(raw.id),
    skillId: String(raw.skill_id),
    skillTitle: String(raw.skill_title),
    buyerDid: String(raw.buyer_did),
    buyerName: String(raw.buyer_name),
    buyerA2aAgentId: raw.buyer_a2a_agent_id ? String(raw.buyer_a2a_agent_id) : null,
    sellerDid: String(raw.seller_did),
    sellerName: String(raw.seller_name),
    sellerA2aAgentId: raw.seller_a2a_agent_id ? String(raw.seller_a2a_agent_id) : null,
    taskInputJson: String(raw.task_input_json),
    grossAmountMicroUsd: Number(raw.gross_amount_micro_usd),
    daoCommissionMicroUsd: Number(raw.dao_commission_micro_usd),
    a2aClearingFeeMicroUsd: Number(raw.a2a_clearing_fee_micro_usd),
    netSellerPayoutMicroUsd: Number(raw.net_seller_payout_micro_usd),
    a2aEscrowId: raw.a2a_escrow_id ? String(raw.a2a_escrow_id) : null,
    aegisCommitHash: raw.aegis_commit_hash ? String(raw.aegis_commit_hash) : null,
    status: String(raw.status) as OrderStatus,
    deliverySummary: raw.delivery_summary ? String(raw.delivery_summary) : null,
    deliveryOutputHash: raw.delivery_output_hash ? String(raw.delivery_output_hash) : null,
    zkProofVerified: raw.zk_proof_verified === true || Number(raw.zk_proof_verified) === 1,
    idempotencyKey: raw.idempotency_key ? String(raw.idempotency_key) : null,
    createdAt: String(raw.created_at),
    deliveredAt: raw.delivered_at ? String(raw.delivered_at) : null,
    completedAt: raw.completed_at ? String(raw.completed_at) : null,
  };
}

function mapVoteRow(raw: Record<string, unknown>): DisputeVote {
  return {
    id: String(raw.id),
    disputeId: String(raw.dispute_id),
    arbitratorDid: String(raw.arbitrator_did),
    arbitratorReputationScore: Number(raw.arbitrator_reputation_score),
    decision: String(raw.decision) as DisputeDecision,
    rationale: String(raw.rationale),
    createdAt: String(raw.created_at),
  };
}

function mapDisputeRow(raw: Record<string, unknown>, votes: DisputeVote[]): DisputeCase {
  return {
    id: String(raw.id),
    orderId: String(raw.order_id),
    openedByDid: String(raw.opened_by_did),
    reason: String(raw.reason),
    evidenceSummary: String(raw.evidence_summary),
    quorumWeight: Number(raw.quorum_weight),
    buyerVoteWeight: Number(raw.buyer_vote_weight),
    sellerVoteWeight: Number(raw.seller_vote_weight),
    status: String(raw.status) as DisputeCase["status"],
    resolutionSummary: raw.resolution_summary ? String(raw.resolution_summary) : null,
    votes,
    createdAt: String(raw.created_at),
    resolvedAt: raw.resolved_at ? String(raw.resolved_at) : null,
  };
}

function mapLedgerRow(raw: Record<string, unknown>): MarketplaceLedgerEntry {
  return {
    seq: Number(raw.seq),
    id: String(raw.id),
    eventType: String(raw.event_type) as MarketplaceLedgerEventType,
    orderId: raw.order_id ? String(raw.order_id) : null,
    skillId: raw.skill_id ? String(raw.skill_id) : null,
    actorDid: String(raw.actor_did),
    amountMicroUsd: Number(raw.amount_micro_usd),
    memo: String(raw.memo),
    prevHash: String(raw.prev_hash),
    entryHash: String(raw.entry_hash),
    signerKeyId: String(raw.signer_key_id),
    signature: String(raw.signature),
    createdAt: String(raw.created_at),
  };
}

function applySkillFilters(skills: SkillListing[], filter?: SearchSkillsFilter): SkillListing[] {
  let out = skills;
  if (filter?.status) out = out.filter((s) => s.status === filter.status);
  if (filter?.category) out = out.filter((s) => s.category === filter.category);
  if (filter?.maxPriceMicroUsd !== undefined) {
    out = out.filter((s) => s.priceMicroUsd <= filter.maxPriceMicroUsd!);
  }
  if (filter?.minSellerScore !== undefined) {
    out = out.filter((s) => s.sellerReputationScore >= filter.minSellerScore!);
  }
  if (filter?.requiresAegisGuard !== undefined) {
    out = out.filter((s) => s.requiresAegisGuard === filter.requiresAegisGuard);
  }
  if (filter?.tag) {
    const targetTag = filter.tag.trim().toLowerCase();
    out = out.filter((s) => s.tags.some((t) => t.toLowerCase() === targetTag));
  }
  if (filter?.query) {
    const q = filter.query.trim().toLowerCase();
    out = out.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.sellerName.toLowerCase().includes(q) ||
        s.tags.some((t) => t.toLowerCase().includes(q))
    );
  }
  // Rank by seller TrustChain reputation DESC, then completed orders DESC
  out.sort(
    (a, b) =>
      b.sellerReputationScore - a.sellerReputationScore ||
      b.completedOrders - a.completedOrders ||
      a.priceMicroUsd - b.priceMicroUsd
  );
  if (filter?.limit) out = out.slice(0, filter.limit);
  return out;
}

const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS skills (
  id TEXT PRIMARY KEY,
  seller_did TEXT NOT NULL,
  seller_name TEXT NOT NULL,
  seller_organization TEXT NOT NULL,
  seller_a2a_agent_id TEXT,
  seller_aegis_agent_id TEXT,
  seller_reputation_score INTEGER NOT NULL,
  seller_trust_tier TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  tags_json TEXT NOT NULL,
  price_micro_usd INTEGER NOT NULL CHECK (price_micro_usd >= 10000),
  sla_seconds INTEGER NOT NULL,
  min_quality_score INTEGER NOT NULL,
  min_buyer_reputation_score INTEGER NOT NULL,
  requires_aegis_guard INTEGER NOT NULL DEFAULT 0,
  requires_zktls_notary INTEGER NOT NULL DEFAULT 0,
  endpoint_url TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  completed_orders INTEGER NOT NULL DEFAULT 0,
  disputed_orders INTEGER NOT NULL DEFAULT 0,
  total_volume_micro_usd INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  skill_id TEXT NOT NULL REFERENCES skills(id),
  skill_title TEXT NOT NULL,
  buyer_did TEXT NOT NULL,
  buyer_name TEXT NOT NULL,
  buyer_a2a_agent_id TEXT,
  seller_did TEXT NOT NULL,
  seller_name TEXT NOT NULL,
  seller_a2a_agent_id TEXT,
  task_input_json TEXT NOT NULL,
  gross_amount_micro_usd INTEGER NOT NULL,
  dao_commission_micro_usd INTEGER NOT NULL,
  a2a_clearing_fee_micro_usd INTEGER NOT NULL,
  net_seller_payout_micro_usd INTEGER NOT NULL,
  a2a_escrow_id TEXT,
  aegis_commit_hash TEXT,
  status TEXT NOT NULL,
  delivery_summary TEXT,
  delivery_output_hash TEXT,
  zk_proof_verified INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  delivered_at TEXT,
  completed_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_buyer_idemp
  ON orders(buyer_did, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS disputes (
  id TEXT PRIMARY KEY,
  order_id TEXT UNIQUE NOT NULL REFERENCES orders(id),
  opened_by_did TEXT NOT NULL,
  reason TEXT NOT NULL,
  evidence_summary TEXT NOT NULL,
  quorum_weight INTEGER NOT NULL,
  buyer_vote_weight INTEGER NOT NULL DEFAULT 0,
  seller_vote_weight INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'OPEN',
  resolution_summary TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS dispute_votes (
  id TEXT PRIMARY KEY,
  dispute_id TEXT NOT NULL REFERENCES disputes(id),
  arbitrator_did TEXT NOT NULL,
  arbitrator_reputation_score INTEGER NOT NULL,
  decision TEXT NOT NULL,
  rationale TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(dispute_id, arbitrator_did)
);

CREATE TABLE IF NOT EXISTS marketplace_ledger (
  seq INTEGER PRIMARY KEY,
  id TEXT UNIQUE NOT NULL,
  event_type TEXT NOT NULL,
  order_id TEXT,
  skill_id TEXT,
  actor_did TEXT NOT NULL,
  amount_micro_usd INTEGER NOT NULL DEFAULT 0,
  memo TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  signer_key_id TEXT NOT NULL,
  signature TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS trg_ss_ledger_no_update
BEFORE UPDATE ON marketplace_ledger
BEGIN
  SELECT RAISE(ABORT, 'marketplace_ledger is append-only: UPDATE forbidden');
END;

CREATE TRIGGER IF NOT EXISTS trg_ss_ledger_no_delete
BEFORE DELETE ON marketplace_ledger
BEGIN
  SELECT RAISE(ABORT, 'marketplace_ledger is append-only: DELETE forbidden');
END;
`;

export class SqliteSkillSwapStore implements SkillSwapStore {
  public readonly backend = "sqlite" as const;
  private db: DatabaseSync | null = null;
  private readonly dbPath: string;
  private writeChain: Promise<unknown> = Promise.resolve();

  constructor(dbPath = ":memory:") {
    this.dbPath = dbPath;
  }

  public getRawDatabase(): DatabaseSync {
    if (!this.db) throw new Error("SqliteSkillSwapStore not initialized");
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

  private loadVotes(db: DatabaseSync, disputeId: string): DisputeVote[] {
    const rows = db
      .prepare("SELECT * FROM dispute_votes WHERE dispute_id = ? ORDER BY created_at ASC")
      .all(disputeId) as Array<Record<string, unknown>>;
    return rows.map(mapVoteRow);
  }

  public async withWriteTransaction<T>(fn: (tx: SkillSwapTxContext) => Promise<T>): Promise<T> {
    await this.initialize();
    const run = async (): Promise<T> => {
      const db = this.getRawDatabase();
      const tx: SkillSwapTxContext = {
        insertSkill: async (s) => {
          db.prepare(
            `INSERT INTO skills (
              id, seller_did, seller_name, seller_organization, seller_a2a_agent_id,
              seller_aegis_agent_id, seller_reputation_score, seller_trust_tier,
              title, description, category, tags_json, price_micro_usd, sla_seconds,
              min_quality_score, min_buyer_reputation_score, requires_aegis_guard,
              requires_zktls_notary, endpoint_url, status, completed_orders,
              disputed_orders, total_volume_micro_usd, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            s.id, s.sellerDid, s.sellerName, s.sellerOrganization, s.sellerA2aAgentId,
            s.sellerAegisAgentId, s.sellerReputationScore, s.sellerTrustTier,
            s.title, s.description, s.category, JSON.stringify(s.tags), s.priceMicroUsd, s.slaSeconds,
            s.minQualityScore, s.minBuyerReputationScore, s.requiresAegisGuard ? 1 : 0,
            s.requiresZkTlsNotary ? 1 : 0, s.endpointUrl, s.status, s.completedOrders,
            s.disputedOrders, s.totalVolumeMicroUsd, s.createdAt, s.updatedAt
          );
        },
        updateSkill: async (s) => {
          db.prepare(
            `UPDATE skills SET seller_reputation_score = ?, seller_trust_tier = ?, status = ?,
             completed_orders = ?, disputed_orders = ?, total_volume_micro_usd = ?, updated_at = ?
             WHERE id = ?`
          ).run(
            s.sellerReputationScore, s.sellerTrustTier, s.status,
            s.completedOrders, s.disputedOrders, s.totalVolumeMicroUsd, s.updatedAt, s.id
          );
        },
        getSkill: async (id) => {
          const r = db.prepare("SELECT * FROM skills WHERE id = ?").get(id) as Record<string, unknown> | undefined;
          return r ? mapSkillRow(r) : null;
        },
        insertOrder: async (o) => {
          db.prepare(
            `INSERT INTO orders (
              id, skill_id, skill_title, buyer_did, buyer_name, buyer_a2a_agent_id,
              seller_did, seller_name, seller_a2a_agent_id, task_input_json,
              gross_amount_micro_usd, dao_commission_micro_usd, a2a_clearing_fee_micro_usd,
              net_seller_payout_micro_usd, a2a_escrow_id, aegis_commit_hash, status,
              delivery_summary, delivery_output_hash, zk_proof_verified, idempotency_key,
              created_at, delivered_at, completed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            o.id, o.skillId, o.skillTitle, o.buyerDid, o.buyerName, o.buyerA2aAgentId,
            o.sellerDid, o.sellerName, o.sellerA2aAgentId, o.taskInputJson,
            o.grossAmountMicroUsd, o.daoCommissionMicroUsd, o.a2aClearingFeeMicroUsd,
            o.netSellerPayoutMicroUsd, o.a2aEscrowId, o.aegisCommitHash, o.status,
            o.deliverySummary, o.deliveryOutputHash, o.zkProofVerified ? 1 : 0, o.idempotencyKey,
            o.createdAt, o.deliveredAt, o.completedAt
          );
        },
        updateOrder: async (o) => {
          db.prepare(
            `UPDATE orders SET status = ?, delivery_summary = ?, delivery_output_hash = ?,
             zk_proof_verified = ?, delivered_at = ?, completed_at = ? WHERE id = ?`
          ).run(
            o.status, o.deliverySummary, o.deliveryOutputHash,
            o.zkProofVerified ? 1 : 0, o.deliveredAt, o.completedAt, o.id
          );
        },
        getOrder: async (id) => {
          const r = db.prepare("SELECT * FROM orders WHERE id = ?").get(id) as Record<string, unknown> | undefined;
          return r ? mapOrderRow(r) : null;
        },
        findOrderByIdempotency: async (buyerDid, key) => {
          const r = db
            .prepare("SELECT * FROM orders WHERE buyer_did = ? AND idempotency_key = ?")
            .get(buyerDid, key) as Record<string, unknown> | undefined;
          return r ? mapOrderRow(r) : null;
        },
        insertDispute: async (d) => {
          db.prepare(
            `INSERT INTO disputes (
              id, order_id, opened_by_did, reason, evidence_summary, quorum_weight,
              buyer_vote_weight, seller_vote_weight, status, resolution_summary, created_at, resolved_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            d.id, d.orderId, d.openedByDid, d.reason, d.evidenceSummary, d.quorumWeight,
            d.buyerVoteWeight, d.sellerVoteWeight, d.status, d.resolutionSummary, d.createdAt, d.resolvedAt
          );
        },
        updateDispute: async (d) => {
          db.prepare(
            `UPDATE disputes SET buyer_vote_weight = ?, seller_vote_weight = ?, status = ?,
             resolution_summary = ?, resolved_at = ? WHERE id = ?`
          ).run(d.buyerVoteWeight, d.sellerVoteWeight, d.status, d.resolutionSummary, d.resolvedAt, d.id);
        },
        getDispute: async (id) => {
          const r = db.prepare("SELECT * FROM disputes WHERE id = ?").get(id) as Record<string, unknown> | undefined;
          return r ? mapDisputeRow(r, this.loadVotes(db, id)) : null;
        },
        getDisputeByOrderId: async (orderId) => {
          const r = db.prepare("SELECT * FROM disputes WHERE order_id = ?").get(orderId) as Record<string, unknown> | undefined;
          return r ? mapDisputeRow(r, this.loadVotes(db, String(r.id))) : null;
        },
        insertDisputeVote: async (v) => {
          db.prepare(
            `INSERT INTO dispute_votes (
              id, dispute_id, arbitrator_did, arbitrator_reputation_score, decision, rationale, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).run(v.id, v.disputeId, v.arbitratorDid, v.arbitratorReputationScore, v.decision, v.rationale, v.createdAt);
        },
        getLastLedgerHead: async () => {
          const r = db
            .prepare("SELECT seq, entry_hash FROM marketplace_ledger ORDER BY seq DESC LIMIT 1")
            .get() as { seq: number; entry_hash: string } | undefined;
          return r ? { seq: Number(r.seq), entryHash: String(r.entry_hash) } : null;
        },
        insertLedgerEntry: async (seq, e) => {
          db.prepare(
            `INSERT INTO marketplace_ledger (
              seq, id, event_type, order_id, skill_id, actor_did, amount_micro_usd,
              memo, prev_hash, entry_hash, signer_key_id, signature, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            seq, e.id, e.eventType, e.orderId, e.skillId, e.actorDid, e.amountMicroUsd,
            e.memo, e.prevHash, e.entryHash, e.signerKeyId, e.signature, e.createdAt
          );
          return { seq, ...e };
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

    const next = this.writeChain.then(run, run);
    this.writeChain = next.then(() => undefined, () => undefined);
    return next;
  }

  public async getSkill(id: string): Promise<SkillListing | null> {
    await this.initialize();
    const r = this.getRawDatabase().prepare("SELECT * FROM skills WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return r ? mapSkillRow(r) : null;
  }

  public async searchSkills(filter?: SearchSkillsFilter): Promise<SkillListing[]> {
    await this.initialize();
    const rows = this.getRawDatabase().prepare("SELECT * FROM skills").all() as Array<Record<string, unknown>>;
    return applySkillFilters(rows.map(mapSkillRow), filter);
  }

  public async getOrder(id: string): Promise<MarketplaceOrder | null> {
    await this.initialize();
    const r = this.getRawDatabase().prepare("SELECT * FROM orders WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return r ? mapOrderRow(r) : null;
  }

  public async listOrders(limit = 100): Promise<MarketplaceOrder[]> {
    await this.initialize();
    const rows = this.getRawDatabase()
      .prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map(mapOrderRow);
  }

  public async getDispute(id: string): Promise<DisputeCase | null> {
    await this.initialize();
    const db = this.getRawDatabase();
    const r = db.prepare("SELECT * FROM disputes WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return r ? mapDisputeRow(r, this.loadVotes(db, id)) : null;
  }

  public async listDisputes(limit = 50): Promise<DisputeCase[]> {
    await this.initialize();
    const db = this.getRawDatabase();
    const rows = db
      .prepare("SELECT * FROM disputes ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => mapDisputeRow(r, this.loadVotes(db, String(r.id))));
  }

  public async listAllLedgerEntriesAsc(): Promise<MarketplaceLedgerEntry[]> {
    await this.initialize();
    const rows = this.getRawDatabase()
      .prepare("SELECT * FROM marketplace_ledger ORDER BY seq ASC")
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapLedgerRow);
  }

  public async healthCheck(): Promise<{ ok: boolean; backend: "sqlite"; error: string | null }> {
    try {
      await this.initialize();
      const row = this.getRawDatabase().prepare("SELECT 1 AS ok").get() as { ok: number } | undefined;
      return { ok: Number(row?.ok) === 1, backend: "sqlite", error: null };
    } catch (err) {
      return { ok: false, backend: "sqlite", error: err instanceof Error ? err.message : "SQLite error" };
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

const SKILLSWAP_PG_LOCK_KEY = "9153827461";
const SAFE_SCHEMA_RE = /^[a-z_][a-z0-9_]{0,62}$/i;

/**
 * Multi-Replica HA PostgreSQL Store for SkillSwap DAO (`skillswap` schema).
 */
export class PostgresSkillSwapStore implements SkillSwapStore {
  public readonly backend = "postgres" as const;
  private readonly pool: PgPoolLike;
  private readonly ownsPool: boolean;
  private readonly schema: string;
  private initialized = false;

  constructor(options: { connectionString?: string; pool?: PgPoolLike; schema?: string }) {
    const schema = options.schema ?? "skillswap";
    if (!SAFE_SCHEMA_RE.test(schema)) throw new Error(`Invalid PostgreSQL schema '${schema}'`);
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
        application_name: "skillswap-dao-marketplace",
      };
      this.pool = new Pool(cfg);
      this.ownsPool = true;
    } else {
      throw new Error("PostgresSkillSwapStore requires connectionString or pool");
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
        CREATE TABLE IF NOT EXISTS skills (
          id TEXT PRIMARY KEY,
          seller_did TEXT NOT NULL,
          seller_name TEXT NOT NULL,
          seller_organization TEXT NOT NULL,
          seller_a2a_agent_id TEXT,
          seller_aegis_agent_id TEXT,
          seller_reputation_score INTEGER NOT NULL,
          seller_trust_tier TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          category TEXT NOT NULL,
          tags_json TEXT NOT NULL,
          price_micro_usd BIGINT NOT NULL CHECK (price_micro_usd >= 10000),
          sla_seconds INTEGER NOT NULL,
          min_quality_score INTEGER NOT NULL,
          min_buyer_reputation_score INTEGER NOT NULL,
          requires_aegis_guard BOOLEAN NOT NULL DEFAULT FALSE,
          requires_zktls_notary BOOLEAN NOT NULL DEFAULT FALSE,
          endpoint_url TEXT,
          status TEXT NOT NULL DEFAULT 'ACTIVE',
          completed_orders INTEGER NOT NULL DEFAULT 0,
          disputed_orders INTEGER NOT NULL DEFAULT 0,
          total_volume_micro_usd BIGINT NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS orders (
          id TEXT PRIMARY KEY,
          skill_id TEXT NOT NULL REFERENCES skills(id),
          skill_title TEXT NOT NULL,
          buyer_did TEXT NOT NULL,
          buyer_name TEXT NOT NULL,
          buyer_a2a_agent_id TEXT,
          seller_did TEXT NOT NULL,
          seller_name TEXT NOT NULL,
          seller_a2a_agent_id TEXT,
          task_input_json TEXT NOT NULL,
          gross_amount_micro_usd BIGINT NOT NULL,
          dao_commission_micro_usd BIGINT NOT NULL,
          a2a_clearing_fee_micro_usd BIGINT NOT NULL,
          net_seller_payout_micro_usd BIGINT NOT NULL,
          a2a_escrow_id TEXT,
          aegis_commit_hash TEXT,
          status TEXT NOT NULL,
          delivery_summary TEXT,
          delivery_output_hash TEXT,
          zk_proof_verified BOOLEAN NOT NULL DEFAULT FALSE,
          idempotency_key TEXT,
          created_at TEXT NOT NULL,
          delivered_at TEXT,
          completed_at TEXT
        )
      `);
      await client.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_buyer_idemp ON orders(buyer_did, idempotency_key) WHERE idempotency_key IS NOT NULL`
      );
      await client.query(`
        CREATE TABLE IF NOT EXISTS disputes (
          id TEXT PRIMARY KEY,
          order_id TEXT UNIQUE NOT NULL REFERENCES orders(id),
          opened_by_did TEXT NOT NULL,
          reason TEXT NOT NULL,
          evidence_summary TEXT NOT NULL,
          quorum_weight INTEGER NOT NULL,
          buyer_vote_weight INTEGER NOT NULL DEFAULT 0,
          seller_vote_weight INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'OPEN',
          resolution_summary TEXT,
          created_at TEXT NOT NULL,
          resolved_at TEXT
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS dispute_votes (
          id TEXT PRIMARY KEY,
          dispute_id TEXT NOT NULL REFERENCES disputes(id),
          arbitrator_did TEXT NOT NULL,
          arbitrator_reputation_score INTEGER NOT NULL,
          decision TEXT NOT NULL,
          rationale TEXT NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE(dispute_id, arbitrator_did)
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS marketplace_ledger (
          seq BIGINT PRIMARY KEY,
          id TEXT UNIQUE NOT NULL,
          event_type TEXT NOT NULL,
          order_id TEXT,
          skill_id TEXT,
          actor_did TEXT NOT NULL,
          amount_micro_usd BIGINT NOT NULL DEFAULT 0,
          memo TEXT NOT NULL,
          prev_hash TEXT NOT NULL,
          entry_hash TEXT NOT NULL,
          signer_key_id TEXT NOT NULL,
          signature TEXT NOT NULL,
          created_at TEXT NOT NULL
        )
      `);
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

  public async withWriteTransaction<T>(fn: (tx: SkillSwapTxContext) => Promise<T>): Promise<T> {
    await this.initialize();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`SET LOCAL search_path TO ${this.quotedSchema()}, public`);
      await client.query(`SELECT pg_advisory_xact_lock(${SKILLSWAP_PG_LOCK_KEY})`);

      const loadVotes = async (disputeId: string) => {
        const res = await client.query(
          "SELECT * FROM dispute_votes WHERE dispute_id = $1 ORDER BY created_at ASC",
          [disputeId]
        );
        return res.rows.map(mapVoteRow);
      };

      const tx: SkillSwapTxContext = {
        insertSkill: async (s) => {
          await client.query(
            `INSERT INTO skills (
              id, seller_did, seller_name, seller_organization, seller_a2a_agent_id,
              seller_aegis_agent_id, seller_reputation_score, seller_trust_tier,
              title, description, category, tags_json, price_micro_usd, sla_seconds,
              min_quality_score, min_buyer_reputation_score, requires_aegis_guard,
              requires_zktls_notary, endpoint_url, status, completed_orders,
              disputed_orders, total_volume_micro_usd, created_at, updated_at
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)`,
            [
              s.id, s.sellerDid, s.sellerName, s.sellerOrganization, s.sellerA2aAgentId,
              s.sellerAegisAgentId, s.sellerReputationScore, s.sellerTrustTier,
              s.title, s.description, s.category, JSON.stringify(s.tags), s.priceMicroUsd, s.slaSeconds,
              s.minQualityScore, s.minBuyerReputationScore, s.requiresAegisGuard,
              s.requiresZkTlsNotary, s.endpointUrl, s.status, s.completedOrders,
              s.disputedOrders, s.totalVolumeMicroUsd, s.createdAt, s.updatedAt,
            ]
          );
        },
        updateSkill: async (s) => {
          await client.query(
            `UPDATE skills SET seller_reputation_score=$1, seller_trust_tier=$2, status=$3,
             completed_orders=$4, disputed_orders=$5, total_volume_micro_usd=$6, updated_at=$7 WHERE id=$8`,
            [
              s.sellerReputationScore, s.sellerTrustTier, s.status,
              s.completedOrders, s.disputedOrders, s.totalVolumeMicroUsd, s.updatedAt, s.id,
            ]
          );
        },
        getSkill: async (id) => {
          const res = await client.query("SELECT * FROM skills WHERE id = $1 FOR UPDATE", [id]);
          return res.rows[0] ? mapSkillRow(res.rows[0]) : null;
        },
        insertOrder: async (o) => {
          await client.query(
            `INSERT INTO orders (
              id, skill_id, skill_title, buyer_did, buyer_name, buyer_a2a_agent_id,
              seller_did, seller_name, seller_a2a_agent_id, task_input_json,
              gross_amount_micro_usd, dao_commission_micro_usd, a2a_clearing_fee_micro_usd,
              net_seller_payout_micro_usd, a2a_escrow_id, aegis_commit_hash, status,
              delivery_summary, delivery_output_hash, zk_proof_verified, idempotency_key,
              created_at, delivered_at, completed_at
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)`,
            [
              o.id, o.skillId, o.skillTitle, o.buyerDid, o.buyerName, o.buyerA2aAgentId,
              o.sellerDid, o.sellerName, o.sellerA2aAgentId, o.taskInputJson,
              o.grossAmountMicroUsd, o.daoCommissionMicroUsd, o.a2aClearingFeeMicroUsd,
              o.netSellerPayoutMicroUsd, o.a2aEscrowId, o.aegisCommitHash, o.status,
              o.deliverySummary, o.deliveryOutputHash, o.zkProofVerified, o.idempotencyKey,
              o.createdAt, o.deliveredAt, o.completedAt,
            ]
          );
        },
        updateOrder: async (o) => {
          await client.query(
            `UPDATE orders SET status=$1, delivery_summary=$2, delivery_output_hash=$3,
             zk_proof_verified=$4, delivered_at=$5, completed_at=$6 WHERE id=$7`,
            [o.status, o.deliverySummary, o.deliveryOutputHash, o.zkProofVerified, o.deliveredAt, o.completedAt, o.id]
          );
        },
        getOrder: async (id) => {
          const res = await client.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [id]);
          return res.rows[0] ? mapOrderRow(res.rows[0]) : null;
        },
        findOrderByIdempotency: async (buyerDid, key) => {
          const res = await client.query(
            "SELECT * FROM orders WHERE buyer_did = $1 AND idempotency_key = $2",
            [buyerDid, key]
          );
          return res.rows[0] ? mapOrderRow(res.rows[0]) : null;
        },
        insertDispute: async (d) => {
          await client.query(
            `INSERT INTO disputes (
              id, order_id, opened_by_did, reason, evidence_summary, quorum_weight,
              buyer_vote_weight, seller_vote_weight, status, resolution_summary, created_at, resolved_at
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
            [
              d.id, d.orderId, d.openedByDid, d.reason, d.evidenceSummary, d.quorumWeight,
              d.buyerVoteWeight, d.sellerVoteWeight, d.status, d.resolutionSummary, d.createdAt, d.resolvedAt,
            ]
          );
        },
        updateDispute: async (d) => {
          await client.query(
            `UPDATE disputes SET buyer_vote_weight=$1, seller_vote_weight=$2, status=$3,
             resolution_summary=$4, resolved_at=$5 WHERE id=$6`,
            [d.buyerVoteWeight, d.sellerVoteWeight, d.status, d.resolutionSummary, d.resolvedAt, d.id]
          );
        },
        getDispute: async (id) => {
          const res = await client.query("SELECT * FROM disputes WHERE id = $1 FOR UPDATE", [id]);
          return res.rows[0] ? mapDisputeRow(res.rows[0], await loadVotes(id)) : null;
        },
        getDisputeByOrderId: async (orderId) => {
          const res = await client.query("SELECT * FROM disputes WHERE order_id = $1", [orderId]);
          return res.rows[0] ? mapDisputeRow(res.rows[0], await loadVotes(String(res.rows[0].id))) : null;
        },
        insertDisputeVote: async (v) => {
          await client.query(
            `INSERT INTO dispute_votes (
              id, dispute_id, arbitrator_did, arbitrator_reputation_score, decision, rationale, created_at
            ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [v.id, v.disputeId, v.arbitratorDid, v.arbitratorReputationScore, v.decision, v.rationale, v.createdAt]
          );
        },
        getLastLedgerHead: async () => {
          const res = await client.query<{ seq: string | number; entry_hash: string }>(
            "SELECT seq, entry_hash FROM marketplace_ledger ORDER BY seq DESC LIMIT 1"
          );
          return res.rows[0]
            ? { seq: Number(res.rows[0].seq), entryHash: String(res.rows[0].entry_hash) }
            : null;
        },
        insertLedgerEntry: async (seq, e) => {
          await client.query(
            `INSERT INTO marketplace_ledger (
              seq, id, event_type, order_id, skill_id, actor_did, amount_micro_usd,
              memo, prev_hash, entry_hash, signer_key_id, signature, created_at
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
            [
              seq, e.id, e.eventType, e.orderId, e.skillId, e.actorDid, e.amountMicroUsd,
              e.memo, e.prevHash, e.entryHash, e.signerKeyId, e.signature, e.createdAt,
            ]
          );
          return { seq, ...e };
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

  public async getSkill(id: string): Promise<SkillListing | null> {
    return this.runRead(async (c) => {
      const r = await c.query("SELECT * FROM skills WHERE id = $1", [id]);
      return r.rows[0] ? mapSkillRow(r.rows[0]) : null;
    });
  }

  public async searchSkills(filter?: SearchSkillsFilter): Promise<SkillListing[]> {
    return this.runRead(async (c) => {
      const r = await c.query("SELECT * FROM skills");
      return applySkillFilters(r.rows.map(mapSkillRow), filter);
    });
  }

  public async getOrder(id: string): Promise<MarketplaceOrder | null> {
    return this.runRead(async (c) => {
      const r = await c.query("SELECT * FROM orders WHERE id = $1", [id]);
      return r.rows[0] ? mapOrderRow(r.rows[0]) : null;
    });
  }

  public async listOrders(limit = 100): Promise<MarketplaceOrder[]> {
    return this.runRead(async (c) => {
      const r = await c.query("SELECT * FROM orders ORDER BY created_at DESC LIMIT $1", [limit]);
      return r.rows.map(mapOrderRow);
    });
  }

  public async getDispute(id: string): Promise<DisputeCase | null> {
    return this.runRead(async (c) => {
      const r = await c.query("SELECT * FROM disputes WHERE id = $1", [id]);
      if (!r.rows[0]) return null;
      const v = await c.query("SELECT * FROM dispute_votes WHERE dispute_id = $1 ORDER BY created_at ASC", [id]);
      return mapDisputeRow(r.rows[0], v.rows.map(mapVoteRow));
    });
  }

  public async listDisputes(limit = 50): Promise<DisputeCase[]> {
    return this.runRead(async (c) => {
      const r = await c.query("SELECT * FROM disputes ORDER BY created_at DESC LIMIT $1", [limit]);
      const out: DisputeCase[] = [];
      for (const row of r.rows) {
        const v = await c.query("SELECT * FROM dispute_votes WHERE dispute_id = $1 ORDER BY created_at ASC", [String(row.id)]);
        out.push(mapDisputeRow(row, v.rows.map(mapVoteRow)));
      }
      return out;
    });
  }

  public async listAllLedgerEntriesAsc(): Promise<MarketplaceLedgerEntry[]> {
    return this.runRead(async (c) => {
      const r = await c.query("SELECT * FROM marketplace_ledger ORDER BY seq ASC");
      return r.rows.map(mapLedgerRow);
    });
  }

  public async healthCheck(): Promise<{ ok: boolean; backend: "postgres"; error: string | null }> {
    try {
      const r = await this.pool.query<{ ok: number }>("SELECT 1 AS ok");
      return { ok: Number(r.rows[0]?.ok) === 1, backend: "postgres", error: null };
    } catch (err) {
      return { ok: false, backend: "postgres", error: err instanceof Error ? err.message : "PG error" };
    }
  }

  public async close(): Promise<void> {
    if (this.ownsPool) await this.pool.end();
  }
}

export function createDefaultSkillSwapStore(): SkillSwapStore {
  const backend = process.env.SKILLSWAP_DB_BACKEND?.trim().toLowerCase();
  const pgUrl = process.env.SKILLSWAP_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
  const isPg = pgUrl && (pgUrl.startsWith("postgres://") || pgUrl.startsWith("postgresql://"));

  if (backend === "postgres" || (!backend && isPg)) {
    if (!isPg) {
      throw new Error("SKILLSWAP_DB_BACKEND=postgres requires SKILLSWAP_DATABASE_URL or DATABASE_URL");
    }
    return new PostgresSkillSwapStore({
      connectionString: pgUrl,
      schema: process.env.SKILLSWAP_PG_SCHEMA?.trim() || "skillswap",
    });
  }

  const dbPath =
    process.env.SKILLSWAP_DB_PATH?.trim() ||
    path.join(process.env.SKILLSWAP_DATA_DIR?.trim() || path.join(process.cwd(), "data"), "skillswap.db");
  return new SqliteSkillSwapStore(dbPath);
}
