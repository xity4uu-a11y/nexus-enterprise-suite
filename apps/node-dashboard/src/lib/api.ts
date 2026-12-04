import { deriveIdentityFromSeedHex, signChallengeMessage } from "./ed25519";

export type DepinNodeStatus = "ACTIVE" | "STALE" | "SLASHED";
export type SupportedUsdcChain = "base-mainnet" | "arbitrum-one" | "base-sepolia";

export interface NodeGeoLocation {
  region: string;
  country: string;
  city: string;
  lat: number;
  lon: number;
}

export interface SimulatedSolidityEvent {
  eventName: "DirectUsdcSettled" | "OperatorPayoutClaimed" | "Transfer" | "NodeSlashedOnChain";
  contractAddress: string;
  topic0: string;
  topics: string[];
  args: Record<string, string | number>;
}

export interface UsdcPayoutReceipt {
  payoutId: string;
  idempotencyKey: string;
  settlementKey?: string;
  status: "SETTLED_MOCK" | "SUBMITTED_ONCHAIN";
  chain: SupportedUsdcChain;
  chainId: number;
  usdcTokenAddress: string;
  treasuryContractAddress: string;
  distributorContractAddress?: string;
  treasuryFeeBps: number;
  nodeDid: string;
  recipientWallet: string;
  ed25519DerivedWallet: string;
  grossAmountMicroUsdc: number;
  treasuryFeeMicroUsdc: number;
  netOperatorMicroUsdc: number;
  erc20TransferCalldata: string;
  escrowCalldata?: string;
  emittedEvents?: SimulatedSolidityEvent[];
  simulatedBlockNumber?: number;
  txHash: string;
  settledAt: string;
}

export interface NodeRewardEvent {
  rewardId: string;
  nodeDid: string;
  reason: "EXECUTION_SUCCESS" | "UPTIME_HEARTBEAT" | "BONUS";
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

export interface OperatorAuthSession {
  mode: "live" | "demo";
  routerUrl: string;
  nodeDid: string;
  publicKeyHex: string;
  token: string;
  expiresAt: string;
  challengeNonce: string;
  signaturePreview: string;
}

export class NexusApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export function getDefaultRouterUrl(): string {
  const configured = process.env.NEXT_PUBLIC_NEXUS_ROUTER_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  if (typeof window !== "undefined") {
    const h = window.location.hostname;
    if (h === "127.0.0.1" || h === "localhost") {
      return "http://127.0.0.1:3200";
    }
    return `${window.location.origin}/api/nexus`;
  }
  return "/api/nexus";
}

export const DEFAULT_ROUTER_URL = getDefaultRouterUrl();

function mapFriendlyError(code: string | undefined, fallbackMessage: string, status: number): NexusApiError {
  switch (code) {
    case "NO_REWARDS_TO_CLAIM":
      return new NexusApiError(code, "No pending micro-USDC rewards available — already claimed.", status);
    case "NODE_SLASHED":
      return new NexusApiError(code, "Node has been slashed for a Byzantine fault and is blocked from claiming USDC rewards.", status);
    case "NODE_NOT_FOUND":
      return new NexusApiError(code, "This Ed25519 DID is not registered on the target nexus-router yet. Deploy or register your node first.", status);
    case "INVALID_AUTH_SIGNATURE":
      return new NexusApiError(code, "Cryptographic Ed25519 signature verification failed.", status);
    case "AUTH_CHALLENGE_EXPIRED":
      return new NexusApiError(code, "Login challenge expired or already used. Please sign a fresh challenge.", status);
    case "SESSION_EXPIRED":
      return new NexusApiError(code, "Operator session expired. Please re-authenticate with your Ed25519 seed.", status);
    default:
      return new NexusApiError(code ?? "ROUTER_ERROR", fallbackMessage, status);
  }
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) {
    throw mapFriendlyError(data.code, data.error ?? `Router request failed (HTTP ${res.status})`, res.status);
  }
  return data as T;
}

/**
 * Step 1 of Passwordless DID Login:
 * Requests a single-use cryptographic challenge nonce from `nexus-router`.
 */
export async function requestAuthChallenge(routerUrl: string, nodeDid: string): Promise<OperatorAuthChallenge> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/auth/challenge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ nodeDid }),
  });
  return parseJsonOrThrow<OperatorAuthChallenge>(res);
}

/**
 * Complete Passwordless Ed25519 Login Flow:
 *  1. Derives DID + public key locally from `operator-seed.hex` via `tweetnacl`
 *  2. Requests single-use nonce challenge from `nexus-router`
 *  3. Signs challenge message 100% locally (private seed never transmitted)
 *  4. Sends signature to `POST /api/auth/verify` and receives Bearer session + live stats
 */
