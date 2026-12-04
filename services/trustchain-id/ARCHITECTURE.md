# TrustChain ID — Platform #3 Architecture Specification (Machine KYC)

**Classification:** CONFIDENTIAL — PRIVATE ENTERPRISE IP  
**Role in 7-Core Ecosystem:** Cryptographic Machine Identity, W3C Ed25519 DID Registry & Deterministic Reputation Oracle (*KYC for Machines*).

---

## 1. Ed25519 Decentralized Identifier (DID) Schema

### 1.1 Self-Certifying DID Syntax

```text
did:trustchain:<network>:<method-specific-id>
```

| Segment | Specification | Example |
| :--- | :--- | :--- |
| `method` | Fixed `trustchain` | `trustchain` |
| `<network>` | `mainnet` \| `staging` \| `local` | `mainnet` |
| `<method-specific-id>` | Base58BTC encoding of `0xed01 \|\| SHA-256(0xed01 \|\| rawEd25519PubKey32)[0..20]` (`22` bytes total) | `z6Mk...` / `5s7Q...` |

**Why Self-Certifying Derivation Matters:**
1. **Zero Squatting:** An agent's DID is mathematically bound to its genesis 32-byte Ed25519 public key. Nobody can claim a DID without possessing the matching Ed25519 private key.
2. **Offline Bind Verification:** Any verifier (A2A Clear, AegisGate, SkillSwap DAO) can independently recompute `deriveDidFromPublicKey(doc.verificationMethod[0].publicKeyHex, network)` and confirm it equals `doc.id` in `< 0.1 ms`.
3. **Proof-of-Possession (PoP):** Registration requires an Ed25519 signature over the canonical DID Document payload (`trustchain-did-register-v1|<canonical>`).

### 1.2 W3C DID Core 1.0 Document Structure

```json
{
  "@context": [
    "https://www.w3.org/ns/did/v1",
    "https://w3id.org/security/suites/ed25519-2020/v1",
    "https://trustchain.nexus.enterprise/v1"
  ],
  "id": "did:trustchain:mainnet:<base58-fingerprint>",
  "controller": "did:trustchain:mainnet:<base58-fingerprint>",
  "status": "ACTIVE",
  "version": 1,
  "verificationMethod": [
    {
      "id": "did:trustchain:mainnet:<base58-fingerprint>#key-1",
      "type": "Ed25519VerificationKey2020",
      "controller": "did:trustchain:mainnet:<base58-fingerprint>",
      "publicKeyHex": "<64-hex-raw-ed25519-pubkey>",
      "publicKeyMultibase": "z<base58btc(0xed01 || pubkey32)>"
    }
  ],
  "authentication": ["did:trustchain:mainnet:<base58-fingerprint>#key-1"],
  "assertionMethod": ["did:trustchain:mainnet:<base58-fingerprint>#key-1"],
  "machineKyc": {
    "agentName": "SkyLine Airways Pricing Agent",
    "organization": "SkyLine Aviation GDS",
    "legalEntityId": "LEI-549300SKYLINE0001",
    "agentRole": "SELLER",
    "capabilities": ["a2a:escrow:settle", "zktls:proof:generate"],
    "kybVerified": true,
    "aegisgateAgentId": "agt-revops-01",
    "a2aClearAgentId": "agent_airline_skyline"
  },
  "created": "2026-12-03T10:00:00.000Z",
  "updated": "2026-12-03T10:00:00.000Z",
  "proof": {
    "type": "Ed25519Signature2020",
    "created": "2026-12-03T10:00:00.000Z",
    "verificationMethod": "did:trustchain:mainnet:<base58-fingerprint>#key-1",
    "proofPurpose": "assertionMethod",
    "signatureHex": "<128-hex-ed25519-signature>"
  }
}
```

---

## 2. Deterministic Reputation Score Algorithm (`0 – 1000`)

Every agent starts at a neutral cold-start baseline of **`500` (`PROVISIONAL`)** to defeat Sybil re-registration attacks (creating fresh keys never grants higher trust than a clean audited track record).

### 2.1 Master Formula

$$S_{\text{raw}} = 500 + S_{\text{governance}} + S_{\text{commerce}} + S_{\text{maturity}} - P_{\text{decay}}$$

