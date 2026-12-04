# Nexus Enterprise Suite — Production Cloud, GitHub & Blockchain Launch Runbook

All 7 Core Platforms + Hybrid Web3/Open-Core Phases 1–4 are built and verified locally. Follow these exact commands when deploying to your production Linux cloud server, GitHub private repos, and Ethereum/L2 chain.

---

## 1. Push All Private Repositories to GitHub

```powershell
# Step 1: Refresh GitHub CLI token once with `workflow` scope (required for .github/workflows/ci.yml)
gh auth refresh -h github.com -s workflow

# Step 2: Push Platform #1 (AegisGate)
cd "d:\2. Enterprise Agent Governance & Kill-Switch SaaS (HR & Security for AGI"
git push origin main

# Step 3: Push Platform #2 (A2A Clear)
cd "d:\Agent-to-Agent (A2A) Commerce & Trust Protocol"
git push origin main

# Step 4: Initialize & push the Unified 7-Platform Suite Hub (Platforms #3-#7 + Hybrid Gateway)
cd "d:\Nexus Link en"
git init -b main
git add .
git commit -m "feat(suite): complete 7-platform autonomous agent economy + hybrid gateway + IPFS signed CDN"
gh repo create xity4uu-a11y/nexus-enterprise-suite --private --source=. --remote=origin --push
```

---

## 2. Production Cloud Server Launch (Docker Compose + PostgreSQL 16 + Caddy TLS 1.3)

```bash
# On Ubuntu 24.04 cloud host (after cloning all 3 private repos side-by-side):
cd nexus-enterprise-suite
cp .env.example .env

# Generate cryptographically strong 32-byte Ed25519 seeds & secrets for .env:
for var in A2A_LEDGER_SIGNING_KEY TRUSTCHAIN_REGISTRY_SIGNING_KEY SKILLSWAP_LEDGER_SIGNING_KEY \
           NEXUS_LINK_SIGNING_KEY SYNAPSE_NET_SIGNING_KEY DREAMFORGE_SIGNING_KEY \
           METRICS_TOKEN AEGIS_ADMIN_TOKEN HYBRID_GATEWAY_JWT_SECRET POSTGRES_PASSWORD; do
  echo "${var}=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
done

# Validate compose config & start full 12-container stack (7 platforms + Hybrid Gateway + Notary + PG16 + Prom + Grafana)
docker compose config -q
docker compose up -d --build
docker compose ps
```

---

## 3. Compile & Deploy On-Chain Contracts (Ethereum / Base / Arbitrum L2)

```bash
# Inside a2a-clear repository on a host with Foundry (`forge`) installed:
forge init --no-commit --force .
forge build --optimize --optimizer-runs 200

# Deploy A2AVerifier.sol (pre-loaded with ProofOfExecution_Lean_v0.4 Groth16 vkey):
forge create contracts/A2AVerifier.sol:A2AVerifier \
  --rpc-url "$L2_RPC_URL" --private-key "$DEPLOYER_PRIVATE_KEY" --verify

# Deploy A2AClearEscrow.sol (0.5% / 50 bps automatic split to Treasury Multisig):
forge create contracts/A2AClearEscrow.sol:A2AClearEscrow \
  --constructor-args "$VERIFIER_ADDRESS" "$TREASURY_MULTISIG_ADDRESS" \
  --rpc-url "$L2_RPC_URL" --private-key "$DEPLOYER_PRIVATE_KEY" --verify
```

---

## 4. Production Pre-GA Cryptographic Ceremony & Native Prover Build

1. **Multi-Party Computation (MPC) Trusted Setup:** Replace single-party dev `*.zkey` files in `a2a-clear/artifacts/zk/` with a multi-party Phase-2 Powers-of-Tau ceremony, regenerate `verification_key.json`, and call `A2AVerifier.registerVerifyingKey(...)`.
2. **Native C++ `rapidsnark` (`<50ms` p99 Groth16 proving):** Build A2A Clear container on Linux with `--build-arg ENABLE_RAPIDSNARK=true` and set `A2A_ZK_PROVER_BACKEND=rapidsnark-ffi`.
3. **External Security Audits:** Run third-party audit on `A2AVerifier.sol` & `A2AClearEscrow.sol` before mainnet funds exceed pilot caps.
