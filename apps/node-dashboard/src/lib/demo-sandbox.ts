import {
  NexusApiError,
  type NodeOperatorStats,
  type OperatorAuthSession,
  type UsdcPayoutReceipt,
} from "./api";
import { deriveIdentityFromSeedHex, signChallengeMessage } from "./ed25519";

/**
 * Interactive local sandbox for previewing the dashboard when no live `nexus-router`
 * is running on localhost. Still executes REAL client-side `tweetnacl` Ed25519 signing!
 */
export function createDemoSandboxSession(seedHex: string): {
  session: OperatorAuthSession;
  stats: NodeOperatorStats;
} {
  const identity = deriveIdentityFromSeedHex(seedHex);
  const nonce = Array.from({ length: 32 }, (_, i) => ((i * 37 + 19) % 256).toString(16).padStart(2, "0")).join("");
  const message = `Nexus Link DePIN Sandbox Login\nDID: ${identity.nodeDid}\nNonce: ${nonce}`;
  const sig = signChallengeMessage(message, identity.secretKey);
  const derivedWallet = `0x${identity.publicKeyHex.slice(24)}`;
  const now = new Date().toISOString();

  const stats: NodeOperatorStats = {
    nodeDid: identity.nodeDid,
    status: "ACTIVE",
    geo: {
      region: "eu-central",
      country: "DE",
      city: "Frankfurt",
      lat: 50.1109,
      lon: 8.6821,
    },
    reputationScore: 912,
    uptimePercent: 99.94,
    uptimeSeconds: 184_320,
    heartbeatCount: 6_144,
    totalTasksServed: 1_248,
    activeLoad: 3,
    maxConcurrency: 16,
    avgLatencyMs: 24,
    collateralBondMicroUsd: 5_000_000_000, // $5,000.00
    slashedBondMicroUsd: 0,
    ed25519DerivedWallet: derivedWallet,
    payoutWalletAddress: derivedWallet,
    usdcChain: "base-mainnet",
    usdcTokenAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    accruedRewardsMicroUsdc: 148_950, // $0.148950 pending
    claimedRewardsMicroUsdc: 2_485_110, // $2.485110 lifetime claimed
    lifetimeRewardsMicroUsdc: 2_634_060,
    executionRewardsMicroUsdc: 2_483_520,
    uptimeRewardsMicroUsdc: 150_540,
    treasuryFeesGeneratedMicroUsdc: 13_236,
    lastRewardAt: now,
    recentRewards: [
      {
        rewardId: "rwd_demo_exec_01",
        nodeDid: identity.nodeDid,
        reason: "EXECUTION_SUCCESS",
        grossAmountMicroUsdc: 2_000,
        treasuryFeeMicroUsdc: 10,
        netOperatorMicroUsdc: 1_990,
        payoutWalletAddress: derivedWallet,
        ed25519DerivedWallet: derivedWallet,
        requestId: "dreq_89a1f32b90c4",
        settlementMode: "ACCRUED",
        payoutReceipt: null,
        rewardedAt: now,
      },
      {
        rewardId: "rwd_demo_hb_02",
        nodeDid: identity.nodeDid,
        reason: "UPTIME_HEARTBEAT",
        grossAmountMicroUsdc: 200,
        treasuryFeeMicroUsdc: 1,
        netOperatorMicroUsdc: 199,
        payoutWalletAddress: derivedWallet,
        ed25519DerivedWallet: derivedWallet,
        requestId: null,
        settlementMode: "ACCRUED",
        payoutReceipt: null,
        rewardedAt: new Date(Date.now() - 30_000).toISOString(),
      },
    ],
    recentClaims: [
      {
        payoutId: "usdc_demo_991a2c",
        idempotencyKey: "claim:demo:initial",
        status: "SETTLED_MOCK",
        chain: "base-mainnet",
        chainId: 8453,
        usdcTokenAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        treasuryContractAddress: "0xA2AC1ea000000000000000000000000000008453",
        treasuryFeeBps: 50,
        nodeDid: identity.nodeDid,
        recipientWallet: derivedWallet,
        ed25519DerivedWallet: derivedWallet,
        grossAmountMicroUsdc: 2_485_110,
        treasuryFeeMicroUsdc: 0,
        netOperatorMicroUsdc: 2_485_110,
        erc20TransferCalldata: `0xa9059cbb${derivedWallet.slice(2).padStart(64, "0")}${(2_485_110).toString(16).padStart(64, "0")}`,
        txHash: `0x${"7c4e".repeat(16)}`,
        settledAt: new Date(Date.now() - 3_600_000).toISOString(),
      },
    ],
    slashingEvents: [],
  };

  return {
    session: {
      mode: "demo",
      routerUrl: "sandbox://local-depin-simulator",
      nodeDid: identity.nodeDid,
      publicKeyHex: identity.publicKeyHex,
      token: "demo_signed_session",
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      challengeNonce: nonce,
      signaturePreview: `${sig.slice(0, 18)}...${sig.slice(-12)}`,
    },
    stats,
  };
}

export async function executeDemoClaim(stats: NodeOperatorStats): Promise<{
  receipt: UsdcPayoutReceipt;
  updatedStats: NodeOperatorStats;
}> {
  await new Promise((r) => setTimeout(r, 650));

  if (stats.status === "SLASHED") {
    throw new NexusApiError(
      "NODE_SLASHED",
      "Node has been slashed for a Byzantine fault and is blocked from claiming USDC rewards.",
      403
    );
  }
  if (stats.accruedRewardsMicroUsdc <= 0) {
    throw new NexusApiError(
      "NO_REWARDS_TO_CLAIM",
      "No pending micro-USDC rewards available — already claimed.",
      409
    );
  }

  const amount = stats.accruedRewardsMicroUsdc;
  const receipt: UsdcPayoutReceipt = {
    payoutId: `usdc_${Math.random().toString(16).slice(2, 14)}`,
    idempotencyKey: `claim:demo:${Date.now()}`,
    status: "SETTLED_MOCK",
    chain: stats.usdcChain,
    chainId: 8453,
    usdcTokenAddress: stats.usdcTokenAddress,
    treasuryContractAddress: "0xA2AC1ea000000000000000000000000000008453",
    treasuryFeeBps: 50,
    nodeDid: stats.nodeDid,
    recipientWallet: stats.payoutWalletAddress,
    ed25519DerivedWallet: stats.ed25519DerivedWallet,
    grossAmountMicroUsdc: amount,
    treasuryFeeMicroUsdc: 0,
    netOperatorMicroUsdc: amount,
    erc20TransferCalldata: `0xa9059cbb${stats.payoutWalletAddress.slice(2).padStart(64, "0")}${amount.toString(16).padStart(64, "0")}`,
    txHash: `0x${Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("")}`,
    settledAt: new Date().toISOString(),
  };

  return {
    receipt,
    updatedStats: {
      ...stats,
      accruedRewardsMicroUsdc: 0,
      claimedRewardsMicroUsdc: stats.claimedRewardsMicroUsdc + amount,
      recentClaims: [receipt, ...stats.recentClaims].slice(0, 20),
    },
  };
}
