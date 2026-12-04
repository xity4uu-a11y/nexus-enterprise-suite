import crypto from "node:crypto";
import type { EnterpriseJwtClaims, EnterpriseLicenseClaims, Groth16ProofEnvelope } from "./types";

const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export const BN254_PRIME_Q =
  21888242871839275222246405745257275088696311157297823662689037894645226208583n;
export const BN254_SNARK_SCALAR_FIELD =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

export class GatewayAuthError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(code: string, message: string, statusCode: number) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function sha256Hex(data: string | Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

// ============================================================================
// LAYER 1: PUBLIC OPEN-CORE — SLIDING-WINDOW RATE LIMITER
// ============================================================================

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  consume(clientKey: string, maxPerMinute: number, nowMs = Date.now()): {
    allowed: boolean;
    remaining: number;
    retryAfterSec: number;
  } {
    const windowStart = nowMs - 60_000;
    const recent = (this.buckets.get(clientKey) ?? []).filter((ts) => ts > windowStart);
    if (recent.length >= maxPerMinute) {
      this.buckets.set(clientKey, recent);
      const oldest = recent[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + 60_000 - nowMs) / 1000));
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    recent.push(nowMs);
    this.buckets.set(clientKey, recent);
    return { allowed: true, remaining: Math.max(0, maxPerMinute - recent.length), retryAfterSec: 0 };
  }
}

// ============================================================================
// LAYER 2: ENTERPRISE SAAS & DATA — JWT + ED25519 LICENSE + GEO/KYC COMPLIANCE
// ============================================================================

export function issueEnterpriseJwt(
  claims: Omit<EnterpriseJwtClaims, "iat" | "exp">,
  secret: string,
  ttlSeconds = 3600,
  nowEpoch = Math.floor(Date.now() / 1000)
): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const fullClaims: EnterpriseJwtClaims = { ...claims, iat: nowEpoch, exp: nowEpoch + ttlSeconds };
  const body = Buffer.from(JSON.stringify(fullClaims)).toString("base64url");
  const signingInput = `${header}.${body}`;
  const sig = crypto.createHmac("sha256", secret).update(signingInput).digest("base64url");
  return `${signingInput}.${sig}`;
}

export function verifyEnterpriseJwt(
  token: string,
  secret: string,
  nowEpoch = Math.floor(Date.now() / 1000)
): EnterpriseJwtClaims {
  const parts = token.trim().split(".");
  if (parts.length !== 3) {
    throw new GatewayAuthError("INVALID_ENTERPRISE_JWT", "Malformed Enterprise JWT.", 401);
  }
  const [headerB64, bodyB64, sigB64] = parts as [string, string, string];
  const expectedSig = crypto.createHmac("sha256", secret).update(`${headerB64}.${bodyB64}`).digest();
  const suppliedSig = Buffer.from(sigB64, "base64url");
  if (expectedSig.length !== suppliedSig.length || !crypto.timingSafeEqual(expectedSig, suppliedSig)) {
    throw new GatewayAuthError("INVALID_ENTERPRISE_JWT", "Enterprise JWT signature verification failed.", 401);
  }

  let claims: EnterpriseJwtClaims;
  try {
    claims = JSON.parse(Buffer.from(bodyB64, "base64url").toString("utf8")) as EnterpriseJwtClaims;
  } catch {
    throw new GatewayAuthError("INVALID_ENTERPRISE_JWT", "Corrupted Enterprise JWT payload.", 401);
  }

  if (!Number.isFinite(claims.exp) || claims.exp < nowEpoch) {
    throw new GatewayAuthError("EXPIRED_ENTERPRISE_JWT", "Enterprise JWT has expired.", 401);
  }
  if (!claims.kycVerified) {
    throw new GatewayAuthError(
      "ENTERPRISE_KYC_REQUIRED",
      "Enterprise Layer 2 endpoints require verified Business KYC/KYB status.",
      403
    );
  }
  return claims;
}

export function getDefaultLicenseAuthority(): { privateKey: crypto.KeyObject; publicKeyHex: string } {
  const seedHex = process.env.AEGIS_LICENSE_SIGNING_SEED?.trim();
  const seed =
    seedHex && /^[0-9a-fA-F]{64}$/.test(seedHex)
      ? Buffer.from(seedHex, "hex")
      : crypto.createHash("sha256").update("aegisgate-open-core-authority-dev-v1").digest();
  const privateKey = crypto.createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
    format: "der",
    type: "pkcs8",
  });
  const spki = crypto.createPublicKey(privateKey).export({ format: "der", type: "spki" });
  return { privateKey, publicKeyHex: spki.subarray(spki.length - 32).toString("hex") };
}

