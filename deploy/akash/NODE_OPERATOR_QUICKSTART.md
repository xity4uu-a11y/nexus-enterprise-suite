# Nexus Link DePIN — Node Operator Quickstart Guide (Akash Mainnet)

Run an independent, AWS-free `nexus-node` on the Akash decentralized cloud and earn automated **USDC micro-payouts** (Base / Arbitrum) for verified browsing executions and uptime heartbeats.

---

## 1. Prerequisites
1. **Akash Wallet** funded with at least `5 AKT` (for deployment escrow & gas) and the `provider-services` CLI + `jq` installed.
2. **EVM Wallet Address** (`0x...` on Base or Arbitrum) for receiving USDC micro-payouts and staking your anti-Sybil collateral bond (minimum `$1,000` USDC equivalent).
3. **TrustChain Reputation > 500** (new verified operators start onboarded via TrustChain DID issuance).

---

## 2. One-Click Deployment on Akash Mainnet

### Step A — Safe Dry-Run (Validate SDL & Generate Ed25519 Identity)
```bash
chmod +x deploy/akash/deploy-akash.sh

./deploy/akash/deploy-akash.sh \
  --region frankfurt \
  --wallet 0x71C7656EC7ab88b098defB751B7401B5f6d8976F \
  --dry-run
```
This automatically generates a secure 32-byte Ed25519 seed in `~/.nexus-node/operator-seed.hex` (`chmod 600`) and prints the rendered Akash SDL with the secret redacted.

### Step B — Deploy Live to Akash Mainnet
Choose `--region` from `global`, `frankfurt` (`eu-central`), `singapore` (`ap-south`), or `us-east`:
```bash
./deploy/akash/deploy-akash.sh \
  --region singapore \
  --wallet 0x71C7656EC7ab88b098defB751B7401B5f6d8976F \
  --key my-akash-wallet
```
The script automatically:
1. Publishes your Akash mTLS client certificate (if missing).
2. Broadcasts the Akash SDL (`2 vCPU`, `4 GiB RAM`, `20 GiB` persistent `beta3` SSD for cache & logs).
3. Selects the lowest-priced audited provider bid, creates the lease, and sends the manifest.
4. Prints your live public node URI.

---

## 3. Verify Registration & Live USDC Earnings
Once live, `nexus-node` automatically derives its `did:trustchain:mainnet:z...` DID, registers with `nexus-router` (`POST /register`), and broadcasts Ed25519-signed heartbeats every 30 seconds (`POST /heartbeat`).

```bash
# 1. Check your node's health & DID
curl -s http://<YOUR_AKASH_URI>/health

# 2. Check your real-time uptime %, TrustChain reputation, bond & accrued USDC
curl -s https://router.nexuslink.network/api/node/<YOUR_NODE_DID>/stats

# 3. Claim accrued USDC payouts to your EVM wallet via A2A Clear Treasury (0.5% protocol fee)
curl -s -X POST https://router.nexuslink.network/api/node/<YOUR_NODE_DID>/claim
```

---

## 4. Economic Loop (Rewards vs. Slashing)
- **Execution Rewards:** Every verified `POST /execute` (valid Ed25519 receipt + BN254 zkTLS proof + consensus match) automatically triggers `rewardNode()` in `nexus-router`. `99.5%` accrues to your operator USDC balance and `0.5%` (`50 bps`) routes to the A2A Clear Treasury.
- **Uptime Rewards:** Every valid signed 30-second heartbeat accrues continuous uptime micro-USDC rewards.
- **Byzantine Slashing Protection:** Nodes that forge DOM payloads or fail cryptographic verification receive **0 rewards**, lose **-450 reputation** (dropping `< 500`), have **50% of their collateral bond burned**, and are permanently evicted (`SLASHED`).