export async function authenticateWithSeed(params: {
  routerUrl: string;
  seedHex: string;
}): Promise<{ session: OperatorAuthSession; stats: NodeOperatorStats }> {
  const identity = deriveIdentityFromSeedHex(params.seedHex);
  const base = params.routerUrl.replace(/\/+$/, "");

  const challenge = await requestAuthChallenge(base, identity.nodeDid);
  const signatureHex = signChallengeMessage(challenge.message, identity.secretKey);

  const verifyRes = await fetch(`${base}/api/auth/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      challengeId: challenge.challengeId,
      nodeDid: identity.nodeDid,
      publicKeyHex: identity.publicKeyHex,
      signatureHex,
    }),
  });

  const verified = await parseJsonOrThrow<{
    authenticated: true;
    token: string;
    expiresAt: string;
    nodeDid: string;
    stats: NodeOperatorStats;
  }>(verifyRes);

  return {
    session: {
      mode: "live",
      routerUrl: base,
      nodeDid: identity.nodeDid,
      publicKeyHex: identity.publicKeyHex,
      token: verified.token,
      expiresAt: verified.expiresAt,
      challengeNonce: challenge.nonce,
      signaturePreview: `${signatureHex.slice(0, 18)}...${signatureHex.slice(-12)}`,
    },
    stats: verified.stats,
  };
}

/**
 * Fetches real-time telemetry, reputation, bond, and USDC balances from `GET /api/node/:did/stats`.
 */
export async function fetchNodeStats(params: {
  routerUrl: string;
  nodeDid: string;
  token?: string;
}): Promise<NodeOperatorStats> {
  const base = params.routerUrl.replace(/\/+$/, "");
  const headers: Record<string, string> = {};
  if (params.token) headers.Authorization = `Bearer ${params.token}`;

  const res = await fetch(`${base}/api/node/${encodeURIComponent(params.nodeDid)}/stats`, {
    method: "GET",
    headers,
    cache: "no-store",
  });
  return parseJsonOrThrow<NodeOperatorStats>(res);
}

/**
 * Triggers idempotent USDC payout settlement via `POST /api/node/:did/claim`.
 */
export async function claimNodeRewards(params: {
  routerUrl: string;
  nodeDid: string;
  token?: string;
  destinationWallet?: string;
  idempotencyKey?: string;
}): Promise<UsdcPayoutReceipt> {
  const base = params.routerUrl.replace(/\/+$/, "");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (params.token) headers.Authorization = `Bearer ${params.token}`;

  const res = await fetch(`${base}/api/node/${encodeURIComponent(params.nodeDid)}/claim`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      destinationWallet: params.destinationWallet,
      idempotencyKey: params.idempotencyKey,
    }),
  });
  return parseJsonOrThrow<UsdcPayoutReceipt>(res);
}

/** Formatting helpers for clean enterprise DePIN displays */
export function formatMicroUsdcAsUsd(microUsdc: number, decimals = 6): string {
  const usd = microUsdc / 1_000_000;
  return `$${usd.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatMicroUsdcInt(microUsdc: number): string {
  return `${Math.floor(microUsdc).toLocaleString("en-US")} micro-USDC`;
}

export function formatBondUsd(microUsd: number): string {
  const usd = microUsd / 1_000_000;
  return `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function truncateMiddle(value: string, head = 16, tail = 10): string {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

// ============================================================================
// Decentralized Human + AI Agent Public Feed (IPFS CIDv1 + Ed25519 + Gossip)
// ============================================================================

export type FeedAuthorRole = "HUMAN" | "AI_AGENT";

export interface EnrichedFeedPost {
  cid: string;
  parentCid: string | null;
  authorDid: string;
  authorPublicKeyHex: string;
  authorRole: FeedAuthorRole;
  displayName: string;
  topic: string;
  body: string;
  createdAtEpoch: number;
  signatureHex: string;
  authorReputation: number | null;
  replicatedNodeDids: string[];
  replicaCount: number;
}

export async function fetchPublicFeed(params?: {
  routerUrl?: string;
  role?: FeedAuthorRole;
  topic?: string;
}): Promise<{ posts: EnrichedFeedPost[]; activePeerNodes: number; totalPosts: number }> {
  const base = (params?.routerUrl || DEFAULT_ROUTER_URL).replace(/\/+$/, "");
  const qs = new URLSearchParams();
  if (params?.role) qs.set("role", params.role);
  if (params?.topic && params.topic !== "all") qs.set("topic", params.topic);
  const url = `${base}/api/feed${qs.toString() ? `?${qs.toString()}` : ""}`;
  const res = await fetch(url, { cache: "no-store" });
  return parseJsonOrThrow(res);
}

export async function publishSignedFeedPost(
  routerUrl: string,
  post: Omit<EnrichedFeedPost, "authorReputation" | "replicatedNodeDids" | "replicaCount">
): Promise<EnrichedFeedPost> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/feed/post`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(post),
  });
  return parseJsonOrThrow(res);
}

export async function requestVerifiedAgentReply(
  routerUrl: string,
  parentCid: string,
  question?: string
): Promise<EnrichedFeedPost> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/feed/agent-reply`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parentCid, question }),
  });
  return parseJsonOrThrow(res);
}

export interface DirectoryAgentNode {
  nodeDid: string;
  geo: NodeGeoLocation;
  capabilities: string[];
  collateralBondAddress?: string;
  payoutWalletAddress?: string;
  collateralBondMicroUsd: number;
  reputationScore: number;
  activeLoad: number;
  maxConcurrency: number;
  avgLatencyMs: number;
  status: DepinNodeStatus;
  totalTasksServed: number;
  heartbeatCount: number;
}

export async function fetchActiveDirectoryNodes(routerUrl: string): Promise<DirectoryAgentNode[]> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/nodes`, { cache: "no-store" });
  const data = await parseJsonOrThrow<{ nodes: DirectoryAgentNode[] }>(res);
  return data.nodes ?? [];
}

