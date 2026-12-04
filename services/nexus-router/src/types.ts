import type { SupportedUsdcChain, UsdcPayoutReceipt, UsdcTreasuryLedgerSummary } from "./usdc-treasury";

export interface NodeGeoLocation {
  region: string;
  country: string;
  city: string;
  lat: number;
  lon: number;
}

export interface NodeRegistrationPayload {
  nodeDid: string;
  publicKeyHex: string;
  endpointUrl: string;
  geo: NodeGeoLocation;
  capabilities: string[];
  collateralBondAddress: string;
  collateralBondMicroUsd: number;
  popaProofHash: string;
  maxConcurrency: number;
  registeredAtEpoch: number;
  signatureHex: string;
}

export interface NodeHeartbeatPayload {
  nodeDid: string;
  timestampEpoch: number;
  activeLoad: number;
  maxConcurrency: number;
  uptimeSeconds: number;
  avgLatencyMs: number;
  signatureHex: string;
}

export interface ZkTlsAttestationProof {
  protocol: "groth16-zktls-v1";
  curve: "bn128";
  targetOrigin: string;
  tlsCipherSuite: string;
  tlsTranscriptSha256: string;
  domSha256: string;
  transcriptFieldCommitment: string;
  proof: {
    pi_a: [string, string, string];
    pi_b: [[string, string], [string, string], [string, string]];
    pi_c: [string, string, string];
  };
  publicSignals: [string, string, string, string, string];
  notaryDid: string;
  notaryPublicKeyHex: string;
  notarySignatureHex: string;
  attestedAtEpoch: number;
}

export interface NodeExecutionReceipt {
  receiptId: string;
  requestId: string;
  nodeDid: string;
  nodePublicKeyHex: string;
  url: string;
  finalUrl: string;
  httpStatus: number;
  domSha256: string;
  extractedSha256: string;
  latencyMs: number;
  executedAt: string;
  signatureHex: string;
}

export interface BrowseExecutionResponse {
  requestId: string;
  nodeDid: string;
  geo: NodeGeoLocation;
  page: {
    url: string;
    finalUrl: string;
    httpStatus: number;
    title: string;
    headings: string[];
    textExcerpt: string;
    domSha256: string;
    metaDescription?: string;
    paragraphs?: string[];
    links?: Array<{ text: string; href: string }>;
    images?: Array<{ alt: string; src: string }>;
    responseHeaders?: Record<string, string>;
    contentType?: string;
    wordCount?: number;
    readingTimeMin?: number;
    byteSize?: number;
    htmlPreview?: string;
  };
  receipt: NodeExecutionReceipt;
  zkTlsProof: ZkTlsAttestationProof;
}

export type DepinNodeStatus = "ACTIVE" | "STALE" | "SLASHED";

export type NodeRewardReason = "EXECUTION_SUCCESS" | "UPTIME_HEARTBEAT" | "BONUS";

export interface NodeRewardEvent {
  rewardId: string;
  nodeDid: string;
  reason: NodeRewardReason;
  grossAmountMicroUsdc: number;
  treasuryFeeMicroUsdc: number;
  netOperatorMicroUsdc: number;
  payoutWalletAddress: string;
  ed25519DerivedWallet: string;
  requestId: string | null;
  settlementMode: "ACCRUED" | "SETTLED_IMMEDIATE";
  payoutReceipt: UsdcPayoutReceipt | null;
  rewardedAt: string;
}

export interface RegisteredDepinNode {
  nodeDid: string;
  publicKeyHex: string;
  endpointUrl: string;
  geo: NodeGeoLocation;
  capabilities: string[];
  collateralBondAddress: string;
  collateralBondMicroUsd: number;
  slashedBondMicroUsd: number;
  popaProofHash: string;
  reputationScore: number;
  maxConcurrency: number;
  activeLoad: number;
  avgLatencyMs: number;
  uptimeSeconds: number;
  status: DepinNodeStatus;
  heartbeatCount: number;
  lastHeartbeatMs: number;
  registeredAt: string;
  totalTasksServed: number;
  slashReason: string | null;
  // Phase 2: USDC Micro-Payout Economics
  ed25519DerivedWallet: string;
  payoutWalletAddress: string;
  accruedRewardsMicroUsdc: number;
  claimedRewardsMicroUsdc: number;
  lifetimeRewardsMicroUsdc: number;
  executionRewardsMicroUsdc: number;
  uptimeRewardsMicroUsdc: number;
  treasuryFeesGeneratedMicroUsdc: number;
  lastRewardAt: string | null;
}

