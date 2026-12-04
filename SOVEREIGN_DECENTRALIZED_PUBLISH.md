# Nexus Sovereign Decentralized Publishing Guide (Zero Big-Tech Kill Switch)

A truly decentralized protocol must NEVER depend on a single centralized cloud account (Vercel, AWS, GCP, Azure) that can freeze or ban your deployment overnight.

Nexus uses a **3-Layer Unstoppable Publishing Architecture** — starting at **$0** today and scaling cleanly to planetary censorship resistance:

---

## Layer 1 — Live Today ($0, Zero Cloud Account, Zero Files Uploaded): Sovereign Self-Hosted Mesh + Quick Tunnel

Your code, private keys, 3 live DePIN worker nodes (`Frankfurt :3201`, `Singapore :3202`, `New York :3203`), Router (`:3200`), and Next.js Dashboard (`:3210`) remain **100% on your own sovereign hardware**.

- Next.js route `/api/nexus/[...slug]` automatically proxies live public traffic to your real local 3-node mesh (`http://127.0.0.1:3200`) with strict SSRF protection and path allowlisting.
- Start a zero-account encrypted HTTPS tunnel from your machine:
  ```powershell
  cloudflared tunnel --url http://127.0.0.1:3210
  ```
- **Why no one can seize your app:** Zero source files, zero databases, and zero keys are uploaded to any centralized hosting provider. Even if a tunnel endpoint resets, you start a new one in 2 seconds or point any custom domain/reverse proxy at `:3210`.

---

## Layer 2 — Permanent Unbannable Frontend ($0 Forever): IPFS Content-Addressed CID + ENS

Just like Uniswap, Aave, and Liquity publish censorship-resistant frontends:
1. Build a content-addressed frontend bundle and pin its **IPFS CIDv1** (`ipfs://bafy...`) across multiple independent nodes (local Kubo IPFS node + community pinners + Filecoin/Storacha free tier).
2. Bind the CID to an **ENS name** (e.g., `nexusprotocol.eth`) so any browser resolves it via `nexusprotocol.eth.limo`, `ipfs.io`, `dweb.link`, or natively inside **Brave Browser** — zero DNS registrar seizure, zero Vercel/AWS account.
3. Because every visitor can switch their Router URL in the UI to **any community-hosted `nexus-router`**, shutting down one operator never shuts down the network.

---

## Layer 3 — Unstoppable Decentralized Compute (No Accounts, Wallet-Only): Akash Network + Community Mirrors

When revenue or grants arrive, deploy the entire stack to **Akash Network** using our ready SDL v2.0 manifest:
- Full-stack manifest: `deploy/akash/deploy-full-stack.sdl.yaml`
- Single worker node manifest: `deploy/akash/deploy.sdl.yaml`
- **No email, no credit card, no KYC ban switch:** Paid directly from a non-custodial wallet; if one global compute provider goes offline, redeploy to another provider in Germany, Switzerland, Iceland, or Singapore in 60 seconds.
- **True Multi-Operator Resilience:** Anyone in the world can run `services/nexus-node` + `services/nexus-router` + `apps/node-dashboard` — sharing the same **P2P Gossip IPFS CIDv1 feed, Ed25519 TrustChain DIDs, and on-chain USDC Escrow Smart Contracts**!
