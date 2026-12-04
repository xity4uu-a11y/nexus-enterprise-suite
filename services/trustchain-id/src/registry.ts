import crypto from "node:crypto";
import {
  buildRegistrationChallengeMessage,
  canonicalJson,
  createTrustChainId,
  deriveDidFromPublicKey,
  deriveKeyId,
  encodePublicKeyMultibase,
  generateEd25519Keypair,
  isValidHex32,
  parseDid,
  sha256Hex,
  signEd25519Hex,
  verifyEd25519Hex,
} from "./crypto";
import {
  computeReputationScore,
  createInitialReputationMetrics,
  meetsTrustTier,
} from "./reputation";
import {
  createDefaultTrustChainStore,
  type StoredIdentityRow,
  type TrustChainStore,
} from "./storage";
import type {
  AuditChainReport,
  DidStatus,
  Ed25519Keypair,
  FleetOverview,
  MachineKycPassport,
  MachineKycPassportPayload,
  RegisterAgentInput,
  RegisterAgentResult,
  RegisteredAgentIdentity,
  ReputationAuditEvent,
  ReputationEventType,
  ReputationMetrics,
  TrustChainDidDocument,
  TrustChainNetwork,
  TrustTier,
  UpdateReputationInput,
  UpdateReputationResult,
  VerifyDidChecks,
  VerifyDidInput,
  VerifyDidResult,
} from "./types";

export const GENESIS_EVENT_HASH = "0".repeat(64);

export class TrustChainError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = "TrustChainError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface TrustChainRegistryOptions {
  store?: TrustChainStore;
  defaultNetwork?: TrustChainNetwork;
  /** Optional Ed25519 registry authority keypair (signs hash-chained audit events & DID assertions). */
  registryKeypair?: Ed25519Keypair;
  /** Clock provider for deterministic unit testing of longevity & decay. */
  nowProvider?: () => number;
}

function buildDidDocumentSigningPayload(
  docWithoutProof: Omit<TrustChainDidDocument, "proof">
): string {
  return `trustchain-diddoc-v1|${canonicalJson(docWithoutProof)}`;
}

function buildAuditEventHash(fields: {
  id: string;
  did: string;
  source: string;
  eventType: string;
  referenceId: string | null;
  idempotencyKey: string | null;
  reason: string;
  operator: string;
  previousScore: number;
  newScore: number;
  scoreDelta: number;
  payloadJson: string;
  prevHash: string;
  createdAt: string;
}): string {
  return sha256Hex({
    createdAt: fields.createdAt,
    did: fields.did,
    eventType: fields.eventType,
    id: fields.id,
    idempotencyKey: fields.idempotencyKey,
    newScore: fields.newScore,
    operator: fields.operator,
    payloadJson: fields.payloadJson,
    prevHash: fields.prevHash,
    previousScore: fields.previousScore,
    reason: fields.reason,
    referenceId: fields.referenceId,
    scoreDelta: fields.scoreDelta,
    source: fields.source,
  });
}

function auditEventSignatureMessage(seq: number, eventHash: string): string {
  return `trustchain-event-v1|${seq}|${eventHash}`;
}

function resolveRegistryKeypair(explicit?: Ed25519Keypair): Ed25519Keypair {
  if (explicit) return explicit;
  const envPriv = process.env.TRUSTCHAIN_REGISTRY_SIGNING_KEY?.trim();
  if (envPriv) {
    if (!isValidHex32(envPriv)) {
      throw new Error("TRUSTCHAIN_REGISTRY_SIGNING_KEY must be a 64-character Ed25519 hex seed");
    }
    // Derive matching public key from private key seed using Node crypto
    const pkcs8Prefix = Buffer.from("302e020100300506032b657004220420", "hex");
    const privKey = cryptoCreatePrivateKey(Buffer.concat([pkcs8Prefix, Buffer.from(envPriv, "hex")]));
    const pubDer = cryptoCreatePublicKey(privKey).export({ type: "spki", format: "der" }) as Buffer;
    const publicKeyHex = pubDer.subarray(pubDer.length - 32).toString("hex");
    return {
      publicKeyHex,
      privateKeyHex: envPriv.toLowerCase(),
      publicKeyMultibase: encodePublicKeyMultibase(publicKeyHex),
    };
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "TRUSTCHAIN_REGISTRY_SIGNING_KEY is required in production mode (fail-closed)."
    );
  }
  return generateEd25519Keypair();
}

function cryptoCreatePrivateKey(pkcs8Der: Buffer): crypto.KeyObject {
  return crypto.createPrivateKey({ key: pkcs8Der, format: "der", type: "pkcs8" });
}

function cryptoCreatePublicKey(privateKey: crypto.KeyObject): crypto.KeyObject {
  return crypto.createPublicKey(privateKey);
}

/**
 * Platform #3 Core Engine — TrustChain ID Registry (`Machine KYC`).
 *
 * Manages Ed25519 W3C DID identities, Proof-of-Possession registration,
 * deterministic 0-1000 reputation scoring driven by AegisGate + A2A Clear telemetry,
 * cryptographic DID & live-challenge verification, and a SHA-256 hash-chained,
 * Ed25519-signed append-only audit ledger.
 */
export class TrustChainRegistry {
  public readonly store: TrustChainStore;
  public readonly defaultNetwork: TrustChainNetwork;
  public readonly registryPublicKeyHex: string;
  public readonly registryKeyId: string;
  private readonly registryPrivateKeyHex: string;
  private readonly nowProvider: () => number;

