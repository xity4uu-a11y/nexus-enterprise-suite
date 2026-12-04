import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { canonicalJson, sha256Hex, signHash, verifySignature, type DreamForgeSigner } from "./crypto";

/**
 * DreamForge Decentralized Storage & Private Signed CDN Gateway (Phase 3).
 *
 * Hybrid Data Model:
 *  - Synthetic datasets are content-addressed with genuine IPFS CIDv1 (`bafkrei...`, raw codec 0x55 + sha2-256 multihash 0x12 0x20).
 *  - Content can be pinned to a local CAS mirror AND/OR a remote IPFS Kubo / Pinata pinning service (`IPFS_API_URL` / `PINATA_JWT`).
 *  - Actual dataset downloads are served via a time-bound, Ed25519-signed Private CDN Gateway URL
 *    enforcing license ownership, expiration TTL, single/bounded download quotas, and CIDv1 integrity verification.
 */

const BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";

function base32LowerEncode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

/**
 * Computes a spec-compliant IPFS CIDv1 (multibase 'b' base32lower + version 0x01 + raw codec 0x55
 * + multihash sha2-256 0x12 0x20 + 32-byte digest). Matches `ipfs add --cid-version=1 --raw-leaves`.
 */
export function computeIpfsCidV1(content: Buffer | string): { cidV1: string; sha256Hex: string; sizeBytes: number } {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  const digest = crypto.createHash("sha256").update(buf).digest();
  // CIDv1 binary header: [version=0x01, codec=raw(0x55), multihash_fn=sha2-256(0x12), digest_len=32(0x20)]
  const cidBytes = Buffer.concat([Buffer.from([0x01, 0x55, 0x12, 0x20]), digest]);
  const cidV1 = `b${base32LowerEncode(cidBytes)}`;
  return { cidV1, sha256Hex: digest.toString("hex"), sizeBytes: buf.byteLength };
}

export interface IpfsPinReceipt {
  cidV1: string;
  sha256Hex: string;
  sizeBytes: number;
  provider: "local-cas" | "kubo-http" | "pinata-http";
  gatewayUri: string;
  pinnedAt: string;
}

export interface IpfsPinningAdapter {
  readonly provider: IpfsPinReceipt["provider"];
  pinBytes(fileName: string, content: Buffer): Promise<IpfsPinReceipt>;
  fetchByCid(cidV1: string): Promise<Buffer | null>;
}

/**
 * Deterministic Local Content-Addressed IPFS Store (CAS) with integrity validation on every read.
 */
export class LocalContentAddressedIpfsStore implements IpfsPinningAdapter {
  readonly provider = "local-cas" as const;
  private readonly memoryPins = new Map<string, Buffer>();
  private readonly dirPath: string | null;

  constructor(dirPath?: string | null) {
    this.dirPath = dirPath === undefined ? path.join(process.env.DREAMFORGE_DATA_DIR ?? path.join(process.cwd(), "data"), "ipfs") : dirPath;
    if (this.dirPath) {
      fs.mkdirSync(this.dirPath, { recursive: true });
    }
  }

  async pinBytes(_fileName: string, content: Buffer): Promise<IpfsPinReceipt> {
    const { cidV1, sha256Hex: digest, sizeBytes } = computeIpfsCidV1(content);
    this.memoryPins.set(cidV1, Buffer.from(content));
    if (this.dirPath) {
      const target = path.join(this.dirPath, `${cidV1}.jsonl`);
      fs.writeFileSync(target, content);
    }
    return {
      cidV1,
      sha256Hex: digest,
      sizeBytes,
      provider: this.provider,
      gatewayUri: `ipfs://${cidV1}`,
      pinnedAt: new Date().toISOString(),
    };
  }

  async fetchByCid(cidV1: string): Promise<Buffer | null> {
    if (!/^b[a-z2-7]{58,}$/.test(cidV1)) {
      throw new Error(`Invalid IPFS CIDv1 format: '${cidV1}'`);
    }
    let data = this.memoryPins.get(cidV1) ?? null;
    if (!data && this.dirPath) {
      const target = path.join(this.dirPath, `${cidV1}.jsonl`);
      if (fs.existsSync(target)) {
        data = fs.readFileSync(target);
      }
    }
    if (!data) return null;
    const verified = computeIpfsCidV1(data);
    if (verified.cidV1 !== cidV1) {
      throw new Error(`IPFS content integrity violation: expected ${cidV1}, computed ${verified.cidV1}`);
    }
    return data;
  }
}

