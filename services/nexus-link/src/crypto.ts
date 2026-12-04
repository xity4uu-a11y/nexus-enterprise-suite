import crypto from "node:crypto";
import type { BrowserAuditEntry, PageExecutionReceipt } from "./types";

const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export const GENESIS_HASH = "0".repeat(64);

export interface NexusLinkSigner {
  keyId: string;
  publicKeyHex: string;
  privateKey: crypto.KeyObject;
  publicKey: crypto.KeyObject;
}

export function sha256Hex(data: string | Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function loadNexusLinkSigner(seedHex?: string): NexusLinkSigner {
  const configured = (seedHex ?? process.env.NEXUS_LINK_SIGNING_KEY)?.trim();
  let privateKey: crypto.KeyObject;
  if (configured) {
    if (!/^[0-9a-fA-F]{64}$/.test(configured)) {
      throw new Error("NEXUS_LINK_SIGNING_KEY must be a 64-character hex Ed25519 seed.");
    }
    const der = Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(configured, "hex")]);
    privateKey = crypto.createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  } else {
    if (process.env.NODE_ENV === "production") {
      throw new Error("NEXUS_LINK_SIGNING_KEY is required in production.");
    }
    const deterministicDevSeed = crypto.createHash("sha256").update("nexus-link-dev-ephemeral-signer-v1").digest();
    const der = Buffer.concat([ED25519_PKCS8_PREFIX, deterministicDevSeed]);
    privateKey = crypto.createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  }

  const publicKey = crypto.createPublicKey(privateKey);
  const spki = publicKey.export({ format: "der", type: "spki" });
  const rawPub = spki.subarray(spki.length - 32);
  const publicKeyHex = rawPub.toString("hex");
  const keyId = `nxlk_${sha256Hex(publicKeyHex).slice(0, 12)}`;
  return { keyId, publicKeyHex, privateKey, publicKey };
}

export function receiptSigningPayload(receipt: Omit<PageExecutionReceipt, "signatureHex">): string {
  return canonicalJson({
    receiptId: receipt.receiptId,
    sessionId: receipt.sessionId,
    agentDid: receipt.agentDid,
    actionType: receipt.actionType,
    targetRef: receipt.targetRef,
    url: receipt.url,
    finalUrl: receipt.finalUrl,
    httpStatus: receipt.httpStatus,
    domSha256: receipt.domSha256,
    extractedDataSha256: receipt.extractedDataSha256,
    accessibilityNodeCount: receipt.accessibilityNodeCount,
    issuedAt: receipt.issuedAt,
    signerKeyId: receipt.signerKeyId,
    signerPublicKeyHex: receipt.signerPublicKeyHex,
  });
}

export function signExecutionReceipt(
  signer: NexusLinkSigner,
  receiptCore: Omit<PageExecutionReceipt, "signerKeyId" | "signerPublicKeyHex" | "signatureHex">
): PageExecutionReceipt {
  const unsigned: Omit<PageExecutionReceipt, "signatureHex"> = {
    ...receiptCore,
    signerKeyId: signer.keyId,
    signerPublicKeyHex: signer.publicKeyHex,
  };
  const payload = receiptSigningPayload(unsigned);
  const sig = crypto.sign(null, Buffer.from(payload, "utf8"), signer.privateKey).toString("hex");
  return { ...unsigned, signatureHex: sig };
}

export function verifyExecutionReceiptSignature(
  receipt: PageExecutionReceipt,
  expectedPublicKeyHex?: string
): { valid: boolean; reason?: string } {
  try {
    const pubHex = (expectedPublicKeyHex ?? receipt.signerPublicKeyHex).trim();
    if (!/^[0-9a-fA-F]{64}$/.test(pubHex)) {
      return { valid: false, reason: "Invalid Ed25519 public key hex" };
    }
    if (expectedPublicKeyHex && expectedPublicKeyHex.toLowerCase() !== receipt.signerPublicKeyHex.toLowerCase()) {
      return { valid: false, reason: "Receipt signer public key mismatch" };
    }
    const spki = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(pubHex, "hex")]);
    const pubKey = crypto.createPublicKey({ key: spki, format: "der", type: "spki" });
    const { signatureHex, ...unsigned } = receipt;
    const payload = receiptSigningPayload(unsigned);
    const ok = crypto.verify(null, Buffer.from(payload, "utf8"), pubKey, Buffer.from(signatureHex, "hex"));
    return ok ? { valid: true } : { valid: false, reason: "Ed25519 receipt signature invalid" };
  } catch (err) {
    return { valid: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

export function computeAuditEntryHash(entry: {
  seq: number;
  entryId: string;
  eventType: BrowserAuditEntry["eventType"];
  sessionId: string | null;
  agentDid: string;
  payloadJson: string;
  previousHash: string;
  createdAt: string;
}): string {
  return sha256Hex(
    canonicalJson({
      seq: entry.seq,
      entryId: entry.entryId,
      eventType: entry.eventType,
      sessionId: entry.sessionId,
      agentDid: entry.agentDid,
      payloadJson: entry.payloadJson,
      previousHash: entry.previousHash,
      createdAt: entry.createdAt,
    })
  );
}

export function signAuditHash(signer: NexusLinkSigner, entryHash: string): string {
  return crypto.sign(null, Buffer.from(entryHash, "utf8"), signer.privateKey).toString("hex");
}

export function verifyAuditSignature(publicKeyHex: string, entryHash: string, signatureHex: string): boolean {
  try {
    const spki = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKeyHex, "hex")]);
    const pubKey = crypto.createPublicKey({ key: spki, format: "der", type: "spki" });
    return crypto.verify(null, Buffer.from(entryHash, "utf8"), pubKey, Buffer.from(signatureHex, "hex"));
  } catch {
    return false;
  }
}
