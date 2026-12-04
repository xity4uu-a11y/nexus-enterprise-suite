import crypto from "node:crypto";
import {
  canonicalJson,
  computeAuditEntryHash,
  GENESIS_HASH,
  loadDreamForgeSigner,
  sha256Hex,
  signHash,
  signProvenanceManifest,
  verifyProvenanceManifest,
  verifySignature,
  type DreamForgeSigner,
} from "./crypto";
import {
  createDefaultIpfsAdapter,
  SignedCdnError,
  SignedCdnGateway,
  type IpfsPinningAdapter,
  type IpfsPinReceipt,
  type SignedCdnDownloadGrant,
} from "./ipfs-cdn";
import { runDeterministicSimulation } from "./physics-sim";
import { createDreamForgeStore, type DreamForgeStore } from "./storage";
import type {
  AuditChainVerification,
  DatasetLicenseRecord,
  DatasetLicenseTier,
  DatasetProvenanceManifest,
  DreamForgeOverview,
  IssueLicenseInput,
  RunSimulationInput,
  SyntheticDatasetRecord,
  SyntheticEpisode,
} from "./types";

export class DreamForgeError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export const TIER_DEFAULT_FEE_MICRO_USD: Record<DatasetLicenseTier, number> = {
  RESEARCH_ACADEMIC: 25_000_000_000, // $25,000
  ENTERPRISE_AI_LAB: 2_500_000_000_000, // $2,500,000 (OpenAI / Anthropic tier)
  SOVEREIGN_ROBOTICS_OEM: 10_000_000_000_000, // $10,000,000 (Tesla / Robotics OEM tier)
  EXCLUSIVE_BUYOUT: 50_000_000_000_000, // $50,000,000 (Exclusive corpus buyout)
};

export interface TrustChainVerifySummary {
  valid: boolean;
  authorized: boolean;
  did: string;
  status: string | null;
  reputationScore: number | null;
  trustTier: string | null;
  reasons: string[];
}

export interface DreamForgeTrustChainBridge {
  verifyDID(params: { did: string; minReputationScore?: number }): Promise<TrustChainVerifySummary>;
}

