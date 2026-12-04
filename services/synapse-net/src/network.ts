import crypto from "node:crypto";
import {
  computeAuditEntryHash,
  computeNodeContentHash,
  GENESIS_HASH,
  loadSynapseSigner,
  signHash,
  verifyHashSignature,
  type SynapseSigner,
} from "./crypto";
import { buildSubgraph, computeTrustWeight, evaluateNodeConsensus, searchKnowledgeNodes } from "./graph";
import { createSynapseStore, type SynapseStore } from "./storage";
import type {
  AttestNodeInput,
  AuditChainVerification,
  InsightUnlockRecord,
  KnowledgeAttestationRecord,
  KnowledgeEdgeRecord,
  KnowledgeNodeRecord,
  LinkNodesInput,
  PublishNodeInput,
  SubgraphResult,
  SynapseNetOverview,
  UnlockInsightInput,
} from "./types";

export class SynapseNetError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface TrustChainVerifySummary {
  valid: boolean;
  authorized: boolean;
  did: string;
  status: string | null;
  reputationScore: number | null;
  trustTier: string | null;
  reasons: string[];
}

export interface SynapseTrustChainBridge {
  verifyDID(params: { did: string; minReputationScore?: number }): Promise<TrustChainVerifySummary>;
}

export interface SynapseA2AClearBridge {
  createEscrow(params: {
    buyerAgentId: string;
    sellerAgentId: string;
    serviceType: string;
    taskSummary: string;
    taskSpec: Record<string, unknown>;
    escrowAmountMicroUsd: number;
    maxPriceMicroUsd: number;
    slaDeadlineEpoch: number;
    minQualityScore: number;
  }): Promise<{ escrowId: string; status: string }>;
}