export function issueSignedEnterpriseLicense(
  input: {
    organization: string;
    features?: string[];
    validDays?: number;
    annualContractUsd?: number;
  },
  privateKey?: crypto.KeyObject
): { licenseKey: string; payload: EnterpriseLicenseClaims; publicKeyHex: string } {
  const auth = privateKey
    ? {
        privateKey,
        publicKeyHex: crypto
          .createPublicKey(privateKey)
          .export({ format: "der", type: "spki" })
          .subarray(12)
          .toString("hex"),
      }
    : getDefaultLicenseAuthority();

  const now = new Date();
  const exp = new Date(now.getTime() + Math.max(1, input.validDays ?? 365) * 86_400_000);
  const payload: EnterpriseLicenseClaims = {
    licenseId: `lic_${crypto.randomBytes(6).toString("hex")}`,
    organization: input.organization,
    edition: "ENTERPRISE",
    maxAgents: 100_000,
    annualContractUsd: input.annualContractUsd ?? 100_000,
    features: input.features ?? [
      "NL_POLICY_COMPILER",
      "ATOMIC_ROLLBACK",
      "SOC2_COMPLIANCE_EXPORT",
      "POSTGRES_HA",
      "MULTI_CLUSTER",
    ],
    issuedAt: now.toISOString(),
    expiresAt: exp.toISOString(),
  };

  const canonical = canonicalJson(payload);
  const sigB64 = crypto.sign(null, Buffer.from(canonical, "utf8"), auth.privateKey).toString("base64url");
  const payloadB64 = Buffer.from(canonical, "utf8").toString("base64url");
  return {
    licenseKey: `aegis_lic_v1.${payloadB64}.${sigB64}`,
    payload,
    publicKeyHex: auth.publicKeyHex,
  };
}

export function verifyEnterpriseLicenseHeader(
  licenseKey: string,
  options?: { publicKeyHex?: string; requiredFeature?: string; nowMs?: number }
): EnterpriseLicenseClaims {
  const raw = licenseKey.trim();
  const parts = raw.split(".");
  if (parts.length !== 3 || parts[0] !== "aegis_lic_v1") {
    throw new GatewayAuthError("ENTERPRISE_LICENSE_REQUIRED", "Missing or malformed Ed25519 Enterprise license key.", 402);
  }

  let payload: EnterpriseLicenseClaims;
  let canonical: string;
  try {
    payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as EnterpriseLicenseClaims;
    canonical = canonicalJson(payload);
  } catch {
    throw new GatewayAuthError("ENTERPRISE_LICENSE_REQUIRED", "Corrupted Enterprise license payload.", 402);
  }

  const pubHex = (options?.publicKeyHex ?? process.env.AEGIS_LICENSE_PUBLIC_KEY)?.trim() || getDefaultLicenseAuthority().publicKeyHex;
  const spki = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(pubHex, "hex")]);
  const pubKey = crypto.createPublicKey({ key: spki, format: "der", type: "spki" });
  const ok = crypto.verify(null, Buffer.from(canonical, "utf8"), pubKey, Buffer.from(parts[2]!, "base64url"));
  if (!ok) {
    throw new GatewayAuthError("ENTERPRISE_LICENSE_REQUIRED", "Invalid Ed25519 Enterprise license signature.", 402);
  }

  const nowMs = options?.nowMs ?? Date.now();
  if (Date.parse(payload.expiresAt) < nowMs || payload.edition !== "ENTERPRISE") {
    throw new GatewayAuthError("ENTERPRISE_LICENSE_REQUIRED", "Enterprise license is expired or non-Enterprise.", 402);
  }
  if (options?.requiredFeature && !payload.features.includes(options.requiredFeature)) {
    throw new GatewayAuthError(
      "ENTERPRISE_LICENSE_REQUIRED",
      `Enterprise license ${payload.licenseId} does not unlock feature '${options.requiredFeature}'.`,
      402
    );
  }
  return payload;
}

