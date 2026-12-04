import type {
  DidStatus,
  ReputationBreakdown,
  ReputationMetrics,
  TrustTier,
} from "./types";

export const REPUTATION_BASELINE = 500;
export const REPUTATION_MIN = 0;
export const REPUTATION_MAX = 1000;

export const TRUST_TIER_ORDER: Record<TrustTier, number> = {
  RESTRICTED: 0,
  WATCHLIST: 1,
  PROVISIONAL: 2,
  VERIFIED: 3,
  INSTITUTIONAL: 4,
};

export function classifyTrustTier(score: number): TrustTier {
  if (score >= 850) return "INSTITUTIONAL";
  if (score >= 700) return "VERIFIED";
  if (score >= 500) return "PROVISIONAL";
  if (score >= 300) return "WATCHLIST";
  return "RESTRICTED";
}

export function meetsTrustTier(actual: TrustTier, required: TrustTier): boolean {
  return TRUST_TIER_ORDER[actual] >= TRUST_TIER_ORDER[required];
}

export function createInitialReputationMetrics(
  kybVerified: boolean,
  registeredAt: string
): ReputationMetrics {
  return {
    aegisAllowedActions: 0,
    aegisPolicyViolations: 0,
    aegisRollbacksTriggered: 0,
    aegisApprovalsRejected: 0,
    aegisKillSwitchesTotal: 0,
    aegisActiveKills: 0,
    a2aSettlementsSucceeded: 0,
    a2aSettledVolumeMicroUsd: 0,
    a2aProofsSlashed: 0,
    a2aSlaExpired: 0,
    a2aDisputesLost: 0,
    kybVerified,
    registeredAt,
    lastActivityAt: registeredAt,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Deterministic, auditable TrustChain ID Reputation Score (0 - 1000) calculator.
 *
 * Combines:
 *  1. Baseline (`500`, anti-Sybil cold-start floor)
 *  2. AegisGate Governance Compliance (`-500` to `+220`, kill-switches, rollbacks, policy compliance)
 *  3. A2A Clear Settlement Reliability (`-450` to `+230`, Bayesian smoothed success + log-USD volume, slash penalties)
 *  4. Maturity & Enterprise KYB Verification (`0` to `+50`)
 *  5. Staleness Decay (gently regresses dormant surplus toward baseline after 30 idle days)
 *  6. Institutional Hard Circuit Breakers (REVOKED -> 0, KILLED / active kills -> <= 150, >=3 slashes -> <= 200, SUSPENDED -> <= 250)
 */
export function computeReputationScore(
  metrics: ReputationMetrics,
  status: DidStatus,
  nowMs = Date.now()
): ReputationBreakdown {
  // 1. AegisGate Governance Compliance Component (-500 .. +220)
  let governanceBonus = 0;
  if (metrics.aegisActiveKills === 0 && status === "ACTIVE" && metrics.aegisAllowedActions > 0) {
    // Logarithmic diminishing returns: reaches +220 around ~400 verified clean governed actions
    const normalizedStreak = Math.min(
      1,
      Math.log(1 + metrics.aegisAllowedActions / 25) / Math.log(1 + 400 / 25)
    );
    governanceBonus = 220 * normalizedStreak;
  }

  let governancePenalty =
    metrics.aegisKillSwitchesTotal * 250 +
    metrics.aegisRollbacksTriggered * 60 +
    metrics.aegisApprovalsRejected * 30 +
    metrics.aegisPolicyViolations * 18;

  const totalAegisEvents =
    metrics.aegisAllowedActions +
    metrics.aegisPolicyViolations +
    metrics.aegisRollbacksTriggered +
    metrics.aegisApprovalsRejected +
    metrics.aegisKillSwitchesTotal;

  if (totalAegisEvents >= 10) {
    const badAegisEvents = totalAegisEvents - metrics.aegisAllowedActions;
    const violationRate = badAegisEvents / totalAegisEvents;
    if (violationRate > 0.05) {
      governancePenalty += 150 * Math.min(1, (violationRate - 0.05) / 0.25);
    }
  }
  governancePenalty = Math.min(500, governancePenalty);
  const governanceNet = governanceBonus - governancePenalty;

  // 2. A2A Clear Commerce & Settlement Reliability Component (-450 .. +230)
  const failedSettlements =
    metrics.a2aProofsSlashed + metrics.a2aSlaExpired + metrics.a2aDisputesLost;
  // Laplace-smoothed Bayesian reliability (prior alpha=5, beta=5 -> 0.50 neutral at 0 settlements)
  const smoothedReliability =
    (metrics.a2aSettlementsSucceeded + 5) /
    (metrics.a2aSettlementsSucceeded + failedSettlements + 10);

  const settledUsd = Math.max(0, metrics.a2aSettledVolumeMicroUsd) / 1_000_000;
  // Volume confidence factor defeats $0.001 micro wash-trading; saturates near $50,000 settled
  const volumeFactor = Math.min(1, Math.log(1 + settledUsd / 50) / Math.log(1 + 50_000 / 50));

  const commerceBonus =
    metrics.a2aSettlementsSucceeded > 0
      ? 230 * Math.max(0, 2 * smoothedReliability - 1) * (0.35 + 0.65 * volumeFactor)
      : 0;

  const commercePenalty = Math.min(
    450,
    metrics.a2aProofsSlashed * 180 +
      metrics.a2aDisputesLost * 90 +
      metrics.a2aSlaExpired * 45
  );
  const commerceNet = commerceBonus - commercePenalty;

  // 3. Longevity & Enterprise KYB Attestation Bonus (0 .. +50)
  const registeredMs = Date.parse(metrics.registeredAt);
  const ageDays = Number.isFinite(registeredMs)
    ? Math.max(0, (nowMs - registeredMs) / 86_400_000)
    : 0;
  const ageCredit = 30 * Math.min(1, ageDays / 180);
  const kybCredit = metrics.kybVerified ? 20 : 0;
  const maturityBonus = ageCredit + kybCredit;

  // 4. Staleness / Inactivity Decay (only decays surplus above baseline after 30 idle days)
  const lastActiveMs = Date.parse(metrics.lastActivityAt);
  const idleDays = Number.isFinite(lastActiveMs)
    ? Math.max(0, (nowMs - lastActiveMs) / 86_400_000)
    : 0;
  const preDecayScore = REPUTATION_BASELINE + governanceNet + commerceNet + maturityBonus;
  let inactivityDecay = 0;
  if (idleDays > 30 && preDecayScore > REPUTATION_BASELINE) {
    const rawDecay = Math.min(100, (idleDays - 30) * 1.5);
    inactivityDecay = Math.min(rawDecay, preDecayScore - REPUTATION_BASELINE);
  }

  const rawScore = preDecayScore - inactivityDecay;
  let finalScore = Math.max(REPUTATION_MIN, Math.min(REPUTATION_MAX, Math.round(rawScore)));

  // 5. Institutional Hard Circuit Breakers
  let hardCapApplied: number | null = null;
  let capReason: string | null = null;

  if (status === "REVOKED") {
    hardCapApplied = 0;
    capReason = "DID status is REVOKED";
  } else if (status === "KILLED" || metrics.aegisActiveKills > 0) {
    hardCapApplied = 150;
    capReason = "Unresolved AegisGate Kill-Switch containment active";
  } else if (metrics.a2aProofsSlashed >= 3) {
    hardCapApplied = 200;
    capReason = `Repeat ZK proof fraud (${metrics.a2aProofsSlashed} slashed escrows)`;
  } else if (status === "SUSPENDED") {
    hardCapApplied = 250;
    capReason = "DID status is SUSPENDED pending operator review";
  }

  if (hardCapApplied !== null && finalScore > hardCapApplied) {
    finalScore = hardCapApplied;
  }

  return {
    baseline: REPUTATION_BASELINE,
    governanceBonus: round2(governanceBonus),
    governancePenalty: round2(governancePenalty),
    governanceNet: round2(governanceNet),
    commerceBonus: round2(commerceBonus),
    commercePenalty: round2(commercePenalty),
    commerceNet: round2(commerceNet),
    maturityBonus: round2(maturityBonus),
    inactivityDecay: round2(inactivityDecay),
    rawScore: round2(rawScore),
    hardCapApplied,
    capReason,
    finalScore,
    tier: classifyTrustTier(finalScore),
  };
}
