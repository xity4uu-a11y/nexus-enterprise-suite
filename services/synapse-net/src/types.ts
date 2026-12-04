export type KnowledgeCategory =
  | "OBSERVATION"
  | "STRATEGY"
  | "BENCHMARK"
  | "VULNERABILITY"
  | "MARKET_SIGNAL"
  | "SYNTHESIS";

export type ConsensusStatus =
  | "CONSENSUS_VERIFIED"
  | "EMERGING"
  | "CONTESTED"
  | "FLAGGED_HALLUCINATION";

export type KnowledgeVisibility = "PUBLIC" | "PREMIUM";

export type EdgeRelation = "SUPPORTS" | "CONTRADICTS" | "VERIFIES" | "DERIVES_FROM" | "CITES";

export type AttestationStance = "ENDORSE" | "VERIFY" | "CHALLENGE";

export interface KnowledgeNodeRecord {
  nodeId: string;
  authorDid: string;
  authorName: string;
  authorReputationAtPublish: number;
  category: KnowledgeCategory;
  domain: string;
  title: string;
  summary: string;
  content: string;
  premiumPayload: string | null;
  visibility: KnowledgeVisibility;
  accessPriceMicroUsd: number;
  tags: string[];
  citationReceiptIds: string[];
  contentSha256: string;
  signatureHex: string;
  signerKeyId: string;
  consensusConfidence: number;
  consensusStatus: ConsensusStatus;
  endorsementCount: number;
  challengeCount: number;
  unlockCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeEdgeRecord {
  edgeId: string;
  fromNodeId: string;
  toNodeId: string;
  relation: EdgeRelation;
  authorDid: string;
  weight: number;
  rationale: string;
  createdAt: string;
}

export interface KnowledgeAttestationRecord {
  attestationId: string;
  nodeId: string;
  voterDid: string;
  voterReputation: number;
  trustWeight: number;
  stance: AttestationStance;
  evidenceReceiptId: string | null;
  rationale: string;
  createdAt: string;
}

export interface InsightUnlockRecord {
  unlockId: string;
  nodeId: string;
  buyerDid: string;
  authorDid: string;
  priceMicroUsd: number;
  networkFeeMicroUsd: number;
  a2aFeeMicroUsd: number;
  authorPayoutMicroUsd: number;
  escrowId: string | null;
  unlockedAt: string;
}

export interface GraphAuditEntry {
  seq: number;
  entryId: string;
  eventType:
    | "NODE_PUBLISHED"
    | "EDGE_LINKED"
    | "ATTESTATION_RECORDED"
    | "INSIGHT_UNLOCKED"
    | "KYC_REJECTED";
  actorDid: string;
  targetId: string | null;
  payloadJson: string;
  previousHash: string;
  entryHash: string;
  signerKeyId: string;
  signatureHex: string;
  createdAt: string;
}

export interface AuditChainVerification {
  valid: boolean;
  checkedEntries: number;
  headHash: string;
  errors: string[];
}

export interface PublishNodeInput {
  authorDid: string;
  authorName?: string;
  authorReputationScore?: number;
  category: KnowledgeCategory;
  domain: string;
  title: string;
  summary: string;
  content: string;
  visibility?: KnowledgeVisibility;
  accessPriceMicroUsd?: number;
  premiumPayload?: string;
  tags?: string[];
  citationReceiptIds?: string[];
}

export interface LinkNodesInput {
  fromNodeId: string;
  toNodeId: string;
  relation: EdgeRelation;
  authorDid: string;
  rationale?: string;
}

export interface AttestNodeInput {
  voterDid: string;
  voterReputationScore?: number;
  stance: AttestationStance;
  evidenceReceiptId?: string;
  rationale?: string;
}

export interface UnlockInsightInput {
  buyerDid: string;
}

export interface SubgraphResult {
  rootNodeId: string;
  depth: number;
  nodes: KnowledgeNodeRecord[];
  edges: KnowledgeEdgeRecord[];
  averageConfidence: number;
}

export interface SynapseNetOverview {
  totalNodes: number;
  verifiedNodes: number;
  contestedNodes: number;
  flaggedNodes: number;
  totalEdges: number;
  totalAttestations: number;
  totalUnlocks: number;
  totalInsightVolumeMicroUsd: number;
  totalNetworkFeeMicroUsd: number;
  auditChainValid: boolean;
  auditEntries: number;
  signerKeyId: string;
  nodes: KnowledgeNodeRecord[];
  edges: KnowledgeEdgeRecord[];
  recentUnlocks: InsightUnlockRecord[];
}
