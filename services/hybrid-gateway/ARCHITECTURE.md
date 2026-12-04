# Phase 4: 3-Layer Hybrid Access Middleware Gateway (`:8080`)

## Architectural Role — "Ethereum + Red Hat" Hybrid Routing Control Plane
Routes every incoming request across the **7-Platform Nexus Enterprise Suite** according to its trust and compliance layer:

| Layer | Route Prefix | Security & Access Controls | VPN / Tor | Upstream Targets |
| :--- | :--- | :--- | :---: | :--- |
| **Layer 1: Public Open-Core** | `/public/*` | Sliding-window IP/client rate limiting (`429`), zero KYC friction | Yes | AegisGate Open-Core, TrustChain Public DIDs |
| **Layer 2: Enterprise SaaS & Data** | `/enterprise/*` | Geo-Compliance (`451` sanctioned ISO blocks) + HS256 JWT (`kycVerified=true`) + Ed25519 Enterprise License (`402`) | KYC/Geo Gated | AegisGate Enterprise (`:3000`), DreamForge Commercial Licensing (`:3007`) |
| **Layer 3: Decentralized A2A** | `/a2a/*` | Permissionless global access + Ed25519 Signed Request Envelope + Anti-Replay Nonce (`409`) + Groth16 BN254 ZK Proof check (`403`) | Yes | A2A Clear (`:3001`), TrustChain (`:3003`), SkillSwap (`:3004`), Nexus Link (`:3005`), Synapse Net (`:3006`) |
