# DePIN Phase 1: `nexus-router` — Decentralized Mesh Router, Consensus & Slashing Engine

## CEO Risk Mitigations Built Into Core Code
1. **Sybil Attack Prevention:** Enforces TrustChain Reputation `> 500`, minimum collateral bond stake (`>= $1,000` default), Ed25519 Proof-of-Possession, and unique **Proof-of-Physical-Address (`popaProofHash`)** per active node so one attacker cannot spin up 1,000 fake nodes from the same host/subnet.
2. **Fake Data / Byzantine Node Defense:** Verifies every node's **Ed25519 Execution Receipt + BN254 zkTLS Proof**. For sensitive requests (`sensitive: true`), fans out to **3 independent nodes**, enforces **2-of-3 majority `domSha256` consensus**, and automatically **slashes dissenting malicious nodes** (`-450` reputation, capped strictly `< 500` + `50%` collateral bond burned into Slashing Treasury + permanent `SLASHED` eviction).
3. **Latency Optimization:** Exact Haversine great-circle **Geo-Proximity Routing (40%)** + TrustChain Reputation (25%) + Least-Loaded Capacity (20%) + Collateral Stake Weight (15%), backed by an in-memory **Response Cache Layer** (`<1ms` cache hits).
