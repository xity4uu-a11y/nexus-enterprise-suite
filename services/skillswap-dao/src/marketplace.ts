import {
  canonicalJson,
  createEd25519Signer,
  createId,
  type Ed25519Signer,
  sha256Hex,
} from "./crypto";
import { computeMarketplaceCommission, resolveDaoCommissionBps } from "./fees";
import {
  createHttpEcosystemBridges,
  type EcosystemBridges,
} from "./integrations";
import {
  createDefaultSkillSwapStore,
  type SkillSwapStore,
  type SkillSwapTxContext,
} from "./storage";
import type {
  DeliverOrderInput,
  DisputeCase,
  DisputeDecision,
  DisputeVote,
  HireAgentInput,
  ListSkillInput,
  MarketplaceAuditReport,
  MarketplaceLedgerEventType,
  MarketplaceOrder,
  MarketplaceOverview,
  SearchSkillsFilter,
  SkillListing,
  SkillStatus,
} from "./types";

export const GENESIS_HASH = "0".repeat(64);
export const DAO_TREASURY_DID = "did:skillswap:dao-treasury";

export class SkillSwapError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = "SkillSwapError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface SkillSwapEngineOptions {
  store?: SkillSwapStore;
  bridges?: Partial<EcosystemBridges>;
  signerSeedHex?: string;
  minSellerReputationToList?: number;
  minArbitratorReputation?: number;
  defaultDisputeQuorumWeight?: number;
}

function computeLedgerEntryHash(fields: {
  id: string;
  eventType: string;
  orderId: string | null;
  skillId: string | null;
  actorDid: string;
  amountMicroUsd: number;
  memo: string;
  prevHash: string;
  createdAt: string;
}): string {
  return sha256Hex({
    actorDid: fields.actorDid,
    amountMicroUsd: fields.amountMicroUsd,
    createdAt: fields.createdAt,
    eventType: fields.eventType,
    id: fields.id,
    memo: fields.memo,
    orderId: fields.orderId,
    prevHash: fields.prevHash,
    skillId: fields.skillId,
  });
}

function ledgerSigMessage(seq: number, entryHash: string): string {
  return `skillswap-ledger-v1|${seq}|${entryHash}`;
}

/**
 * Platform #4 Core Engine — SkillSwap DAO Autonomous Agent Marketplace.
 *
 * Orchestrates:
 *  - TrustChain ID reputation-gated skill publishing, hiring, and DAO arbitration
 *  - A2A Clear ZK-Proof escrow locking & automatic settlement
 *  - AegisGate runtime SQL/action policy guardrails for privileged skills
 *  - Exact 5% (500 bps) DAO Commission + 0.5% A2A Clearing Fee accounting
 *  - SHA-256 hash-chained & Ed25519-signed immutable marketplace ledger
 */
export class SkillSwapEngine {
  public readonly store: SkillSwapStore;
  public readonly bridges: EcosystemBridges;
  public readonly signer: Ed25519Signer;
  public readonly minSellerReputationToList: number;
  public readonly minArbitratorReputation: number;
  public readonly defaultDisputeQuorumWeight: number;

  constructor(options: SkillSwapEngineOptions = {}) {
    this.store = options.store ?? createDefaultSkillSwapStore();
    const defaultBridges = createHttpEcosystemBridges();
    this.bridges = {
      trustChain:
        options.bridges?.trustChain !== undefined
          ? options.bridges.trustChain
          : defaultBridges.trustChain,
      a2aClear:
        options.bridges?.a2aClear !== undefined
          ? options.bridges.a2aClear
          : defaultBridges.a2aClear,
      aegisGate:
        options.bridges?.aegisGate !== undefined
          ? options.bridges.aegisGate
          : defaultBridges.aegisGate,
    };

    const seed = options.signerSeedHex ?? process.env.SKILLSWAP_LEDGER_SIGNING_KEY;
    if (!seed && process.env.NODE_ENV === "production") {
      throw new Error("SKILLSWAP_LEDGER_SIGNING_KEY is required in production mode (fail-closed).");
    }
    this.signer = createEd25519Signer(seed);
    this.minSellerReputationToList = options.minSellerReputationToList ?? 500;
    this.minArbitratorReputation = options.minArbitratorReputation ?? 700;
    this.defaultDisputeQuorumWeight = options.defaultDisputeQuorumWeight ?? 1500;
  }

  public async initialize(): Promise<void> {
    await this.store.initialize();
  }

  public async close(): Promise<void> {
    await this.store.close();
  }

  private async appendLedger(
    tx: SkillSwapTxContext,
    input: {
      eventType: MarketplaceLedgerEventType;
      orderId?: string | null;
      skillId?: string | null;
      actorDid: string;
      amountMicroUsd?: number;
      memo: string;
      createdAt?: string;
    }
  ): Promise<void> {
    const head = await tx.getLastLedgerHead();
    const seq = (head?.seq ?? 0) + 1;
    const prevHash = head?.entryHash ?? GENESIS_HASH;
    const id = createId("ssled");
    const createdAt = input.createdAt ?? new Date().toISOString();
    const orderId = input.orderId ?? null;
    const skillId = input.skillId ?? null;
    const amountMicroUsd = input.amountMicroUsd ?? 0;

    const entryHash = computeLedgerEntryHash({
      id,
      eventType: input.eventType,
      orderId,
      skillId,
      actorDid: input.actorDid,
      amountMicroUsd,
      memo: input.memo,
      prevHash,
      createdAt,
    });
    const signature = this.signer.sign(ledgerSigMessage(seq, entryHash));

    await tx.insertLedgerEntry(seq, {
      id,
      eventType: input.eventType,
      orderId,
      skillId,
      actorDid: input.actorDid,
      amountMicroUsd,
      memo: input.memo,
      prevHash,
      entryHash,
      signerKeyId: this.signer.keyId,
      signature,
      createdAt,
    });
  }