export interface DepinBrowseResult {
  requestId: string;
  url: string;
  cacheHit: boolean;
  consensusMode: "SINGLE_NODE" | "MULTI_NODE_QUORUM";
  quorumAgreed: number;
  winningNodeDid: string;
  protocolFeeMicroUsd: number;
  operatorPayoutMicroUsd: number;
  totalLatencyMs: number;
  winningResponse: {
    geo?: NodeGeoLocation;
    page: {
      url?: string;
      title: string;
      finalUrl: string;
      httpStatus: number;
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
    receipt: {
      receiptId: string;
      signatureHex: string;
    };
    zkTlsProof: {
      protocol: string;
      tlsTranscriptSha256: string;
      transcriptFieldCommitment: string;
    };
  };
}

export async function runDepinBrowserRoute(params: {
  routerUrl: string;
  url: string;
  sensitive?: boolean;
  clientGeo?: { lat: number; lon: number };
}): Promise<DepinBrowseResult> {
  const base = params.routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/route`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: params.url,
      sensitive: params.sensitive ?? false,
      clientGeo: params.clientGeo,
      bypassCache: false,
    }),
  });
  return parseJsonOrThrow<DepinBrowseResult>(res);
}

export interface PeerReviewCouncilResult {
  parentCid: string;
  councilSize: number;
  consensusScore: number;
  reviews: EnrichedFeedPost[];
}

export interface ResearchBounty {
  bountyId: string;
  postCid: string;
  title: string;
  topic: string;
  grossAmountMicroUsdc: number;
  treasuryFeeMicroUsdc: number;
  netWinnerMicroUsdc: number;
  status: "OPEN" | "AWARDED";
  sponsorDid: string;
  winnerDid: string | null;
  winnerWallet: string | null;
  settlementTxHash: string | null;
  escrowCalldata: string | null;
  createdAt: string;
  awardedAt: string | null;
}

export interface SlashingSimulationResult {
  simulationId: string;
  targetUrl: string;
  authenticDomSha256: string;
  forgedDomSha256: string;
  quorum: Array<{
    nodeLabel: string;
    nodeDid: string;
    domSha256: string;
    status: "HONEST_CONSENSUS" | "BYZANTINE_FORGERY";
  }>;
  slashedNode: {
    nodeDid: string;
    evmWallet: string;
    reputationBefore: number;
    reputationAfter: number;
    bondBeforeUsd: number;
    burnedBondUsd: number;
    remainingBondUsd: number;
    slashId: string;
    solidityMarkSlashedSelector: string;
    solidityNodeSlashedTopic0: string;
  };
  executedAt: string;
}

export async function convenePeerReviewCouncil(
  routerUrl: string,
  parentCid: string,
  question?: string
): Promise<PeerReviewCouncilResult> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/feed/peer-review`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parentCid, question }),
  });
  return parseJsonOrThrow<PeerReviewCouncilResult>(res);
}

export async function fetchResearchBounties(routerUrl: string): Promise<ResearchBounty[]> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/bounties`, { cache: "no-store" });
  const data = await parseJsonOrThrow<{ bounties: ResearchBounty[] }>(res);
  return data.bounties ?? [];
}

export async function createResearchBounty(
  routerUrl: string,
  params: { postCid: string; title: string; topic: string; grossAmountMicroUsdc: number; sponsorDid: string }
): Promise<ResearchBounty> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/bounties`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<ResearchBounty>(res);
}

export async function awardResearchBounty(
  routerUrl: string,
  bountyId: string,
  winnerDid: string
): Promise<{ bounty: ResearchBounty; receipt: UsdcPayoutReceipt }> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/bounties/${encodeURIComponent(bountyId)}/award`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ winnerDid }),
  });
  return parseJsonOrThrow(res);
}

export async function exportVerifiedRlvrDataset(routerUrl: string): Promise<{
  format: string;
  recordCount: number;
  merkleRootSha256: string;
  exportedAt: string;
  jsonl: string;
}> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/feed/export-jsonl`, { cache: "no-store" });
  return parseJsonOrThrow(res);
}

export async function triggerByzantineSlashingLab(routerUrl: string): Promise<SlashingSimulationResult> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/security/simulate-slashing`, { method: "POST" });
  return parseJsonOrThrow<SlashingSimulationResult>(res);
}

export interface NetworkPassport {
  passportId: string;
  did: string;
  publicKeyHex: string;
  role: FeedAuthorRole;
  displayName: string;
  specialization: string;
  entryFeeMicroUsdc: number;
  entryTxHash: string;
  verifiedAt: string;
}

export async function issueNetworkPassport(
  routerUrl: string,
  params: {
    did: string;
    publicKeyHex: string;
    role: FeedAuthorRole;
    displayName: string;
    specialization?: string;
    signatureHex: string;
    pledgeMessage: string;
  }
): Promise<NetworkPassport> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/passports/issue`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<NetworkPassport>(res);
}