// ============================================================================
// LAYER 3: DECENTRALIZED A2A — ED25519 SIGNED ENVELOPE + NONCE + GROTH16 ZK PROOF
// ============================================================================

export function createAgentEd25519Keypair(): {
  privateKey: crypto.KeyObject;
  publicKeyHex: string;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const spki = publicKey.export({ format: "der", type: "spki" });
  return { privateKey, publicKeyHex: spki.subarray(spki.length - 32).toString("hex") };
}

export function buildA2ASigningMessage(params: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  bodyBytes: Buffer;
}): string {
  return `${params.method.toUpperCase()}|${params.path}|${params.timestamp}|${params.nonce}|${sha256Hex(params.bodyBytes)}`;
}

export function signA2ARequest(params: {
  privateKey: crypto.KeyObject;
  publicKeyHex: string;
  agentDid: string;
  method: string;
  path: string;
  body?: string | Buffer;
  timestampEpoch?: number;
  nonce?: string;
}): Record<string, string> {
  const timestamp = String(params.timestampEpoch ?? Math.floor(Date.now() / 1000));
  const nonce = params.nonce ?? crypto.randomBytes(12).toString("hex");
  const bodyBytes = Buffer.isBuffer(params.body) ? params.body : Buffer.from(params.body ?? "", "utf8");
  const msg = buildA2ASigningMessage({ method: params.method, path: params.path, timestamp, nonce, bodyBytes });
  const sigHex = crypto.sign(null, Buffer.from(msg, "utf8"), params.privateKey).toString("hex");
  return {
    "x-agent-did": params.agentDid,
    "x-agent-pubkey": params.publicKeyHex,
    "x-agent-timestamp": timestamp,
    "x-agent-nonce": nonce,
    "x-agent-signature": sigHex,
  };
}

export class ReplayNonceStore {
  private readonly seen = new Map<string, number>();

  consume(nonceKey: string, ttlMs = 300_000, nowMs = Date.now()): void {
    // Prune expired nonces periodically
    if (this.seen.size > 4096) {
      for (const [k, exp] of this.seen.entries()) {
        if (exp <= nowMs) this.seen.delete(k);
      }
    }
    const existing = this.seen.get(nonceKey);
    if (existing !== undefined && existing > nowMs) {
      throw new GatewayAuthError("NONCE_REPLAY_DETECTED", "Duplicate A2A request nonce rejected (replay attack).", 409);
    }
    this.seen.set(nonceKey, nowMs + ttlMs);
  }
}

export function verifyA2ASignedEnvelope(params: {
  headers: Record<string, string | string[] | undefined>;
  method: string;
  path: string;
  bodyBytes: Buffer;
  nonceStore: ReplayNonceStore;
  nowEpoch?: number;
}): { agentDid: string; publicKeyHex: string; nonce: string } {
  const getH = (name: string): string => {
    const val = params.headers[name];
    return Array.isArray(val) ? (val[0] ?? "").trim() : (val ?? "").trim();
  };

  const agentDid = getH("x-agent-did");
  const pubHex = getH("x-agent-pubkey");
  const tsStr = getH("x-agent-timestamp");
  const nonce = getH("x-agent-nonce");
  const sigHex = getH("x-agent-signature");

  if (!agentDid || !pubHex || !tsStr || !nonce || !sigHex) {
    throw new GatewayAuthError(
      "A2A_SIGNATURE_REQUIRED",
      "Decentralized A2A Layer 3 requires x-agent-did, x-agent-pubkey, x-agent-timestamp, x-agent-nonce, and x-agent-signature.",
      401
    );
  }
  if (!/^[0-9a-fA-F]{64}$/.test(pubHex)) {
    throw new GatewayAuthError("INVALID_AGENT_PUBKEY", "x-agent-pubkey must be a 64-hex raw Ed25519 public key.", 401);
  }

  const tsEpoch = Number(tsStr);
  const now = params.nowEpoch ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(tsEpoch) || Math.abs(now - tsEpoch) > 120) {
    throw new GatewayAuthError("A2A_TIMESTAMP_SKEW", "A2A request timestamp outside +/- 120s replay window.", 401);
  }

  const msg = buildA2ASigningMessage({
    method: params.method,
    path: params.path,
    timestamp: tsStr,
    nonce,
    bodyBytes: params.bodyBytes,
  });

  try {
    const spki = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(pubHex, "hex")]);
    const pubKey = crypto.createPublicKey({ key: spki, format: "der", type: "spki" });
    const ok = crypto.verify(null, Buffer.from(msg, "utf8"), pubKey, Buffer.from(sigHex, "hex"));
    if (!ok) {
      throw new GatewayAuthError("INVALID_A2A_SIGNATURE", "Ed25519 A2A request signature is invalid.", 403);
    }
  } catch (err) {
    if (err instanceof GatewayAuthError) throw err;
    throw new GatewayAuthError("INVALID_A2A_SIGNATURE", "Failed to verify Ed25519 A2A signature.", 403);
  }

  params.nonceStore.consume(`${agentDid}:${nonce}`);
  return { agentDid, publicKeyHex: pubHex, nonce };
}