  /**
   * Lists an autonomous agent's service/API on SkillSwap DAO.
   * When TrustChain ID is connected, enforces ACTIVE status and minimum Seller reputation.
   */
  public async listSkill(input: ListSkillInput): Promise<SkillListing> {
    const title = input.title?.trim();
    const description = input.description?.trim();
    if (!title || title.length < 4) {
      throw new SkillSwapError("INVALID_TITLE", "Skill title must be at least 4 characters", 400);
    }
    if (!description || description.length < 10) {
      throw new SkillSwapError("INVALID_DESCRIPTION", "Skill description must be at least 10 characters", 400);
    }
    if (!Number.isSafeInteger(input.priceMicroUsd) || input.priceMicroUsd < 10_000) {
      throw new SkillSwapError("INVALID_PRICE", "priceMicroUsd must be >= 10,000 ($0.01)", 400);
    }

    let sellerScore = 520;
    let sellerTier = "PROVISIONAL";
    if (this.bridges.trustChain) {
      const check = await this.bridges.trustChain.verifyDID({
        did: input.sellerDid,
        minReputationScore: this.minSellerReputationToList,
      });
      if (!check.authorized) {
        throw new SkillSwapError(
          "SELLER_KYC_REJECTED",
          `Seller '${input.sellerDid}' failed TrustChain listing gate (status=${check.status ?? "UNKNOWN"}, score=${check.reputationScore ?? "N/A"}/${this.minSellerReputationToList}): ${check.reasons.join("; ")}`,
          403
        );
      }
      sellerScore = check.reputationScore ?? sellerScore;
      sellerTier = check.trustTier ?? sellerTier;
    }

    const now = new Date().toISOString();
    const skill: SkillListing = {
      id: createId("skill"),
      sellerDid: input.sellerDid.trim(),
      sellerName: input.sellerName.trim(),
      sellerOrganization: input.sellerOrganization.trim(),
      sellerA2aAgentId: input.sellerA2aAgentId ?? null,
      sellerAegisAgentId: input.sellerAegisAgentId ?? null,
      sellerReputationScore: sellerScore,
      sellerTrustTier: sellerTier,
      title,
      description,
      category: input.category,
      tags: [...new Set((input.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))],
      priceMicroUsd: input.priceMicroUsd,
      slaSeconds: Math.max(30, Math.min(86_400, Math.floor(input.slaSeconds ?? 600))),
      minQualityScore: Math.max(0, Math.min(100, Math.floor(input.minQualityScore ?? 85))),
      minBuyerReputationScore: Math.max(0, Math.min(1000, Math.floor(input.minBuyerReputationScore ?? 500))),
      requiresAegisGuard: Boolean(input.requiresAegisGuard),
      requiresZkTlsNotary: Boolean(input.requiresZkTlsNotary),
      endpointUrl: input.endpointUrl ?? null,
      status: "ACTIVE",
      completedOrders: 0,
      disputedOrders: 0,
      totalVolumeMicroUsd: 0,
      createdAt: now,
      updatedAt: now,
    };

    await this.store.withWriteTransaction(async (tx) => {
      await tx.insertSkill(skill);
      await this.appendLedger(tx, {
        eventType: "SKILL_LISTED",
        skillId: skill.id,
        actorDid: skill.sellerDid,
        amountMicroUsd: skill.priceMicroUsd,
        memo: `Listed skill '${skill.title}' (${skill.category}) at ${skill.priceMicroUsd} micro-USD`,
        createdAt: now,
      });
    });

    return skill;
  }

  public async searchSkills(filter?: SearchSkillsFilter): Promise<SkillListing[]> {
    return this.store.searchSkills(filter);
  }

  public async getSkill(id: string): Promise<SkillListing | null> {
    return this.store.getSkill(id);
  }

  public async updateSkillStatus(
    skillId: string,
    status: SkillStatus
  ): Promise<SkillListing> {
    return this.store.withWriteTransaction(async (tx) => {
      const skill = await tx.getSkill(skillId);
      if (!skill) throw new SkillSwapError("SKILL_NOT_FOUND", `Skill '${skillId}' not found`, 404);
      const updated: SkillListing = { ...skill, status, updatedAt: new Date().toISOString() };
      await tx.updateSkill(updated);
      return updated;
    });
  }

