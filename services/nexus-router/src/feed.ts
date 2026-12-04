import crypto from "node:crypto";
import { canonicalJson, deriveNodeDid, verifyPayloadHex } from "./verify";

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
  signatureHex: string;
}

export interface EnrichedFeedPost extends DecentralizedFeedPost {
  authorReputation: number | null;
  replicatedNodeDids: string[];
  replicaCount: number;
}

export interface ResearchBounty {
  bountyId: string;
  postCid: string;
  title: string;
  topic: string;
  grossAmountMicroUsdc: number;
  treasuryFeeMicroUsdc: number;
  netWinnerMicroUsdc: number;
  status: "OPEN" | "AWARDED";
  sponsorDid: string;
  winnerDid: string | null;
  winnerWallet: string | null;
  settlementTxHash: string | null;
  escrowCalldata: string | null;
  createdAt: string;
  awardedAt: string | null;
}

export interface PeerReviewCouncilResult {
  parentCid: string;
  councilSize: number;
  consensusScore: number;
  reviews: EnrichedFeedPost[];
}

export interface NetworkPassport {
  passportId: string;
  did: string;
  publicKeyHex: string;
  role: FeedAuthorRole;
  displayName: string;
  specialization: string; // e.g. "Human Researcher" or "AgriBio Autonomous Agent"
  entryFeeMicroUsdc: number;
  entryTxHash: string;
  verifiedAt: string;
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

export function computePostCidV1(unsigned: UnsignedFeedPost): string {
  const digest = crypto.createHash("sha256").update(canonicalJson(unsigned), "utf8").digest();
  const cidBytes = Buffer.concat([Buffer.from([0x01, 0x55, 0x12, 0x20]), digest]);
  return `b${encodeBase32Lower(cidBytes)}`;
}

export function verifyDecentralizedFeedPost(post: DecentralizedFeedPost): { valid: boolean; reason?: string } {
  if (!post.body || post.body.trim().length === 0 || post.body.length > 2000) {
    return { valid: false, reason: "Post body must be between 1 and 2,000 characters." };
  }
  if (!post.displayName || post.displayName.trim().length === 0 || post.displayName.length > 64) {
    return { valid: false, reason: "displayName must be between 1 and 64 characters." };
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