export interface DreamForgeA2AClearBridge {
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

export function createHttpDreamForgeBridges(): {
  trustChain: DreamForgeTrustChainBridge | null;
  a2aClear: DreamForgeA2AClearBridge | null;
} {
  const timeoutMs = Number(process.env.DREAMFORGE_BRIDGE_TIMEOUT_MS ?? 4000);
  const tcUrl = process.env.TRUSTCHAIN_URL?.trim().replace(/\/+$/, "");
  const tcToken = process.env.TRUSTCHAIN_API_TOKEN?.trim();
  const a2aUrl = process.env.A2A_CLEAR_GATEWAY_URL?.trim().replace(/\/+$/, "");
  const a2aKey = process.env.A2A_API_KEY?.trim();

  const trustChain: DreamForgeTrustChainBridge | null = tcUrl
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

  const a2aClear: DreamForgeA2AClearBridge | null = a2aUrl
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

export interface DreamForgeEngineOptions {
  store?: DreamForgeStore;
  signerSeedHex?: string;
  trustChainBridge?: DreamForgeTrustChainBridge | null;
  a2aClearBridge?: DreamForgeA2AClearBridge | null;
  ipfsAdapter?: IpfsPinningAdapter;
  minReputationScore?: number;
  creatorRoyaltyBps?: number;
  a2aFeeBps?: number;
}

export class DreamForgeEngine {
  readonly store: DreamForgeStore;
  readonly signer: DreamForgeSigner;
  readonly ipfs: IpfsPinningAdapter;
  readonly cdnGateway = new SignedCdnGateway();
  readonly minReputationScore: number;
  readonly creatorRoyaltyBps: number;
  readonly a2aFeeBps: number;
  private readonly trustChain: DreamForgeTrustChainBridge | null;
  private readonly a2aClear: DreamForgeA2AClearBridge | null;
  private readonly datasetCidMap = new Map<string, IpfsPinReceipt>();

  constructor(options?: DreamForgeEngineOptions) {
    this.store = options?.store ?? createDreamForgeStore();
    this.signer = loadDreamForgeSigner(options?.signerSeedHex);
    this.ipfs = options?.ipfsAdapter ?? createDefaultIpfsAdapter(null);
    this.minReputationScore = options?.minReputationScore ?? Number(process.env.DREAMFORGE_MIN_REPUTATION ?? 500);
    // Exact integer revenue split: 14.5% (1450 bps) creator royalty, 0.5% (50 bps) A2A Clear rail fee, 85.0% DreamForge Treasury
    this.creatorRoyaltyBps = options?.creatorRoyaltyBps ?? Number(process.env.DREAMFORGE_ROYALTY_BPS ?? 1450);
    this.a2aFeeBps = options?.a2aFeeBps ?? Number(process.env.DREAMFORGE_A2A_FEE_BPS ?? 50);
    const defaults = createHttpDreamForgeBridges();
    this.trustChain = options?.trustChainBridge !== undefined ? options.trustChainBridge : defaults.trustChain;
    this.a2aClear = options?.a2aClearBridge !== undefined ? options.a2aClearBridge : defaults.a2aClear;
  }

  async initialize(): Promise<void> {
    await this.store.init();
  }

  async close(): Promise<void> {
    await this.store.close();
  }

  private async enforceKyc(did: string, minScore = this.minReputationScore): Promise<void> {
    if (!this.trustChain) return;
    let res: TrustChainVerifySummary;
    try {
      res = await this.trustChain.verifyDID({ did, minReputationScore: minScore });
    } catch (err) {
      throw new DreamForgeError(
        "TRUSTCHAIN_UNAVAILABLE",
        `TrustChain KYC verification failed closed: ${err instanceof Error ? err.message : String(err)}`,
        503
      );
    }
    if (!res.valid || !res.authorized) {
      await this.store.appendAuditEntry({
        entryId: `daud_${crypto.randomBytes(6).toString("hex")}`,
        eventType: "KYC_REJECTED",
        actorDid: did,
        datasetId: null,
        payload: { status: res.status, reputationScore: res.reputationScore, reasons: res.reasons },
        signer: this.signer,
      });
      throw new DreamForgeError(
        "TRUSTCHAIN_KYC_REJECTED",
        `Agent ${did} rejected by TrustChain ID (status=${res.status ?? "UNKNOWN"}, score=${res.reputationScore ?? "N/A"}): ${res.reasons.join("; ")}`,
        403
      );
    }
  }

  async runSimulationJob(input: RunSimulationInput): Promise<SyntheticDatasetRecord> {
    const name = input.name?.trim();
    const creatorDid = input.creatorDid?.trim();
    if (!name || !creatorDid) {
      throw new DreamForgeError("INVALID_SIMULATION", "name and creatorDid are required.", 400);
    }

    await this.enforceKyc(creatorDid);

    const seed = input.seed?.trim() || `df_seed_${crypto.randomBytes(8).toString("hex")}`;
    const sim = runDeterministicSimulation(input, seed);
    const datasetId = `ds_${crypto.randomBytes(8).toString("hex")}`;
    const mintedAt = new Date().toISOString();
    const sourceSynapseNodeIds = [...new Set((input.sourceSynapseNodeIds ?? []).map((s) => s.trim()).filter(Boolean))];

    const manifest = signProvenanceManifest(this.signer, {
      datasetId,
      name,
      creatorDid,
      scenarioType: input.scenarioType,
      seed,
      episodeCount: sim.episodes.length,
      totalFrames: sim.totalFrames,
      merkleRootSha256: sim.merkleRootSha256,
      overallQualityScore: sim.quality.overallQualityScore,
      sourceSynapseNodeIds,
      mintedAt,
    });

    const defaultPrice =
      input.defaultLicensePriceMicroUsd && input.defaultLicensePriceMicroUsd > 0
        ? Math.round(input.defaultLicensePriceMicroUsd)
        : input.scenarioType === "SYNTHETIC_REASONING_TRACE"
          ? TIER_DEFAULT_FEE_MICRO_USD.ENTERPRISE_AI_LAB
          : TIER_DEFAULT_FEE_MICRO_USD.SOVEREIGN_ROBOTICS_OEM;

    const record: SyntheticDatasetRecord = {
      datasetId,
      name,
      description: input.description?.trim() || `Deterministic ${input.scenarioType} synthetic training dataset.`,
      creatorDid,
      creatorName: input.creatorName?.trim() || creatorDid.slice(0, 32),
      scenarioType: input.scenarioType,
      seed,
      configJson: JSON.stringify({
        episodeCount: sim.episodes.length,
        stepsPerEpisode: input.stepsPerEpisode ?? 60,
        gravityMs2: input.gravityMs2 ?? 9.81,
        sensorNoiseStd: input.sensorNoiseStd ?? 0.005,
        kpGain: input.kpGain ?? 44.0,
        kdGain: input.kdGain ?? 11.5,
        domain: input.domain ?? "enterprise-agent-reasoning",
      }),
      episodeCount: sim.episodes.length,
      totalFrames: sim.totalFrames,
      merkleRootSha256: sim.merkleRootSha256,
      quality: sim.quality,
      sourceSynapseNodeIds,
      defaultLicensePriceMicroUsd: defaultPrice,
      licenseCount: 0,
      totalRevenueMicroUsd: 0,
      manifest,
      episodesPreview: sim.episodes.slice(0, 3),
      allEpisodesJson: JSON.stringify(sim.episodes),
      createdAt: mintedAt,
    };

    await this.store.saveDataset(record);
    await this.store.appendAuditEntry({
      entryId: `daud_${crypto.randomBytes(6).toString("hex")}`,
      eventType: "DATASET_MINTED",
      actorDid: creatorDid,
      datasetId,
      payload: {
        name,
        scenarioType: input.scenarioType,
        seed,
        episodeCount: record.episodeCount,
        totalFrames: record.totalFrames,
        merkleRootSha256: record.merkleRootSha256,
        overallQualityScore: record.quality.overallQualityScore,
      },
      signer: this.signer,
    });

    return record;
  }

  async issueLicense(datasetId: string, input: IssueLicenseInput): Promise<DatasetLicenseRecord> {
    const dataset = await this.store.getDataset(datasetId);
    if (!dataset) {
      throw new DreamForgeError("DATASET_NOT_FOUND", `Synthetic dataset '${datasetId}' not found.`, 404);
    }
    const buyerOrg = input.buyerOrg?.trim();
    const buyerDid = input.buyerDid?.trim();
    if (!buyerOrg || !buyerDid) {
      throw new DreamForgeError("INVALID_BUYER", "buyerOrg and buyerDid are required.", 400);
    }

    // High-value commercial data licenses require verified TrustChain identity
    await this.enforceKyc(buyerDid, this.minReputationScore);

    const feeMicroUsd =
      input.customFeeMicroUsd !== undefined && input.customFeeMicroUsd > 0
        ? Math.round(input.customFeeMicroUsd)
        : TIER_DEFAULT_FEE_MICRO_USD[input.tier];

    if (!Number.isSafeInteger(feeMicroUsd) || feeMicroUsd <= 0) {
      throw new DreamForgeError("INVALID_FEE", "License fee must be a positive safe integer in micro-USD.", 400);
    }

    const creatorRoyaltyMicroUsd = Math.floor((feeMicroUsd * this.creatorRoyaltyBps) / 10_000);
    const a2aFeeMicroUsd = Math.floor((feeMicroUsd * this.a2aFeeBps) / 10_000);
    const treasuryRevenueMicroUsd = feeMicroUsd - creatorRoyaltyMicroUsd - a2aFeeMicroUsd;

    let escrowId: string | null = null;
    if (this.a2aClear) {
      const escrow = await this.a2aClear.createEscrow({
        buyerAgentId: buyerDid,
        sellerAgentId: dataset.creatorDid,
        serviceType: `dreamforge_license_${input.tier.toLowerCase()}`,
        taskSummary: `DreamForge ${input.tier} license for ${dataset.name} (${buyerOrg})`,
        taskSpec: { datasetId, merkleRootSha256: dataset.merkleRootSha256, tier: input.tier },
        escrowAmountMicroUsd: feeMicroUsd,
        maxPriceMicroUsd: feeMicroUsd,
        slaDeadlineEpoch: Math.floor(Date.now() / 1000) + 86400,
        minQualityScore: Math.round(dataset.quality.overallQualityScore),
      });
      escrowId = escrow.escrowId;
    }

    const issuedAt = new Date().toISOString();
    const licenseId = `lic_${crypto.randomBytes(8).toString("hex")}`;
    const licenseHash = sha256Hex(
      canonicalJson({
        licenseId,
        datasetId,
        merkleRootSha256: dataset.merkleRootSha256,
        buyerOrg,
        buyerDid,
        tier: input.tier,
        feeMicroUsd,
        issuedAt,
      })
    );
    const signatureHex = signHash(this.signer, licenseHash);

    const license: DatasetLicenseRecord = {
      licenseId,
      datasetId,
      datasetName: dataset.name,
      buyerOrg,
      buyerDid,
      tier: input.tier,
      feeMicroUsd,
      treasuryRevenueMicroUsd,
      creatorRoyaltyMicroUsd,
      a2aFeeMicroUsd,
      escrowId,
      licenseHash,
      signatureHex,
      issuedAt,
    };

    await this.store.saveLicense(license);
    dataset.licenseCount += 1;
    dataset.totalRevenueMicroUsd += feeMicroUsd;
    await this.store.saveDataset(dataset);

    await this.store.appendAuditEntry({
      entryId: `daud_${crypto.randomBytes(6).toString("hex")}`,
      eventType: "LICENSE_ISSUED",
      actorDid: buyerDid,
      datasetId,
      payload: {
        licenseId,
        buyerOrg,
        tier: input.tier,
        feeMicroUsd,
        treasuryRevenueMicroUsd,
        creatorRoyaltyMicroUsd,
        a2aFeeMicroUsd,
        escrowId,
      },
      signer: this.signer,
    });

    return license;
  }

  async exportDatasetJsonl(datasetId: string, requesterDid?: string): Promise<string> {
    const dataset = await this.store.getDataset(datasetId);
    if (!dataset) {
      throw new DreamForgeError("DATASET_NOT_FOUND", `Synthetic dataset '${datasetId}' not found.`, 404);
    }
    if (requesterDid && requesterDid !== dataset.creatorDid) {
      const lic = await this.store.getLicenseForBuyer(datasetId, requesterDid);
      if (!lic) {
        throw new DreamForgeError(
          "LICENSE_REQUIRED",
          `Buyer ${requesterDid} does not hold an active commercial license for dataset ${datasetId}.`,
          403
        );
      }
    }
    const episodes = JSON.parse(dataset.allEpisodesJson) as SyntheticEpisode[];
    return `${episodes.map((ep) => JSON.stringify({ datasetId, merkleRootSha256: dataset.merkleRootSha256, ...ep })).join("\n")}\n`;
  }

  /**
   * Pins a synthetic dataset's canonical JSONL corpus to IPFS (CIDv1 `bafkrei...`)
   * via the configured local CAS or remote Pinata/Kubo adapter.
   */
  async pinDatasetToIpfs(datasetId: string): Promise<IpfsPinReceipt> {
    const dataset = await this.store.getDataset(datasetId);
    if (!dataset) {
      throw new DreamForgeError("DATASET_NOT_FOUND", `Synthetic dataset '${datasetId}' not found.`, 404);
    }
    const jsonl = await this.exportDatasetJsonl(datasetId);
    const pin = await this.ipfs.pinBytes(`${datasetId}.jsonl`, Buffer.from(jsonl, "utf8"));
    this.datasetCidMap.set(datasetId, pin);
    return pin;
  }

  /**
   * Issues a time-bound Ed25519 Signed Private CDN URL after confirming the buyer holds
   * a valid commercial license (or is the dataset creator). Automatically pins to IPFS if needed.
   */
  async createSignedDownloadUrl(
    datasetId: string,
    options: {
      buyerDid: string;
      ttlSeconds?: number;
      maxDownloads?: number;
      cdnBaseUrl?: string;
      nowEpoch?: number;
    }
  ): Promise<{ pin: IpfsPinReceipt; grant: SignedCdnDownloadGrant }> {
    const dataset = await this.store.getDataset(datasetId);
    if (!dataset) {
      throw new DreamForgeError("DATASET_NOT_FOUND", `Synthetic dataset '${datasetId}' not found.`, 404);
    }
    const buyerDid = options.buyerDid?.trim();
    if (!buyerDid) {
      throw new DreamForgeError("INVALID_BUYER", "buyerDid is required to request a signed CDN download URL.", 400);
    }

    let licenseId = "CREATOR_SELF_ACCESS";
    if (buyerDid !== dataset.creatorDid) {
      const lic = await this.store.getLicenseForBuyer(datasetId, buyerDid);
      if (!lic) {
        throw new DreamForgeError(
          "LICENSE_REQUIRED",
          `Buyer ${buyerDid} does not hold an active commercial license for dataset ${datasetId}.`,
          403
        );
      }
      licenseId = lic.licenseId;
    }

    const pin = this.datasetCidMap.get(datasetId) ?? (await this.pinDatasetToIpfs(datasetId));
    const grant = this.cdnGateway.issueGrant({
      signer: this.signer,
      datasetId,
      cidV1: pin.cidV1,
      licenseId,
      buyerDid,
      ttlSeconds: options.ttlSeconds,
      maxDownloads: options.maxDownloads,
      cdnBaseUrl: options.cdnBaseUrl,
      nowEpoch: options.nowEpoch,
    });

    return { pin, grant };
  }

  /**
   * Validates a time-bound Signed CDN token, enforces quota & CID integrity,
   * and returns the verified pinned JSONL bytes.
   */
  async downloadViaSignedCdn(
    cidV1: string,
    token: string,
    nowEpoch?: number
  ): Promise<{
    content: Buffer;
    datasetId: string;
    licenseId: string;
    buyerDid: string;
    downloadsUsed: number;
    downloadsRemaining: number;
  }> {
    try {
      const verified = this.cdnGateway.verifyAndConsumeToken({
        token,
        expectedCidV1: cidV1,
        signerPublicKeyHex: this.signer.publicKeyHex,
        nowEpoch,
      });
      const content = await this.ipfs.fetchByCid(cidV1);
      if (!content) {
        throw new DreamForgeError("PIN_NOT_FOUND", `Pinned IPFS CID '${cidV1}' not found in storage.`, 404);
      }
      return {
        content,
        datasetId: verified.payload.datasetId,
        licenseId: verified.payload.licenseId,
        buyerDid: verified.payload.buyerDid,
        downloadsUsed: verified.downloadsUsed,
        downloadsRemaining: verified.downloadsRemaining,
      };
    } catch (err) {
      if (err instanceof SignedCdnError) {
        throw new DreamForgeError(err.code, err.message, err.statusCode);
      }
      throw err;
    }
  }

  verifyManifest(manifest: DatasetProvenanceManifest, expectedPublicKeyHex?: string): { valid: boolean; reason?: string } {
    return verifyProvenanceManifest(manifest, expectedPublicKeyHex ?? this.signer.publicKeyHex);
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
        datasetId: entry.datasetId,
        payloadJson: entry.payloadJson,
        previousHash: entry.previousHash,
        createdAt: entry.createdAt,
      });
      if (recomputed !== entry.entryHash) errors.push(`Payload hash mismatch at seq=${entry.seq}`);
      if (
        entry.signerKeyId === this.signer.keyId &&
        !verifySignature(this.signer.publicKeyHex, entry.entryHash, entry.signatureHex)
      ) {
        errors.push(`Invalid Ed25519 signature at seq=${entry.seq}`);
      }
      expectedPrev = entry.entryHash;
      expectedSeq = entry.seq + 1;
    }