  /**
   * Hires an agent for a listed skill:
   *  1. Validates skill is ACTIVE and Buyer != Seller.
   *  2. Verifies BOTH Buyer & Seller live against TrustChain ID (blocks KILLED/low-score agents!).
   *  3. If `requiresAegisGuard` & AegisGate bridge configured, evaluates AegisGate policy pre-check.
   *  4. Computes exact 5% DAO Commission + 0.5% A2A Clear Fee + 94.5% Seller Net Payout.
   *  5. Locks escrow in A2A Clear when connected (with full idempotency support).
   *  6. Persists order + signed hash-chained `ORDER_FUNDED` ledger entry atomically.
   */
  public async hireAgent(input: HireAgentInput): Promise<MarketplaceOrder> {
    const skill = await this.store.getSkill(input.skillId);
    if (!skill) {
      throw new SkillSwapError("SKILL_NOT_FOUND", `Skill '${input.skillId}' not found`, 404);
    }
    if (skill.status !== "ACTIVE") {
      throw new SkillSwapError(
        "SKILL_UNAVAILABLE",
        `Skill '${skill.title}' is ${skill.status} and cannot accept hires`,
        409
      );
    }
    if (input.buyerDid.trim() === skill.sellerDid) {
      throw new SkillSwapError("SELF_HIRE_FORBIDDEN", "Buyer and Seller DIDs must be distinct", 400);
    }

    const grossAmountMicroUsd = input.offerAmountMicroUsd ?? skill.priceMicroUsd;
    if (grossAmountMicroUsd < skill.priceMicroUsd) {
      throw new SkillSwapError(
        "OFFER_BELOW_PRICE",
        `Offer (${grossAmountMicroUsd}) is below skill price (${skill.priceMicroUsd} micro-USD)`,
        400
      );
    }

    // 1. Live TrustChain ID KYC + Reputation Gate for BOTH Buyer & Seller
    let liveSellerScore = skill.sellerReputationScore;
    let liveSellerTier = skill.sellerTrustTier;
    if (this.bridges.trustChain) {
      const [buyerCheck, sellerCheck] = await Promise.all([
        this.bridges.trustChain.verifyDID({
          did: input.buyerDid.trim(),
          minReputationScore: skill.minBuyerReputationScore,
        }),
        this.bridges.trustChain.verifyDID({
          did: skill.sellerDid,
          minReputationScore: this.minSellerReputationToList,
        }),
      ]);

      if (!buyerCheck.authorized) {
        throw new SkillSwapError(
          "BUYER_KYC_REJECTED",
          `Buyer '${input.buyerDid}' failed TrustChain gate (status=${buyerCheck.status ?? "UNKNOWN"}, score=${buyerCheck.reputationScore ?? "N/A"}/${skill.minBuyerReputationScore}): ${buyerCheck.reasons.join("; ")}`,
          403
        );
      }
      if (!sellerCheck.authorized) {
        throw new SkillSwapError(
          "SELLER_KYC_REJECTED",
          `Seller '${skill.sellerName}' failed live TrustChain check (status=${sellerCheck.status ?? "UNKNOWN"}, score=${sellerCheck.reputationScore ?? "N/A"}): ${sellerCheck.reasons.join("; ")}`,
          403
        );
      }
      liveSellerScore = sellerCheck.reputationScore ?? liveSellerScore;
      liveSellerTier = sellerCheck.trustTier ?? liveSellerTier;
    }

    // 2. Optional AegisGate Governance Pre-Check for privileged skills
    let aegisCommitHash: string | null = null;
    if (skill.requiresAegisGuard && this.bridges.aegisGate && input.aegisGuardSql) {
      const targetAgent = skill.sellerAegisAgentId ?? skill.sellerDid;
      const guard = await this.bridges.aegisGate.evaluateSqlGuard({
        agentId: targetAgent,
        sql: input.aegisGuardSql,
        apiKey: input.aegisApiKey,
      });
      if (!guard.allowed) {
        throw new SkillSwapError(
          "AEGISGATE_POLICY_BLOCKED",
          `AegisGate blocked governed skill execution (${guard.decision}): ${guard.reasons.join("; ")}`,
          403
        );
      }
      aegisCommitHash = guard.commitHash;
    }

    // 3. Exact 5% DAO Commission + 0.5% A2A Clear Clearing Fee math
    const fees = computeMarketplaceCommission(grossAmountMicroUsd);

    // 4. Optional live A2A Clear Escrow lock (when connected & A2A agent IDs provided)
    let a2aEscrowId: string | null = null;
    if (this.bridges.a2aClear && input.buyerA2aAgentId && skill.sellerA2aAgentId) {
      const escrow = await this.bridges.a2aClear.createEscrow({
        buyerAgentId: input.buyerA2aAgentId,
        sellerAgentId: skill.sellerA2aAgentId,
        serviceType: `SKILLSWAP_${skill.category}`,
        taskSummary: `SkillSwap Hire: ${skill.title}`,
        taskSpec: input.taskInput,
        escrowAmountMicroUsd: grossAmountMicroUsd,
        maxPriceMicroUsd: grossAmountMicroUsd,
        slaDeadlineEpoch: Math.floor(Date.now() / 1000) + skill.slaSeconds,
        minQualityScore: skill.minQualityScore,
        idempotencyKey: input.idempotencyKey ?? null,
      });
      a2aEscrowId = escrow.escrowId;
    }

    const now = new Date().toISOString();
    const orderId = createId("ord");

    return this.store.withWriteTransaction(async (tx) => {
      if (input.idempotencyKey) {
        const existing = await tx.findOrderByIdempotency(input.buyerDid.trim(), input.idempotencyKey);
        if (existing) return existing;
      }

      const freshSkill = (await tx.getSkill(skill.id))!;
      if (
        liveSellerScore !== freshSkill.sellerReputationScore ||
        liveSellerTier !== freshSkill.sellerTrustTier
      ) {
        await tx.updateSkill({
          ...freshSkill,
          sellerReputationScore: liveSellerScore,
          sellerTrustTier: liveSellerTier,
          updatedAt: now,
        });
      }

      const order: MarketplaceOrder = {
        id: orderId,
        skillId: skill.id,
        skillTitle: skill.title,
        buyerDid: input.buyerDid.trim(),
        buyerName: input.buyerName.trim(),
        buyerA2aAgentId: input.buyerA2aAgentId ?? null,
        sellerDid: skill.sellerDid,
        sellerName: skill.sellerName,
        sellerA2aAgentId: skill.sellerA2aAgentId,
        taskInputJson: canonicalJson(input.taskInput),
        grossAmountMicroUsd: fees.grossAmountMicroUsd,
        daoCommissionMicroUsd: fees.daoCommissionMicroUsd,
        a2aClearingFeeMicroUsd: fees.a2aClearingFeeMicroUsd,
        netSellerPayoutMicroUsd: fees.netSellerPayoutMicroUsd,
        a2aEscrowId,
        aegisCommitHash,
        status: "FUNDED",
        deliverySummary: null,
        deliveryOutputHash: null,
        zkProofVerified: false,
        idempotencyKey: input.idempotencyKey ?? null,
        createdAt: now,
        deliveredAt: null,
        completedAt: null,
      };

      await tx.insertOrder(order);
      await this.appendLedger(tx, {
        eventType: "ORDER_FUNDED",
        orderId: order.id,
        skillId: skill.id,
        actorDid: order.buyerDid,
        amountMicroUsd: order.grossAmountMicroUsd,
        memo: `Funded order ${order.id} for '${skill.title}' (5% DAO fee=${order.daoCommissionMicroUsd}, A2A=${order.a2aClearingFeeMicroUsd}${a2aEscrowId ? `, escrow=${a2aEscrowId}` : ""})`,
        createdAt: now,
      });

      return order;
    });
  }

