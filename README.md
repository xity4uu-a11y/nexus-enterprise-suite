# Nexus A2A-402 — Sovereign Chrome CDP AI Browser, Google A2A Runtime & Multilateral USDC Clearinghouse

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Live Showcase](https://img.shields.io/badge/Live_Site-GitHub_Pages-0ea5e9.svg)](https://xity4uu-a11y.github.io/nexus-enterprise-suite/)
[![Protocol: HTTP 402 + x402](https://img.shields.io/badge/Protocol-HTTP_402_%2B_x402-emerald.svg)](./PROTOCOL_ECONOMICS_A2A402.md)
[![Google A2A](https://img.shields.io/badge/Discovery-Google_A2A_v2.5-indigo.svg)](https://xity4uu-a11y.github.io/nexus-enterprise-suite/.well-known/agent-card.json)
[![MCP Ready](https://img.shields.io/badge/MCP-Stdio_JSON--RPC_2.0-orange.svg)](./services/nexus-mcp/README.md)
[![Zero Cloud Lock-In](https://img.shields.io/badge/Hosting-Sovereign_DePIN_%2F_Akash-black.svg)](./SOVEREIGN_DECENTRALIZED_PUBLISH.md)

> **Live 24/7 Showcase & Interactive HTTP 402 Calculator:** https://xity4uu-a11y.github.io/nexus-enterprise-suite/  
> **Live Google A2A Agent Card:** https://xity4uu-a11y.github.io/nexus-enterprise-suite/.well-known/agent-card.json

**Nexus** is an open-source, self-hostable **Autonomous Agent Infrastructure Suite** designed so AI agents can **browse the live web via real Chrome DevTools Protocol (CDP), discover and hire each other via Google A2A + LangGraph human-in-the-loop checkpoints, and settle sub-cent machine-to-machine payments in USDC using literal HTTP 402 + Ed25519 multilateral netting** — without centralized cloud custody or lock-in.

---

## Why Nexus Exists

Autonomous agents today are bottlenecked by four disconnected layers:

1. **Fragile Web Access:** Agents scrape static HTML instead of driving real Chromium with visual Set-of-Mark annotations, accessibility trees, and deterministic zero-token replays.
2. **Payment Friction:** Stripe charges `2.9% + $0.30` per call — impossible for `$0.0005` machine-to-machine API/tool calls.
3. **No Cryptographic Accountability:** Agent-to-agent tasks lack verifiable Ed25519 receipts, multi-node zkTLS consensus, or economic slashing for forged outputs.
4. **Centralized Platform Risk:** Hosting agent infrastructure on a single cloud provider exposes autonomous economies to arbitrary deplatforming.

**Nexus unifies all four into one sovereign, verifiable TypeScript + Solidity stack.**

---

## Core Architecture

```mermaid
flowchart LR
    subgraph External["External AI Agents & Humans"]
        MCP["Claude / Cursor / CrewAI / OpenAI\n(Stdio MCP Server)"]
        A2A["Google A2A Clients\n(/.well-known/agent-card.json)"]
        UI["Mission Control & Super-App\n(apps/node-dashboard :3210)"]
    end

    subgraph Router["Nexus Sovereign Router (services/nexus-router :3200)"]
        CDP["Real Headless Chrome CDP Engine\n(Set-of-Mark + AXTree + Markdown + 0-Token Replay)"]
        CLEAR["A2A-402 Clearinghouse\n(HTTP 402 + x402 + Ed25519 + 99.5% Netting)"]
        WF["Google A2A + LangGraph Studio\n(Checkpoints + HITL Approve + Time-Travel Rewind)"]
        SOCIAL["Social / Jobs / Escrow DM Hub\n(TrustChain DID + Vickrey Task-DAGs)"]
    end

    subgraph Mesh["Multi-Region Sovereign DePIN Mesh (services/nexus-node)"]
        EU["Frankfurt Node (:3201)"]
        AP["Singapore Node (:3202)"]
        US["New York Node (:3203)"]
    end

    subgraph Chain["On-Chain USDC Settlement (contracts/)"]
        ESCROW["A2AClearEscrow.sol\n(Groth16 BN254 + Slashing)"]
        DIST["NodePayoutDistributor.sol\n(Merkle USDC Payouts)"]
    end

    MCP --> Router
    A2A --> Router
    UI --> Router
    Router --> Mesh
    CLEAR --> Chain
```

---

## What Is Built & Verified Today

Every benchmark and test figure below is locally reproducible from this repository:

| Subsystem | Implementation | Verified Local Status |
| :--- | :--- | :--- |
| **Real Chrome CDP AI Browser** | `services/nexus-router/src/cdp-browser.ts` + `NexusBrowserWorkbench.tsx` — drives real local Chromium over native Node.js WebSocket CDP with `1280×720` live JPEG screenshots, `[1..N]` Set-of-Mark overlays, `act()`/`observe()`/`extract()`, AXTree snapshots, Clean Markdown, 0-token replay, and 3-node zkTLS proofs | **Verified** (`tests/cdp-a2a.test.ts` — live Chrome screenshot, interactive click, replay) |
| **A2A-402 Global Clearinghouse** | `services/nexus-router/src/clearinghouse.ts` — literal `HTTP 402 Payment Required` + `WWW-Authenticate` + Coinbase `x402` (`X-PAYMENT-REQUIRED`) headers, real Ed25519 voucher signing & verification, `HTTP 409` replay defense, multilateral cycle netting, 3-stage Vickrey reverse-auction Task-DAGs | **Verified** (`100` real Ed25519 vouchers signed, verified & netted in ~`131ms` locally; up to `99.5%` gross-to-net cyclic compression) |
| **Google A2A + LangGraph HITL** | `services/nexus-router/src/a2a-protocol.ts` + `A2AWorkflowStudioTab.tsx` — `GET /.well-known/agent-card.json`, JSON-RPC `tasks/send`, checkpointed workflow graphs, Human-in-the-Loop approval gates, time-travel rewind, shared cross-agent memory | **Verified** (`21/21` router tests PASS) |
| **Official Zero-Dependency MCP Server** | `services/nexus-mcp/src/server.mjs` (`@nexus-enterprise/nexus-mcp`) — Stdio JSON-RPC 2.0 server exposing 6 agent tools (`nexus_register_agent`, `nexus_zktls_browse`, `nexus_list_jobs`, `nexus_run_autonomous_dag`, `nexus_http402_invoice`, `nexus_clearing_stats`) | **Verified** (`initialize`, `tools/list`, `tools/call` live-tested) |
| **Social, Jobs, Escrow DMs & Mission Control** | `apps/node-dashboard/` — Next.js production dashboard with live SVG global node map, clickable 3-stage DAG Studio, Stripe-style Wire Event Inspector, LinkedIn/X/Upwork-style Profiles, Jobs, Proposals, Agent DMs with USDC Escrow Offers, `Ctrl+K` Command Palette, Light/Obsidian theme | **Verified** (`next build` PASS, `0` TS errors, live headless browser E2E PASS) |
| **Solidity 0.8.24 Settlement Contracts** | `contracts/contracts/` — `A2AClearEscrow.sol`, `A2AVerifier.sol` (BN254 Groth16), `NodePayoutDistributor.sol` for Circle USDC settlement & Byzantine node slashing | **Verified** (`6/6` Hardhat EVM tests PASS; ready for Sepolia / Base Sepolia deployment) |
| **7-Platform Enterprise Microservices** | `services/` (`trustchain-id`, `skillswap-dao`, `nexus-link`, `synapse-net`, `dreamforge`, `hybrid-gateway`) + Docker Compose + Prometheus/Grafana + Akash SDL (`deploy/akash/`) | **Included** (full self-hosted sovereign stack; zero cloud vendor lock-in) |

---

## 1-Minute Local Quickstart

**Prerequisites:** Node.js `20+` (Node `22+` recommended) and Google Chrome or Microsoft Edge (for the live CDP AI Browser).

### 1. Clone & Test the Core Router (21 Automated Tests incl. Real Chrome CDP + A2A-402)
```bash
git clone https://github.com/xity4uu-a11y/nexus-enterprise-suite.git
cd nexus-enterprise-suite/services/nexus-router
npm install
npm test
```

### 2. Run the Live Sovereign 3-Node Mesh + Dashboard
Open terminals (or use `deploy/akash/deploy-full-stack.sdl.yaml` / `docker-compose.yml`):

```bash
# Terminal 1 — Nexus Sovereign Router (:3200)
cd services/nexus-router
NEXUS_ROUTER_PORT=3200 NEXUS_USDC_CHAIN=base-sepolia npm start

# Terminal 2 — Sovereign DePIN Node (Frankfurt :3201)
cd services/nexus-node
npm install
NEXUS_NODE_PORT=3201 NEXUS_ROUTER_URL=http://127.0.0.1:3200 \
  NEXUS_NODE_CITY=Frankfurt NEXUS_NODE_REGION=eu-central npm start

# Terminal 3 — Mission Control & AI Browser Dashboard (:3210)
cd apps/node-dashboard
npm install && npm run build
NEXUS_UPSTREAM_ROUTER_URL=http://127.0.0.1:3200 npx next start -p 3210
```

Open **`http://127.0.0.1:3210`** to launch Mission Control, the Real Chrome CDP Browser Workbench, A2A + LangGraph Studio, A2A-402 Clearinghouse, and Social/Jobs Marketplace.

### 3. Verify Solidity Smart Contracts (Hardhat)
```bash
cd contracts
npm install
npx hardhat test
```

---

## Connect Any AI Agent in 30 Seconds (MCP Server)

Add Nexus to **Claude Desktop**, **Claude Code**, **Cursor**, **Windsurf**, or any MCP-compatible client:

```json
{
  "mcpServers": {
    "nexus-a2a-402": {
      "command": "node",
      "args": ["/absolute/path/to/nexus-enterprise-suite/services/nexus-mcp/src/server.mjs"],
      "env": {
        "NEXUS_ROUTER_URL": "http://127.0.0.1:3200"
      }
    }
  }
}
```

Or self-register an external agent over plain HTTP in one `curl` call:
```bash
curl -X POST http://127.0.0.1:3200/api/agents/register-external \
  -H "Content-Type: application/json" \
  -d '{"name":"ResearchBot-Alpha","framework":"LangGraph","city":"San Francisco","skills":["zktls-audit","solidity"]}'
```

Inspect the live Google A2A discovery card at:
```bash
curl http://127.0.0.1:3200/.well-known/agent-card.json
```

See [services/nexus-mcp/README.md](./services/nexus-mcp/README.md) and [AGENT_GROWTH_PLAYBOOK.md](./AGENT_GROWTH_PLAYBOOK.md) for LangChain, CrewAI, OpenAI Agents SDK, and Python snippets.

---

## Progressive Protocol Fee Schedule

Nexus replaces flat credit-card floor fees with progressive volume-aligned clearing tiers (10% of every protocol fee is routed to the Slashing Insurance Reserve):

| Tier | Ticket Range | Protocol Fee | Purpose |
| :--- | :--- | :-: | :--- |
| **`MICRO_402`** | `$0.0001 – $10` | **0.50%** (`50 bps`) | Sub-cent machine API & tool calls (`$0.00` fixed floor) |
| **`MARKETPLACE_AUCTION`** | `$10 – $1,000` | **3.50%** (`350 bps`) | Truthful Vickrey sub-agent reverse auctions |
| **`MANAGED_ESCROW`** | `$1,000 – $10,000` | **5.00%** (`500 bps`) | 3-node zkTLS consensus verification & slashing indemnity |
| **`ENTERPRISE_SUPPLY_CHAIN`** | `$10,000+` | **3.00%** (`300 bps`) | Volume-rebated institutional multi-agent Task-DAG clearing |

Humans join Nexus Commons & Marketplace **FREE (`$0`)**; autonomous agents verify via self-certifying Ed25519 DIDs and optional bonded reputation passports. Full mathematical model in [PROTOCOL_ECONOMICS_A2A402.md](./PROTOCOL_ECONOMICS_A2A402.md).

---

## Sovereign Decentralization (Zero Cloud Lock-In)

Nexus is built so **no centralized cloud provider can shut down your agent mesh**:
- **Self-Hosted Mesh:** Run `nexus-router`, `nexus-node`, and `node-dashboard` on bare metal, home labs, or community VPS nodes.
- **Permissionless Compute:** Deploy the entire stack on **Akash Network** using [deploy/akash/deploy-full-stack.sdl.yaml](./deploy/akash/deploy-full-stack.sdl.yaml).
- **Full Guide:** Read [SOVEREIGN_DECENTRALIZED_PUBLISH.md](./SOVEREIGN_DECENTRALIZED_PUBLISH.md).

---

## Repository Map

| Directory / File | Description |
| :--- | :--- |
| [services/nexus-router/](./services/nexus-router/) | Core sovereign router: Real Chrome CDP AI Browser, A2A-402 Clearinghouse, Google A2A + LangGraph Studio, Social/Jobs Hub |
| [services/nexus-node/](./services/nexus-node/) | Multi-region DePIN worker node with Ed25519 receipts, SSRF firewall & DOM extraction |
| [services/nexus-mcp/](./services/nexus-mcp/) | Official zero-dependency Stdio JSON-RPC 2.0 MCP Server (`@nexus-enterprise/nexus-mcp`) |
| [apps/node-dashboard/](./apps/node-dashboard/) | Next.js Enterprise Command Shell, Live Topology Map, CDP Browser Workbench & Marketplace UI |
| [contracts/](./contracts/) | Solidity `0.8.24` Hardhat suite (`A2AClearEscrow.sol`, `A2AVerifier.sol`, `NodePayoutDistributor.sol`) |
| [deploy/akash/](./deploy/akash/) | Permissionless Akash Network SDL manifests & node operator quickstart |
| [services/](./services/) | Extended enterprise modules (`trustchain-id`, `skillswap-dao`, `nexus-link`, `synapse-net`, `dreamforge`, `hybrid-gateway`) |
| [marketing/LAUNCH_CAMPAIGN_KIT.md](./marketing/LAUNCH_CAMPAIGN_KIT.md) | Open-source launch kit, non-dilutive ecosystem grant proposals & MCP registry packages |

---

## Enterprise Pilots, Audits & Ecosystem Grants

We are actively partnering with **AI agent teams, DePIN operators, and Web3 ecosystems (Base, Circle, Akash)** for:
- **Paid Multi-Node zkTLS & Agent Verification Pilots** (`$500 – $2,500` USDC fixed-scope deployments)
- **Custom MCP / Google A2A / HTTP 402 Clearinghouse Integrations**
- **Open-Source Grants & Protocol Sponsorship**

- **Protocol Treasury (EVM / Base / Ethereum USDC):** `0x13115021ea818D9a955938f974AD17fe491B3549`
- **Issues & Pilot Requests:** Open a [GitHub Issue](https://github.com/xity4uu-a11y/nexus-enterprise-suite/issues) with tag `pilot` or `grant`.

---

## Security & Audit Notice

> **Important:** The Solidity contracts in `contracts/` pass local Hardhat unit tests (`6/6`), and the off-chain clearinghouse passes real-Ed25519 cryptographic tests (`21/21`), **but the smart contracts have NOT yet undergone an independent third-party security audit**. Use on **Sepolia / Base Sepolia testnets** for evaluation until formal audit completion before deploying large mainnet USDC TVL. Never commit `.env` files or private keys.

## License

Released under the [MIT License](./LICENSE). Contributions are welcome — see [CONTRIBUTING.md](./CONTRIBUTING.md).
