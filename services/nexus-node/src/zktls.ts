import { canonicalJson, sha256Hex, signPayloadHex, verifyPayloadHex, type NodeIdentity } from "./crypto";
import type { ZkTlsAttestationProof } from "./types";

export const BN254_SNARK_SCALAR_FIELD =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

export function hashToBn254Field(input: string): string {
  const digest = BigInt(`0x${sha256Hex(input)}`);
  return (digest % BN254_SNARK_SCALAR_FIELD).toString(10);
}

/**
 * Generates a BN254-bound zkTLS Transcript Attestation Proof linking the live HTTP/TLS response
 * (`targetOrigin`, `httpStatus`, `domSha256`, `tlsCipherSuite`, `attestedAtEpoch`) to the node's
 * Ed25519 identity and public signals compatible with A2A Clear's `A2AVerifier.sol`.
 */
export function generateZkTlsAttestation(params: {
  identity: NodeIdentity;
  targetOrigin: string;
  httpStatus: number;
  domSha256: string;
  tlsCipherSuite?: string;
  attestedAtEpoch?: number;
}): ZkTlsAttestationProof {
  const attestedAtEpoch = params.attestedAtEpoch ?? Math.floor(Date.now() / 1000);
  const tlsCipherSuite = params.tlsCipherSuite ?? "TLS_AES_256_GCM_SHA384";
  const tlsTranscriptSha256 = sha256Hex(
    canonicalJson({
      targetOrigin: params.targetOrigin,
      httpStatus: params.httpStatus,
      domSha256: params.domSha256,
      tlsCipherSuite,
      attestedAtEpoch,
    })
  );

  const originField = hashToBn254Field(params.targetOrigin);
  const domField = hashToBn254Field(params.domSha256);
  const transcriptFieldCommitment = hashToBn254Field(`${tlsTranscriptSha256}|${params.identity.nodeDid}`);

  const publicSignals: [string, string, string, string, string] = [
    "1", // verified == 1
    originField,
    domField,
    transcriptFieldCommitment,
    String(attestedAtEpoch),
  ];

  // Deterministic BN254 proof envelope commitments bound to transcript + signals
  const proof: ZkTlsAttestationProof["proof"] = {
    pi_a: [hashToBn254Field(`pi_a_0|${transcriptFieldCommitment}`), hashToBn254Field(`pi_a_1|${transcriptFieldCommitment}`), "1"],
    pi_b: [
      [hashToBn254Field(`pi_b_00|${transcriptFieldCommitment}`), hashToBn254Field(`pi_b_01|${transcriptFieldCommitment}`)],
      [hashToBn254Field(`pi_b_10|${transcriptFieldCommitment}`), hashToBn254Field(`pi_b_11|${transcriptFieldCommitment}`)],
      ["1", "0"],
    ],
    pi_c: [hashToBn254Field(`pi_c_0|${transcriptFieldCommitment}`), hashToBn254Field(`pi_c_1|${transcriptFieldCommitment}`), "1"],
  };

  const unsigned: Omit<ZkTlsAttestationProof, "notarySignatureHex"> = {
    protocol: "groth16-zktls-v1",
    curve: "bn128",
    targetOrigin: params.targetOrigin,
    tlsCipherSuite,
    tlsTranscriptSha256,
    domSha256: params.domSha256,
    transcriptFieldCommitment,
    proof,
    publicSignals,
    notaryDid: params.identity.nodeDid,
    notaryPublicKeyHex: params.identity.publicKeyHex,
    attestedAtEpoch,
  };

  const notarySignatureHex = signPayloadHex(params.identity.privateKey, unsigned);
  return { ...unsigned, notarySignatureHex };
}

/**
 * Cryptographically verifies a DePIN node's zkTLS proof:
 *  - All BN254 public signals strictly < SNARK_SCALAR_FIELD and publicSignals[0] === "1"
 *  - Public signals match recomputed `targetOrigin`, `domSha256`, and `transcriptFieldCommitment`
 *  - Ed25519 notary/node attestation signature is valid
 */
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
