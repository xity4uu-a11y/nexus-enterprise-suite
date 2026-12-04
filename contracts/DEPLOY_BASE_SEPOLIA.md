# Base Sepolia Testnet Deployment & Post-Deployment Checklist

Copy-pasteable founder runbook to deploy **A2AVerifier.sol**, **A2AClearEscrow.sol**, and **NodePayoutDistributor.sol** onto **Base Sepolia** (`chainId: 84532`), verify source code on **Basescan**, and generate a live USDC settlement TX hash for Slide 4 of the Investor Pitch Deck.

---

## 1. Setup `.env` (Never Commit Private Keys)
```bash
cd contracts
cp .env.example .env
```
Fill in your dedicated testnet values inside `contracts/.env`:
- `BASE_SEPOLIA_RPC_URL=https://sepolia.base.org`
- `DEPLOYER_PRIVATE_KEY=0x<DEDICATED_TESTNET_PRIVATE_KEY>`
- `BASESCAN_API_KEY=<FREE_KEY_FROM_BASESCAN>`
- `TREASURY_WALLET=0x<YOUR_TREASURY_ADDRESS>` *(defaults to deployer if blank)*
- `ROUTER_AUTHORITY=0x<YOUR_ROUTER_SIGNER_ADDRESS>` *(defaults to deployer if blank)*

---

## 2. Deploy & Auto-Verify on Base Sepolia (One Command)
```bash
npm install
npm run compile
npm test
npm run deploy:base-sepolia
```
This deploys all 3 contracts (`A2AVerifier`, `A2AClearEscrow`, `NodePayoutDistributor`), verifies on-chain configuration (`50 bps` = `0.50%` fee, USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e`), writes addresses to `deployments/baseSepolia.json`, and runs Basescan verification.

---

## 3. Manual Basescan Verification Commands (If Needed)
```bash
npx hardhat verify --network baseSepolia <A2A_VERIFIER_ADDRESS>

npx hardhat verify --network baseSepolia <ESCROW_ADDRESS> \
  "<A2A_VERIFIER_ADDRESS>" \
  "<TREASURY_WALLET>" \
  "0x036CbD53842c5426634e7929541eC2318f3dCF7e" \
  "<ROUTER_AUTHORITY>"

npx hardhat verify --network baseSepolia <DISTRIBUTOR_ADDRESS> \
  "0x036CbD53842c5426634e7929541eC2318f3dCF7e" \
  "<TREASURY_WALLET>" \
  "<ROUTER_AUTHORITY>"
```

---

## 4. Post-Deployment Verification Checklist (Pitch Deck Live Proof!)
1. **Claim Free Base Sepolia ETH (Gas):** Visit Coinbase CDP Faucet (`https://portal.cdp.coinbase.com/products/faucet`) and send `0.05 ETH` to your deployer wallet.
2. **Claim Free Base Sepolia Circle USDC:** Visit Circle Faucet (`https://faucet.circle.com/`), select **Base Sepolia**, and claim `10 USDC` (`0x036CbD53842c5426634e7929541eC2318f3dCF7e`) to your deployer wallet.
3. **Verify Green Checkmarks on Basescan:** Open `deployments/baseSepolia.json` and click each `sepolia.basescan.org/address/...#code` link to confirm verified Solidity source code + Read Contract shows `TREASURY_FEE_BPS = 50`.
4. **Execute a Real Live Atomic 99.5% / 0.5% USDC Split on Base Sepolia:**
   ```bash
   npm run verify:live-tx
   ```
   This approves `2,000` micro-USDC (`$0.002`), calls `A2AClearEscrow.settleDirectUsdc(...)`, splits **`1,990` micro-USDC** to your Operator wallet and **`10` micro-USDC** to Treasury, and prints the live **`https://sepolia.basescan.org/tx/0x...`** link.
5. **Inspect Live TX on Basescan:** Open the printed TX URL and verify the `ERC-20 Tokens Transferred` tab displays BOTH transfers (`0.00199 USDC` → Operator, `0.00001 USDC` → Treasury) plus the decoded `DirectUsdcSettled` event! Paste that live TX link into **Slide 4** of your Pre-Seed Pitch Deck.
6. **Connect `nexus-router`:** Export `NEXUS_USDC_CHAIN=base-sepolia`, `NEXUS_TREASURY_CONTRACT=<ESCROW_ADDRESS>`, and `NEXUS_DISTRIBUTOR_CONTRACT=<DISTRIBUTOR_ADDRESS>`.
