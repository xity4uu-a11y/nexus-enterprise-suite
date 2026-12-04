import nacl from "tweetnacl";

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export const SEED_HEX_REGEX = /^[0-9a-fA-F]{64}$/;

export interface OperatorEd25519Identity {
  nodeDid: string;
  publicKeyHex: string;
  secretKey: Uint8Array;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().replace(/^0x/i, "");
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error("Invalid hex string.");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

function encodeBase58(bytes: Uint8Array): string {
  const hex = bytesToHex(bytes);
  let num = BigInt(hex ? `0x${hex}` : "0x0");
  let out = "";
  while (num > 0n) {
    const rem = Number(num % 58n);
    num = num / 58n;
    out = BASE58_ALPHABET[rem]! + out;
  }
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) out = "1" + out;
    else break;
  }
  return out || "1";
}

/**
 * Derives the exact self-certifying `did:trustchain:mainnet:z...` identifier matching
 * `services/nexus-node` and `services/nexus-router` (multicodec prefix 0xed 0x01 + 32-byte Ed25519 pubkey).
 */
export function deriveTrustChainDid(publicKeyBytes: Uint8Array, network = "mainnet"): string {
  if (publicKeyBytes.length !== 32) {
    throw new Error("Ed25519 public key must be exactly 32 bytes.");
  }
  const multicodec = new Uint8Array(34);
  multicodec[0] = 0xed;
  multicodec[1] = 0x01;
  multicodec.set(publicKeyBytes, 2);
  return `did:trustchain:${network}:z${encodeBase58(multicodec)}`;
}

/**
 * Derives the node operator's Ed25519 identity 100% locally in the browser using `tweetnacl`.
 * The 32-byte private seed NEVER leaves the client.
 */
export function deriveIdentityFromSeedHex(seedHex: string): OperatorEd25519Identity {
  const cleaned = seedHex.trim().replace(/^0x/i, "");
  if (!SEED_HEX_REGEX.test(cleaned)) {
    throw new Error("Operator seed must be exactly 64 hex characters (32 bytes from operator-seed.hex).");
  }
  const seedBytes = hexToBytes(cleaned);
  const keyPair = nacl.sign.keyPair.fromSeed(seedBytes);
  const publicKeyHex = bytesToHex(keyPair.publicKey);
  const nodeDid = deriveTrustChainDid(keyPair.publicKey);
  return {
    nodeDid,
    publicKeyHex,
    secretKey: keyPair.secretKey,
  };
}

/**
 * Produces a 64-byte RFC 8032 Ed25519 detached signature over a UTF-8 challenge message.
 * Verified natively on the router by Node's `crypto.verify(null, ...)`.
 */
export function signChallengeMessage(message: string, secretKey: Uint8Array): string {
  const msgBytes = new TextEncoder().encode(message);
  const sig = nacl.sign.detached(msgBytes, secretKey);
  return bytesToHex(sig);
}

export function generateRandomSeedHex(): string {
  return bytesToHex(nacl.randomBytes(32));
}

/**
 * Derives a deterministic 32-byte Ed25519 seed from an EIP-1193 browser wallet signature
 * (e.g., MetaMask / Coinbase Wallet) via WebCrypto SHA-256.
 */
export async function deriveSeedHexFromWalletSignature(signatureHex: string): Promise<string> {
  const bytes = new TextEncoder().encode(`nexus-depin-operator-seed-v1:${signatureHex.trim().toLowerCase()}`);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return bytesToHex(new Uint8Array(digest));
}

const RFC4648_BASE32_LOWER = "abcdefghijklmnopqrstuvwxyz234567";

function encodeBase32Lower(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i]!;
    bits += 8;
    while (bits >= 5) {
      output += RFC4648_BASE32_LOWER[(value >>> (bits - 5)) & 31]!;
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += RFC4648_BASE32_LOWER[(value << (5 - bits)) & 31]!;
  }
  return output;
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
 * Signs a Human or AI Agent decentralized feed post 100% locally in the browser using tweetnacl
 * and computes its exact content-addressed IPFS CIDv1 (`bafkrei...`) via WebCrypto SHA-256.
 */
export async function createSignedFeedPostBrowser(params: {
  seedHex: string;
  parentCid?: string | null;
  authorRole: "HUMAN" | "AI_AGENT";
  displayName: string;
  topic: string;
  body: string;
}): Promise<{
  cid: string;
  parentCid: string | null;
  authorDid: string;
  authorPublicKeyHex: string;
  authorRole: "HUMAN" | "AI_AGENT";
  displayName: string;
  topic: string;
  body: string;
  createdAtEpoch: number;
  signatureHex: string;
}> {
  const id = deriveIdentityFromSeedHex(params.seedHex);
  const unsigned = {
    parentCid: params.parentCid ?? null,
    authorDid: id.nodeDid,
    authorPublicKeyHex: id.publicKeyHex,
    authorRole: params.authorRole,
    displayName: params.displayName.trim() || "Anonymous Citizen",
    topic: params.topic.trim() || "general",
    body: params.body.trim(),
    createdAtEpoch: Math.floor(Date.now() / 1000),
  };
  const canonical = canonicalJson(unsigned);
  const digest = new Uint8Array(
    await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical))
  );
  const cidBytes = new Uint8Array(4 + digest.length);
  cidBytes.set([0x01, 0x55, 0x12, 0x20], 0);
  cidBytes.set(digest, 4);
  const cid = `b${encodeBase32Lower(cidBytes)}`;
  const signatureHex = signChallengeMessage(canonical, id.secretKey);
  return { ...unsigned, cid, signatureHex };
}