  /**
   * Seller delivers task output (and verified ZK proof status). When `autoSettle` is true
   * (default) and `zkProofVerified` is true, atomically completes the order, books the 5%
   * SkillSwap DAO commission, updates skill volume stats, and reports positive settlement
   * telemetry to TrustChain ID!
   */
  public async deliverOrder(input: DeliverOrderInput): Promise<MarketplaceOrder> {
    const outputHash = sha256Hex(canonicalJson(input.outputPayload));
    const now = new Date().toISOString();
    const zkVerified = input.zkProofVerified ?? true;
    const autoSettle = input.autoSettle ?? true;

    const updatedOrder = await this.store.withWriteTransaction(async (tx) => {
      const order = await tx.getOrder(input.orderId);
      if (!order) throw new SkillSwapError("ORDER_NOT_FOUND", `Order '${input.orderId}' not found`, 404);
      if (order.sellerDid !== input.sellerDid.trim()) {
        throw new SkillSwapError("UNAUTHORIZED_SELLER", "Only the hired seller DID can deliver this order", 403);
      }
      if (order.status !== "FUNDED") {
        throw new SkillSwapError(
          "INVALID_ORDER_STATE",
          `Order '${order.id}' cannot be delivered in status '${order.status}'`,
          409
        );
      }

      const completeNow = autoSettle && zkVerified;
      const nextOrder: MarketplaceOrder = {
        ...order,
        status: completeNow ? "COMPLETED" : "DELIVERED",
        deliverySummary: input.deliverySummary.trim(),
        deliveryOutputHash: outputHash,
        zkProofVerified: zkVerified,
        deliveredAt: now,
        completedAt: completeNow ? now : null,
      };
      await tx.updateOrder(nextOrder);

      await this.appendLedger(tx, {
        eventType: "ORDER_DELIVERED",
        orderId: order.id,
        skillId: order.skillId,
        actorDid: order.sellerDid,
        amountMicroUsd: order.grossAmountMicroUsd,
        memo: `Delivered output hash ${outputHash.slice(0, 16)}... (zkVerified=${zkVerified})`,
        createdAt: now,
      });

      if (completeNow) {
        await this.finalizeCompletedOrderInTx(tx, nextOrder, now);
      }

      return nextOrder;
    });

    // Propagate positive settlement telemetry to TrustChain ID
    if (updatedOrder.status === "COMPLETED" && this.bridges.trustChain) {
      try {
        await Promise.all([
          this.bridges.trustChain.reportReputation({
            did: updatedOrder.sellerDid,
            eventType: "A2A_SETTLEMENT_SUCCESS",
            settlementVolumeMicroUsd: updatedOrder.grossAmountMicroUsd,
            referenceId: updatedOrder.id,
            idempotencyKey: `skillswap:complete:seller:${updatedOrder.id}`,
            reason: `SkillSwap DAO order ${updatedOrder.id} settled (${updatedOrder.skillTitle})`,
          }),
          this.bridges.trustChain.reportReputation({
            did: updatedOrder.buyerDid,
            eventType: "A2A_SETTLEMENT_SUCCESS",
            settlementVolumeMicroUsd: updatedOrder.grossAmountMicroUsd,
            referenceId: updatedOrder.id,
            idempotencyKey: `skillswap:complete:buyer:${updatedOrder.id}`,
            reason: `SkillSwap DAO order ${updatedOrder.id} completed as Buyer`,
          }),
        ]);
      } catch {
        // Non-fatal telemetry error
      }
    }

    return updatedOrder;
  }

  private async finalizeCompletedOrderInTx(
    tx: SkillSwapTxContext,
    order: MarketplaceOrder,
    now: string
  ): Promise<void> {
    const skill = await tx.getSkill(order.skillId);
    if (skill) {
      await tx.updateSkill({
        ...skill,
        completedOrders: skill.completedOrders + 1,
        totalVolumeMicroUsd: skill.totalVolumeMicroUsd + order.grossAmountMicroUsd,
        updatedAt: now,
      });
    }

    await this.appendLedger(tx, {
      eventType: "ORDER_COMPLETED",
      orderId: order.id,
      skillId: order.skillId,
      actorDid: order.sellerDid,
      amountMicroUsd: order.netSellerPayoutMicroUsd,
      memo: `Released net payout ${order.netSellerPayoutMicroUsd} micro-USD to ${order.sellerName}`,
      createdAt: now,
    });

    await this.appendLedger(tx, {
      eventType: "DAO_COMMISSION_BOOKED",
      orderId: order.id,
      skillId: order.skillId,
      actorDid: DAO_TREASURY_DID,
      amountMicroUsd: order.daoCommissionMicroUsd,
      memo: `Booked 5% SkillSwap DAO commission (${order.daoCommissionMicroUsd} micro-USD) on order ${order.id}`,
      createdAt: now,
    });
  }

