import fs from "node:fs";
import path from "node:path";
import { ethers, network, run } from "hardhat";

const CANONICAL_USDC: Record<string, string> = {
  sepolia: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
  baseSepolia: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  baseMainnet: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  arbitrumOne: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
};

const EXPLORER_BASE: Record<string, string> = {
  sepolia: "https://sepolia.etherscan.io",
  baseSepolia: "https://sepolia.basescan.org",
  baseMainnet: "https://basescan.org",
  arbitrumOne: "https://arbiscan.io",
};

async function main() {
  const [deployer] = await ethers.getSigners();
  if (!deployer) {
    throw new Error(
      "No deployer signer found. Copy .env.example -> .env and set a valid 64-hex DEPLOYER_PRIVATE_KEY (0x...)."
    );
  }

  const netName = network.name;
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  const balanceWei = await ethers.provider.getBalance(deployer.address);
  const balanceEth = ethers.formatEther(balanceWei);

  if (netName !== "hardhat" && balanceWei === 0n) {
    throw new Error(
      `Deployer ${deployer.address} has 0 ETH on ${netName}. Fund with ~0.01 Base Sepolia ETH first (Coinbase CDP Faucet).`
    );
  }

  const treasuryWallet = process.env.TREASURY_WALLET?.trim() || deployer.address;
  const routerAuthority = process.env.ROUTER_AUTHORITY?.trim() || deployer.address;

  if (!ethers.isAddress(treasuryWallet) || !ethers.isAddress(routerAuthority)) {
    throw new Error("TREASURY_WALLET and ROUTER_AUTHORITY must be valid 0x EVM addresses.");
  }

  // On local Hardhat dry-runs without USDC_TOKEN_ADDRESS, deploy MockUSDC automatically
  let usdcAddress = CANONICAL_USDC[netName] || process.env.USDC_TOKEN_ADDRESS?.trim() || "";
  if (!usdcAddress && netName === "hardhat") {
    const MockUSDC = await ethers.getContractFactory("MockUSDC");
    const mockUsdc = await MockUSDC.deploy();
    await mockUsdc.waitForDeployment();
    usdcAddress = await mockUsdc.getAddress();
  }
  if (!ethers.isAddress(usdcAddress)) {
    throw new Error(`No valid USDC_TOKEN_ADDRESS resolved for network '${netName}'.`);
  }

  console.log("=========================================================================");
  console.log(` Nexus Enterprise DePIN — Automated Deployment (${netName} / chainId ${chainId})`);
  console.log("-------------------------------------------------------------------------");
  console.log(` Deployer         : ${deployer.address} (${balanceEth} ETH)`);
  console.log(` Treasury Wallet  : ${treasuryWallet} (receives 0.50% / 50 bps fee)`);
  console.log(` Router Authority : ${routerAuthority}`);
  console.log(` USDC Token       : ${usdcAddress}`);
  console.log("=========================================================================");

  // 1. Deploy (or reuse) A2AVerifier.sol (BN254 Groth16 Verifier)
  let verifierAddress = process.env.A2A_VERIFIER_ADDRESS?.trim() || "";
  let deployedFreshVerifier = false;
  if (!verifierAddress) {
    console.log("\n[1/3] Deploying A2AVerifier.sol (BN254 Groth16 Proof-of-Execution Verifier)...");
    const Verifier = await ethers.getContractFactory("A2AVerifier");
    const verifier = await Verifier.deploy();
    await verifier.waitForDeployment();
    verifierAddress = await verifier.getAddress();
    deployedFreshVerifier = true;
    console.log(`      A2AVerifier deployed at        : ${verifierAddress}`);
  } else {
    if (!ethers.isAddress(verifierAddress)) {
      throw new Error(`Invalid A2A_VERIFIER_ADDRESS: ${verifierAddress}`);
    }
    console.log(`\n[1/3] Reusing existing A2AVerifier   : ${verifierAddress}`);
  }

  // 2. Deploy A2AClearEscrow.sol (Circle USDC 99.5% / 0.5% Atomic Split + NodeSlashed Guard)
  console.log("\n[2/3] Deploying A2AClearEscrow.sol...");
  const Escrow = await ethers.getContractFactory("A2AClearEscrow");
  const escrow = await Escrow.deploy(verifierAddress, treasuryWallet, usdcAddress, routerAuthority);
  await escrow.waitForDeployment();
  const escrowAddress = await escrow.getAddress();
  console.log(`      A2AClearEscrow deployed at     : ${escrowAddress}`);

  // 3. Deploy NodePayoutDistributor.sol (Gas-Efficient Multi-Node Batch USDC Distributor)
  console.log("\n[3/3] Deploying NodePayoutDistributor.sol...");
  const Distributor = await ethers.getContractFactory("NodePayoutDistributor");
  const distributor = await Distributor.deploy(usdcAddress, treasuryWallet, routerAuthority);
  await distributor.waitForDeployment();
  const distributorAddress = await distributor.getAddress();
  console.log(`      NodePayoutDistributor deployed : ${distributorAddress}`);

  // 4. On-Chain Initial Setup & Invariant Verification
  const [escrowTreasury, escrowRouter, escrowUsdc, escrowFeeBps, distTreasury, distRouter] = await Promise.all([
    escrow.treasuryWallet(),
    escrow.routerAuthority(),
    escrow.usdcToken(),
    escrow.TREASURY_FEE_BPS(),
    distributor.treasuryWallet(),
    distributor.routerAuthority(),
  ]);

  if (
    escrowTreasury.toLowerCase() !== treasuryWallet.toLowerCase() ||
    escrowRouter.toLowerCase() !== routerAuthority.toLowerCase() ||
    escrowUsdc.toLowerCase() !== usdcAddress.toLowerCase() ||
    escrowFeeBps !== 50n ||
    distTreasury.toLowerCase() !== treasuryWallet.toLowerCase() ||
    distRouter.toLowerCase() !== routerAuthority.toLowerCase()
  ) {
    throw new Error("Post-deployment on-chain configuration check failed!");
  }
  console.log("\n[OK] On-chain setup verified: Treasury Wallet, Router Authority, USDC Token & 50 bps (0.50%) fee locked.");

  // 5. Persist deployment manifest to deployments/<network>.json
  const outDir = path.resolve(__dirname, "../deployments");
  fs.mkdirSync(outDir, { recursive: true });
  const manifestPath = path.join(outDir, `${netName}.json`);
  const explorer = EXPLORER_BASE[netName] ?? "";

  const manifest = {
    network: netName,
    chainId,
    deployedAt: new Date().toISOString(),
    deployer: deployer.address,
    treasuryWallet,
    routerAuthority,
    usdcToken: usdcAddress,
    treasuryFeeBps: 50,
    contracts: {
      A2AVerifier: verifierAddress,
      A2AClearEscrow: escrowAddress,
      NodePayoutDistributor: distributorAddress,
    },
    explorerLinks: explorer
      ? {
          A2AVerifier: `${explorer}/address/${verifierAddress}`,
          A2AClearEscrow: `${explorer}/address/${escrowAddress}`,
          NodePayoutDistributor: `${explorer}/address/${distributorAddress}`,
        }
      : {},
  };
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`[OK] Saved deployment manifest to: ${manifestPath}`);

  // 6. Auto-verify on Basescan if API key is provided on a live network
  if (process.env.BASESCAN_API_KEY?.trim() && netName !== "hardhat") {
    console.log("\nWaiting 20s for Basescan bytecode indexing before automated source verification...");
    await new Promise((r) => setTimeout(r, 20_000));

    const verifyTargets = [
      ...(deployedFreshVerifier ? [{ name: "A2AVerifier", address: verifierAddress, args: [] as string[] }] : []),
      {
        name: "A2AClearEscrow",
        address: escrowAddress,
        args: [verifierAddress, treasuryWallet, usdcAddress, routerAuthority],
      },
      {
        name: "NodePayoutDistributor",
        address: distributorAddress,
        args: [usdcAddress, treasuryWallet, routerAuthority],
      },
    ];

    for (const target of verifyTargets) {
      try {
        await run("verify:verify", { address: target.address, constructorArguments: target.args });
        console.log(`[VERIFIED] ${target.name} on Basescan: ${explorer}/address/${target.address}#code`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes("already verified")) {
          console.log(`[VERIFIED] ${target.name} was already verified.`);
        } else {
          console.warn(`[WARN] Auto-verify skipped for ${target.name}: ${msg}`);
        }
      }
    }
  }

  // 7. Print exact copy-paste verification commands & nexus-router env bindings
  console.log("\n=========================================================================");
  console.log(" EXACT BASESCAN VERIFICATION COMMANDS (copy-paste if needed):");
  console.log("-------------------------------------------------------------------------");
  if (deployedFreshVerifier) {
    console.log(`npx hardhat verify --network ${netName} ${verifierAddress}`);
  }
  console.log(
    `npx hardhat verify --network ${netName} ${escrowAddress} "${verifierAddress}" "${treasuryWallet}" "${usdcAddress}" "${routerAuthority}"`
  );
  console.log(
    `npx hardhat verify --network ${netName} ${distributorAddress} "${usdcAddress}" "${treasuryWallet}" "${routerAuthority}"`
  );
  console.log("-------------------------------------------------------------------------");
  console.log(" WIRE INTO services/nexus-router:");
  console.log(` NEXUS_USDC_CHAIN=${netName === "baseMainnet" ? "base-mainnet" : "base-sepolia"}`);
  console.log(` NEXUS_TREASURY_CONTRACT=${escrowAddress}`);
  console.log(` NEXUS_DISTRIBUTOR_CONTRACT=${distributorAddress}`);
  console.log("=========================================================================");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
