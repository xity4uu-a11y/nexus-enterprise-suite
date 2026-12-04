import type { CommissionBreakdown } from "./types";

export const DEFAULT_DAO_COMMISSION_BPS = 500; // 5.00% SkillSwap DAO commission
export const DEFAULT_A2A_CLEARING_FEE_BPS = 50; // 0.50% A2A Clear clearing fee

export function resolveDaoCommissionBps(): number {
  const raw = process.env.SKILLSWAP_COMMISSION_BPS?.trim();
  if (!raw) return DEFAULT_DAO_COMMISSION_BPS;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 2500) {
    throw new Error(`SKILLSWAP_COMMISSION_BPS must be an integer between 0 and 2500, got '${raw}'`);
  }
  return parsed;
}

export function resolveA2aClearingFeeBps(): number {
  const raw = process.env.SKILLSWAP_A2A_FEE_BPS?.trim();
  if (!raw) return DEFAULT_A2A_CLEARING_FEE_BPS;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 1000) {
    throw new Error(`SKILLSWAP_A2A_FEE_BPS must be an integer between 0 and 1000, got '${raw}'`);
  }
  return parsed;
}

function bpsHalfUp(amountMicroUsd: number, bps: number): number {
  const numerator = BigInt(amountMicroUsd) * BigInt(bps) + 5_000n;
  const fee = Number(numerator / 10_000n);
  if (!Number.isSafeInteger(fee)) {
    throw new Error("Commission calculation exceeded safe integer micro-USD bounds");
  }
  return fee;
}

/**
 * Computes exact deterministic integer micro-USD breakdown for a SkillSwap DAO hire:
 *   - 5.0% (`500 bps`) SkillSwap DAO Treasury Commission
 *   - 0.5% (`50 bps`) A2A Clear ZK Clearing Fee
 *   - 94.5% Net Seller Payout
 * Strictly enforces: `netSellerPayout + daoCommission + a2aClearingFee === grossAmount`.
 */
export function computeMarketplaceCommission(
  grossAmountMicroUsd: number,
  options?: { daoCommissionBps?: number; a2aClearingFeeBps?: number }
): CommissionBreakdown {
  if (!Number.isSafeInteger(grossAmountMicroUsd) || grossAmountMicroUsd < 10_000) {
    throw new Error(
      `Gross order amount must be a safe integer >= 10,000 micro-USD ($0.01), got ${grossAmountMicroUsd}`
    );
  }

  const daoCommissionBps = options?.daoCommissionBps ?? resolveDaoCommissionBps();
  const a2aClearingFeeBps = options?.a2aClearingFeeBps ?? resolveA2aClearingFeeBps();

  const daoCommissionMicroUsd = bpsHalfUp(grossAmountMicroUsd, daoCommissionBps);
  const a2aClearingFeeMicroUsd = bpsHalfUp(grossAmountMicroUsd, a2aClearingFeeBps);
  const netSellerPayoutMicroUsd =
    grossAmountMicroUsd - daoCommissionMicroUsd - a2aClearingFeeMicroUsd;

  if (netSellerPayoutMicroUsd < 0) {
    throw new Error("Total fees exceed gross order amount");
  }
  if (
    netSellerPayoutMicroUsd + daoCommissionMicroUsd + a2aClearingFeeMicroUsd !==
    grossAmountMicroUsd
  ) {
    throw new Error("Marketplace accounting conservation invariant violated");
  }

  return {
    grossAmountMicroUsd,
    daoCommissionBps,
    daoCommissionMicroUsd,
    a2aClearingFeeBps,
    a2aClearingFeeMicroUsd,
    netSellerPayoutMicroUsd,
  };
}