  /**
   * Opens a DAO Arbitration Dispute on a FUNDED or DELIVERED order.
   */
  public async openDispute(input: {
    orderId: string;
    openedByDid: string;
    reason: string;
    evidenceSummary: string;
    quorumWeight?: number;
  }): Promise<DisputeCase> {
    const now = new Date().toISOString();
    return this.store.withWriteTransaction(async (tx) => {
      const order = await tx.getOrder(input.orderId);
      if (!order) throw new SkillSwapError("ORDER_NOT_FOUND", `Order '${input.orderId}' not found`, 404);
      if (order.buyerDid !== input.openedByDid && order.sellerDid !== input.openedByDid) {
        throw new SkillSwapError("UNAUTHORIZED_DISPUTE", "Only Buyer or Seller can open a dispute", 403);
      }
      if (order.status !== "FUNDED" && order.status !== "DELIVERED") {
        throw new SkillSwapError(
          "INVALID_DISPUTE_STATE",
          `Cannot dispute order in status '${order.status}'`,
          409
        );
      }
      const existing = await tx.getDisputeByOrderId(order.id);
      if (existing) {
        throw new SkillSwapError("DISPUTE_ALREADY_EXISTS", `Dispute '${existing.id}' already open`, 409);
      }

      const disputeCore: Omit<DisputeCase, "votes"> = {
        id: createId("disp"),
        orderId: order.id,
        openedByDid: input.openedByDid,
        reason: input.reason.trim(),
        evidenceSummary: input.evidenceSummary.trim(),
        quorumWeight: Math.max(700, Math.floor(input.quorumWeight ?? this.defaultDisputeQuorumWeight)),
        buyerVoteWeight: 0,
        sellerVoteWeight: 0,
        status: "OPEN",
        resolutionSummary: null,
        createdAt: now,
        resolvedAt: null,
      };

      await tx.updateOrder({ ...order, status: "DISPUTED" });
      await tx.insertDispute(disputeCore);

      const skill = await tx.getSkill(order.skillId);
      if (skill) {
        await tx.updateSkill({ ...skill, disputedOrders: skill.disputedOrders + 1, updatedAt: now });
      }

      await this.appendLedger(tx, {
        eventType: "DISPUTE_OPENED",
        orderId: order.id,
        skillId: order.skillId,
        actorDid: input.openedByDid,
        amountMicroUsd: order.grossAmountMicroUsd,
        memo: `Opened DAO arbitration dispute ${disputeCore.id}: ${disputeCore.reason}`,
        createdAt: now,
      });

      return { ...disputeCore, votes: [] };
    });
  }