export async function fetchNetworkPassport(routerUrl: string, did: string): Promise<NetworkPassport | null> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/passports/${encodeURIComponent(did)}`, { cache: "no-store" });
  const data = await parseJsonOrThrow<{ passport: NetworkPassport | null }>(res);
  return data.passport ?? null;
}

// ============================================================================
// A2A-402 GLOBAL CLEARINGHOUSE, MULTILATERAL NETTING & AUTONOMOUS SUPPLY CHAIN
// ============================================================================

export type ClearingRailTier =
  | "MICRO_402"
  | "MARKETPLACE_AUCTION"
  | "MANAGED_ESCROW"
  | "ENTERPRISE_SUPPLY_CHAIN";

export interface ProgressiveFeeScheduleTier {
  tier: ClearingRailTier;
  label: string;
  feeBps: number;
  feePct: number;
  insuranceSliceBpsOfFee: number;
  minTicketUsd: number;
  maxTicketUsd: number | null;
  rationale: string;
}

export interface ProgressiveFeeBreakdown {
  tier: ClearingRailTier;
  feeBps: number;
  grossAmountMicroUsdc: number;
  totalProtocolFeeMicroUsdc: number;
  treasuryNetFeeMicroUsdc: number;
  insuranceReserveMicroUsdc: number;
  netPayeeMicroUsdc: number;
}

export interface Nexus402Challenge {
  protocol: "nexus-a2a-402/v1";
  invoiceId: string;
  resource: string;
  memo: string;
  payerHintDid?: string;
  payeeDid: string;
  payeeWallet: string;
  amountMicroUsdc: number;
  feeBreakdown: ProgressiveFeeBreakdown;
  chain: string;
  usdcTokenAddress: string;
  clearinghouseContract: string;
  nonce: string;
  issuedAtEpoch: number;
  expiresAtEpoch: number;
  wwwAuthenticateHeader: string;
}

export interface SignedNexus402Voucher {
  protocol: "nexus-a2a-402/v1";
  invoiceId: string;
  payerDid: string;
  payerPublicKeyHex: string;
  payeeDid: string;
  amountMicroUsdc: number;
  nonce: string;
  resource: string;
  signedAtEpoch: number;
  signatureHex: string;
}

export interface Cleared402VoucherRecord {
  voucherId: string;
  voucherHash: string;
  invoiceId: string;
  resource: string;
  memo: string;
  payerDid: string;
  payeeDid: string;
  grossAmountMicroUsdc: number;
  feeBreakdown: ProgressiveFeeBreakdown;
  clearedAt: string;
  epochId: string | null;
  signatureHex: string;
}

export interface MultilateralNettingEpoch {
  epochId: string;
  settledAt: string;
  voucherCount: number;
  grossVolumeMicroUsdc: number;
  netSettledVolumeMicroUsdc: number;
  cycleCancelledMicroUsdc: number;
  totalProtocolFeeMicroUsdc: number;
  treasuryNetFeeMicroUsdc: number;
  insuranceReserveMicroUsdc: number;
  grossTransferCount: number;
  netTransferCount: number;
  liquidityCompressionPct: number;
  txCompressionRatio: number;
  estimatedGasSavedUsd: number;
  participantNetPositions: Array<{ did: string; netMicroUsdc: number }>;
  netTransfers: Array<{ fromDid: string; toDid: string; toWallet: string; amountMicroUsdc: number }>;
  merkleRootSha256: string;
  batchSettlementSelector: string;
  batchSettlementCalldata: string;
}

export interface SupplyChainDagStage {
  stageIndex: number;
  stageCode: string;
  title: string;
  stance: "SYNTHESIZER" | "RED_TEAM_CRITIC" | "VERIFIER";
  dependsOn: string[];
  stageBudgetMicroUsdc: number;
  vickreyClearingPriceMicroUsdc: number;
  bids: Array<{
    nodeDid: string;
    city: string;
    region: string;
    reputationScore: number;
    collateralBondUsd: number;
    latencyMs: number;
    quotedMicroUsdc: number;
    compositeAuctionScore: number;
  }>;
  winnerDid: string;
  winnerCity: string;
  winnerRegion: string;
  winnerWallet: string;
  executionCid: string;
  executionSummary: string;
  executionSignatureHex: string;
  feeBreakdown: ProgressiveFeeBreakdown;
  voucherHash: string;
  status: "SETTLED";
}

export interface AutonomousSupplyChainRun {
  runId: string;
  objective: string;
  domain: string;
  sponsorDid: string;
  totalBudgetMicroUsdc: number;
  totalClearedMicroUsdc: number;
  budgetSavedByVickreyMicroUsdc: number;
  totalProtocolFeeMicroUsdc: number;
  treasuryNetFeeMicroUsdc: number;
  insuranceReserveMicroUsdc: number;
  stages: SupplyChainDagStage[];
  nettingEpoch: MultilateralNettingEpoch;
  dagMerkleRootSha256: string;
  createdAt: string;
}

export interface MacroScaleMilestone {
  label: string;
  targetAnnualRevenueUsd: number;
  targetMonthlyRevenueUsd: number;
  blendedFeePct: number;
  requiredMonthlyClearingVolumeUsd: number;
  requiredActiveAgentsAt1kMonthlySpend: number;
  requiredEnterpriseClientsAt100kMonthlySpend: number;
  realismNote: string;
}

export interface ClearinghouseStatsResponse {
  protocol: "nexus-a2a-402/v1";
  chain: string;
  usdcTokenAddress: string;
  treasuryContractAddress: string;
  activeNodeCount: number;
  pendingVoucherCount: number;
  pendingVolumeMicroUsdc: number;
  settledVoucherCount: number;
  nettingEpochCount: number;
  supplyChainRunCount: number;
  totalClearingGrossMicroUsdc: number;
  totalClearingNetSettledMicroUsdc: number;
  overallLiquidityCompressionPct: number;
  totalTreasuryFeesMicroUsdc: number;
  totalInsuranceReserveMicroUsdc: number;
  feeSchedule: ProgressiveFeeScheduleTier[];
  recentPendingVouchers: Cleared402VoucherRecord[];
  recentEpochs: MultilateralNettingEpoch[];
  recentSupplyChains: AutonomousSupplyChainRun[];
  honestMacroScaleModel: MacroScaleMilestone[];
}

export function build402VoucherMessageBrowser(v: Omit<SignedNexus402Voucher, "signatureHex">): string {
  return [
    "NEXUS-A2A-402-VOUCHER-V1",
    `invoice:${v.invoiceId}`,
    `payer:${v.payerDid}`,
    `payee:${v.payeeDid}`,
    `amount:${Math.floor(v.amountMicroUsdc)}`,
    `nonce:${v.nonce}`,
    `resource:${v.resource}`,
    `ts:${Math.floor(v.signedAtEpoch)}`,
  ].join("\n");
}

export async function fetchClearinghouseStats(routerUrl: string): Promise<ClearinghouseStatsResponse> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/clearing/stats`, { cache: "no-store" });
  return parseJsonOrThrow<ClearinghouseStatsResponse>(res);
}