export interface NodeOperatorStats {
  nodeDid: string;
  status: DepinNodeStatus;
  geo: NodeGeoLocation;
  reputationScore: number;
  uptimePercent: number;
  uptimeSeconds: number;
  heartbeatCount: number;
  totalTasksServed: number;
  activeLoad: number;
  maxConcurrency: number;
  avgLatencyMs: number;
  collateralBondMicroUsd: number;
  slashedBondMicroUsd: number;
  ed25519DerivedWallet: string;
  payoutWalletAddress: string;
  usdcChain: SupportedUsdcChain;
  usdcTokenAddress: string;
  accruedRewardsMicroUsdc: number;
  claimedRewardsMicroUsdc: number;
  lifetimeRewardsMicroUsdc: number;
  executionRewardsMicroUsdc: number;
  uptimeRewardsMicroUsdc: number;
  treasuryFeesGeneratedMicroUsdc: number;
  lastRewardAt: string | null;
  recentRewards: NodeRewardEvent[];
  recentClaims: UsdcPayoutReceipt[];
  slashingEvents: SlashingEvent[];
}

export interface OperatorAuthChallenge {
  challengeId: string;
  nodeDid: string;
  nonce: string;
  message: string;
  expiresAt: string;
}

export interface OperatorAuthVerifyRequest {
  challengeId: string;
  nodeDid: string;
  publicKeyHex: string;
  signatureHex: string;
}

export interface OperatorAuthVerifyResponse {
  authenticated: true;
  token: string;
  expiresAt: string;
  nodeDid: string;
  stats: NodeOperatorStats;
}

export interface ClientGeoHint {
  region?: string;
  country?: string;
  lat?: number;
  lon?: number;
}

export interface RouteBrowseRequest {
  url: string;
  clientAgentDid?: string;
  clientGeo?: ClientGeoHint;
  sensitive?: boolean;
  quorumSize?: number;
  bypassCache?: boolean;
  allowLocalhost?: boolean;
}

export interface NodeSelectionCandidate {
  node: RegisteredDepinNode;
  distanceKm: number;
  compositeScore: number;
  breakdown: {
    geoScore: number;
    reputationScore: number;
    loadScore: number;
    stakeScore: number;
  };
}

export interface SlashingEvent {
  slashId: string;
  nodeDid: string;
  reason: string;
  reputationBefore: number;
  reputationAfter: number;
  burnedBondMicroUsd: number;
  remainingBondMicroUsd: number;
  requestId: string;
  slashedAt: string;
}

export interface RouteBrowseResponse {
  requestId: string;
  url: string;
  cacheHit: boolean;
  consensusMode: "SINGLE_NODE" | "MULTI_NODE_QUORUM";
  quorumRequired: number;
  quorumAgreed: number;
  selectedNodes: Array<{
    nodeDid: string;
    region: string;
    city: string;
    distanceKm: number;
    selectionScore: number;
    verifiedReceipt: boolean;
    verifiedZkTls: boolean;
    agreedWithConsensus: boolean;
  }>;
  slashedNodes: SlashingEvent[];
  rewards: NodeRewardEvent[];
  winningNodeDid: string;
  winningResponse: BrowseExecutionResponse;
  protocolFeeMicroUsd: number;
  operatorPayoutMicroUsd: number;
  totalLatencyMs: number;
}

export interface RouterOverview {
  totalNodes: number;
  activeNodes: number;
  staleNodes: number;
  slashedNodes: number;
  totalRoutedRequests: number;
  cacheHits: number;
  totalProtocolFeesMicroUsd: number;
  totalSlashedRevenueMicroUsd: number;
  totalBondedCollateralMicroUsd: number;
  totalOperatorRewardsAccruedMicroUsdc: number;
  totalOperatorRewardsClaimedMicroUsdc: number;
  usdcTreasury: UsdcTreasuryLedgerSummary;
  nodes: RegisteredDepinNode[];
  slashingEvents: SlashingEvent[];
  recentRewards: NodeRewardEvent[];
}
