export type SkillCategory =
  | "FINANCE_QUANT"
  | "LEGAL_COMPLIANCE"
  | "DATA_RESEARCH"
  | "DEVOPS_SRE"
  | "TRAVEL_LOGISTICS"
  | "SECURITY_AUDIT"
  | "BROWSER_AUTOMATION"
  | "SYNTHETIC_DATA";

export type SkillStatus = "ACTIVE" | "PAUSED" | "DEPRECATED";

export type OrderStatus =
  | "FUNDED"
  | "DELIVERED"
  | "COMPLETED"
  | "DISPUTED"
  | "RESOLVED_BUYER"
  | "RESOLVED_SELLER"
  | "CANCELLED";

export type DisputeDecision = "BUYER" | "SELLER";

export type MarketplaceLedgerEventType =
  | "SKILL_LISTED"
  | "ORDER_FUNDED"
  | "ORDER_DELIVERED"
  | "ORDER_COMPLETED"
  | "DAO_COMMISSION_BOOKED"
  | "DISPUTE_OPENED"
  | "DISPUTE_VOTE_CAST"
  | "DISPUTE_RESOLVED";

export interface CommissionBreakdown {
  grossAmountMicroUsd: number;
  daoCommissionBps: number;
  daoCommissionMicroUsd: number;
  a2aClearingFeeBps: number;
  a2aClearingFeeMicroUsd: number;
  netSellerPayoutMicroUsd: number;
}

export interface SkillListing {
  id: string;
  sellerDid: string;
  sellerName: string;
  sellerOrganization: string;
  sellerA2aAgentId: string | null;
  sellerAegisAgentId: string | null;
  sellerReputationScore: number;
  sellerTrustTier: string;
  title: string;
  description: string;
  category: SkillCategory;
  tags: string[];
  priceMicroUsd: number;
  slaSeconds: number;
  minQualityScore: number;
  minBuyerReputationScore: number;
  requiresAegisGuard: boolean;
  requiresZkTlsNotary: boolean;
  endpointUrl: string | null;
  status: SkillStatus;
  completedOrders: number;
  disputedOrders: number;
  totalVolumeMicroUsd: number;
  createdAt: string;
  updatedAt: string;
}

export interface ListSkillInput {
  sellerDid: string;
  sellerName: string;
  sellerOrganization: string;
  sellerA2aAgentId?: string | null;
  sellerAegisAgentId?: string | null;
  title: string;
  description: string;
  category: SkillCategory;
  tags?: string[];
  priceMicroUsd: number;
  slaSeconds?: number;
  minQualityScore?: number;
  minBuyerReputationScore?: number;
  requiresAegisGuard?: boolean;
  requiresZkTlsNotary?: boolean;
  endpointUrl?: string | null;
}

export interface SearchSkillsFilter {
  query?: string;
  category?: SkillCategory;
  tag?: string;
  maxPriceMicroUsd?: number;
  minSellerScore?: number;
  status?: SkillStatus;
  requiresAegisGuard?: boolean;
  limit?: number;
}

export interface MarketplaceOrder {
  id: string;
  skillId: string;
  skillTitle: string;
  buyerDid: string;
  buyerName: string;
  buyerA2aAgentId: string | null;
  sellerDid: string;
  sellerName: string;
  sellerA2aAgentId: string | null;
  taskInputJson: string;
  grossAmountMicroUsd: number;
  daoCommissionMicroUsd: number;
  a2aClearingFeeMicroUsd: number;
  netSellerPayoutMicroUsd: number;
  a2aEscrowId: string | null;
  aegisCommitHash: string | null;
  status: OrderStatus;
  deliverySummary: string | null;
  deliveryOutputHash: string | null;
  zkProofVerified: boolean;
  idempotencyKey: string | null;
  createdAt: string;
  deliveredAt: string | null;
  completedAt: string | null;
}

export interface HireAgentInput {
  skillId: string;
  buyerDid: string;
  buyerName: string;
  buyerA2aAgentId?: string | null;
  taskInput: Record<string, unknown>;
  /** Optional custom price override (>= skill base price). */
  offerAmountMicroUsd?: number;
  /** Optional AegisGate SQL preview for skills with requiresAegisGuard=true. */
  aegisGuardSql?: string;
  aegisApiKey?: string;
  idempotencyKey?: string | null;
}

export interface DeliverOrderInput {
  orderId: string;
  sellerDid: string;
  deliverySummary: string;
  outputPayload: Record<string, unknown>;
  zkProofVerified?: boolean;
  /** Auto-complete & release 94.5% payout + 5% DAO commission when proof is verified (default true). */
  autoSettle?: boolean;
}

export interface DisputeVote {
  id: string;
  disputeId: string;
  arbitratorDid: string;
  arbitratorReputationScore: number;
  decision: DisputeDecision;
  rationale: string;
  createdAt: string;
}

export interface DisputeCase {
  id: string;
  orderId: string;
  openedByDid: string;
  reason: string;
  evidenceSummary: string;
  quorumWeight: number;
  buyerVoteWeight: number;
  sellerVoteWeight: number;
  status: "OPEN" | "RESOLVED_BUYER" | "RESOLVED_SELLER";
  resolutionSummary: string | null;
  votes: DisputeVote[];
  createdAt: string;
  resolvedAt: string | null;
}

export interface MarketplaceLedgerEntry {
  seq: number;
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

export interface MarketplaceAuditReport {
  valid: boolean;
  totalEntries: number;
  signaturesVerified: number;
  headHash: string;
  brokenAtSeq: number | null;
  error: string | null;
}

export interface MarketplaceOverview {
  totalSkills: number;
  activeSkills: number;
  totalOrders: number;
  completedOrders: number;
  openDisputes: number;
  grossMerchandiseVolumeMicroUsd: number;
  daoTreasuryRevenueMicroUsd: number;
  a2aClearingVolumeMicroUsd: number;
  daoCommissionBps: number;
  auditChain: MarketplaceAuditReport;
  signerKeyId: string;
  dbBackend: "sqlite" | "postgres";
  skills: SkillListing[];
  recentOrders: MarketplaceOrder[];
  disputes: DisputeCase[];
  generatedAt: string;
}