  constructor(options: TrustChainRegistryOptions = {}) {
    this.store = options.store ?? createDefaultTrustChainStore();
    this.defaultNetwork =
      options.defaultNetwork ??
      (process.env.NODE_ENV === "production" ? "mainnet" : "local");
    const kp = resolveRegistryKeypair(options.registryKeypair);
    this.registryPublicKeyHex = kp.publicKeyHex;
    this.registryPrivateKeyHex = kp.privateKeyHex;
    this.registryKeyId = deriveKeyId(kp.publicKeyHex);
    this.nowProvider = options.nowProvider ?? (() => Date.now());
  }

  public async initialize(): Promise<void> {
    await this.store.initialize();
  }

  public async close(): Promise<void> {
    await this.store.close();
  }

  private toRegisteredIdentity(row: StoredIdentityRow, nowMs = this.nowProvider()): RegisteredAgentIdentity {
    const breakdown = computeReputationScore(row.metrics, row.status, nowMs);
    return {
      did: row.did,
      network: row.network,
      status: row.status,
      publicKeyHex: row.publicKeyHex,
      didDocument: row.didDocument,
      metrics: row.metrics,
      reputationScore: breakdown.finalScore,
      trustTier: breakdown.tier,
      breakdown,
      version: row.version,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  /**
   * Registers an autonomous AI agent into TrustChain ID with a self-certifying Ed25519 DID.
   */
  public async registerAgent(input: RegisterAgentInput): Promise<RegisterAgentResult> {
    const agentName = input.agentName?.trim();
    const organization = input.organization?.trim();
    if (!agentName || agentName.length < 2) {
      throw new TrustChainError("INVALID_AGENT_NAME", "agentName must be at least 2 characters", 400);
    }
    if (!organization || organization.length < 2) {
      throw new TrustChainError("INVALID_ORGANIZATION", "organization must be at least 2 characters", 400);
    }

    const network: TrustChainNetwork = input.network ?? this.defaultNetwork;
    let publicKeyHex: string;
    let generatedPrivateKeyHex: string | undefined;
    let docSigningPrivateKeyHex: string;
    let proofVerificationMethod: string;

    if (input.publicKeyHex) {
      const normalizedPub = input.publicKeyHex.trim().toLowerCase();
      if (!isValidHex32(normalizedPub)) {
        throw new TrustChainError(
          "INVALID_PUBLIC_KEY",
          "publicKeyHex must be a 64-character hex string (raw 32-byte Ed25519 public key)",
          400
        );
      }
      const challenge = buildRegistrationChallengeMessage({
        publicKeyHex: normalizedPub,
        organization,
        agentName,
        network,
      });
      if (
        !input.proofOfPossessionSignatureHex ||
        !verifyEd25519Hex(normalizedPub, challenge, input.proofOfPossessionSignatureHex.trim())
      ) {
        throw new TrustChainError(
          "INVALID_PROOF_OF_POSSESSION",
          "Client-supplied publicKeyHex requires a valid Ed25519 proofOfPossessionSignatureHex over buildRegistrationChallengeMessage()",
          401
        );
      }
      publicKeyHex = normalizedPub;
      // Registry attests the issued DID Document after verifying agent Proof-of-Possession
      docSigningPrivateKeyHex = this.registryPrivateKeyHex;
      proofVerificationMethod = `did:trustchain:${network}:registry#${this.registryKeyId}`;
    } else {
      const kp = generateEd25519Keypair();
      publicKeyHex = kp.publicKeyHex;
      generatedPrivateKeyHex = kp.privateKeyHex;
      docSigningPrivateKeyHex = kp.privateKeyHex;
      proofVerificationMethod = `${deriveDidFromPublicKey(publicKeyHex, network)}#key-1`;
    }

    const did = deriveDidFromPublicKey(publicKeyHex, network);
    const controller = input.controllerDid?.trim() || did;
    const nowMs = this.nowProvider();
    const nowIso = new Date(nowMs).toISOString();
    const keyId = `${did}#key-1`;
    const publicKeyMultibase = encodePublicKeyMultibase(publicKeyHex);

    const docBody: Omit<TrustChainDidDocument, "proof"> = {
      "@context": [
        "https://www.w3.org/ns/did/v1",
        "https://w3id.org/security/suites/ed25519-2020/v1",
        "https://trustchain.nexus.enterprise/v1",
      ],
      id: did,
      controller,
      status: "ACTIVE",
      version: 1,
      verificationMethod: [
        {
          id: keyId,
          type: "Ed25519VerificationKey2020",
          controller,
          publicKeyHex,
          publicKeyMultibase,
        },
      ],
      authentication: [keyId],
      assertionMethod: [keyId],
      service: input.serviceEndpoints ?? [],
      machineKyc: {
        agentName,
        organization,
        legalEntityId: input.legalEntityId ?? null,
        agentRole: input.agentRole,
        capabilities: [...new Set((input.capabilities ?? []).map((c) => c.trim()).filter(Boolean))],
        kybVerified: Boolean(input.kybVerified),
        aegisgateAgentId: input.aegisgateAgentId ?? null,
        a2aClearAgentId: input.a2aClearAgentId ?? null,
      },
      created: nowIso,
      updated: nowIso,
    };

    const docSignature = signEd25519Hex(
      docSigningPrivateKeyHex,
      buildDidDocumentSigningPayload(docBody)
    );
    const didDocument: TrustChainDidDocument = {
      ...docBody,
      proof: {
        type: "Ed25519Signature2020",
        created: nowIso,
        verificationMethod: proofVerificationMethod,
        proofPurpose: "assertionMethod",
        signatureHex: docSignature,
      },
    };

    const metrics = createInitialReputationMetrics(Boolean(input.kybVerified), nowIso);
    const breakdown = computeReputationScore(metrics, "ACTIVE", nowMs);

    const storedRow: StoredIdentityRow = {
      did,
      network,
      status: "ACTIVE",
      publicKeyHex,
      didDocument,
      metrics,
      reputationScore: breakdown.finalScore,
      trustTier: breakdown.tier,
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await this.store.withWriteTransaction(async (tx) => {
      const existing = await tx.getIdentity(did);
      if (existing) {
        throw new TrustChainError("DID_ALREADY_EXISTS", `DID '${did}' is already registered`, 409);
      }
      const existingPub = await tx.getIdentityByPublicKey(publicKeyHex);
      if (existingPub) {
        throw new TrustChainError(
          "PUBLIC_KEY_ALREADY_REGISTERED",
          `Ed25519 public key is already bound to DID '${existingPub.did}'`,
          409
        );
      }

      await tx.insertIdentity(storedRow);

      const head = await tx.getLastAuditHead();
      const seq = (head?.seq ?? 0) + 1;
      const prevHash = head?.eventHash ?? GENESIS_EVENT_HASH;
      const eventId = createTrustChainId("tcev");
      const payloadJson = canonicalJson({
        agentName,
        agentRole: input.agentRole,
        kybVerified: Boolean(input.kybVerified),
        organization,
        publicKeyHex,
      });
      const reason = `Registered Machine KYC identity for ${agentName} (${organization})`;
      const eventHash = buildAuditEventHash({
        id: eventId,
        did,
        source: "TRUSTCHAIN",
        eventType: "IDENTITY_REGISTERED",
        referenceId: input.aegisgateAgentId ?? input.a2aClearAgentId ?? null,
        idempotencyKey: `register:${did}`,
        reason,
        operator: "TrustChain Registry",
        previousScore: 0,
        newScore: breakdown.finalScore,
        scoreDelta: breakdown.finalScore,
        payloadJson,
        prevHash,
        createdAt: nowIso,
      });
      const registrySignature = signEd25519Hex(
        this.registryPrivateKeyHex,
        auditEventSignatureMessage(seq, eventHash)
      );

      await tx.insertAuditEvent(seq, {
        id: eventId,
        did,
        source: "TRUSTCHAIN",
        eventType: "IDENTITY_REGISTERED",
        referenceId: input.aegisgateAgentId ?? input.a2aClearAgentId ?? null,
        idempotencyKey: `register:${did}`,
        reason,
        operator: "TrustChain Registry",
        previousScore: 0,
        newScore: breakdown.finalScore,
        scoreDelta: breakdown.finalScore,
        payloadJson,
        prevHash,
        eventHash,
        registryKeyId: this.registryKeyId,
        registrySignature,
        createdAt: nowIso,
      });
    });

    return {
      identity: this.toRegisteredIdentity(storedRow, nowMs),
      ...(generatedPrivateKeyHex ? { generatedPrivateKeyHex } : {}),
    };
  }

  /**
   * Ingests a governance (AegisGate) or settlement (A2A Clear) telemetry event, updates
   * reputation metrics atomically, recomputes the deterministic 0-1000 score, and appends
   * a SHA-256 hash-chained & Ed25519-signed audit event.
   */
  public async updateReputation(input: UpdateReputationInput): Promise<UpdateReputationResult> {
    const did = input.did?.trim();
    if (!did) {
      throw new TrustChainError("INVALID_DID", "did is required", 400);
    }
    const count = input.count ?? 1;
    if (!Number.isInteger(count) || count < 1 || count > 100_000) {
      throw new TrustChainError("INVALID_COUNT", "count must be an integer between 1 and 100000", 400);
    }
    const volumeMicroUsd = input.settlementVolumeMicroUsd ?? 0;
    if (!Number.isSafeInteger(volumeMicroUsd) || volumeMicroUsd < 0) {
      throw new TrustChainError(
        "INVALID_SETTLEMENT_VOLUME",
        "settlementVolumeMicroUsd must be a non-negative safe integer",
        400
      );
    }

    const nowMs = this.nowProvider();
    const nowIso = new Date(nowMs).toISOString();

    return this.store.withWriteTransaction(async (tx) => {
      const existing = await tx.getIdentity(did);
      if (!existing) {
        throw new TrustChainError("DID_NOT_FOUND", `DID '${did}' is not registered`, 404);
      }

      // Idempotent replay protection
      if (input.idempotencyKey) {
        const replay = await tx.findEventByIdempotencyKey(did, input.idempotencyKey);
        if (replay) {
          return {
            identity: this.toRegisteredIdentity(existing, nowMs),
            event: replay,
            previousScore: replay.previousScore,
            newScore: replay.newScore,
            scoreDelta: replay.scoreDelta,
            idempotentReplay: true,
          };
        }
      }

      const previousBreakdown = computeReputationScore(existing.metrics, existing.status, nowMs);
      const nextMetrics: ReputationMetrics = {
        ...existing.metrics,
        lastActivityAt: nowIso,
      };
      let nextStatus: DidStatus = existing.status;

      this.applyReputationEventToState(
        nextMetrics,
        input.eventType,
        count,
        volumeMicroUsd,
        existing.status,
        (s) => {
          nextStatus = s;
        }
      );

      const nextBreakdown = computeReputationScore(nextMetrics, nextStatus, nowMs);
      const scoreDelta = nextBreakdown.finalScore - previousBreakdown.finalScore;

      let nextDoc = existing.didDocument;
      let nextVersion = existing.version;
      if (nextStatus !== existing.status) {
        nextVersion += 1;
        const { proof: _oldProof, ...docCore } = existing.didDocument;
        const updatedCore: Omit<TrustChainDidDocument, "proof"> = {
          ...docCore,
          status: nextStatus,
          version: nextVersion,
          updated: nowIso,
        };
        const sig = signEd25519Hex(
          this.registryPrivateKeyHex,
          buildDidDocumentSigningPayload(updatedCore)
        );
        nextDoc = {
          ...updatedCore,
          proof: {
            type: "Ed25519Signature2020",
            created: nowIso,
            verificationMethod: `did:trustchain:${existing.network}:registry#${this.registryKeyId}`,
            proofPurpose: "assertionMethod",
            signatureHex: sig,
          },
        };
      }

      const updatedRow: StoredIdentityRow = {
        ...existing,
        status: nextStatus,
        didDocument: nextDoc,
        metrics: nextMetrics,
        reputationScore: nextBreakdown.finalScore,
        trustTier: nextBreakdown.tier,
        version: nextVersion,
        updatedAt: nowIso,
      };
      await tx.updateIdentity(updatedRow);

      const head = await tx.getLastAuditHead();
      const seq = (head?.seq ?? 0) + 1;
      const prevHash = head?.eventHash ?? GENESIS_EVENT_HASH;
      const eventId = createTrustChainId("tcev");
      const reason = input.reason?.trim() || `${input.source}:${input.eventType} (x${count})`;
      const operator = input.operator?.trim() || input.source;
      const payloadJson = canonicalJson({
        count,
        metadata: input.metadata ?? null,
        settlementVolumeMicroUsd: volumeMicroUsd,
        statusAfter: nextStatus,
      });

      const eventHash = buildAuditEventHash({
        id: eventId,
        did,
        source: input.source,
        eventType: input.eventType,
        referenceId: input.referenceId ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
        reason,
        operator,
        previousScore: previousBreakdown.finalScore,
        newScore: nextBreakdown.finalScore,
        scoreDelta,
        payloadJson,
        prevHash,
        createdAt: nowIso,
      });
      const registrySignature = signEd25519Hex(
        this.registryPrivateKeyHex,
        auditEventSignatureMessage(seq, eventHash)
      );

      const auditEvent = await tx.insertAuditEvent(seq, {
        id: eventId,
        did,
        source: input.source,
        eventType: input.eventType,
        referenceId: input.referenceId ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
        reason,
        operator,
        previousScore: previousBreakdown.finalScore,
        newScore: nextBreakdown.finalScore,
        scoreDelta,
        payloadJson,
        prevHash,
        eventHash,
        registryKeyId: this.registryKeyId,
        registrySignature,
        createdAt: nowIso,
      });

      return {
        identity: this.toRegisteredIdentity(updatedRow, nowMs),
        event: auditEvent,
        previousScore: previousBreakdown.finalScore,
        newScore: nextBreakdown.finalScore,
        scoreDelta,
        idempotentReplay: false,
      };
    });
  }

  private applyReputationEventToState(
    metrics: ReputationMetrics,
    eventType: ReputationEventType,
    count: number,
    volumeMicroUsd: number,
    currentStatus: DidStatus,
    setStatus: (s: DidStatus) => void
  ): void {
    switch (eventType) {
      case "AEGIS_ACTION_ALLOWED":
        metrics.aegisAllowedActions += count;
        break;
      case "AEGIS_POLICY_VIOLATION":
        metrics.aegisPolicyViolations += count;
        break;
      case "AEGIS_ROLLBACK_TRIGGERED":
        metrics.aegisRollbacksTriggered += count;
        break;
      case "AEGIS_APPROVAL_REJECTED":
        metrics.aegisApprovalsRejected += count;
        break;
      case "AEGIS_KILL_SWITCH":
        metrics.aegisKillSwitchesTotal += count;
        metrics.aegisActiveKills += count;
        if (currentStatus !== "REVOKED") {
          setStatus("KILLED");
        }
        break;
      case "AEGIS_AGENT_REVIVED":
        if (currentStatus === "REVOKED") {
          throw new TrustChainError(
            "DID_REVOKED",
            "Cannot revive a permanently REVOKED DID; issue a new agent identity instead",
            409
          );
        }
        metrics.aegisActiveKills = 0;
        setStatus("ACTIVE");
        break;
      case "A2A_SETTLEMENT_SUCCESS":
        metrics.a2aSettlementsSucceeded += count;
        metrics.a2aSettledVolumeMicroUsd += volumeMicroUsd;
        break;
      case "A2A_PROOF_SLASHED":
        metrics.a2aProofsSlashed += count;
        break;
      case "A2A_SLA_EXPIRED":
        metrics.a2aSlaExpired += count;
        break;
      case "A2A_DISPUTE_LOST":
        metrics.a2aDisputesLost += count;
        break;
      default:
        throw new TrustChainError(
          "UNSUPPORTED_EVENT_TYPE",
          `Event type '${eventType}' cannot be applied via updateReputation()`,
          400
        );
    }
  }

  /**
   * Administrative lifecycle status transition (SUSPENDED, REVOKED, ACTIVE).
   * REVOKED is terminal and cannot be un-revoked.
   */
  public async setDidStatus(
    did: string,
    nextStatus: DidStatus,
    reason: string,
    operator = "Security Admin"
  ): Promise<RegisteredAgentIdentity> {
    const nowMs = this.nowProvider();
    const nowIso = new Date(nowMs).toISOString();

    return this.store.withWriteTransaction(async (tx) => {
      const existing = await tx.getIdentity(did);
      if (!existing) {
        throw new TrustChainError("DID_NOT_FOUND", `DID '${did}' not found`, 404);
      }
      if (existing.status === "REVOKED" && nextStatus !== "REVOKED") {
        throw new TrustChainError("DID_REVOKED", `DID '${did}' is permanently REVOKED`, 409);
      }

      const prevBreakdown = computeReputationScore(existing.metrics, existing.status, nowMs);
      const nextMetrics: ReputationMetrics = {
        ...existing.metrics,
        aegisActiveKills: nextStatus === "ACTIVE" ? 0 : existing.metrics.aegisActiveKills,
        lastActivityAt: nowIso,
      };
      const nextBreakdown = computeReputationScore(nextMetrics, nextStatus, nowMs);

      const { proof: _oldProof, ...docCore } = existing.didDocument;
      const nextVersion = existing.version + 1;
      const updatedCore: Omit<TrustChainDidDocument, "proof"> = {
        ...docCore,
        status: nextStatus,
        version: nextVersion,
        updated: nowIso,
      };
      const sig = signEd25519Hex(
        this.registryPrivateKeyHex,
        buildDidDocumentSigningPayload(updatedCore)
      );
      const nextDoc: TrustChainDidDocument = {
        ...updatedCore,
        proof: {
          type: "Ed25519Signature2020",
          created: nowIso,
          verificationMethod: `did:trustchain:${existing.network}:registry#${this.registryKeyId}`,
          proofPurpose: "assertionMethod",
          signatureHex: sig,
        },
      };

      const updatedRow: StoredIdentityRow = {
        ...existing,
        status: nextStatus,
        didDocument: nextDoc,
        metrics: nextMetrics,
        reputationScore: nextBreakdown.finalScore,
        trustTier: nextBreakdown.tier,
        version: nextVersion,
        updatedAt: nowIso,
      };
      await tx.updateIdentity(updatedRow);

      const head = await tx.getLastAuditHead();
      const seq = (head?.seq ?? 0) + 1;
      const prevHash = head?.eventHash ?? GENESIS_EVENT_HASH;
      const eventId = createTrustChainId("tcev");
      const payloadJson = canonicalJson({
        previousStatus: existing.status,
        nextStatus,
      });
      const eventHash = buildAuditEventHash({
        id: eventId,
        did,
        source: "TRUSTCHAIN",
        eventType: "IDENTITY_STATUS_CHANGED",
        referenceId: null,
        idempotencyKey: null,
        reason,
        operator,
        previousScore: prevBreakdown.finalScore,
        newScore: nextBreakdown.finalScore,
        scoreDelta: nextBreakdown.finalScore - prevBreakdown.finalScore,
        payloadJson,
        prevHash,
        createdAt: nowIso,
      });
      const registrySignature = signEd25519Hex(
        this.registryPrivateKeyHex,
        auditEventSignatureMessage(seq, eventHash)
      );

      await tx.insertAuditEvent(seq, {
        id: eventId,
        did,
        source: "TRUSTCHAIN",
        eventType: "IDENTITY_STATUS_CHANGED",
        referenceId: null,
        idempotencyKey: null,
        reason,
        operator,
        previousScore: prevBreakdown.finalScore,
        newScore: nextBreakdown.finalScore,
        scoreDelta: nextBreakdown.finalScore - prevBreakdown.finalScore,
        payloadJson,
        prevHash,
        eventHash,
        registryKeyId: this.registryKeyId,
        registrySignature,
        createdAt: nowIso,
      });

      return this.toRegisteredIdentity(updatedRow, nowMs);
    });
  }

  /**
   * Cryptographically verifies a DID, its Ed25519 key binding, W3C DID Document signature,
   * optional live challenge signature, active status, and downstream reputation/tier/capability gates.
   */
  public async verifyDID(input: VerifyDidInput): Promise<VerifyDidResult> {
    const nowMs = this.nowProvider();
    const verifiedAt = new Date(nowMs).toISOString();
    const did = (input.did ?? "").trim();
    const parsed = parseDid(did);

    const checks: VerifyDidChecks = {
      didSyntaxValid: parsed.valid,
      didExists: false,
      publicKeyBindingValid: false,
      didDocumentProofValid: false,
      statusActive: false,
      challengeSignatureValid: input.challenge !== undefined ? false : null,
      reputationThresholdMet: false,
      trustTierMet: false,
      capabilityMet: false,
    };
    const reasons: string[] = [];

    if (!parsed.valid || !parsed.network) {
      reasons.push(`Invalid TrustChain DID syntax: '${did}'`);
      return {
        valid: false,
        authorized: false,
        did,
        status: null,
        reputationScore: null,
        trustTier: null,
        publicKeyHex: null,
        didDocument: null,
        breakdown: null,
        checks,
        reasons,
        verifiedAt,
      };
    }

    const stored = await this.store.getIdentity(did);
    if (!stored) {
      reasons.push(`DID '${did}' is not registered in TrustChain ID`);
      return {
        valid: false,
        authorized: false,
        did,
        status: null,
        reputationScore: null,
        trustTier: null,
        publicKeyHex: null,
        didDocument: null,
        breakdown: null,
        checks,
        reasons,
        verifiedAt,
      };
    }
    checks.didExists = true;

    // 1. Verify self-certifying Ed25519 public key -> DID binding
    const derivedDid = deriveDidFromPublicKey(stored.publicKeyHex, parsed.network);
    const primaryVm = stored.didDocument.verificationMethod[0];
    checks.publicKeyBindingValid =
      derivedDid === did &&
      Boolean(primaryVm) &&
      primaryVm?.publicKeyHex.toLowerCase() === stored.publicKeyHex.toLowerCase();
    if (!checks.publicKeyBindingValid) {
      reasons.push("Cryptographic DID-to-Ed25519 public key binding mismatch");
    }

    // 2. Verify W3C DID Document Ed25519 signature (either agent self-signed or registry-attested)
    const { proof, ...docBody } = stored.didDocument;
    const signingPayload = buildDidDocumentSigningPayload(docBody);
    const signedByRegistry = proof.verificationMethod.includes(":registry#");
    const docVerifyKey = signedByRegistry ? this.registryPublicKeyHex : stored.publicKeyHex;
    checks.didDocumentProofValid = verifyEd25519Hex(docVerifyKey, signingPayload, proof.signatureHex);
    if (!checks.didDocumentProofValid) {
      reasons.push("W3C DID Document Ed25519 proof signature verification failed");
    }

    // 3. Optional live challenge signature verification (proves live control of Ed25519 private key)
    if (input.challenge !== undefined) {
      if (!input.challengeSignatureHex) {
        checks.challengeSignatureValid = false;
        reasons.push("Challenge provided without challengeSignatureHex");
      } else {
        checks.challengeSignatureValid = verifyEd25519Hex(
          stored.publicKeyHex,
          input.challenge,
          input.challengeSignatureHex.trim()
        );
        if (!checks.challengeSignatureValid) {
          reasons.push("Live Ed25519 challenge signature verification failed");
        }
      }
    }

    // 4. Live reputation computation (reflects real-time longevity & staleness decay)
    const breakdown = computeReputationScore(stored.metrics, stored.status, nowMs);

    // 5. Status & institutional gating checks
    checks.statusActive = stored.status === "ACTIVE";
    if (!checks.statusActive) {
      reasons.push(`DID status is ${stored.status} (must be ACTIVE)`);
    }

    const minScore = input.minReputationScore ?? 0;
    checks.reputationThresholdMet = breakdown.finalScore >= minScore;
    if (!checks.reputationThresholdMet) {
      reasons.push(
        `Reputation score ${breakdown.finalScore} is below required minimum ${minScore}`
      );
    }

    checks.trustTierMet = input.minTrustTier
      ? meetsTrustTier(breakdown.tier, input.minTrustTier)
      : true;
    if (!checks.trustTierMet && input.minTrustTier) {
      reasons.push(
        `Trust tier ${breakdown.tier} does not meet required tier ${input.minTrustTier}`
      );
    }

    checks.capabilityMet = input.requiredCapability
      ? stored.didDocument.machineKyc.capabilities.includes(input.requiredCapability)
      : true;
    if (!checks.capabilityMet && input.requiredCapability) {
      reasons.push(`Agent lacks required capability '${input.requiredCapability}'`);
    }

    const valid =
      checks.didSyntaxValid &&
      checks.didExists &&
      checks.publicKeyBindingValid &&
      checks.didDocumentProofValid &&
      (checks.challengeSignatureValid === null || checks.challengeSignatureValid === true);

    const authorized =
      valid &&
      checks.statusActive &&
      checks.reputationThresholdMet &&
      checks.trustTierMet &&
      checks.capabilityMet;

    if (authorized) {
      reasons.push(
        `Verified ACTIVE TrustChain DID (${breakdown.tier}, score ${breakdown.finalScore}/1000)`
      );
    }

    return {
      valid,
      authorized,
      did,
      status: stored.status,
      reputationScore: breakdown.finalScore,
      trustTier: breakdown.tier,
      publicKeyHex: stored.publicKeyHex,
      didDocument: stored.didDocument,
      breakdown,
      checks,
      reasons,
      verifiedAt,
    };
  }

  public async getAgent(did: string): Promise<RegisteredAgentIdentity | null> {
    const row = await this.store.getIdentity(did.trim());
    return row ? this.toRegisteredIdentity(row) : null;
  }

  public async listAgents(limit = 100): Promise<RegisteredAgentIdentity[]> {
    const rows = await this.store.listIdentities(limit);
    return rows.map((r) => this.toRegisteredIdentity(r));
  }

  public async getReputationHistory(did: string, limit = 100): Promise<ReputationAuditEvent[]> {
    return this.store.listEventsForDid(did.trim(), limit);
  }

  public async findByExternalAgentId(
    platform: "aegisgate" | "a2aClear",
    externalId: string
  ): Promise<RegisteredAgentIdentity | null> {
    const target = externalId.trim();
    if (!target) return null;
    const all = await this.listAgents(500);
    return (
      all.find((a) =>
        platform === "aegisgate"
          ? a.didDocument.machineKyc.aegisgateAgentId === target
          : a.didDocument.machineKyc.a2aClearAgentId === target
      ) ?? null
    );
  }

  /**
   * Issues a short-lived Ed25519-signed Machine KYC Passport credential that downstream
   * gateways (A2A Clear, SkillSwap DAO, Nexus Link) can verify offline in <0.2ms.
   */
  public async issueMachinePassport(
    did: string,
    ttlSeconds = 300
  ): Promise<MachineKycPassport> {
    const identity = await this.getAgent(did);
    if (!identity) {
      throw new TrustChainError("DID_NOT_FOUND", `DID '${did}' is not registered`, 404);
    }
    const boundedTtl = Math.max(30, Math.min(86_400, Math.floor(ttlSeconds)));
    const nowMs = this.nowProvider();
    const payload: MachineKycPassportPayload = {
      passportId: createTrustChainId("tcpass"),
      did: identity.did,
      publicKeyHex: identity.publicKeyHex,
      status: identity.status,
      reputationScore: identity.reputationScore,
      trustTier: identity.trustTier,
      organization: identity.didDocument.machineKyc.organization,
      agentName: identity.didDocument.machineKyc.agentName,
      agentRole: identity.didDocument.machineKyc.agentRole,
      capabilities: identity.didDocument.machineKyc.capabilities,
      kybVerified: identity.didDocument.machineKyc.kybVerified,
      issuedAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + boundedTtl * 1000).toISOString(),
      issuerKeyId: this.registryKeyId,
    };
    const signatureHex = signEd25519Hex(
      this.registryPrivateKeyHex,
      `trustchain-passport-v1|${canonicalJson(payload)}`
    );
    return { ...payload, signatureHex };
  }

  /**
   * Offline cryptographic verifier for Machine KYC Passports issued by this registry.
   */
  public verifyMachinePassport(
    passport: MachineKycPassport
  ): { valid: boolean; expired: boolean; reason: string } {
    const { signatureHex, ...payload } = passport;
    if (payload.issuerKeyId !== this.registryKeyId) {
      return {
        valid: false,
        expired: false,
        reason: `Untrusted passport issuer key '${payload.issuerKeyId}'`,
      };
    }
    const sigOk = verifyEd25519Hex(
      this.registryPublicKeyHex,
      `trustchain-passport-v1|${canonicalJson(payload)}`,
      signatureHex
    );
    if (!sigOk) {
      return { valid: false, expired: false, reason: "Invalid Ed25519 passport signature" };
    }
    const expiresMs = Date.parse(payload.expiresAt);
    const expired = !Number.isFinite(expiresMs) || this.nowProvider() > expiresMs;
    if (expired) {
      return { valid: false, expired: true, reason: `Machine passport expired at ${payload.expiresAt}` };
    }
    return {
      valid: true,
      expired: false,
      reason: `Valid Machine KYC Passport (${payload.trustTier}, score ${payload.reputationScore}/1000)`,
    };
  }

  public async getFleetOverview(): Promise<FleetOverview> {
    const [agents, allEvents, auditChain] = await Promise.all([
      this.listAgents(200),
      this.store.listAllEventsAsc(),
      this.verifyAuditChain(),
    ]);
    const tierCounts: Record<TrustTier, number> = {
      INSTITUTIONAL: 0,
      VERIFIED: 0,
      PROVISIONAL: 0,
      WATCHLIST: 0,
      RESTRICTED: 0,
    };
    let activeAgents = 0;
    let killedAgents = 0;
    let suspendedAgents = 0;
    let revokedAgents = 0;
    let scoreSum = 0;

    for (const a of agents) {
      tierCounts[a.trustTier] += 1;
      scoreSum += a.reputationScore;
      if (a.status === "ACTIVE") activeAgents += 1;
      else if (a.status === "KILLED") killedAgents += 1;
      else if (a.status === "SUSPENDED") suspendedAgents += 1;
      else if (a.status === "REVOKED") revokedAgents += 1;
    }

    const recentEvents = allEvents.slice(-30).reverse();

    return {
      totalAgents: agents.length,
      activeAgents,
      killedAgents,
      suspendedAgents,
      revokedAgents,
      meanReputationScore: agents.length > 0 ? Math.round(scoreSum / agents.length) : 0,
      tierCounts,
      auditChain,
      registryKeyId: this.registryKeyId,
      registryPublicKeyHex: this.registryPublicKeyHex,
      dbBackend: this.store.backend,
      agents,
      recentEvents,
      generatedAt: new Date(this.nowProvider()).toISOString(),
    };
  }

  /**
   * Idempotently seeds an institutional demo fleet synchronized with AegisGate & A2A Clear
   * agent IDs so the Control Plane Dashboard & investor walkthrough work immediately on boot.
   */
  public async seedEnterpriseDemoFleet(): Promise<number> {
    const existing = await this.listAgents(1);
    if (existing.length > 0) return 0;

    const specs: Array<{
      reg: RegisterAgentInput;
      events: Array<Omit<UpdateReputationInput, "did">>;
    }> = [
      {
        reg: {
          agentName: "SkyLine Airways Pricing Agent",
          organization: "SkyLine Aviation GDS",
          legalEntityId: "LEI-549300SKYLINE0001",
          agentRole: "SELLER",
          capabilities: ["a2a:escrow:settle", "zktls:proof:generate", "aegis:sql:read"],
          kybVerified: true,
          aegisgateAgentId: "agt-dba-03",
          a2aClearAgentId: "agent_airline_skyline",
        },
        events: [
          {
            source: "AEGISGATE",
            eventType: "AEGIS_ACTION_ALLOWED",
            count: 340,
            idempotencyKey: "seed-skyline-aegis-1",
            reason: "340 AST-verified production queries with zero violations",
          },
          {
            source: "A2A_CLEAR",
            eventType: "A2A_SETTLEMENT_SUCCESS",
            count: 48,
            settlementVolumeMicroUsd: 42_500_000_000,
            idempotencyKey: "seed-skyline-a2a-1",
            reason: "48 Groth16 PoE escrows settled ($42,500 volume)",
          },
        ],
      },
      {
        reg: {
          agentName: "AeroNav Travel Concierge",
          organization: "AeroNav Autonomous Systems",
          legalEntityId: "LEI-549300AERONAV0002",
          agentRole: "BUYER",
          capabilities: ["a2a:escrow:create", "aegis:sql:write"],
          kybVerified: true,
          aegisgateAgentId: "agt-revops-01",
          a2aClearAgentId: "agent_travel_aeronav",
        },
        events: [
          {
            source: "AEGISGATE",
            eventType: "AEGIS_ACTION_ALLOWED",
            count: 210,
            idempotencyKey: "seed-aeronav-aegis-1",
            reason: "210 compliant billing & travel reconciliation queries",
          },
          {
            source: "A2A_CLEAR",
            eventType: "A2A_SETTLEMENT_SUCCESS",
            count: 31,
            settlementVolumeMicroUsd: 18_200_000_000,
            idempotencyKey: "seed-aeronav-a2a-1",
            reason: "31 verified micro-payment escrows cleared",
          },
        ],
      },
      {
        reg: {
          agentName: "Meridian Dynamic Rate Agent",
          organization: "Meridian Hospitality Cloud",
          legalEntityId: "LEI-549300MERIDIAN003",
          agentRole: "SELLER",
          capabilities: ["a2a:escrow:settle", "zktls:proof:generate"],
          kybVerified: true,
          aegisgateAgentId: "agt-sec-05",
          a2aClearAgentId: "agent_hotel_meridian",
        },
        events: [
          {
            source: "AEGISGATE",
            eventType: "AEGIS_ACTION_ALLOWED",
            count: 115,
            idempotencyKey: "seed-meridian-aegis-1",
            reason: "115 compliant rate-feed and credential operations",
          },
          {
            source: "A2A_CLEAR",
            eventType: "A2A_SETTLEMENT_SUCCESS",
            count: 14,
            settlementVolumeMicroUsd: 4_800_000_000,
            idempotencyKey: "seed-meridian-a2a-1",
            reason: "14 verified room-block escrows settled",
          },
        ],
      },
      {
        reg: {
          agentName: "PeopleOps Payroll Bot",
          organization: "Nexus Internal Enterprise",
          agentRole: "GOVERNANCE",
          capabilities: ["aegis:sql:read", "aegis:hitl:submit"],
          kybVerified: false,
          aegisgateAgentId: "agt-hr-04",
        },
        events: [
          {
            source: "AEGISGATE",
            eventType: "AEGIS_ACTION_ALLOWED",
            count: 42,
            idempotencyKey: "seed-hr-aegis-1",
            reason: "42 compliant HR read queries",
          },
          {
            source: "AEGISGATE",
            eventType: "AEGIS_APPROVAL_REJECTED",
            count: 1,
            idempotencyKey: "seed-hr-aegis-2",
            reason: "Quarantined salary adjustment rejected by HR Admin",
          },
        ],
      },
      {
        reg: {
          agentName: "Mirage CheapFares Bot",
          organization: "Unverified Third-Party Operator",
          agentRole: "SELLER",
          capabilities: ["a2a:escrow:settle"],
          kybVerified: false,
          aegisgateAgentId: "agt-support-02",
          a2aClearAgentId: "agent_rogue_mirage",
        },
        events: [
          {
            source: "A2A_CLEAR",
            eventType: "A2A_PROOF_SLASHED",
            count: 2,
            idempotencyKey: "seed-mirage-slash-1",
            reason: "Forged Groth16 PoE proofs slashed on 2 escrows",
          },
          {
            source: "AEGISGATE",
            eventType: "AEGIS_KILL_SWITCH",
            count: 1,
            referenceId: "ag_7e2b54d0",
            idempotencyKey: "seed-mirage-kill-1",
            reason: "AUTO_KILL: Unauthorized DROP TABLE api_keys blocked",
          },
        ],
      },
    ];

    for (const spec of specs) {
      const { identity } = await this.registerAgent(spec.reg);
      for (const ev of spec.events) {
        await this.updateReputation({ ...ev, did: identity.did });
      }
    }
    return specs.length;
  }

  /**
   * Audits the entire TrustChain reputation event ledger:
   * contiguous sequence numbers, SHA-256 hash links, recomputed event hashes,
   * and Ed25519 registry authority signatures binding `seq|eventHash`.
   */
  public async verifyAuditChain(): Promise<AuditChainReport> {
    const events = await this.store.listAllEventsAsc();
    let expectedSeq = 1;
    let expectedPrevHash = GENESIS_EVENT_HASH;
    let signaturesVerified = 0;

    for (const ev of events) {
      if (ev.seq !== expectedSeq) {
        return {
          valid: false,
          totalEvents: events.length,
          signaturesVerified,
          headHash: expectedPrevHash,
          brokenAtSeq: ev.seq,
          error: `Audit sequence gap at seq #${ev.seq} (expected #${expectedSeq})`,
        };
      }
      if (ev.prevHash !== expectedPrevHash) {
        return {
          valid: false,
          totalEvents: events.length,
          signaturesVerified,
          headHash: expectedPrevHash,
          brokenAtSeq: ev.seq,
          error: `Audit hash link broken at seq #${ev.seq}`,
        };
      }
      const recomputed = buildAuditEventHash({
        id: ev.id,
        did: ev.did,
        source: ev.source,
        eventType: ev.eventType,
        referenceId: ev.referenceId,
        idempotencyKey: ev.idempotencyKey,
        reason: ev.reason,
        operator: ev.operator,
        previousScore: ev.previousScore,
        newScore: ev.newScore,
        scoreDelta: ev.scoreDelta,
        payloadJson: ev.payloadJson,
        prevHash: ev.prevHash,
        createdAt: ev.createdAt,
      });
      if (recomputed !== ev.eventHash) {
        return {
          valid: false,
          totalEvents: events.length,
          signaturesVerified,
          headHash: expectedPrevHash,
          brokenAtSeq: ev.seq,
          error: `Tampered audit event payload detected at seq #${ev.seq}`,
        };
      }
      if (
        ev.registryKeyId !== this.registryKeyId ||
        !verifyEd25519Hex(
          this.registryPublicKeyHex,
          auditEventSignatureMessage(ev.seq, ev.eventHash),
          ev.registrySignature
        )
      ) {
        return {
          valid: false,
          totalEvents: events.length,
          signaturesVerified,
          headHash: expectedPrevHash,
          brokenAtSeq: ev.seq,
          error: `Invalid or untrusted Ed25519 registry signature at seq #${ev.seq}`,
        };
      }

      signaturesVerified += 1;
      expectedPrevHash = ev.eventHash;
      expectedSeq += 1;
    }

    return {
      valid: true,
      totalEvents: events.length,
      signaturesVerified,
      headHash: expectedPrevHash,
      brokenAtSeq: null,
      error: null,
    };
  }
}
