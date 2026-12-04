# DePIN Phase 1: `nexus-node` — Decentralized Browser Worker Node

## Responsibilities
1. **Self-Certifying Ed25519 DID:** Derives `did:trustchain:mainnet:z<base58-multicodec-pubkey>` from the node's Ed25519 private key and signs Proof-of-Possession during `/register`.
2. **Proof-of-Physical-Address (PoPA) & Collateral Bond Binding:** Binds each node to a unique physical network fingerprint hash + on-chain EVM collateral bond address (`0x...`) to prevent Sybil farms.
3. **30-Second Signed Heartbeats:** Broadcasts Ed25519-signed load, latency, uptime, and capacity metrics to `nexus-router` every 30 seconds (`NEXUS_HEARTBEAT_INTERVAL_MS=30000`).
4. **Headless Browsing + Ed25519 Receipt + zkTLS Proof:** Executes SSRF-hardened browsing requests, extracts clean page title/headings/tables/text, and returns BOTH an **Ed25519 Signed Execution Receipt** and a **BN254 zkTLS Transcript Proof** verifiable by `nexus-router` and multi-node consensus.