/**
 * Validates BN254 Groth16 ZK Proof envelope structure, field bounds (< PRIME_Q and < SNARK_SCALAR_FIELD),
 * and `publicSignals[0] === "1"` (`verified` output flag), plus optional live cryptographic verifier hook.
 */
export async function verifyGroth16Envelope(
  envelope: Groth16ProofEnvelope | null,
  customCryptoVerifier?: (env: Groth16ProofEnvelope) => Promise<boolean>
): Promise<void> {
  if (!envelope || !envelope.proof || !Array.isArray(envelope.publicSignals)) {
    throw new GatewayAuthError(
      "ZK_PROOF_REQUIRED",
      "Protected A2A settlement route requires a BN254 Groth16 ZK Proof (`x-zk-proof` header or JSON `zkProof` field).",
      403
    );
  }
  const { proof, publicSignals } = envelope;
  if (
    !Array.isArray(proof.pi_a) ||
    proof.pi_a.length < 2 ||
    !Array.isArray(proof.pi_b) ||
    proof.pi_b.length < 2 ||
    !Array.isArray(proof.pi_c) ||
    proof.pi_c.length < 2 ||
    publicSignals.length < 1
  ) {
    throw new GatewayAuthError("INVALID_ZK_PROOF", "Malformed Groth16 proof coordinates or empty publicSignals.", 403);
  }

  const checkCoord = (v: string, label: string): void => {
    let bi: bigint;
    try {
      bi = BigInt(v);
    } catch {
      throw new GatewayAuthError("INVALID_ZK_PROOF", `Non-numeric BN254 coordinate in ${label}.`, 403);
    }
    if (bi < 0n || bi >= BN254_PRIME_Q) {
      throw new GatewayAuthError("INVALID_ZK_PROOF", `BN254 coordinate out of prime field in ${label}.`, 403);
    }
  };

  checkCoord(proof.pi_a[0]!, "pi_a[0]");
  checkCoord(proof.pi_a[1]!, "pi_a[1]");
  checkCoord(proof.pi_b[0]![0]!, "pi_b[0][0]");
  checkCoord(proof.pi_b[0]![1]!, "pi_b[0][1]");
  checkCoord(proof.pi_b[1]![0]!, "pi_b[1][0]");
  checkCoord(proof.pi_b[1]![1]!, "pi_b[1][1]");
  checkCoord(proof.pi_c[0]!, "pi_c[0]");
  checkCoord(proof.pi_c[1]!, "pi_c[1]");

  for (let i = 0; i < publicSignals.length; i++) {
    let bi: bigint;
    try {
      bi = BigInt(publicSignals[i]!);
    } catch {
      throw new GatewayAuthError("INVALID_ZK_PROOF", `Non-numeric publicSignal[${i}].`, 403);
    }
    if (bi < 0n || bi >= BN254_SNARK_SCALAR_FIELD) {
      throw new GatewayAuthError("INVALID_ZK_PROOF", `publicSignal[${i}] exceeds BN254 SNARK_SCALAR_FIELD.`, 403);
    }
  }

  if (BigInt(publicSignals[0]!) !== 1n) {
    throw new GatewayAuthError("INVALID_ZK_PROOF", "Groth16 publicSignal[0] (`verified`) must equal 1.", 403);
  }

  if (customCryptoVerifier) {
    const ok = await customCryptoVerifier(envelope);
    if (!ok) {
      throw new GatewayAuthError("INVALID_ZK_PROOF", "Cryptographic Groth16 pairing verification failed.", 403);
    }
  }
}