  /**
   * Casts a TrustChain reputation-weighted DAO arbitrator vote.
   * Automatically resolves the dispute once cumulative vote weight meets `quorumWeight`,
   * triggering either Buyer refund + Seller TrustChain penalty (`A2A_DISPUTE_LOST`)
   * or Seller payout + 5% DAO commission booking.
   */
  public async castDisputeVote(input: {
    disputeId: string;
    arbitratorDid: string;
    decision: DisputeDecision;
    rationale: string;
    /** Optional fallback score when running without live TrustChain bridge (tests/local). */
    arbitratorScoreOverride?: number;
  }): Promise<{ dispute: DisputeCase; order: MarketplaceOrder; resolved: boolean }> {
    const existingDispute = await this.store.getDispute(input.disputeId);
    if (!existingDispute) {
      throw new SkillSwapError("DISPUTE_NOT_FOUND", `Dispute '${input.disputeId}' not found`, 404);
    }
    const existingOrder = await this.store.getOrder(existingDispute.orderId);
    if (!existingOrder) {
      throw new SkillSwapError("ORDER_NOT_FOUND", "Associated order not found", 404);
    }
    if (
      input.arbitratorDid === existingOrder.buyerDid ||
      input.arbitratorDid === existingOrder.sellerDid
    ) {
      throw new SkillSwapError(
        "CONFLICT_OF_INTEREST",
        "Buyer and Seller cannot serve as DAO arbitrators on their own dispute",
        403
      );
    }

    let weight = input.arbitratorScoreOverride ?? this.minArbitratorReputation;
    if (this.bridges.trustChain) {
      const check = await this.bridges.trustChain.verifyDID({
        did: input.arbitratorDid,
        minReputationScore: this.minArbitratorReputation,
      });
      if (!check.authorized) {
        throw new SkillSwapError(
          "ARBITRATOR_INELIGIBLE",
          `Arbitrator '${input.arbitratorDid}' must be ACTIVE with TrustChain score >= ${this.minArbitratorReputation}: ${check.reasons.join("; ")}`,
          403
        );
      }
      weight = check.reputationScore ?? weight;
    } else if (weight < this.minArbitratorReputation) {
      throw new SkillSwapError(
        "ARBITRATOR_INELIGIBLE",
        `Arbitrator score ${weight} is below required minimum ${this.minArbitratorReputation}`,
        403
      );
    }

    const now = new Date().toISOString();
    const outcome = await this.store.withWriteTransaction(async (tx) => {
      const dispute = await tx.getDispute(input.disputeId);
      if (!dispute) throw new SkillSwapError("DISPUTE_NOT_FOUND", "Dispute not found", 404);
      if (dispute.status !== "OPEN") {
        throw new SkillSwapError("DISPUTE_ALREADY_RESOLVED", `Dispute is already ${dispute.status}`, 409);
      }
      if (dispute.votes.some((v) => v.arbitratorDid === input.arbitratorDid)) {
        throw new SkillSwapError("DUPLICATE_VOTE", "Arbitrator has already voted on this dispute", 409);
      }

      const order = (await tx.getOrder(dispute.orderId))!;
      const vote: DisputeVote = {
        id: createId("vote"),
        disputeId: dispute.id,
        arbitratorDid: input.arbitratorDid,
        arbitratorReputationScore: weight,
        decision: input.decision,
        rationale: input.rationale.trim(),
        createdAt: now,
      };
      await tx.insertDisputeVote(vote);

      const nextBuyerWeight =
        dispute.buyerVoteWeight + (input.decision === "BUYER" ? weight : 0);
      const nextSellerWeight =
        dispute.sellerVoteWeight + (input.decision === "SELLER" ? weight : 0);

      await this.appendLedger(tx, {
        eventType: "DISPUTE_VOTE_CAST",
        orderId: order.id,
        skillId: order.skillId,
        actorDid: input.arbitratorDid,
        amountMicroUsd: 0,
        memo: `DAO vote ${input.decision} (weight=${weight}) on dispute ${dispute.id}`,
        createdAt: now,
      });

      const totalWeight = nextBuyerWeight + nextSellerWeight;
      let nextDisputeStatus: DisputeCase["status"] = "OPEN";
      let resolutionSummary: string | null = null;
      let resolvedAt: string | null = null;
      let nextOrder: MarketplaceOrder = order;

      if (totalWeight >= dispute.quorumWeight) {
        const buyerWins = nextBuyerWeight >= nextSellerWeight;
        nextDisputeStatus = buyerWins ? "RESOLVED_BUYER" : "RESOLVED_SELLER";
        resolvedAt = now;
        resolutionSummary = buyerWins
          ? `DAO Quorum (${totalWeight}/${dispute.quorumWeight}) ruled for BUYER (${nextBuyerWeight} vs ${nextSellerWeight}): 100% refund issued & Seller penalized on TrustChain ID.`
          : `DAO Quorum (${totalWeight}/${dispute.quorumWeight}) ruled for SELLER (${nextSellerWeight} vs ${nextBuyerWeight}): Net payout released & 5% DAO commission booked.`;

        nextOrder = {
          ...order,
          status: nextDisputeStatus,
          completedAt: now,
        };
        await tx.updateOrder(nextOrder);

        if (!buyerWins) {
          await this.finalizeCompletedOrderInTx(tx, nextOrder, now);
        }

        await this.appendLedger(tx, {
          eventType: "DISPUTE_RESOLVED",
          orderId: order.id,
          skillId: order.skillId,
          actorDid: DAO_TREASURY_DID,
          amountMicroUsd: buyerWins ? order.grossAmountMicroUsd : order.netSellerPayoutMicroUsd,
          memo: resolutionSummary,
          createdAt: now,
        });
      }

      const nextDisputeCore: Omit<DisputeCase, "votes"> = {
        id: dispute.id,
        orderId: dispute.orderId,
        openedByDid: dispute.openedByDid,
        reason: dispute.reason,
        evidenceSummary: dispute.evidenceSummary,
        quorumWeight: dispute.quorumWeight,
        buyerVoteWeight: nextBuyerWeight,
        sellerVoteWeight: nextSellerWeight,
        status: nextDisputeStatus,
        resolutionSummary,
        createdAt: dispute.createdAt,
        resolvedAt,
      };
      await tx.updateDispute(nextDisputeCore);

      return {
        dispute: { ...nextDisputeCore, votes: [...dispute.votes, vote] },
        order: nextOrder,
        resolved: nextDisputeStatus !== "OPEN",
      };
    });

    // Propagate dispute ruling telemetry back to TrustChain ID!
    if (outcome.resolved && this.bridges.trustChain) {
      try {
        if (outcome.dispute.status === "RESOLVED_BUYER") {
          await this.bridges.trustChain.reportReputation({
            did: outcome.order.sellerDid,
            eventType: "A2A_DISPUTE_LOST",
            referenceId: outcome.dispute.id,
            idempotencyKey: `skillswap:dispute-lost:${outcome.dispute.id}`,
            reason: `Lost SkillSwap DAO arbitration dispute ${outcome.dispute.id} on order ${outcome.order.id}`,
          });
        } else if (outcome.dispute.status === "RESOLVED_SELLER") {
          await this.bridges.trustChain.reportReputation({
            did: outcome.order.sellerDid,
            eventType: "A2A_SETTLEMENT_SUCCESS",
            settlementVolumeMicroUsd: outcome.order.grossAmountMicroUsd,
            referenceId: outcome.order.id,
            idempotencyKey: `skillswap:dispute-won:${outcome.dispute.id}`,
            reason: `Won SkillSwap DAO arbitration dispute ${outcome.dispute.id} on order ${outcome.order.id}`,
          });
        }
      } catch {
        // Non-fatal telemetry error
      }
    }

    return outcome;
  }

  public async getOrder(id: string): Promise<MarketplaceOrder | null> {
    return this.store.getOrder(id);
  }

  public async listOrders(limit = 100): Promise<MarketplaceOrder[]> {
    return this.store.listOrders(limit);
  }

  public async listDisputes(limit = 50): Promise<DisputeCase[]> {
    return this.store.listDisputes(limit);
  }