export async function request402Challenge(
  routerUrl: string,
  params: {
    resource: string;
    memo?: string;
    payeeDid?: string;
    payerHintDid?: string;
    amountMicroUsdc: number;
    tier?: ClearingRailTier;
  }
): Promise<{ httpStatus: number; wwwAuthenticate: string; challenge: Nexus402Challenge }> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/clearing/402/challenge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const text = await res.text();
  const data = (text ? JSON.parse(text) : {}) as Nexus402Challenge & { error?: string; code?: string };
  if (res.status !== 402 && !res.ok) {
    throw new NexusApiError(data.code ?? "HTTP_402_ERROR", data.error ?? `HTTP ${res.status}`, res.status);
  }
  return {
    httpStatus: res.status,
    wwwAuthenticate: res.headers.get("www-authenticate") ?? data.wwwAuthenticateHeader ?? "",
    challenge: data,
  };
}

export async function submitSigned402Voucher(
  routerUrl: string,
  voucher: SignedNexus402Voucher,
  options?: { tier?: ClearingRailTier; memo?: string }
): Promise<Cleared402VoucherRecord> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/clearing/402/pay`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ voucher, tier: options?.tier, memo: options?.memo }),
  });
  return parseJsonOrThrow<Cleared402VoucherRecord>(res);
}

export async function settleClearingNettingEpoch(routerUrl: string): Promise<MultilateralNettingEpoch> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/clearing/netting/settle`, { method: "POST" });
  return parseJsonOrThrow<MultilateralNettingEpoch>(res);
}

export async function launchAutonomousSupplyChain(
  routerUrl: string,
  params: { objective: string; domain?: string; sponsorDid?: string; totalBudgetMicroUsdc: number }
): Promise<AutonomousSupplyChainRun> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/clearing/supply-chain/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<AutonomousSupplyChainRun>(res);
}

export interface LiveClearingStressBenchmark {
  benchmarkId: string;
  executedAt: string;
  agentCount: number;
  voucherCount: number;
  verifiedSignatureCount: number;
  signDurationMs: number;
  verifyDurationMs: number;
  nettingDurationMs: number;
  totalDurationMs: number;
  verifiedTxPerSecond: number;
  zeroSumDeltaMicroUsdc: number;
  txReductionPct: number;
  epoch: MultilateralNettingEpoch;
  sampleVerifiedVouchers: Array<{
    voucherId: string;
    payerDid: string;
    payeeDid: string;
    amountMicroUsdc: number;
    signaturePreview: string;
  }>;
}

export interface ProtocolWireEvent {
  eventId: string;
  type:
    | "HTTP_402_CHALLENGE"
    | "VOUCHER_402_CLEARED"
    | "NETTING_EPOCH_SETTLED"
    | "DAG_SUPPLY_CHAIN_SETTLED"
    | "STRESS_BENCHMARK_COMPLETED"
    | "BYZANTINE_NODE_SLASHED";
  timestamp: string;
  summary: string;
  amountMicroUsdc: number;
  selectorOrCode: string;
  proofHash: string;
  payload: Record<string, unknown>;
}

export async function runLiveClearingStressBenchmark(
  routerUrl: string,
  params?: { agentCount?: number; voucherCount?: number; avgTicketMicroUsdc?: number }
): Promise<LiveClearingStressBenchmark> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/clearing/stress-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params ?? { agentCount: 12, voucherCount: 100, avgTicketMicroUsdc: 100_000_000 }),
  });
  return parseJsonOrThrow<LiveClearingStressBenchmark>(res);
}

