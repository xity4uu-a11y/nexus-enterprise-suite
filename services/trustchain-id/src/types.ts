export type TrustChainNetwork = "mainnet" | "staging" | "local";

export type DidStatus = "ACTIVE" | "SUSPENDED" | "REVOKED" | "KILLED";

export type AgentRole = "BUYER" | "SELLER" | "HYBRID" | "GOVERNANCE" | "ORACLE";

export type TrustTier =
  | "INSTITUTIONAL"
  | "VERIFIED"
  | "PROVISIONAL"
  | "WATCHLIST"
  | "RESTRICTED";

export type ReputationEventType =
  | "IDENTITY_REGISTERED"
  | "IDENTITY_STATUS_CHANGED"
  | "AEGIS_ACTION_ALLOWED"
  | "AEGIS_POLICY_VIOLATION"
  | "AEGIS_ROLLBACK_TRIGGERED"
  | "AEGIS_APPROVAL_REJECTED"
  | "AEGIS_KILL_SWITCH"
  | "AEGIS_AGENT_REVIVED"
  | "A2A_SETTLEMENT_SUCCESS"
  | "A2A_PROOF_SLASHED"
  | "A2A_SLA_EXPIRED"
  | "A2A_DISPUTE_LOST";

export type TelemetrySource = "TRUSTCHAIN" | "AEGISGATE" | "A2A_CLEAR";

export interface Ed25519Keypair {
  publicKeyHex: string;
  privateKeyHex: string;
  publicKeyMultibase: string;
}

export interface DidVerificationMethod {
  id: string;
  type: "Ed25519VerificationKey2020";
  controller: string;
  publicKeyHex: string;
  publicKeyMultibase: string;
}

export interface DidServiceEndpoint {
  id: string;
  type: string;
  serviceEndpoint: string;
}

export interface MachineKycMetadata {
  agentName: string;
  organization: string;
  legalEntityId?: string | null;
  agentRole: AgentRole;
  capabilities: string[];
  kybVerified: boolean;
  aegisgateAgentId?: string | null;
  a2aClearAgentId?: string | null;
}

export interface DidDocumentProof {
  type: "Ed25519Signature2020";
  created: string;
  verificationMethod: string;
  proofPurpose: "assertionMethod";
  signatureHex: string;
}

export interface TrustChainDidDocument {
  "@context": [
    "https://www.w3.org/ns/did/v1",
    "https://w3id.org/security/suites/ed25519-2020/v1",
    "https://trustchain.nexus.enterprise/v1"
  ];
  id: string;
  controller: string;
  status: DidStatus;
  version: number;
  verificationMethod: DidVerificationMethod[];
  authentication: string[];
  assertionMethod: string[];
  service: DidServiceEndpoint[];
  machineKyc: MachineKycMetadata;
  created: string;
  updated: string;
  proof: DidDocumentProof;
}

export interface ReputationMetrics {
  // AegisGate governance compliance counters
  aegisAllowedActions: number;
  aegisPolicyViolations: number;
  aegisRollbacksTriggered: number;
  aegisApprovalsRejected: number;
  aegisKillSwitchesTotal: number;
  aegisActiveKills: number;

  // A2A Clear commerce & settlement counters
  a2aSettlementsSucceeded: number;
  a2aSettledVolumeMicroUsd: number;
  a2aProofsSlashed: number;
  a2aSlaExpired: number;
  a2aDisputesLost: number;

  // Longevity & KYC maturity
  kybVerified: boolean;
  registeredAt: string;
  lastActivityAt: string;
}

export interface ReputationBreakdown {
  baseline: number;
  governanceBonus: number;
  governancePenalty: number;
  governanceNet: number;
  commerceBonus: number;
  commercePenalty: number;
  commerceNet: number;
  maturityBonus: number;
  inactivityDecay: number;
  rawScore: number;
  hardCapApplied: number | null;
  capReason: string | null;
  finalScore: number;
  tier: TrustTier;
}

