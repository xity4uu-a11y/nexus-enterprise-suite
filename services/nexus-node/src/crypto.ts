import crypto from "node:crypto";
import type {
  NodeExecutionReceipt,
  NodeHeartbeatPayload,
  NodeRegistrationPayload,
} from "./types";

const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export interface NodeIdentity {
  nodeDid: string;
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

function encodeBase58(bytes: Buffer): string {
  let num = BigInt(`0x${bytes.toString("hex") || "0"}`);
  let out = "";
  while (num > 0n) {
    const rem = Number(num % 58n);
    num = num / 58n;
    out = BASE58_ALPHABET[rem]! + out;
  }
  for (const b of bytes) {
    if (b === 0) out = "1" + out;
    else break;
  }
  return out || "1";
}

export function deriveNodeDid(publicKeyHex: string, network = "mainnet"): string {
  const pubBytes = Buffer.from(publicKeyHex, "hex");
  const multicodec = Buffer.concat([Buffer.from([0xed, 0x01]), pubBytes]);
  return `did:trustchain:${network}:z${encodeBase58(multicodec)}`;
}

export function createOrLoadNodeIdentity(seedHex?: string, network = "mainnet"): NodeIdentity {
  const rawSeed = seedHex?.trim()
    ? Buffer.from(seedHex.trim(), "hex")
    : crypto.randomBytes(32);
  if (rawSeed.byteLength !== 32) {
    throw new Error("Ed25519 node seed must be exactly 32 bytes (64 hex chars).");
  }
  const privateKey = crypto.createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, rawSeed]),
    format: "der",
    type: "pkcs8",
  });
  const publicKey = crypto.createPublicKey(privateKey);
  const spki = publicKey.export({ format: "der", type: "spki" });
  const publicKeyHex = spki.subarray(spki.length - 32).toString("hex");
  const nodeDid = deriveNodeDid(publicKeyHex, network);
  return { nodeDid, publicKeyHex, privateKey, publicKey };
}

export function signPayloadHex(privateKey: crypto.KeyObject, payload: unknown): string {
  const msg = typeof payload === "string" ? payload : canonicalJson(payload);
  return crypto.sign(null, Buffer.from(msg, "utf8"), privateKey).toString("hex");
}

export function verifyPayloadHex(publicKeyHex: string, payload: unknown, signatureHex: string): boolean {
  try {
    if (!/^[0-9a-fA-F]{64}$/.test(publicKeyHex)) return false;
    const spki = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKeyHex, "hex")]);
    const pubKey = crypto.createPublicKey({ key: spki, format: "der", type: "spki" });
    const msg = typeof payload === "string" ? payload : canonicalJson(payload);
    return crypto.verify(null, Buffer.from(msg, "utf8"), pubKey, Buffer.from(signatureHex, "hex"));
  } catch {
    return false;
  }
}

export function verifyRegistrationSignature(reg: NodeRegistrationPayload): { valid: boolean; reason?: string } {
  const expectedDid = deriveNodeDid(reg.publicKeyHex);
  if (reg.nodeDid !== expectedDid) {
    return { valid: false, reason: `Self-certifying DID mismatch: expected ${expectedDid}` };
  }
  const { signatureHex, ...unsigned } = reg;
  const ok = verifyPayloadHex(reg.publicKeyHex, unsigned, signatureHex);
  return ok ? { valid: true } : { valid: false, reason: "Invalid Ed25519 Proof-of-Possession signature" };
}

export function verifyHeartbeatSignature(
  hb: NodeHeartbeatPayload,
  publicKeyHex: string
): { valid: boolean; reason?: string } {
  const { signatureHex, ...unsigned } = hb;
  const ok = verifyPayloadHex(publicKeyHex, unsigned, signatureHex);
  return ok ? { valid: true } : { valid: false, reason: "Invalid Ed25519 heartbeat signature" };
}

export function verifyReceiptSignature(receipt: NodeExecutionReceipt): { valid: boolean; reason?: string } {
  const expectedDid = deriveNodeDid(receipt.nodePublicKeyHex);
  if (receipt.nodeDid !== expectedDid) {
    return { valid: false, reason: "Receipt nodeDid does not match nodePublicKeyHex" };
  }
  const { signatureHex, ...unsigned } = receipt;
  const ok = verifyPayloadHex(receipt.nodePublicKeyHex, unsigned, signatureHex);
  return ok ? { valid: true } : { valid: false, reason: "Invalid Ed25519 execution receipt signature" };
}