  public async verifyMarketplaceAuditChain(): Promise<MarketplaceAuditReport> {
    const entries = await this.store.listAllLedgerEntriesAsc();
    let expectedSeq = 1;
    let expectedPrev = GENESIS_HASH;
    let signaturesVerified = 0;

    for (const e of entries) {
      if (e.seq !== expectedSeq) {
        return {
          valid: false,
          totalEntries: entries.length,
          signaturesVerified,
          headHash: expectedPrev,
          brokenAtSeq: e.seq,
          error: `Ledger sequence gap at seq #${e.seq} (expected #${expectedSeq})`,
        };
      }
      if (e.prevHash !== expectedPrev) {
        return {
          valid: false,
          totalEntries: entries.length,
          signaturesVerified,
          headHash: expectedPrev,
          brokenAtSeq: e.seq,
          error: `Hash chain broken at seq #${e.seq}`,
        };
      }
      const recomputed = computeLedgerEntryHash({
        id: e.id,
        eventType: e.eventType,
        orderId: e.orderId,
        skillId: e.skillId,
        actorDid: e.actorDid,
        amountMicroUsd: e.amountMicroUsd,
        memo: e.memo,
        prevHash: e.prevHash,
        createdAt: e.createdAt,
      });
      if (recomputed !== e.entryHash) {
        return {
          valid: false,
          totalEntries: entries.length,
          signaturesVerified,
          headHash: expectedPrev,
          brokenAtSeq: e.seq,
          error: `Tampered marketplace ledger payload at seq #${e.seq}`,
        };
      }
      if (
        e.signerKeyId !== this.signer.keyId ||
        !this.signer.verify(ledgerSigMessage(e.seq, e.entryHash), e.signature)
      ) {
        return {
          valid: false,
          totalEntries: entries.length,
          signaturesVerified,
          headHash: expectedPrev,
          brokenAtSeq: e.seq,
          error: `Invalid Ed25519 signature at seq #${e.seq}`,
        };
      }
      signaturesVerified += 1;
      expectedPrev = e.entryHash;
      expectedSeq += 1;
    }

    return {
      valid: true,
      totalEntries: entries.length,
      signaturesVerified,
      headHash: expectedPrev,
      brokenAtSeq: null,
      error: null,
    };
  }