    return { valid: errors.length === 0, checkedEntries: entries.length, headHash: expectedPrev, errors };
  }

  async getOverview(): Promise<DreamForgeOverview> {
    const [datasets, licenses, audit] = await Promise.all([
      this.store.listDatasets(50),
      this.store.listLicenses(50),
      this.verifyAuditChain(),
    ]);

    const totalEpisodes = datasets.reduce((s, d) => s + d.episodeCount, 0);
    const totalFrames = datasets.reduce((s, d) => s + d.totalFrames, 0);
    const averageQualityScore =
      datasets.length > 0
        ? Number((datasets.reduce((s, d) => s + d.quality.overallQualityScore, 0) / datasets.length).toFixed(2))
        : 0;
    const totalLicensingVolumeMicroUsd = licenses.reduce((s, l) => s + l.feeMicroUsd, 0);
    const totalTreasuryRevenueMicroUsd = licenses.reduce((s, l) => s + l.treasuryRevenueMicroUsd, 0);
    const totalCreatorRoyaltiesMicroUsd = licenses.reduce((s, l) => s + l.creatorRoyaltyMicroUsd, 0);

    return {
      totalDatasets: datasets.length,
      totalEpisodes,
      totalFrames,
      averageQualityScore,
      totalLicensesIssued: licenses.length,
      totalLicensingVolumeMicroUsd,
      totalTreasuryRevenueMicroUsd,
      totalCreatorRoyaltiesMicroUsd,
      auditChainValid: audit.valid,
      auditEntries: audit.checkedEntries,
      signerKeyId: this.signer.keyId,
      signerPublicKeyHex: this.signer.publicKeyHex,
      datasets: datasets.map(({ allEpisodesJson: _omit, ...rest }) => rest),
      recentLicenses: licenses.slice(0, 15),
    };
  }

  async seedDemoFoundry(): Promise<number> {
    const existing = await this.store.listDatasets(1);
    if (existing.length > 0) return 0;

    const ds1 = await this.runSimulationJob({
      name: "Optimus-6DOF-Manipulation-v2",
      description: "High-precision 2-link PD-controlled pick-and-place physics rollouts under variable 0.4-3.2kg payloads.",
      creatorDid: "did:trustchain:mainnet:RoboticsKinematicsAgent02",
      creatorName: "RoboSim-Foundry",
      scenarioType: "ROBOTICS_ARM_MANIPULATION",
      seed: "nexus-robotics-2026-q4-v1",
      episodeCount: 16,
      stepsPerEpisode: 65,
      kpGain: 48,
      kdGain: 12.5,
      sensorNoiseStd: 0.004,
    });

    const ds2 = await this.runSimulationJob({
      name: "Institutional-Agent-Reasoning-RLVR-v1",
      description: "Counterfactual enterprise governance, ZK-escrow arbitration & SSRF defense reasoning traces.",
      creatorDid: "did:trustchain:mainnet:AlphaQuantHedgeAgent01",
      creatorName: "Nexus-Reasoning-Synthesizer",
      scenarioType: "SYNTHETIC_REASONING_TRACE",
      seed: "nexus-reasoning-rlvr-2026-v1",
      episodeCount: 24,
      domain: "autonomous-commerce-governance",
      sourceSynapseNodeIds: ["syn_demo_sec_10k", "syn_demo_ssrf_defense"],
    });

    await this.issueLicense(ds1.datasetId, {
      buyerOrg: "Sovereign Robotics OEM Consortium",
      buyerDid: "did:trustchain:mainnet:RoboticsOemBuyer01",
      tier: "SOVEREIGN_ROBOTICS_OEM",
      customFeeMicroUsd: 10_000_000_000_000, // $10,000,000
    });
    await this.issueLicense(ds2.datasetId, {
      buyerOrg: "Frontier AI Reasoning Lab",
      buyerDid: "did:trustchain:mainnet:FrontierAiLabBuyer02",
      tier: "ENTERPRISE_AI_LAB",
      customFeeMicroUsd: 2_500_000_000_000, // $2,500,000
    });

    return 2;
  }
}