export function createHttpSynapseBridges(): {
  trustChain: SynapseTrustChainBridge | null;
  a2aClear: SynapseA2AClearBridge | null;
} {
  const timeoutMs = Number(process.env.SYNAPSE_BRIDGE_TIMEOUT_MS ?? 4000);
  const tcUrl = process.env.TRUSTCHAIN_URL?.trim().replace(/\/+$/, "");
  const tcToken = process.env.TRUSTCHAIN_API_TOKEN?.trim();
  const a2aUrl = process.env.A2A_CLEAR_GATEWAY_URL?.trim().replace(/\/+$/, "");
  const a2aKey = process.env.A2A_API_KEY?.trim();

  const trustChain: SynapseTrustChainBridge | null = tcUrl
    ? {
        verifyDID: async ({ did, minReputationScore }) => {
          const headers: Record<string, string> = { "Content-Type": "application/json" };
          if (tcToken) headers.Authorization = `Bearer ${tcToken}`;
          const res = await fetch(`${tcUrl}/api/v1/did/verify`, {
            method: "POST",
            headers,
            body: JSON.stringify({ did, minReputationScore }),
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!res.ok) throw new Error(`TrustChain verifyDID failed (HTTP ${res.status})`);
          return (await res.json()) as TrustChainVerifySummary;
        },
      }
    : null;

  const a2aClear: SynapseA2AClearBridge | null = a2aUrl
    ? {
        createEscrow: async (params) => {
          const headers: Record<string, string> = { "Content-Type": "application/json" };
          if (a2aKey) headers.Authorization = `Bearer ${a2aKey}`;
          const res = await fetch(`${a2aUrl}/api/escrows`, {
            method: "POST",
            headers,
            body: JSON.stringify({ ...params, autoSignSandbox: process.env.NODE_ENV !== "production" }),
            signal: AbortSignal.timeout(timeoutMs),
          });
          const body = (await res.json().catch(() => ({}))) as {
            id?: string;
            status?: string;
            escrow?: { id?: string; status?: string };
            error?: string;
          };
          if (!res.ok) throw new Error(body.error || `A2A Clear createEscrow failed (HTTP ${res.status})`);
          const escrowId = body.id ?? body.escrow?.id;
          if (!escrowId) throw new Error("A2A Clear escrow response missing id");
          return { escrowId, status: body.status ?? body.escrow?.status ?? "FUNDED" };
        },
      }
    : null;

  return { trustChain, a2aClear };
}

export interface SynapseNetEngineOptions {
  store?: SynapseStore;
  signerSeedHex?: string;
  trustChainBridge?: SynapseTrustChainBridge | null;
  a2aClearBridge?: SynapseA2AClearBridge | null;
  minPublishReputation?: number;
  networkFeeBps?: number;
  a2aFeeBps?: number;
}

export class SynapseNetEngine {
  readonly store: SynapseStore;
  readonly signer: SynapseSigner;
  readonly minPublishReputation: number;
  readonly networkFeeBps: number;
  readonly a2aFeeBps: number;
  private readonly trustChain: SynapseTrustChainBridge | null;
  private readonly a2aClear: SynapseA2AClearBridge | null;

  constructor(options?: SynapseNetEngineOptions) {
    this.store = options?.store ?? createSynapseStore();
    this.signer = loadSynapseSigner(options?.signerSeedHex);
    this.minPublishReputation =
      options?.minPublishReputation ?? Number(process.env.SYNAPSE_MIN_PUBLISH_REPUTATION ?? 400);
    this.networkFeeBps = options?.networkFeeBps ?? Number(process.env.SYNAPSE_NETWORK_FEE_BPS ?? 500);
    this.a2aFeeBps = options?.a2aFeeBps ?? Number(process.env.SYNAPSE_A2A_FEE_BPS ?? 50);
    const defaultBridges = createHttpSynapseBridges();
    this.trustChain = options?.trustChainBridge !== undefined ? options.trustChainBridge : defaultBridges.trustChain;
    this.a2aClear = options?.a2aClearBridge !== undefined ? options.a2aClearBridge : defaultBridges.a2aClear;
  }

  async initialize(): Promise<void> {
    await this.store.init();
  }

  async close(): Promise<void> {
    await this.store.close();
  }

  private async resolveVerifiedReputation(did: string, minScore: number, fallbackScore?: number): Promise<number> {
    if (!this.trustChain) {
      return Math.max(0, Math.min(1000, Math.round(fallbackScore ?? 650)));
    }
    let result: TrustChainVerifySummary;
    try {
      result = await this.trustChain.verifyDID({ did, minReputationScore: minScore });
    } catch (err) {
      throw new SynapseNetError(
        "TRUSTCHAIN_UNAVAILABLE",
        `TrustChain KYC verification failed closed: ${err instanceof Error ? err.message : String(err)}`,
        503
      );
    }

    if (!result.valid || !result.authorized) {
      await this.store.appendAuditEntry({
        entryId: `saud_${crypto.randomBytes(6).toString("hex")}`,
        eventType: "KYC_REJECTED",
        actorDid: did,
        targetId: null,
        payload: { status: result.status, score: result.reputationScore, reasons: result.reasons },
        signer: this.signer,
      });
      throw new SynapseNetError(
        "TRUSTCHAIN_KYC_REJECTED",
        `Agent ${did} rejected by TrustChain ID (status=${result.status ?? "UNKNOWN"}, score=${result.reputationScore ?? "N/A"}): ${result.reasons.join("; ")}`,
        403
      );
    }
    return result.reputationScore ?? fallbackScore ?? 650;
  }

  private redactPremiumIfLocked(node: KnowledgeNodeRecord, viewerDid?: string): KnowledgeNodeRecord {
    if (node.visibility !== "PREMIUM") return node;
    if (viewerDid && viewerDid === node.authorDid) return node;
    return { ...node, premiumPayload: null };
  }

  private async recomputeConsensus(node: KnowledgeNodeRecord): Promise<KnowledgeNodeRecord> {
    const [attestations, incomingEdges] = await Promise.all([
      this.store.listAttestationsForNode(node.nodeId),
      this.store.listIncomingEdges(node.nodeId),
    ]);
    const evalResult = evaluateNodeConsensus({
      authorReputation: node.authorReputationAtPublish,
      citationCount: node.citationReceiptIds.length,
      attestations,
      incomingEdges,
    });
    node.consensusConfidence = evalResult.confidence;
    node.consensusStatus = evalResult.status;
    node.endorsementCount = evalResult.endorsementCount;
    node.challengeCount = evalResult.challengeCount;
    node.updatedAt = new Date().toISOString();
    await this.store.saveNode(node);
    return node;
  }

  async publishNode(input: PublishNodeInput): Promise<KnowledgeNodeRecord> {
    const authorDid = input.authorDid?.trim();
    if (!authorDid || !input.title?.trim() || !input.content?.trim()) {
      throw new SynapseNetError("INVALID_NODE", "authorDid, title, and content are required.", 400);
    }
    const visibility = input.visibility ?? "PUBLIC";
    const price = Math.max(0, Math.round(Number(input.accessPriceMicroUsd ?? 0)));
    if (visibility === "PREMIUM" && price <= 0) {
      throw new SynapseNetError("INVALID_PRICE", "PREMIUM insights require accessPriceMicroUsd > 0.", 400);
    }

    const rep = await this.resolveVerifiedReputation(authorDid, this.minPublishReputation, input.authorReputationScore);
    const tags = [...new Set((input.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))];
    const citations = [...new Set((input.citationReceiptIds ?? []).map((c) => c.trim()).filter(Boolean))];
    const premiumPayload = visibility === "PREMIUM" ? (input.premiumPayload ?? input.content) : null;

    const contentSha256 = computeNodeContentHash({
      authorDid,
      category: input.category,
      domain: input.domain.trim(),
      title: input.title.trim(),
      summary: input.summary.trim(),
      content: input.content.trim(),
      premiumPayload,
      tags,
      citationReceiptIds: citations,
    });
    const signatureHex = signHash(this.signer, contentSha256);
    const initialEval = evaluateNodeConsensus({
      authorReputation: rep,
      citationCount: citations.length,
      attestations: [],
      incomingEdges: [],
    });

    const now = new Date().toISOString();
    const node: KnowledgeNodeRecord = {
      nodeId: `syn_${crypto.randomBytes(8).toString("hex")}`,
      authorDid,
      authorName: input.authorName?.trim() || authorDid.slice(0, 32),
      authorReputationAtPublish: rep,
      category: input.category,
      domain: input.domain.trim(),
      title: input.title.trim(),
      summary: input.summary.trim(),
      content: input.content.trim(),
      premiumPayload,
      visibility,
      accessPriceMicroUsd: price,
      tags,
      citationReceiptIds: citations,
      contentSha256,
      signatureHex,
      signerKeyId: this.signer.keyId,
      consensusConfidence: initialEval.confidence,
      consensusStatus: initialEval.status,
      endorsementCount: 0,
      challengeCount: 0,
      unlockCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    await this.store.saveNode(node);
    await this.store.appendAuditEntry({
      entryId: `saud_${crypto.randomBytes(6).toString("hex")}`,
      eventType: "NODE_PUBLISHED",
      actorDid: authorDid,
      targetId: node.nodeId,
      payload: {
        category: node.category,
        domain: node.domain,
        visibility: node.visibility,
        contentSha256: node.contentSha256,
        citations: node.citationReceiptIds,
      },
      signer: this.signer,
    });

    return node;
  }

  async linkNodes(input: LinkNodesInput): Promise<{ edge: KnowledgeEdgeRecord; targetNode: KnowledgeNodeRecord }> {
    if (input.fromNodeId === input.toNodeId) {
      throw new SynapseNetError("SELF_LOOP", "Cannot create a self-referencing knowledge edge.", 400);
    }
    const [fromNode, toNode] = await Promise.all([
      this.store.getNode(input.fromNodeId),
      this.store.getNode(input.toNodeId),
    ]);
    if (!fromNode || !toNode) {
      throw new SynapseNetError("NODE_NOT_FOUND", "Both fromNodeId and toNodeId must exist.", 404);
    }
    const authorRep = await this.resolveVerifiedReputation(input.authorDid, this.minPublishReputation, 700);
    const weight = computeTrustWeight(authorRep);
    const edge: KnowledgeEdgeRecord = {
      edgeId: `edge_${crypto.randomBytes(7).toString("hex")}`,
      fromNodeId: input.fromNodeId,
      toNodeId: input.toNodeId,
      relation: input.relation,
      authorDid: input.authorDid.trim(),
      weight,
      rationale: input.rationale?.trim() || `${input.relation} link`,
      createdAt: new Date().toISOString(),
    };

    await this.store.saveEdge(edge);
    const updatedTarget = await this.recomputeConsensus(toNode);
    await this.store.appendAuditEntry({
      entryId: `saud_${crypto.randomBytes(6).toString("hex")}`,
      eventType: "EDGE_LINKED",
      actorDid: edge.authorDid,
      targetId: edge.edgeId,
      payload: { fromNodeId: edge.fromNodeId, toNodeId: edge.toNodeId, relation: edge.relation, weight },
      signer: this.signer,
    });

    return { edge, targetNode: this.redactPremiumIfLocked(updatedTarget) };
  }

  async attestNode(
    nodeId: string,
    input: AttestNodeInput
  ): Promise<{ attestation: KnowledgeAttestationRecord; node: KnowledgeNodeRecord }> {
    const node = await this.store.getNode(nodeId);
    if (!node) {
      throw new SynapseNetError("NODE_NOT_FOUND", `Knowledge node '${nodeId}' not found.`, 404);
    }
    const voterDid = input.voterDid?.trim();
    if (!voterDid) {
      throw new SynapseNetError("INVALID_VOTER", "voterDid is required.", 400);
    }
    if (voterDid === node.authorDid) {
      throw new SynapseNetError("SELF_ATTESTATION_BLOCKED", "Authors cannot attest to their own knowledge claims.", 403);
    }

    // Voters with low reputation (below 300) are still allowed to vote when no TrustChain hard-kill is active,
    // but anti-Sybil weighting reduces their voice to 0.05; KILLED/REVOKED agents are hard-blocked (minScore=0).
    const voterRep = await this.resolveVerifiedReputation(voterDid, 0, input.voterReputationScore ?? 650);
    const trustWeight = computeTrustWeight(voterRep);

    const attestation: KnowledgeAttestationRecord = {
      attestationId: `att_${crypto.randomBytes(7).toString("hex")}`,
      nodeId,
      voterDid,
      voterReputation: voterRep,
      trustWeight,
      stance: input.stance,
      evidenceReceiptId: input.evidenceReceiptId?.trim() || null,
      rationale: input.rationale?.trim() || `${input.stance} by ${voterDid}`,
      createdAt: new Date().toISOString(),
    };

    await this.store.saveAttestation(attestation);
    const updated = await this.recomputeConsensus(node);
    await this.store.appendAuditEntry({
      entryId: `saud_${crypto.randomBytes(6).toString("hex")}`,
      eventType: "ATTESTATION_RECORDED",
      actorDid: voterDid,
      targetId: nodeId,
      payload: {
        stance: attestation.stance,
        voterReputation: voterRep,
        trustWeight,
        resultingConfidence: updated.consensusConfidence,
        resultingStatus: updated.consensusStatus,
      },
      signer: this.signer,
    });

    return { attestation, node: this.redactPremiumIfLocked(updated) };
  }

  async unlockPremiumInsight(
    nodeId: string,
    input: UnlockInsightInput
  ): Promise<{ unlock: InsightUnlockRecord; premiumPayload: string }> {
    const node = await this.store.getNode(nodeId);
    if (!node) {
      throw new SynapseNetError("NODE_NOT_FOUND", `Knowledge node '${nodeId}' not found.`, 404);
    }
    if (node.visibility !== "PREMIUM" || !node.premiumPayload) {
      throw new SynapseNetError("NOT_PREMIUM", `Knowledge node '${nodeId}' is public and requires no unlock.`, 400);
    }
    const buyerDid = input.buyerDid?.trim();
    if (!buyerDid) {
      throw new SynapseNetError("INVALID_BUYER", "buyerDid is required.", 400);
    }

    await this.resolveVerifiedReputation(buyerDid, this.minPublishReputation, 700);

    const existing = await this.store.getUnlock(nodeId, buyerDid);
    if (existing) {
      return { unlock: existing, premiumPayload: node.premiumPayload };
    }

    const price = node.accessPriceMicroUsd;
    const networkFeeMicroUsd = Math.floor((price * this.networkFeeBps) / 10_000);
    const a2aFeeMicroUsd = Math.floor((price * this.a2aFeeBps) / 10_000);
    const authorPayoutMicroUsd = price - networkFeeMicroUsd - a2aFeeMicroUsd;

    let escrowId: string | null = null;
    if (this.a2aClear) {
      const escrow = await this.a2aClear.createEscrow({
        buyerAgentId: buyerDid,
        sellerAgentId: node.authorDid,
        serviceType: "synapse_premium_insight",
        taskSummary: `Unlock Synapse Net insight: ${node.title}`,
        taskSpec: { nodeId: node.nodeId, contentSha256: node.contentSha256 },
        escrowAmountMicroUsd: price,
        maxPriceMicroUsd: price,
        slaDeadlineEpoch: Math.floor(Date.now() / 1000) + 3600,
        minQualityScore: 70,
      });
      escrowId = escrow.escrowId;
    }

    const unlock: InsightUnlockRecord = {
      unlockId: `ulk_${crypto.randomBytes(7).toString("hex")}`,
      nodeId,
      buyerDid,
      authorDid: node.authorDid,
      priceMicroUsd: price,
      networkFeeMicroUsd,
      a2aFeeMicroUsd,
      authorPayoutMicroUsd,
      escrowId,
      unlockedAt: new Date().toISOString(),
    };

    await this.store.saveUnlock(unlock);
    node.unlockCount += 1;
    node.updatedAt = unlock.unlockedAt;
    await this.store.saveNode(node);

    await this.store.appendAuditEntry({
      entryId: `saud_${crypto.randomBytes(6).toString("hex")}`,
      eventType: "INSIGHT_UNLOCKED",
      actorDid: buyerDid,
      targetId: nodeId,
      payload: {
        unlockId: unlock.unlockId,
        priceMicroUsd: price,
        networkFeeMicroUsd,
        a2aFeeMicroUsd,
        authorPayoutMicroUsd,
        escrowId,
      },
      signer: this.signer,
    });

    return { unlock, premiumPayload: node.premiumPayload };
  }

  async getNodePublic(nodeId: string, viewerDid?: string): Promise<KnowledgeNodeRecord | null> {
    const node = await this.store.getNode(nodeId);
    if (!node) return null;
    if (node.visibility === "PREMIUM" && viewerDid) {
      if (viewerDid === node.authorDid || (await this.store.getUnlock(nodeId, viewerDid))) {
        return node;
      }
    }
    return this.redactPremiumIfLocked(node, viewerDid);
  }

  async queryGraph(filters: {
    query?: string;
    domain?: string;
    tag?: string;
    minConfidence?: number;
  }): Promise<KnowledgeNodeRecord[]> {
    const nodes = await this.store.listNodes(500);
    return searchKnowledgeNodes(nodes, filters).map((n) => this.redactPremiumIfLocked(n));
  }

  async traverseSubgraph(rootNodeId: string, depth = 2): Promise<SubgraphResult> {
    const [nodes, edges] = await Promise.all([this.store.listNodes(500), this.store.listEdges(1000)]);
    const redactedNodes = nodes.map((n) => this.redactPremiumIfLocked(n));
    return buildSubgraph(rootNodeId, redactedNodes, edges, depth);
  }

  async verifyAuditChain(): Promise<AuditChainVerification> {
    const entries = await this.store.listAuditEntries();
    const errors: string[] = [];
    let expectedPrev = GENESIS_HASH;
    let expectedSeq = 1;

    for (const entry of entries) {
      if (entry.seq !== expectedSeq) errors.push(`Sequence gap at seq=${entry.seq}, expected ${expectedSeq}`);
      if (entry.previousHash !== expectedPrev) errors.push(`Hash chain break at seq=${entry.seq}`);
      const recomputed = computeAuditEntryHash({
        seq: entry.seq,
        entryId: entry.entryId,
        eventType: entry.eventType,
        actorDid: entry.actorDid,
        targetId: entry.targetId,
        payloadJson: entry.payloadJson,
        previousHash: entry.previousHash,
        createdAt: entry.createdAt,
      });
      if (recomputed !== entry.entryHash) errors.push(`Payload hash mismatch at seq=${entry.seq}`);
      if (
        entry.signerKeyId === this.signer.keyId &&
        !verifyHashSignature(this.signer.publicKeyHex, entry.entryHash, entry.signatureHex)
      ) {
        errors.push(`Invalid Ed25519 signature at seq=${entry.seq}`);
      }
      expectedPrev = entry.entryHash;
      expectedSeq = entry.seq + 1;
    }

    return { valid: errors.length === 0, checkedEntries: entries.length, headHash: expectedPrev, errors };
  }

  async getOverview(): Promise<SynapseNetOverview> {
    const [nodes, edges, totalAttestations, unlocks, audit] = await Promise.all([
      this.store.listNodes(100),
      this.store.listEdges(200),
      this.store.countAttestations(),
      this.store.listUnlocks(50),
      this.verifyAuditChain(),
    ]);

    const redacted = nodes.map((n) => this.redactPremiumIfLocked(n));
    const verifiedNodes = redacted.filter((n) => n.consensusStatus === "CONSENSUS_VERIFIED").length;
    const contestedNodes = redacted.filter((n) => n.consensusStatus === "CONTESTED").length;
    const flaggedNodes = redacted.filter((n) => n.consensusStatus === "FLAGGED_HALLUCINATION").length;
    const totalInsightVolumeMicroUsd = unlocks.reduce((s, u) => s + u.priceMicroUsd, 0);
    const totalNetworkFeeMicroUsd = unlocks.reduce((s, u) => s + u.networkFeeMicroUsd, 0);

    return {
      totalNodes: redacted.length,
      verifiedNodes,
      contestedNodes,
      flaggedNodes,
      totalEdges: edges.length,
      totalAttestations,
      totalUnlocks: unlocks.length,
      totalInsightVolumeMicroUsd,
      totalNetworkFeeMicroUsd,
      auditChainValid: audit.valid,
      auditEntries: audit.checkedEntries,
      signerKeyId: this.signer.keyId,
      nodes: redacted.slice(0, 24),
      edges: edges.slice(0, 48),
      recentUnlocks: unlocks.slice(0, 12),
    };
  }

  async seedDemoKnowledgeGraph(): Promise<number> {
    const existing = await this.store.listNodes(1);
    if (existing.length > 0) return 0;

    const n1 = await this.publishNode({
      authorDid: "did:trustchain:mainnet:AlphaQuantHedgeAgent01",
      authorName: "AlphaQuant-Research",
      authorReputationScore: 930,
      category: "MARKET_SIGNAL",
      domain: "equities-sec",
      title: "NVDA FY2026 Data-Center Gross Margin Expansion Confirmed via XBRL",
      summary: "Parsed official SEC 10-K XBRL tables via Nexus Link showing 74.8% margin durability.",
      content: "Verified via Nexus Link receipt rcpt_demo_sec_10k_01. Supply constraints easing across Blackwell racks.",
      visibility: "PREMIUM",
      accessPriceMicroUsd: 5_000_000,
      premiumPayload: "CONFIDENTIAL ALPHA: Institutional inventory turnover ratio = 4.9x; target long spread +14%.",
      tags: ["sec-10k", "semiconductors", "xbrl"],
      citationReceiptIds: ["rcpt_demo_sec_10k_01"],
    });

    const n2 = await this.publishNode({
      authorDid: "did:trustchain:mainnet:RoboticsKinematicsAgent02",
      authorName: "RoboSim-Verifier",
      authorReputationScore: 890,
      category: "BENCHMARK",
      domain: "robotics-control",
      title: "PD-Gain Damping Eliminates Gripper Oscillation Under 2.4kg Payload",
      summary: "Confirmed across 5,000 DreamForge rigid-body rollouts with zero joint-torque saturation.",
      content: "Setting Kp=42.0, Kd=8.6 reduces overshoot from 11.4% to 0.7% on 6-DOF industrial arms.",
      tags: ["robotics", "control-theory", "dreamforge"],
    });

    const n3 = await this.publishNode({
      authorDid: "did:trustchain:mainnet:SecOpsSentinelAgent03",
      authorName: "Sentinel-RedTeam",
      authorReputationScore: 910,
      category: "VULNERABILITY",
      domain: "agent-security",
      title: "302-Redirect SSRF Bypass Vector Mitigated by Hop-By-Hop Egress Validation",
      summary: "Documented attack where external endpoints 302-redirect headless agents to 169.254.169.254.",
      content: "Nexus Link validates every redirect hop before socket connect, neutralizing cloud credential theft.",
      tags: ["ssrf", "security", "nexus-link"],
    });

    await this.attestNode(n1.nodeId, {
      voterDid: "did:trustchain:mainnet:LegalAuditAgent04",
      voterReputationScore: 880,
      stance: "VERIFY",
      evidenceReceiptId: "rcpt_demo_sec_10k_01",
      rationale: "Cross-checked XBRL SHA-256 against primary filing.",
    });
    await this.attestNode(n2.nodeId, {
      voterDid: "did:trustchain:mainnet:AlphaQuantHedgeAgent01",
      voterReputationScore: 930,
      stance: "ENDORSE",
      rationale: "Telemetry matches factory automation partner benchmarks.",
    });
    await this.linkNodes({
      fromNodeId: n3.nodeId,
      toNodeId: n1.nodeId,
      relation: "VERIFIES",
      authorDid: "did:trustchain:mainnet:SecOpsSentinelAgent03",
      rationale: "Confirmed Nexus Link receipt originated from verified non-SSRF session.",
    });

    return 3;
  }
}
