import crypto from "node:crypto";
import type { Ed25519Keypair, TrustChainNetwork } from "./types";

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/**
 * Standard ASN.1 DER prefixes for raw 32-byte Ed25519 keys (RFC 8410).
 * Allows interop between raw 32-byte hex keys and Node.js `node:crypto` KeyObjects.
 */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

/** Multicodec varint header for Ed25519 public key (0xed, 0x01). */
const ED25519_MULTICODEC_PREFIX = Buffer.from([0xed, 0x01]);

const DID_REGEX = /^did:trustchain:(mainnet|staging|local):([1-9A-HJ-NP-Za-km-z]{24,48})$/;
const HEX64_REGEX = /^[0-9a-f]{64}$/i;
const HEX128_REGEX = /^[0-9a-f]{128}$/i;

export function encodeBase58Btc(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) {
    leadingZeros += 1;
  }

  let value = 0n;
  for (const byte of bytes) {
    value = (value << 8n) + BigInt(byte);
  }

  let encoded = "";
  while (value > 0n) {
    const remainder = Number(value % 58n);
    value /= 58n;
    encoded = BASE58_ALPHABET[remainder] + encoded;
  }

  return "1".repeat(leadingZeros) + encoded;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

export function sha256Hex(input: string | Uint8Array | Record<string, unknown>): string {
  const hash = crypto.createHash("sha256");
  if (typeof input === "string" || input instanceof Uint8Array) {
    hash.update(input);
  } else {
    hash.update(canonicalJson(input));
  }
  return hash.digest("hex");
}

export function createTrustChainId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
}

export function isValidHex32(hex: string): boolean {
  return HEX64_REGEX.test(hex.trim());
}

export function isValidSignatureHex(hex: string): boolean {
  return HEX128_REGEX.test(hex.trim());
}

export function encodePublicKeyMultibase(rawPublicKeyHex: string): string {
  if (!isValidHex32(rawPublicKeyHex)) {
    throw new Error("Ed25519 public key must be a 64-character hex string (32 bytes)");
  }
  const combined = Buffer.concat([
    ED25519_MULTICODEC_PREFIX,
    Buffer.from(rawPublicKeyHex, "hex"),
  ]);
  return `z${encodeBase58Btc(combined)}`;
}

/**
 * Generates a fresh Ed25519 keypair returning raw 32-byte lowercase hex keys and W3C multibase.
 */
export function generateEd25519Keypair(): Ed25519Keypair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const spki = publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const pkcs8 = privateKey.export({ type: "pkcs8", format: "der" }) as Buffer;
  const rawPub = spki.subarray(spki.length - 32);
  const rawPriv = pkcs8.subarray(pkcs8.length - 32);
  const publicKeyHex = rawPub.toString("hex");
  const privateKeyHex = rawPriv.toString("hex");
  return {
    publicKeyHex,
    privateKeyHex,
    publicKeyMultibase: encodePublicKeyMultibase(publicKeyHex),
  };
}

/**
 * Derives a deterministic, self-certifying W3C DID from a raw 32-byte Ed25519 public key:
 *   `did:trustchain:<network>:<base58btc(0xed01 || sha256(0xed01 || pubKey32)[0..20])>`
 */
export function deriveDidFromPublicKey(
  rawPublicKeyHex: string,
  network: TrustChainNetwork = "mainnet"
): string {
  if (!isValidHex32(rawPublicKeyHex)) {
    throw new Error("Cannot derive DID: publicKeyHex must be 64 hex characters (32 raw bytes)");
  }
  const prefixedKey = Buffer.concat([
    ED25519_MULTICODEC_PREFIX,
    Buffer.from(rawPublicKeyHex.toLowerCase(), "hex"),
  ]);
  const digest20 = crypto.createHash("sha256").update(prefixedKey).digest().subarray(0, 20);
  const methodIdBytes = Buffer.concat([ED25519_MULTICODEC_PREFIX, digest20]);
  return `did:trustchain:${network}:${encodeBase58Btc(methodIdBytes)}`;
}

export function parseDid(did: string): {
  valid: boolean;
  network: TrustChainNetwork | null;
  methodSpecificId: string | null;
} {
  const match = DID_REGEX.exec(did.trim());
  if (!match || !match[1] || !match[2]) {
    return { valid: false, network: null, methodSpecificId: null };
  }
  return {
    valid: true,
    network: match[1] as TrustChainNetwork,
    methodSpecificId: match[2],
  };
}

export function signEd25519Hex(rawPrivateKeyHex: string, message: string | Uint8Array): string {
  if (!isValidHex32(rawPrivateKeyHex)) {
    throw new Error("Ed25519 private key must be a 64-character hex string (32 raw bytes)");
  }
  const pkcs8 = Buffer.concat([
    ED25519_PKCS8_PREFIX,
    Buffer.from(rawPrivateKeyHex.toLowerCase(), "hex"),
  ]);
  const keyObj = crypto.createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" });
  const payload = typeof message === "string" ? Buffer.from(message, "utf8") : Buffer.from(message);
  return crypto.sign(null, payload, keyObj).toString("hex");
}

export function verifyEd25519Hex(
  rawPublicKeyHex: string,
  message: string | Uint8Array,
  signatureHex: string
): boolean {
  if (!isValidHex32(rawPublicKeyHex) || !isValidSignatureHex(signatureHex)) {
    return false;
  }
  try {
    const spki = Buffer.concat([
      ED25519_SPKI_PREFIX,
      Buffer.from(rawPublicKeyHex.toLowerCase(), "hex"),
    ]);
    const keyObj = crypto.createPublicKey({ key: spki, format: "der", type: "spki" });
    const payload = typeof message === "string" ? Buffer.from(message, "utf8") : Buffer.from(message);
    return crypto.verify(null, payload, keyObj, Buffer.from(signatureHex, "hex"));
  } catch {
    return false;
  }
}

export function timingSafeSecretEqual(
  supplied: string | null | undefined,
  expected: string
): boolean {
  if (!supplied || !expected) return false;
  const a = Buffer.from(supplied, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Canonical Proof-of-Possession challenge signed by an agent holding its own Ed25519
 * private key when registering a client-generated public key with TrustChain ID.
 */
export function buildRegistrationChallengeMessage(params: {
  publicKeyHex: string;
  organization: string;
  agentName: string;
  network: TrustChainNetwork;
}): string {
  return `trustchain-pop-v1|${canonicalJson({
    agentName: params.agentName.trim(),
    network: params.network,
    organization: params.organization.trim(),
    publicKeyHex: params.publicKeyHex.toLowerCase(),
  })}`;
}

export function deriveKeyId(rawPublicKeyHex: string): string {
  return `tc_key_${sha256Hex(rawPublicKeyHex.toLowerCase()).slice(0, 12)}`;
}