/**
 * Remote IPFS Pinning Adapter supporting Kubo HTTP RPC (`IPFS_API_URL`) and Pinata (`PINATA_JWT`),
 * backed by a local CAS cache for fast Private CDN delivery after remote pinning succeeds.
 */
export class RemoteIpfsPinningAdapter implements IpfsPinningAdapter {
  readonly provider: "kubo-http" | "pinata-http";
  private readonly endpointUrl: string;
  private readonly bearerToken?: string;
  private readonly cache: LocalContentAddressedIpfsStore;

  constructor(options: {
    provider: "kubo-http" | "pinata-http";
    endpointUrl: string;
    bearerToken?: string;
    cacheDir?: string | null;
  }) {
    this.provider = options.provider;
    this.endpointUrl = options.endpointUrl.replace(/\/+$/, "");
    this.bearerToken = options.bearerToken?.trim();
    this.cache = new LocalContentAddressedIpfsStore(options.cacheDir ?? null);
  }

  async pinBytes(fileName: string, content: Buffer): Promise<IpfsPinReceipt> {
    const localComputed = computeIpfsCidV1(content);
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(content)], { type: "application/x-ndjson" }), fileName);

    const url =
      this.provider === "pinata-http"
        ? `${this.endpointUrl}/pinning/pinFileToIPFS`
        : `${this.endpointUrl}/api/v0/add?cid-version=1&raw-leaves=true&pin=true`;

    const headers: Record<string, string> = {};
    if (this.bearerToken) headers.Authorization = `Bearer ${this.bearerToken}`;

    const res = await fetch(url, {
      method: "POST",
      headers,
      body: form,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Remote IPFS pin (${this.provider}) failed with HTTP ${res.status}: ${errText}`);
    }
    const body = (await res.json().catch(() => ({}))) as { Hash?: string; IpfsHash?: string };
    const remoteCid = body.Hash ?? body.IpfsHash ?? localComputed.cidV1;

    // Cache locally under computed CIDv1 for instant low-latency signed CDN serving
    await this.cache.pinBytes(fileName, content);

    return {
      cidV1: remoteCid,
      sha256Hex: localComputed.sha256Hex,
      sizeBytes: localComputed.sizeBytes,
      provider: this.provider,
      gatewayUri: `ipfs://${remoteCid}`,
      pinnedAt: new Date().toISOString(),
    };
  }

  async fetchByCid(cidV1: string): Promise<Buffer | null> {
    return this.cache.fetchByCid(cidV1);
  }
}

export function createDefaultIpfsAdapter(dataDir?: string | null): IpfsPinningAdapter {
  const pinataJwt = process.env.PINATA_JWT?.trim();
  if (pinataJwt) {
    return new RemoteIpfsPinningAdapter({
      provider: "pinata-http",
      endpointUrl: process.env.PINATA_API_URL?.trim() || "https://api.pinata.cloud",
      bearerToken: pinataJwt,
      cacheDir: dataDir,
    });
  }
  const kuboUrl = process.env.IPFS_API_URL?.trim();
  if (kuboUrl) {
    return new RemoteIpfsPinningAdapter({
      provider: "kubo-http",
      endpointUrl: kuboUrl,
      bearerToken: process.env.IPFS_API_TOKEN?.trim(),
      cacheDir: dataDir,
    });
  }
  return new LocalContentAddressedIpfsStore(dataDir);
}

export interface SignedCdnTokenPayload {
  tokenId: string;
  datasetId: string;
  cidV1: string;
  licenseId: string;
  buyerDid: string;
  issuedAtEpoch: number;
  expiresAtEpoch: number;
  maxDownloads: number;
}

export interface SignedCdnDownloadGrant {
  tokenId: string;
  datasetId: string;
  cidV1: string;
  licenseId: string;
  buyerDid: string;
  expiresAtIso: string;
  maxDownloads: number;
  signedPath: string;
  signedUrl: string;
  token: string;
  signerKeyId: string;
}

export class SignedCdnError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(code: string, message: string, statusCode: number) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

/**
 * Ed25519 Time-Bound Signed CDN Gateway.
 * Enforces expiration TTL, anti-tamper signature verification, bounded download quotas,
 * and byte-level IPFS CIDv1 integrity checks before streaming datasets.
 */
export class SignedCdnGateway {
  private readonly downloadCounts = new Map<string, number>();

