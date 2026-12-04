import fs from "node:fs";
import path from "node:path";
import { ethers, network } from "hardhat";

const ERC20_MIN_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function decimals() view returns (uint8)",
];

/**
 * Post-Deployment Live Settlement Smoke Script:
 * Executes a real 2,000 micro-USDC ($0.002) atomic 99.5% / 0.5% split via `A2AClearEscrow.settleDirectUsdc`
 * and prints the live Basescan TX hash ready for Slide 4 of the Investor Pitch Deck!
 */
async function main() {
  const netName = network.name;
  const signers = await ethers.getSigners();
  const deployer = signers[0]!;
  const fallbackOperator = signers[1]?.address ?? "0x15477a5a6f8840b74b2670b1e5777e0940d79553";
  const operatorWallet = process.env.SMOKE_OPERATOR_WALLET?.trim() || fallbackOperator;

  let escrowAddress = process.env.ESCROW_ADDRESS?.trim() || "";
  let usdcAddress = process.env.USDC_TOKEN_ADDRESS?.trim() || "";

  if (netName === "hardhat") {
    // Self-contained local dry-run so we can verify this script cleanly on local EVM
    const MockUSDC = await ethers.getContractFactory("MockUSDC");
    const mockUsdc = await MockUSDC.deploy();
    await mockUsdc.waitForDeployment();
    usdcAddress = await mockUsdc.getAddress();
    await mockUsdc.mint(deployer.address, 10_000_000n); // $10 test USDC

    const Verifier = await ethers.getContractFactory("A2AVerifier");
    const verifier = await Verifier.deploy();
    await verifier.waitForDeployment();

    const treasury = signers[2]?.address ?? deployer.address;
    const Escrow = await ethers.getContractFactory("A2AClearEscrow");
    const escrow = await Escrow.deploy(await verifier.getAddress(), treasury, usdcAddress, deployer.address);
    await escrow.waitForDeployment();
    escrowAddress = await escrow.getAddress();
  } else if (!escrowAddress || !usdcAddress) {
    const manifestPath = path.resolve(__dirname, `../deployments/${netName}.json`);
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`Missing ${manifestPath}. Run 'npm run deploy:base-sepolia' first.`);
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      usdcToken: string;
      contracts: { A2AClearEscrow: string };
    };
    escrowAddress = escrowAddress || manifest.contracts.A2AClearEscrow;
    usdcAddress = usdcAddress || manifest.usdcToken;
  }

  const usdc = new ethers.Contract(usdcAddress, ERC20_MIN_ABI, deployer);
  const escrow = await ethers.getContractAt("A2AClearEscrow", escrowAddress, deployer);
  const treasuryWallet: string = await escrow.treasuryWallet();

  const grossMicroUsdc = 2_000n; // $0.002000 USDC -> 1,990 operator (99.5%) + 10 treasury (0.5%)
  const buyerBal: bigint = await usdc.balanceOf(deployer.address);
  if (buyerBal < grossMicroUsdc) {
    throw new Error(
      `Insufficient test USDC on ${deployer.address} (balance=${buyerBal}). Claim free Base Sepolia USDC at https://faucet.circle.com/`
    );
  }

  const opBefore: bigint = await usdc.balanceOf(operatorWallet);
  const trBefore: bigint = await usdc.balanceOf(treasuryWallet);

  console.log(`[1/2] Approving 2,000 micro-USDC ($0.002) for A2AClearEscrow (${escrowAddress})...`);
  const approveTx = await usdc.approve(escrowAddress, grossMicroUsdc);
  await approveTx.wait();

  const settlementKey = ethers.id(`nexus-live-demo:${Date.now()}`);
  console.log(`[2/2] Executing atomic 99.5% / 0.5% USDC split via settleDirectUsdc...`);
  const settleTx = await escrow.settleDirectUsdc(settlementKey, deployer.address, operatorWallet, grossMicroUsdc);
  const receipt = await settleTx.wait();

  const opDelta = (await usdc.balanceOf(operatorWallet)) - opBefore;
  const trDelta = (await usdc.balanceOf(treasuryWallet)) - trBefore;

  console.log("\n=========================================================================");
  console.log(" LIVE ATOMIC USDC SETTLEMENT CONFIRMED!");
  console.log("-------------------------------------------------------------------------");
  console.log(` Network            : ${netName}`);
  console.log(` TX Hash            : ${receipt?.hash}`);
  if (netName === "baseSepolia") {
    console.log(` Basescan TX Link   : https://sepolia.basescan.org/tx/${receipt?.hash}`);
  } else if (netName === "sepolia") {
    console.log(` Etherscan TX Link  : https://sepolia.etherscan.io/tx/${receipt?.hash}`);
  }
  console.log(` Operator Payout    : +${opDelta.toString()} micro-USDC (99.50%) -> ${operatorWallet}`);
  console.log(` Treasury Fee Split : +${trDelta.toString()} micro-USDC (0.50%)  -> ${treasuryWallet}`);
  console.log("=========================================================================");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