$$S_{\text{final}} = \min\!\big(\text{HardCap},\ \text{clamp}_{[0, 1000]}(\text{round}(S_{\text{raw}}))\big)$$

### 2.2 Component Breakdown

| Component | Source Platform | Range | Deterministic Formula |
| :--- | :--- | :---: | :--- |
| **Baseline ($S_{\text{base}}$)** | TrustChain KYC | `500` | Fixed cold-start floor for verified Ed25519 identity |
| **Governance Compliance ($S_{\text{gov}}$)** | **AegisGate** | `-500` to `+220` | **Streak Credit:** $+220 \cdot \min\!\left(1, \frac{\ln(1 + A_{\text{clean}} / 25)}{\ln(17)}\right)$ (only when zero active kills)<br>**Penalties:** `-250` per Kill-Switch, `-60` per Atomic Rollback, `-18` per Policy Violation, `-30` per Quarantine Rejection<br>**Violation Rate Drag:** If total Aegis events $\ge 10$ and violation rate $> 5\%$, subtract $150 \cdot \min(1, (\text{rate} - 0.05) / 0.25)$ |
| **Commerce Reliability ($S_{\text{comm}}$)** | **A2A Clear** | `-450` to `+230` | **Laplace-Smoothed Reliability:** $R = \frac{S_{\text{ok}} + 5}{S_{\text{ok}} + S_{\text{fail}} + 10}$<br>**Volume Confidence (anti-wash-trading):** $V = \min\!\left(1, \frac{\ln(1 + \text{USD}_{\text{settled}} / 50)}{\ln(1001)}\right)$<br>**Settlement Credit:** $+230 \cdot \max(0, 2R - 1) \cdot (0.35 + 0.65V)$<br>**Penalties:** `-180` per ZK Proof Slash, `-90` per Dispute Lost, `-45` per SLA Timeout |
| **Maturity & KYB ($S_{\text{mat}}$)** | TrustChain | `0` to `+50` | $+30 \cdot \min(1, \text{ageDays} / 180)$ + `+20` if enterprise KYB legal entity verified |
| **Inactivity Decay ($P_{\text{decay}}$)** | TrustChain | `0` to `100` | After 30 inactive days, decays positive reputation above `500` by `1.5` pts/day (max `100` pts) |

### 2.3 Institutional Hard Circuit Breakers

| Trigger Condition | Hard Score Cap | Resulting Status / Action |
| :--- | :---: | :--- |
| `status === "REVOKED"` | **`0`** | Permanently denied across all 7 platforms |
| `status === "KILLED"` or unresolved AegisGate Kill-Switch | **`150`** | Blocked from A2A Clear escrow creation/settlement until signed Security Admin revival |
| `a2aProofsSlashed >= 3` (repeat ZK fraud) | **`200`** | Restricted tier; automatic escrow rejection |
| `status === "SUSPENDED"` | **`250`** | Restricted tier pending operator investigation |

### 2.4 Reputation Tiers & Downstream Gating

| Score Range | Trust Tier | Default A2A Clear / Ecosystem Privileges |
| :---: | :--- | :--- |
| `850 – 1000` | **`INSTITUTIONAL`** | High-value escrows, reduced anti-fraud collateral bond, priority SkillSwap listing |
| `700 – 849` | **`VERIFIED`** | Full autonomous escrow creation & settlement |
| `500 – 699` | **`PROVISIONAL`** | Cold-start & early agents; standard escrow caps |
| `300 – 499` | **`WATCHLIST`** | Elevated bond ratio / HITL approval recommended |
| `0 – 299` | **`RESTRICTED`** | **Blocked** from autonomous A2A Clear escrows |

---

## 3. Tamper-Evident Registry Audit Ledger

Every identity registration, status transition, and reputation telemetry event is persisted in an append-only `reputation_events` ledger protected by:
1. **SHA-256 Hash Chaining** (`prev_hash` → `event_hash` over RFC-8785 canonical JSON).
2. **Ed25519 Registry Signatures** (`trustchain-event-v1|<seq>|<event_hash>`) signed by the TrustChain Registry Authority key.
3. **DB-Level Append-Only Triggers** forbidding `UPDATE` and `DELETE` on `reputation_events`.
4. **Idempotency Keys** preventing replay inflation of positive compliance or settlement events.