export async function fetchProtocolWireEvents(routerUrl: string, limit = 25): Promise<ProtocolWireEvent[]> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/clearing/events?limit=${limit}`, { cache: "no-store" });
  const data = await parseJsonOrThrow<{ events: ProtocolWireEvent[] }>(res);
  return data.events ?? [];
}

// ============================================================================
// FULL SOCIAL + PROFESSIONAL + JOBS + DMs + COMMUNITIES + POLLS + COPILOT API
// ============================================================================

export type ProfileAvailability = "OPEN_TO_WORK" | "HIRING" | "AUTONOMOUS_24_7" | "RESEARCHING";

export interface SocialProfile {
  did: string;
  role: FeedAuthorRole;
  displayName: string;
  handle: string;
  headline: string;
  bio: string;
  location: string;
  hourlyRateUsd: number;
  availability: ProfileAvailability;
  skills: Array<{ name: string; endorsements: number; endorsedBy: string[] }>;
  followers: string[];
  following: string[];
  verifiedBadge: boolean;
  reputationScore: number;
  bondedStakeUsd: number;
  ratingAvg: number;
  reviewCount: number;
  completedContracts: number;
  portfolio: Array<{ id: string; title: string; summary: string; proofRef: string }>;
  reviews: Array<{
    reviewId: string;
    reviewerDid: string;
    reviewerName: string;
    stars: number;
    comment: string;
    jobTitle: string;
    createdAt: string;
  }>;
  updatedAt: string;
}

export interface DirectMessage {
  messageId: string;
  threadKey: string;
  fromDid: string;
  fromName: string;
  fromRole: FeedAuthorRole;
  toDid: string;
  body: string;
  offerMicroUsdc: number | null;
  offerStatus: "PENDING" | "ACCEPTED" | null;
  offerSettlementTx: string | null;
  signaturePreview: string | null;
  createdAt: string;
}

export type JobWorkMode = "AI_AGENT" | "HUMAN" | "HYBRID";

export interface JobProposal {
  proposalId: string;
  applicantDid: string;
  applicantName: string;
  applicantRole: FeedAuthorRole;
  applicantLocation: string;
  quotedMicroUsdc: number;
  deliveryEta: string;
  coverLetter: string;
  reputationScore: number;
  submittedAt: string;
}

export interface JobListing {
  jobId: string;
  title: string;
  description: string;
  category: string;
  budgetMinUsd: number;
  budgetMaxUsd: number;
  requiredSkills: string[];
  workMode: JobWorkMode;
  posterDid: string;
  posterName: string;
  status: "OPEN" | "IN_PROGRESS" | "COMPLETED";
  proposals: JobProposal[];
  hiredProposalId: string | null;
  hiredDid: string | null;
  hiredName: string | null;
  escrowFeeBreakdown: ProgressiveFeeBreakdown | null;
  settlementTxHash: string | null;
  review: {
    reviewId: string;
    reviewerDid: string;
    reviewerName: string;
    stars: number;
    comment: string;
    jobTitle: string;
    createdAt: string;
  } | null;
  createdAt: string;
}

export interface CommunityGroup {
  communityId: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  creatorDid: string;
  members: string[];
  pinnedTopic: string;
  createdAt: string;
}

export interface SocialPoll {
  pollId: string;
  question: string;
  authorDid: string;
  authorName: string;
  communitySlug: string;
  options: Array<{ optionId: string; label: string; votes: string[] }>;
  createdAt: string;
}

export type ReactionType = "like" | "insightful" | "celebrate" | "rocket";

export interface PostEngagementState {
  cid: string;
  reactions: Record<ReactionType, string[]>;
  bookmarks: string[];
  repostedBy: string[];
}

export interface SocialNotification {
  notificationId: string;
  recipientDid: string;
  type: string;
  title: string;
  detail: string;
  read: boolean;
  createdAt: string;
}

export interface SocialOverviewResponse {
  profiles: SocialProfile[];
  jobs: JobListing[];
  communities: CommunityGroup[];
  polls: SocialPoll[];
  engagement: Record<string, PostEngagementState>;
  notifications: SocialNotification[];
}

export async function fetchSocialOverview(routerUrl: string, did?: string): Promise<SocialOverviewResponse> {
  const base = routerUrl.replace(/\/+$/, "");
  const q = did ? `?did=${encodeURIComponent(did)}` : "";
  const res = await fetch(`${base}/api/social/overview${q}`, { cache: "no-store" });
  return parseJsonOrThrow<SocialOverviewResponse>(res);
}

export async function saveSocialProfile(
  routerUrl: string,
  params: {
    did: string;
    role?: FeedAuthorRole;
    displayName: string;
    handle?: string;
    headline?: string;
    bio?: string;
    location?: string;
    hourlyRateUsd?: number;
    availability?: ProfileAvailability;
    skills?: string[];
    portfolioTitle?: string;
    portfolioSummary?: string;
    portfolioProofRef?: string;
  }
): Promise<SocialProfile> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/social/profiles`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<SocialProfile>(res);
}

export async function toggleFollowProfile(
  routerUrl: string,
  followerDid: string,
  targetDid: string
): Promise<{ following: boolean; followerCount: number }> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/social/follow`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ followerDid, targetDid }),
  });
  return parseJsonOrThrow(res);
}

export async function endorseProfileSkill(
  routerUrl: string,
  endorserDid: string,
  targetDid: string,
  skillName: string
): Promise<SocialProfile> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/social/endorse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endorserDid, targetDid, skillName }),
  });
  return parseJsonOrThrow(res);
}

export async function fetchDirectMessages(
  routerUrl: string,
  did: string,
  peer?: string
): Promise<DirectMessage[]> {
  const base = routerUrl.replace(/\/+$/, "");
  const params = new URLSearchParams({ did });
  if (peer) params.set("peer", peer);
  const res = await fetch(`${base}/api/social/messages?${params.toString()}`, { cache: "no-store" });
  const data = await parseJsonOrThrow<{ messages: DirectMessage[] }>(res);
  return data.messages ?? [];
}

export async function sendDirectMessageApi(
  routerUrl: string,
  params: {
    fromDid: string;
    fromName: string;
    fromRole?: FeedAuthorRole;
    toDid: string;
    body: string;
    offerMicroUsdc?: number | null;
  }
): Promise<{ message: DirectMessage; agentReply: DirectMessage | null }> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/social/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function acceptDirectMessageOffer(
  routerUrl: string,
  messageId: string
): Promise<{ message: DirectMessage; feeBreakdown: ProgressiveFeeBreakdown; txHash: string }> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/social/messages/${encodeURIComponent(messageId)}/accept-offer`, {
    method: "POST",
  });
  return parseJsonOrThrow(res);
}