export interface RegisteredAgentIdentity {
  did: string;
  network: TrustChainNetwork;
  status: DidStatus;
  publicKeyHex: string;
  didDocument: TrustChainDidDocument;
  metrics: ReputationMetrics;
  reputationScore: number;
  trustTier: TrustTier;
  breakdown: ReputationBreakdown;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface RegisterAgentInput {
  agentName: string;
  organization: string;
  agentRole: AgentRole;
  legalEntityId?: string | null;
  capabilities?: string[];
  kybVerified?: boolean;
  aegisgateAgentId?: string | null;
  a2aClearAgentId?: string | null;
  controllerDid?: string;
  serviceEndpoints?: DidServiceEndpoint[];
  network?: TrustChainNetwork;
  /**
   * Optional client-supplied raw 32-byte Ed25519 public key (64 hex chars).
   * When provided, `proofOfPossessionSignatureHex` MUST be supplied signing
   * `buildRegistrationChallengeMessage(publicKeyHex, organization, agentName)`.
   * When omitted, the registry generates a fresh Ed25519 keypair and returns the
   * private key once to the caller.
   */
  publicKeyHex?: string;
  proofOfPossessionSignatureHex?: string;
}

export interface RegisterAgentResult {
  identity: RegisteredAgentIdentity;
  /** Returned ONLY when the registry generated the Ed25519 keypair on the caller's behalf. */
  generatedPrivateKeyHex?: string;
}

export interface UpdateReputationInput {
  did: string;
  source: TelemetrySource;
  eventType: ReputationEventType;
  /** Positive integer count for batched clean actions (default 1). */
  count?: number;
  /** Settled escrow volume in micro-USD (used for A2A_SETTLEMENT_SUCCESS). */
  settlementVolumeMicroUsd?: number;
  /** Optional external reference (AegisGate commitHash, A2A escrowId, etc.). */
  referenceId?: string | null;
  /** Required idempotency key for safe multi-replica retries (auto-generated if omitted). */
  idempotencyKey?: string | null;
  reason?: string;
  operator?: string;
  metadata?: Record<string, unknown>;
}

export interface ReputationAuditEvent {
  seq: number;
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

export interface UpdateReputationResult {
  identity: RegisteredAgentIdentity;
  event: ReputationAuditEvent;
  previousScore: number;
  newScore: number;
  scoreDelta: number;
  idempotentReplay: boolean;
}

export interface VerifyDidInput {
  did: string;
  /** Optional minimum reputation score (0-1000) required by the calling gateway (e.g., A2A Clear). */
  minReputationScore?: number;
  /** Optional minimum allowed trust tier. */
  minTrustTier?: TrustTier;
  /** Optional live challenge string signed by the agent's Ed25519 private key. */
  challenge?: string;
  /** Hex Ed25519 signature over `challenge` (required whenever `challenge` is provided). */
  challengeSignatureHex?: string;
  /** Optional required capability string (e.g. "a2a:escrow:settle"). */
  requiredCapability?: string;
}

export interface VerifyDidChecks {
  didSyntaxValid: boolean;
  didExists: boolean;
  publicKeyBindingValid: boolean;
  didDocumentProofValid: boolean;
  statusActive: boolean;
  challengeSignatureValid: boolean | null;
  reputationThresholdMet: boolean;
  trustTierMet: boolean;
  capabilityMet: boolean;
}

export interface VerifyDidResult {
  /** True iff the DID cryptographically exists, binds to its Ed25519 key, has valid proof & challenge sig. */
  valid: boolean;
  /** True iff `valid === true` AND status is ACTIVE AND reputation/tier/capability gates all pass. */
  authorized: boolean;
  did: string;
  status: DidStatus | null;
  reputationScore: number | null;
  trustTier: TrustTier | null;
  publicKeyHex: string | null;
  didDocument: TrustChainDidDocument | null;
  breakdown: ReputationBreakdown | null;
  checks: VerifyDidChecks;
  reasons: string[];
  verifiedAt: string;
}

export interface AuditChainReport {
  valid: boolean;
  totalEvents: number;
  signaturesVerified: number;
  headHash: string;
  brokenAtSeq: number | null;
  error: string | null;
}

export interface MachineKycPassportPayload {
  passportId: string;
  did: string;
  publicKeyHex: string;
  status: DidStatus;
  reputationScore: number;
  trustTier: TrustTier;
  organization: string;
  agentName: string;
  agentRole: AgentRole;
  capabilities: string[];
  kybVerified: boolean;
  issuedAt: string;
  expiresAt: string;
  issuerKeyId: string;
}

export interface MachineKycPassport extends MachineKycPassportPayload {
  signatureHex: string;
}

export interface FleetOverview {
  totalAgents: number;
  activeAgents: number;
  killedAgents: number;
  suspendedAgents: number;
  revokedAgents: number;
  meanReputationScore: number;
  tierCounts: Record<TrustTier, number>;
  auditChain: AuditChainReport;
  registryKeyId: string;
  registryPublicKeyHex: string;
  dbBackend: "sqlite" | "postgres";
  agents: RegisteredAgentIdentity[];
  recentEvents: ReputationAuditEvent[];
  generatedAt: string;
}