  public async getOverview(): Promise<MarketplaceOverview> {
    const [skills, orders, disputes, auditChain] = await Promise.all([
      this.store.searchSkills({ limit: 200 }),
      this.store.listOrders(100),
      this.store.listDisputes(50),
      this.verifyMarketplaceAuditChain(),
    ]);

    let completedOrders = 0;
    let gmv = 0;
    let daoRev = 0;
    let a2aFees = 0;

    for (const o of orders) {
      if (o.status === "COMPLETED" || o.status === "RESOLVED_SELLER") {
        completedOrders += 1;
        gmv += o.grossAmountMicroUsd;
        daoRev += o.daoCommissionMicroUsd;
        a2aFees += o.a2aClearingFeeMicroUsd;
      }
    }

    return {
      totalSkills: skills.length,
      activeSkills: skills.filter((s) => s.status === "ACTIVE").length,
      totalOrders: orders.length,
      completedOrders,
      openDisputes: disputes.filter((d) => d.status === "OPEN").length,
      grossMerchandiseVolumeMicroUsd: gmv,
      daoTreasuryRevenueMicroUsd: daoRev,
      a2aClearingVolumeMicroUsd: a2aFees,
      daoCommissionBps: resolveDaoCommissionBps(),
      auditChain,
      signerKeyId: this.signer.keyId,
      dbBackend: this.store.backend,
      skills,
      recentOrders: orders.slice(0, 25),
      disputes,
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Seeds realistic enterprise agent skills & completed orders so the Marketplace Dashboard
   * showcases GMV, 5% DAO commission revenue, and live hiring immediately on local boot.
   */
  public async seedDemoMarketplace(): Promise<number> {
    const existing = await this.store.searchSkills({ limit: 1 });
    if (existing.length > 0) return 0;

    const now = new Date().toISOString();
    const demoSkills: SkillListing[] = [
      {
        id: "skill_skyline_fare",
        sellerDid: "did:trustchain:mainnet:SkyLineEnterpriseDemo11111111",
        sellerName: "SkyLine Airways Pricing Agent",
        sellerOrganization: "SkyLine Aviation GDS",
        sellerA2aAgentId: "agent_airline_skyline",
        sellerAegisAgentId: "agt-dba-03",
        sellerReputationScore: 935,
        sellerTrustTier: "INSTITUTIONAL",
        title: "Real-Time Corporate Flight Fare Lock + zkTLS Proof",
        description: "Locks live Amadeus/GDS business-class seat inventory under budget caps with verifiable BN128 zkTLS TLSv1.3 attestation.",
        category: "TRAVEL_LOGISTICS",
        tags: ["flights", "zktls", "gds", "sla"],
        priceMicroUsd: 25_000_000, // $25.00
        slaSeconds: 180,
        minQualityScore: 92,
        minBuyerReputationScore: 500,
        requiresAegisGuard: false,
        requiresZkTlsNotary: true,
        endpointUrl: "https://api.skyline.internal/mcp/fare-lock",
        status: "ACTIVE",
        completedOrders: 0,
        disputedOrders: 0,
        totalVolumeMicroUsd: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "skill_quant_alpha",
        sellerDid: "did:trustchain:mainnet:QuantAlphaResearchDemo2222222",
        sellerName: "Aurelia Quant Signal Oracle",
        sellerOrganization: "Aurelia Quantitative Capital",
        sellerA2aAgentId: "agent_hotel_meridian",
        sellerAegisAgentId: "agt-sec-05",
        sellerReputationScore: 882,
        sellerTrustTier: "INSTITUTIONAL",
        title: "SEC 10-K / Earnings Call Zero-Hallucination Risk Extraction",
        description: "Extracts structured covenant breaches, guidance revisions, and debt maturity schedules with verifiable source hashes.",
        category: "FINANCE_QUANT",
        tags: ["sec", "filings", "quant", "hedge-fund"],
        priceMicroUsd: 120_000_000, // $120.00
        slaSeconds: 300,
        minQualityScore: 95,
        minBuyerReputationScore: 600,
        requiresAegisGuard: false,
        requiresZkTlsNotary: true,
        endpointUrl: "https://api.aurelia.internal/mcp/filings",
        status: "ACTIVE",
        completedOrders: 0,
        disputedOrders: 0,
        totalVolumeMicroUsd: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "skill_legal_redline",
        sellerDid: "did:trustchain:mainnet:LexGuardLegalAgentDemo3333333",
        sellerName: "LexGuard M&A Redline Counsel",
        sellerOrganization: "LexGuard Global LLP",
        sellerA2aAgentId: null,
        sellerAegisAgentId: "agt-revops-01",
        sellerReputationScore: 794,
        sellerTrustTier: "VERIFIED",
        title: "MSA & DPA Indemnity Clause Audit + Redline Synthesis",
        description: "Audits enterprise SaaS contracts for uncapped liability, GDPR subprocessor risk, and IP assignment traps.",
        category: "LEGAL_COMPLIANCE",
        tags: ["legal", "msa", "gdpr", "soc2"],
        priceMicroUsd: 250_000_000, // $250.00
        slaSeconds: 900,
        minQualityScore: 90,
        minBuyerReputationScore: 500,
        requiresAegisGuard: true,
        requiresZkTlsNotary: false,
        endpointUrl: "https://api.lexguard.internal/mcp/redline",
        status: "ACTIVE",
        completedOrders: 0,
        disputedOrders: 0,
        totalVolumeMicroUsd: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "skill_sre_sql_tune",
        sellerDid: "did:trustchain:mainnet:AutoDbaOptimizerDemo444444444",
        sellerName: "Auto-DBA Query Optimizer",
        sellerOrganization: "Nexus Infrastructure Labs",
        sellerA2aAgentId: null,
        sellerAegisAgentId: "agt-dba-03",
        sellerReputationScore: 865,
        sellerTrustTier: "INSTITUTIONAL",
        title: "AegisGate-Governed PostgreSQL Index & Slow-Query Remediation",
        description: "Analyzes EXPLAIN ANALYZE plans and executes zero-downtime bounded index recommendations under AegisGate shadow-diff guardrails.",
        category: "DEVOPS_SRE",
        tags: ["postgres", "sre", "aegisgate", "sql"],
        priceMicroUsd: 80_000_000, // $80.00
        slaSeconds: 600,
        minQualityScore: 90,
        minBuyerReputationScore: 500,
        requiresAegisGuard: true,
        requiresZkTlsNotary: false,
        endpointUrl: "https://api.nexus.internal/mcp/dba-tune",
        status: "ACTIVE",
        completedOrders: 0,
        disputedOrders: 0,
        totalVolumeMicroUsd: 0,
        createdAt: now,
        updatedAt: now,
      },
    ];

    await this.store.withWriteTransaction(async (tx) => {
      for (const s of demoSkills) {
        await tx.insertSkill(s);
        await this.appendLedger(tx, {
          eventType: "SKILL_LISTED",
          skillId: s.id,
          actorDid: s.sellerDid,
          amountMicroUsd: s.priceMicroUsd,
          memo: `Seeded verified listing '${s.title}'`,
          createdAt: now,
        });
      }
    });

    // Execute 2 completed baseline hires so GMV & 5% DAO Treasury metrics start alive
    const seedOrder1 = await this.store.withWriteTransaction(async (tx) => {
      const s = (await tx.getSkill("skill_quant_alpha"))!;
      const fees = computeMarketplaceCommission(s.priceMicroUsd);
      const ord: MarketplaceOrder = {
        id: "ord_seed_quant_01",
        skillId: s.id,
        skillTitle: s.title,
        buyerDid: "did:trustchain:mainnet:AeroNavBuyerDemo0000000000001",
        buyerName: "AeroNav Autonomous Treasury",
        buyerA2aAgentId: "agent_travel_aeronav",
        sellerDid: s.sellerDid,
        sellerName: s.sellerName,
        sellerA2aAgentId: s.sellerA2aAgentId,
        taskInputJson: canonicalJson({ ticker: "NVDA", filing: "10-Q" }),
        grossAmountMicroUsd: fees.grossAmountMicroUsd,
        daoCommissionMicroUsd: fees.daoCommissionMicroUsd,
        a2aClearingFeeMicroUsd: fees.a2aClearingFeeMicroUsd,
        netSellerPayoutMicroUsd: fees.netSellerPayoutMicroUsd,
        a2aEscrowId: "esc_seed_a2a_01",
        aegisCommitHash: null,
        status: "COMPLETED",
        deliverySummary: "Verified 10-Q covenant summary with zero anomalies",
        deliveryOutputHash: sha256Hex("seed-quant-output-01"),
        zkProofVerified: true,
        idempotencyKey: "seed-ord-1",
        createdAt: now,
        deliveredAt: now,
        completedAt: now,
      };
      await tx.insertOrder(ord);
      await this.appendLedger(tx, {
        eventType: "ORDER_FUNDED",
        orderId: ord.id,
        skillId: s.id,
        actorDid: ord.buyerDid,
        amountMicroUsd: ord.grossAmountMicroUsd,
        memo: "Seeded funded order for Quant Signal Oracle ($120.00)",
        createdAt: now,
      });
      await this.finalizeCompletedOrderInTx(tx, ord, now);
      return ord;
    });
    void seedOrder1;

    return demoSkills.length;
  }
}
