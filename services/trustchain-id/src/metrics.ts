import type { TrustChainRegistry } from "./registry";

const counters = {
  verificationsAuthorized: 0,
  verificationsDenied: 0,
  reputationUpdatesBySource: {
    AEGISGATE: 0,
    A2A_CLEAR: 0,
    TRUSTCHAIN: 0,
  },
  passportsIssued: 0,
};

export function recordVerificationMetric(authorized: boolean): void {
  if (authorized) counters.verificationsAuthorized += 1;
  else counters.verificationsDenied += 1;
}

export function recordReputationUpdateMetric(source: "AEGISGATE" | "A2A_CLEAR" | "TRUSTCHAIN"): void {
  counters.reputationUpdatesBySource[source] += 1;
}

export function recordPassportIssuedMetric(): void {
  counters.passportsIssued += 1;
}

export async function renderTrustChainPrometheusMetrics(
  registry: TrustChainRegistry
): Promise<string> {
  const overview = await registry.getFleetOverview();
  const lines: string[] = [
    "# HELP trustchain_registered_agents Total Ed25519 Machine KYC identities registered in TrustChain ID",
    "# TYPE trustchain_registered_agents gauge",
    `trustchain_registered_agents ${overview.totalAgents}`,
    "",
    "# HELP trustchain_agents_by_status Registered agents broken down by lifecycle status",
    "# TYPE trustchain_agents_by_status gauge",
    `trustchain_agents_by_status{status="ACTIVE"} ${overview.activeAgents}`,
    `trustchain_agents_by_status{status="KILLED"} ${overview.killedAgents}`,
    `trustchain_agents_by_status{status="SUSPENDED"} ${overview.suspendedAgents}`,
    `trustchain_agents_by_status{status="REVOKED"} ${overview.revokedAgents}`,
    "",
    "# HELP trustchain_agents_by_tier Registered agents broken down by deterministic reputation tier",
    "# TYPE trustchain_agents_by_tier gauge",
    `trustchain_agents_by_tier{tier="INSTITUTIONAL"} ${overview.tierCounts.INSTITUTIONAL}`,
    `trustchain_agents_by_tier{tier="VERIFIED"} ${overview.tierCounts.VERIFIED}`,
    `trustchain_agents_by_tier{tier="PROVISIONAL"} ${overview.tierCounts.PROVISIONAL}`,
    `trustchain_agents_by_tier{tier="WATCHLIST"} ${overview.tierCounts.WATCHLIST}`,
    `trustchain_agents_by_tier{tier="RESTRICTED"} ${overview.tierCounts.RESTRICTED}`,
    "",
    "# HELP trustchain_mean_reputation_score Fleet-wide mean reputation score (0-1000)",
    "# TYPE trustchain_mean_reputation_score gauge",
    `trustchain_mean_reputation_score ${overview.meanReputationScore}`,
    "",
    "# HELP trustchain_audit_events_total Total SHA-256 hash-chained & Ed25519-signed audit ledger events",
    "# TYPE trustchain_audit_events_total gauge",
    `trustchain_audit_events_total ${overview.auditChain.totalEvents}`,
    "",
    "# HELP trustchain_audit_chain_valid Cryptographic integrity of the TrustChain audit ledger (1=valid, 0=tampered)",
    "# TYPE trustchain_audit_chain_valid gauge",
    `trustchain_audit_chain_valid ${overview.auditChain.valid ? 1 : 0}`,
    "",
    "# HELP trustchain_verifications_total Total DID verification calls by authorization decision",
    "# TYPE trustchain_verifications_total counter",
    `trustchain_verifications_total{result="authorized"} ${counters.verificationsAuthorized}`,
    `trustchain_verifications_total{result="denied"} ${counters.verificationsDenied}`,
    "",
    "# HELP trustchain_reputation_updates_total Reputation telemetry events ingested by source platform",
    "# TYPE trustchain_reputation_updates_total counter",
    `trustchain_reputation_updates_total{source="AEGISGATE"} ${counters.reputationUpdatesBySource.AEGISGATE}`,
    `trustchain_reputation_updates_total{source="A2A_CLEAR"} ${counters.reputationUpdatesBySource.A2A_CLEAR}`,
    `trustchain_reputation_updates_total{source="TRUSTCHAIN"} ${counters.reputationUpdatesBySource.TRUSTCHAIN}`,
    "",
    "# HELP trustchain_passports_issued_total Total signed Machine KYC Passports issued",
    "# TYPE trustchain_passports_issued_total counter",
    `trustchain_passports_issued_total ${counters.passportsIssued}`,
    "",
  ];
  return lines.join("\n");
}
