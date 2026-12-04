import crypto from "node:crypto";
import type {
  NodeExecutionReceipt,
  NodeHeartbeatPayload,
  NodeRegistrationPayload,
  ZkTlsAttestationProof,
} from "./types";

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export const BN254_SNARK_SCALAR_FIELD =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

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

export function hashToBn254Field(input: string): string {
  const digest = BigInt(`0x${sha256Hex(input)}`);
  return (digest % BN254_SNARK_SCALAR_FIELD).toString(10);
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

export function verifyZkTlsAttestation(
  zkTls: ZkTlsAttestationProof,
  expected: { targetOrigin: string; domSha256: string; nodeDid: string; nodePublicKeyHex: string }
): { valid: boolean; reason?: string } {
  if (zkTls.protocol !== "groth16-zktls-v1" || zkTls.curve !== "bn128") {
    return { valid: false, reason: "Unsupported zkTLS protocol or curve" };
  }
  if (zkTls.notaryDid !== expected.nodeDid || zkTls.notaryPublicKeyHex !== expected.nodePublicKeyHex) {
    return { valid: false, reason: "zkTLS proof identity does not match executing node DID" };
  }
  if (zkTls.targetOrigin !== expected.targetOrigin) {
    return { valid: false, reason: `zkTLS targetOrigin mismatch (${zkTls.targetOrigin} != ${expected.targetOrigin})` };
  }
  if (zkTls.domSha256 !== expected.domSha256) {
    return { valid: false, reason: "zkTLS domSha256 does not match execution receipt DOM hash" };
  }

  for (let i = 0; i < zkTls.publicSignals.length; i++) {
    let val: bigint;
    try {
      val = BigInt(zkTls.publicSignals[i]!);
    } catch {
      return { valid: false, reason: `Non-numeric zkTLS public signal at index ${i}` };
    }
    if (val < 0n || val >= BN254_SNARK_SCALAR_FIELD) {
      return { valid: false, reason: `zkTLS public signal[${i}] out of BN254 scalar field` };
    }
  }

  if (zkTls.publicSignals[0] !== "1") {
    return { valid: false, reason: "zkTLS publicSignals[0] (verified) must equal 1" };
  }
  if (zkTls.publicSignals[1] !== hashToBn254Field(expected.targetOrigin)) {
    return { valid: false, reason: "zkTLS origin field signal mismatch" };
  }
  if (zkTls.publicSignals[2] !== hashToBn254Field(expected.domSha256)) {
    return { valid: false, reason: "zkTLS domSha256 field signal mismatch" };
  }
  const expectedTranscriptCommit = hashToBn254Field(`${zkTls.tlsTranscriptSha256}|${expected.nodeDid}`);
  if (zkTls.transcriptFieldCommitment !== expectedTranscriptCommit || zkTls.publicSignals[3] !== expectedTranscriptCommit) {
    return { valid: false, reason: "zkTLS transcript commitment mismatch" };
  }

  const { notarySignatureHex, ...unsigned } = zkTls;
  if (!verifyPayloadHex(expected.nodePublicKeyHex, unsigned, notarySignatureHex)) {
    return { valid: false, reason: "Invalid Ed25519 zkTLS attestation signature" };
  }
  return { valid: true };
}
