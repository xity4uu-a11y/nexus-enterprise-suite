import crypto from "node:crypto";
import type { GraphAuditEntry } from "./types";

const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export const GENESIS_HASH = "0".repeat(64);

export interface SynapseSigner {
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

export function loadSynapseSigner(seedHex?: string): SynapseSigner {
  const configured = (seedHex ?? process.env.SYNAPSE_NET_SIGNING_KEY)?.trim();
  let privateKey: crypto.KeyObject;
  if (configured) {
    if (!/^[0-9a-fA-F]{64}$/.test(configured)) {
      throw new Error("SYNAPSE_NET_SIGNING_KEY must be a 64-character hex Ed25519 seed.");
    }
    const der = Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(configured, "hex")]);
    privateKey = crypto.createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  } else {
    if (process.env.NODE_ENV === "production") {
      throw new Error("SYNAPSE_NET_SIGNING_KEY is required in production.");
    }
    const devSeed = crypto.createHash("sha256").update("synapse-net-dev-ephemeral-signer-v1").digest();
    const der = Buffer.concat([ED25519_PKCS8_PREFIX, devSeed]);
    privateKey = crypto.createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  }

  const publicKey = crypto.createPublicKey(privateKey);
  const spki = publicKey.export({ format: "der", type: "spki" });
  const publicKeyHex = spki.subarray(spki.length - 32).toString("hex");
  const keyId = `syn_${sha256Hex(publicKeyHex).slice(0, 12)}`;
  return { keyId, publicKeyHex, privateKey, publicKey };
}

export function signHash(signer: SynapseSigner, hashHex: string): string {
  return crypto.sign(null, Buffer.from(hashHex, "utf8"), signer.privateKey).toString("hex");
}

export function verifyHashSignature(publicKeyHex: string, hashHex: string, signatureHex: string): boolean {
  try {
    const spki = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKeyHex, "hex")]);
    const pubKey = crypto.createPublicKey({ key: spki, format: "der", type: "spki" });
    return crypto.verify(null, Buffer.from(hashHex, "utf8"), pubKey, Buffer.from(signatureHex, "hex"));
  } catch {
    return false;
  }
}

export function computeNodeContentHash(input: {
  authorDid: string;
  category: string;
  domain: string;
  title: string;
  summary: string;
  content: string;
  premiumPayload: string | null;
  tags: string[];
  citationReceiptIds: string[];
}): string {
  return sha256Hex(canonicalJson(input));
}

export function computeAuditEntryHash(entry: {
  seq: number;
  entryId: string;
  eventType: GraphAuditEntry["eventType"];
  actorDid: string;
  targetId: string | null;
  payloadJson: string;
  previousHash: string;
  createdAt: string;
}): string {
  return sha256Hex(canonicalJson(entry));
}