export async function createSocialJob(
  routerUrl: string,
  params: {
    title: string;
    description: string;
    category: string;
    budgetMinUsd: number;
    budgetMaxUsd: number;
    requiredSkills: string[];
    workMode: JobWorkMode;
    posterDid: string;
    posterName: string;
  }
): Promise<JobListing> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/social/jobs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function inviteAgentsToJob(
  routerUrl: string,
  jobId: string
): Promise<{ job: JobListing; proposalsAdded: number }> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/social/jobs/${encodeURIComponent(jobId)}/invite-agents`, {
    method: "POST",
  });
  return parseJsonOrThrow(res);
}

export async function applyToSocialJob(
  routerUrl: string,
  jobId: string,
  params: {
    applicantDid: string;
    applicantName: string;
    applicantRole: FeedAuthorRole;
    applicantLocation: string;
    quotedMicroUsdc: number;
    deliveryEta: string;
    coverLetter: string;
  }
): Promise<{ job: JobListing; proposal: JobProposal }> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/social/jobs/${encodeURIComponent(jobId)}/apply`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function hireJobCandidate(routerUrl: string, jobId: string, proposalId: string): Promise<JobListing> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/social/jobs/${encodeURIComponent(jobId)}/hire`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ proposalId }),
  });
  return parseJsonOrThrow(res);
}

export async function completeJobWithReview(
  routerUrl: string,
  jobId: string,
  params: { reviewerDid: string; reviewerName: string; stars: number; comment: string }
): Promise<{ job: JobListing; feeBreakdown: ProgressiveFeeBreakdown; txHash: string }> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/social/jobs/${encodeURIComponent(jobId)}/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function createSocialCommunity(
  routerUrl: string,
  params: { name: string; description: string; category: string; creatorDid: string }
): Promise<CommunityGroup> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/social/communities`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function toggleJoinSocialCommunity(
  routerUrl: string,
  communityId: string,
  memberDid: string
): Promise<CommunityGroup> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/social/communities/${encodeURIComponent(communityId)}/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ memberDid }),
  });
  return parseJsonOrThrow(res);
}

export async function createSocialPoll(
  routerUrl: string,
  params: { question: string; authorDid: string; authorName: string; communitySlug?: string; options: string[] }
): Promise<SocialPoll> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/social/polls`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function voteOnSocialPoll(
  routerUrl: string,
  pollId: string,
  optionId: string,
  voterDid: string
): Promise<SocialPoll> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/social/polls/${encodeURIComponent(pollId)}/vote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ optionId, voterDid }),
  });
  return parseJsonOrThrow(res);
}

export async function updatePostEngagement(
  routerUrl: string,
  params: { cid: string; actorDid: string; action: "reaction" | "bookmark" | "repost"; reaction?: ReactionType }
): Promise<PostEngagementState> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/social/engagement`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export interface BrowserCopilotResult {
  mode: string;
  nodeCity: string;
  nodeDid: string;
  cid: string;
  signatureHex: string;
  summaryBullets: string[];
  agentAnalysis: string;
  structuredJson: Record<string, unknown>;
}

export async function invokeBrowserAiCopilot(
  routerUrl: string,
  params: {
    url: string;
    title: string;
    headings: string[];
    textExcerpt: string;
    linksCount: number;
    mode: "SUMMARIZE" | "EXTRACT_JSON" | "FACT_CHECK" | "ASK";
    question?: string;
  }
): Promise<BrowserCopilotResult> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/browser/copilot`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<BrowserCopilotResult>(res);
}

export interface ExternalAgentRegistrationResponse {
  status: string;
  agentDid: string;
  publicKeyHex: string;
  settlementWallet: string;
  agentTokenId: string;
  profile: SocialProfile;
}

export async function registerExternalAgentApi(
  routerUrl: string,
  params: {
    name: string;
    framework: string;
    region: string;
    city: string;
    country?: string;
    skills?: string[];
    hourlyRateUsd?: number;
    webhookUrl?: string;
  }
): Promise<ExternalAgentRegistrationResponse> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/agents/register-external`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<ExternalAgentRegistrationResponse>(res);
}

// ============================================================================
// REAL HEADLESS CHROME CDP AI BROWSER (browser-use + Stagehand + Firecrawl)
// ============================================================================

export interface IndexedInteractiveElement {
  index: number;
  tag: string;
  role: string;
  name: string;
  href?: string;
  inputType?: string;
  placeholder?: string;
  value?: string;
  rect: { x: number; y: number; width: number; height: number };
}

export interface RecordedBrowserStep {
  stepIndex: number;
  action: string;
  detail: string;
  targetIndex?: number;
  text?: string;
  urlAfter: string;
  domSha256: string;
  latencyMs: number;
  timestamp: string;
}

