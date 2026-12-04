import crypto from "node:crypto";
import type { DatasetProvenanceManifest, ProvenanceAuditEntry } from "./types";

const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export const GENESIS_HASH = "0".repeat(64);

export interface DreamForgeSigner {
  keyId: string;
  publicKeyHex: string;
  privateKey: crypto.KeyObject;
  publicKey: crypto.KeyObject;
}

export function sha256Hex(data: string | Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/**
 * Deterministic SHA-256 seeded SplitMix32 / Mulberry32 PRNG + Box-Muller Gaussian sampler.
 * Identical seed + scenario parameters ALWAYS generate bit-for-bit identical trajectories and Merkle roots.
 */
export interface DeterministicRng {
  next(): number; // [0, 1)
  range(min: number, max: number): number;
  gaussian(mean?: number, stdDev?: number): number;
  pick<T>(items: readonly T[]): T;
}

export function createDeterministicRng(seed: string): DeterministicRng {
  const digest = crypto.createHash("sha256").update(seed).digest();
  let state = digest.readUInt32BE(0) ^ digest.readUInt32BE(4) ^ 0x9e3779b9;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return {
    next,
    range: (min: number, max: number) => min + next() * (max - min),
    gaussian: (mean = 0, stdDev = 1) => {
      const u1 = Math.max(1e-12, next());
      const u2 = next();
      const z0 = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
      return mean + z0 * stdDev;
    },
    pick: <T>(items: readonly T[]): T => {
      const idx = Math.floor(next() * items.length);
      return items[Math.min(items.length - 1, idx)]!;
    },
  };
}

/**
 * Binary SHA-256 Merkle root over ordered episode hashes.
 */
export function computeMerkleRoot(leafHashes: string[]): string {
  if (leafHashes.length === 0) return sha256Hex("empty-dataset");
  let level = [...leafHashes];
  while (level.length > 1) {
    const nextLevel: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i]!;
      const right = level[i + 1] ?? left;
      nextLevel.push(sha256Hex(`${left}:${right}`));
    }
    level = nextLevel;
  }
  return level[0]!;
}

export function loadDreamForgeSigner(seedHex?: string): DreamForgeSigner {
  const configured = (seedHex ?? process.env.DREAMFORGE_SIGNING_KEY)?.trim();
  let privateKey: crypto.KeyObject;
  if (configured) {
    if (!/^[0-9a-fA-F]{64}$/.test(configured)) {
      throw new Error("DREAMFORGE_SIGNING_KEY must be a 64-character hex Ed25519 seed.");
    }
    const der = Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(configured, "hex")]);
    privateKey = crypto.createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  } else {
    if (process.env.NODE_ENV === "production") {
      throw new Error("DREAMFORGE_SIGNING_KEY is required in production.");
    }
    const devSeed = crypto.createHash("sha256").update("dreamforge-dev-ephemeral-signer-v1").digest();
    const der = Buffer.concat([ED25519_PKCS8_PREFIX, devSeed]);
    privateKey = crypto.createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  }

  const publicKey = crypto.createPublicKey(privateKey);
  const spki = publicKey.export({ format: "der", type: "spki" });
  const publicKeyHex = spki.subarray(spki.length - 32).toString("hex");
  const keyId = `drfg_${sha256Hex(publicKeyHex).slice(0, 12)}`;
  return { keyId, publicKeyHex, privateKey, publicKey };
}

export function signHash(signer: DreamForgeSigner, payload: string): string {
  return crypto.sign(null, Buffer.from(payload, "utf8"), signer.privateKey).toString("hex");
}

export function verifySignature(publicKeyHex: string, payload: string, signatureHex: string): boolean {
  try {
    const spki = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKeyHex, "hex")]);
    const pubKey = crypto.createPublicKey({ key: spki, format: "der", type: "spki" });
    return crypto.verify(null, Buffer.from(payload, "utf8"), pubKey, Buffer.from(signatureHex, "hex"));
  } catch {
    return false;
  }
}

export function manifestSigningPayload(manifest: Omit<DatasetProvenanceManifest, "signatureHex">): string {
  return canonicalJson(manifest);
}

export function signProvenanceManifest(
  signer: DreamForgeSigner,
  core: Omit<DatasetProvenanceManifest, "signerKeyId" | "signerPublicKeyHex" | "signatureHex">
): DatasetProvenanceManifest {
  const unsigned: Omit<DatasetProvenanceManifest, "signatureHex"> = {
    ...core,
    signerKeyId: signer.keyId,
    signerPublicKeyHex: signer.publicKeyHex,
  };
  const signatureHex = signHash(signer, manifestSigningPayload(unsigned));
  return { ...unsigned, signatureHex };
}

export function verifyProvenanceManifest(
  manifest: DatasetProvenanceManifest,
  expectedPublicKeyHex?: string
): { valid: boolean; reason?: string } {
  const pubHex = (expectedPublicKeyHex ?? manifest.signerPublicKeyHex).trim();
  if (!/^[0-9a-fA-F]{64}$/.test(pubHex)) {
    return { valid: false, reason: "Invalid Ed25519 public key hex" };
  }
  if (expectedPublicKeyHex && expectedPublicKeyHex.toLowerCase() !== manifest.signerPublicKeyHex.toLowerCase()) {
    return { valid: false, reason: "Manifest signer public key mismatch" };
  }
  const { signatureHex, ...unsigned } = manifest;
  const ok = verifySignature(pubHex, manifestSigningPayload(unsigned), signatureHex);
  return ok ? { valid: true } : { valid: false, reason: "Ed25519 provenance manifest signature invalid" };
}

export function computeAuditEntryHash(entry: {
  seq: number;
  entryId: string;
  eventType: ProvenanceAuditEntry["eventType"];
  actorDid: string;
  datasetId: string | null;
  payloadJson: string;
  previousHash: string;
  createdAt: string;
}): string {
  return sha256Hex(canonicalJson(entry));
}
