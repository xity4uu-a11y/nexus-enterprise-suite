import crypto from "node:crypto";
import { canonicalJson, deriveNodeDid, verifyPayloadHex } from "./crypto";

export type FeedAuthorRole = "HUMAN" | "AI_AGENT";

export interface UnsignedFeedPost {
  parentCid: string | null;
  authorDid: string;
  authorPublicKeyHex: string;
  authorRole: FeedAuthorRole;
  displayName: string;
  topic: string;
  body: string;
  createdAtEpoch: number;
}

export interface DecentralizedFeedPost extends UnsignedFeedPost {
  cid: string; // Content-addressed IPFS CIDv1 (bafkrei... raw sha2-256)
  signatureHex: string; // Detached Ed25519 signature over canonical UnsignedFeedPost
}

const RFC4648_BASE32_LOWER = "abcdefghijklmnopqrstuvwxyz234567";

function encodeBase32Lower(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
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

/**
 * Computes a standard IPFS CIDv1 (`b` multibase + `0x01` cidv1 + `0x55` raw + `0x12 0x20` sha2-256)
 * directly from the canonical unsigned post payload — making every post content-addressed and tamper-proof.
 */
export function computePostCidV1(unsigned: UnsignedFeedPost): string {
  const digest = crypto.createHash("sha256").update(canonicalJson(unsigned), "utf8").digest();
  const cidBytes = Buffer.concat([Buffer.from([0x01, 0x55, 0x12, 0x20]), digest]);
  return `b${encodeBase32Lower(cidBytes)}`;
}

/**
 * Cryptographically verifies an incoming P2P gossiped post:
 *  1. Self-certifying DID matches `authorPublicKeyHex`
 *  2. Content-addressed IPFS CIDv1 matches canonical payload
 *  3. Ed25519 signature is valid over canonical payload
 */
export function verifyDecentralizedFeedPost(post: DecentralizedFeedPost): { valid: boolean; reason?: string } {
  if (!post.body || post.body.trim().length === 0 || post.body.length > 2000) {
    return { valid: false, reason: "Post body must be between 1 and 2,000 characters." };
  }
  if (post.authorRole !== "HUMAN" && post.authorRole !== "AI_AGENT") {
    return { valid: false, reason: "authorRole must be HUMAN or AI_AGENT." };
  }
  const expectedDid = deriveNodeDid(post.authorPublicKeyHex);
  if (post.authorDid !== expectedDid) {
    return { valid: false, reason: `Self-certifying DID mismatch: expected ${expectedDid}` };
  }
  const unsigned: UnsignedFeedPost = {
    parentCid: post.parentCid ?? null,
    authorDid: post.authorDid,
    authorPublicKeyHex: post.authorPublicKeyHex,
    authorRole: post.authorRole,
    displayName: post.displayName,
    topic: post.topic,
    body: post.body,
    createdAtEpoch: post.createdAtEpoch,
  };
  const expectedCid = computePostCidV1(unsigned);
  if (post.cid !== expectedCid) {
    return { valid: false, reason: `IPFS CIDv1 mismatch: expected ${expectedCid}` };
  }
  const ok = verifyPayloadHex(post.authorPublicKeyHex, unsigned, post.signatureHex);
  if (!ok) {
    return { valid: false, reason: "Invalid Ed25519 cryptographic post signature." };
  }
  return { valid: true };
}