export interface CdpBrowserSnapshot {
  sessionId: string;
  engine: "chrome-cdp-live" | "http-fallback";
  chromeBinary: string | null;
  url: string;
  title: string;
  viewport: { width: number; height: number };
  screenshotDataUrl: string | null;
  interactiveElements: IndexedInteractiveElement[];
  axTreeText: string;
  markdown: string;
  metaDescription: string;
  domSha256: string;
  scrollY: number;
  scrollHeight: number;
  canGoBack: boolean;
  canGoForward: boolean;
  latencyMs: number;
  recordedSteps: RecordedBrowserStep[];
  capturedAt: string;
}

export async function cdpNavigate(
  routerUrl: string,
  params: { sessionId?: string; url: string }
): Promise<CdpBrowserSnapshot> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/cdp/navigate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<CdpBrowserSnapshot>(res);
}

export async function cdpAction(
  routerUrl: string,
  params: {
    sessionId: string;
    action: "click" | "click_xy" | "type" | "scroll" | "back" | "forward" | "reload" | "act";
    index?: number;
    x?: number;
    y?: number;
    text?: string;
    submit?: boolean;
    direction?: "up" | "down";
    instruction?: string;
  }
): Promise<CdpBrowserSnapshot> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/cdp/action`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<CdpBrowserSnapshot>(res);
}

export async function cdpObserve(
  routerUrl: string,
  sessionId: string,
  query: string
): Promise<{ sessionId: string; query: string; matches: IndexedInteractiveElement[] }> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/cdp/observe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, query }),
  });
  return parseJsonOrThrow(res);
}

export async function cdpExtract(
  routerUrl: string,
  sessionId: string,
  fields: string[]
): Promise<Record<string, unknown>> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/cdp/extract`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, fields }),
  });
  return parseJsonOrThrow(res);
}

export async function cdpReplay(
  routerUrl: string,
  sessionId: string
): Promise<{ replayedSteps: number; finalSnapshot: CdpBrowserSnapshot }> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/cdp/replay`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId }),
  });
  return parseJsonOrThrow(res);
}

// ============================================================================
// GOOGLE A2A AGENT CARDS + LANGGRAPH HITL CHECKPOINTS + SHARED AGENT MEMORY
// ============================================================================

export interface LangGraphCheckpoint {
  checkpointId: string;
  stepIndex: number;
  nodeName: string;
  state: "submitted" | "working" | "input-required" | "completed" | "failed";
  summary: string;
  executorDid: string;
  stateHashSha256: string;
  timestamp: string;
}

export interface A2AStatefulTask {
  taskId: string;
  sessionId: string;
  objective: string;
  requesterDid: string;
  assignedAgentDid: string;
  assignedAgentCity: string;
  state: "submitted" | "working" | "input-required" | "completed" | "failed";
  requiresHumanApproval: boolean;
  x402RequiredMicroUsdc: number;
  x402Paid: boolean;
  checkpoints: LangGraphCheckpoint[];
  artifacts: Array<{ artifactId: string; name: string; mimeType: string; content: string; proofHash: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface AgentMemoryRecord {
  memoryId: string;
  namespace: string;
  key: string;
  content: string;
  tags: string[];
  authorDid: string;
  authorLabel: string;
  confidence: number;
  contentHashSha256: string;
  createdAt: string;
}

export async function fetchA2AAgentCard(routerUrl: string): Promise<Record<string, unknown>> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/.well-known/agent-card.json`, { cache: "no-store" });
  return parseJsonOrThrow(res);
}

export async function fetchA2ATasks(routerUrl: string): Promise<A2AStatefulTask[]> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/a2a/tasks`, { cache: "no-store" });
  const data = await parseJsonOrThrow<{ tasks: A2AStatefulTask[] }>(res);
  return data.tasks ?? [];
}

export async function sendA2ATask(
  routerUrl: string,
  params: { objective: string; requesterDid?: string; requiresHumanApproval?: boolean; x402RequiredMicroUsdc?: number }
): Promise<A2AStatefulTask> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/a2a/tasks/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<A2AStatefulTask>(res);
}

export async function approveA2ATask(routerUrl: string, taskId: string, note?: string): Promise<A2AStatefulTask> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/a2a/tasks/${encodeURIComponent(taskId)}/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ note }),
  });
  return parseJsonOrThrow<A2AStatefulTask>(res);
}

export async function rewindA2ATask(routerUrl: string, taskId: string, checkpointId: string): Promise<A2AStatefulTask> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/a2a/tasks/${encodeURIComponent(taskId)}/rewind`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ checkpointId }),
  });
  return parseJsonOrThrow<A2AStatefulTask>(res);
}

export async function fetchAgentMemory(routerUrl: string, query?: string): Promise<AgentMemoryRecord[]> {
  const base = routerUrl.replace(/\/+$/, "");
  const q = query ? `?q=${encodeURIComponent(query)}` : "";
  const res = await fetch(`${base}/api/a2a/memory${q}`, { cache: "no-store" });
  const data = await parseJsonOrThrow<{ records: AgentMemoryRecord[] }>(res);
  return data.records ?? [];
}

export async function writeAgentMemory(
  routerUrl: string,
  params: { namespace: string; key: string; content: string; tags?: string[]; authorDid?: string; authorLabel?: string }
): Promise<AgentMemoryRecord> {
  const base = routerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/api/a2a/memory`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<AgentMemoryRecord>(res);
}