  issueGrant(params: {
    signer: DreamForgeSigner;
    datasetId: string;
    cidV1: string;
    licenseId: string;
    buyerDid: string;
    ttlSeconds?: number;
    maxDownloads?: number;
    cdnBaseUrl?: string;
    nowEpoch?: number;
  }): SignedCdnDownloadGrant {
    const ttl = Math.max(10, Math.min(3600, Math.round(params.ttlSeconds ?? 300)));
    const maxDownloads = Math.max(1, Math.min(100, Math.round(params.maxDownloads ?? 5)));
    const issuedAtEpoch = params.nowEpoch ?? Math.floor(Date.now() / 1000);
    const expiresAtEpoch = issuedAtEpoch + ttl;
    const tokenId = `cdn_${crypto.randomBytes(8).toString("hex")}`;

    const payload: SignedCdnTokenPayload = {
      tokenId,
      datasetId: params.datasetId,
      cidV1: params.cidV1,
      licenseId: params.licenseId,
      buyerDid: params.buyerDid,
      issuedAtEpoch,
      expiresAtEpoch,
      maxDownloads,
    };

    const canonical = canonicalJson(payload);
    const digest = sha256Hex(canonical);
    const sigHex = signHash(params.signer, digest);
    const payloadB64 = Buffer.from(canonical, "utf8").toString("base64url");
    const token = `dfcdn_v1.${payloadB64}.${sigHex}`;

    const signedPath = `/cdn/datasets/${encodeURIComponent(params.cidV1)}?token=${encodeURIComponent(token)}`;
    const base = (params.cdnBaseUrl ?? process.env.DREAMFORGE_CDN_BASE_URL ?? "http://127.0.0.1:3007").replace(/\/+$/, "");

    return {
      tokenId,
      datasetId: params.datasetId,
      cidV1: params.cidV1,
      licenseId: params.licenseId,
      buyerDid: params.buyerDid,
      expiresAtIso: new Date(expiresAtEpoch * 1000).toISOString(),
      maxDownloads,
      signedPath,
      signedUrl: `${base}${signedPath}`,
      token,
      signerKeyId: params.signer.keyId,
    };
  }

  verifyAndConsumeToken(params: {
    token: string;
    expectedCidV1: string;
    signerPublicKeyHex: string;
    nowEpoch?: number;
  }): { payload: SignedCdnTokenPayload; downloadsUsed: number; downloadsRemaining: number } {
    const parts = params.token.trim().split(".");
    if (parts.length !== 3 || parts[0] !== "dfcdn_v1") {
      throw new SignedCdnError("INVALID_CDN_TOKEN", "Malformed DreamForge Signed CDN token.", 403);
    }

    let payload: SignedCdnTokenPayload;
    let canonical: string;
    try {
      const rawJson = Buffer.from(parts[1]!, "base64url").toString("utf8");
      payload = JSON.parse(rawJson) as SignedCdnTokenPayload;
      canonical = canonicalJson(payload);
    } catch {
      throw new SignedCdnError("CORRUPT_CDN_TOKEN", "Corrupted Signed CDN token payload.", 403);
    }

    const digest = sha256Hex(canonical);
    if (!verifySignature(params.signerPublicKeyHex, digest, parts[2]!)) {
      throw new SignedCdnError("INVALID_DOWNLOAD_SIGNATURE", "Ed25519 Signed CDN signature verification failed.", 403);
    }

    if (payload.cidV1 !== params.expectedCidV1) {
      throw new SignedCdnError(
        "CID_MISMATCH",
        `Signed CDN token is bound to CID ${payload.cidV1}, not ${params.expectedCidV1}.`,
        403
      );
    }

    const now = params.nowEpoch ?? Math.floor(Date.now() / 1000);
    if (now > payload.expiresAtEpoch) {
      throw new SignedCdnError(
        "DOWNLOAD_URL_EXPIRED",
        `Signed CDN download URL expired at ${new Date(payload.expiresAtEpoch * 1000).toISOString()}.`,
        410
      );
    }

    const used = this.downloadCounts.get(payload.tokenId) ?? 0;
    if (used >= payload.maxDownloads) {
      throw new SignedCdnError(
        "DOWNLOAD_LIMIT_EXCEEDED",
        `Signed CDN download quota exceeded (${payload.maxDownloads}/${payload.maxDownloads}).`,
        429
      );
    }

    const nextUsed = used + 1;
    this.downloadCounts.set(payload.tokenId, nextUsed);
    return {
      payload,
      downloadsUsed: nextUsed,
      downloadsRemaining: Math.max(0, payload.maxDownloads - nextUsed),
    };
  }
}
