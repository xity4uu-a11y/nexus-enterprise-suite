import type { DreamForgeEngine } from "./forge";

export async function renderDreamForgeMetrics(engine: DreamForgeEngine): Promise<string> {
  const o = await engine.getOverview();
  const lines = [
    "# HELP dreamforge_datasets_total Total provenance-signed synthetic datasets minted",
    "# TYPE dreamforge_datasets_total gauge",
    `dreamforge_datasets_total ${o.totalDatasets}`,
    "# HELP dreamforge_episodes_total Total deterministic physics and reasoning episodes generated",
    "# TYPE dreamforge_episodes_total counter",
    `dreamforge_episodes_total ${o.totalEpisodes}`,
    "# HELP dreamforge_frames_total Total simulation timesteps and reasoning steps synthesized",
    "# TYPE dreamforge_frames_total counter",
    `dreamforge_frames_total ${o.totalFrames}`,
    "# HELP dreamforge_average_quality_score Average synthetic realism and quality score (0-100)",
    "# TYPE dreamforge_average_quality_score gauge",
    `dreamforge_average_quality_score ${o.averageQualityScore}`,
    "# HELP dreamforge_licenses_issued_total Total commercial enterprise data licenses issued",
    "# TYPE dreamforge_licenses_issued_total counter",
    `dreamforge_licenses_issued_total ${o.totalLicensesIssued}`,
    "# HELP dreamforge_licensing_volume_micro_usd Total enterprise data licensing contract volume in micro-USD",
    "# TYPE dreamforge_licensing_volume_micro_usd counter",
    `dreamforge_licensing_volume_micro_usd ${o.totalLicensingVolumeMicroUsd}`,
    "# HELP dreamforge_treasury_revenue_micro_usd Net DreamForge treasury revenue in micro-USD (85%)",
    "# TYPE dreamforge_treasury_revenue_micro_usd counter",
    `dreamforge_treasury_revenue_micro_usd ${o.totalTreasuryRevenueMicroUsd}`,
    "# HELP dreamforge_creator_royalties_micro_usd Total creator and knowledge royalty pool in micro-USD (14.5%)",
    "# TYPE dreamforge_creator_royalties_micro_usd counter",
    `dreamforge_creator_royalties_micro_usd ${o.totalCreatorRoyaltiesMicroUsd}`,
    "# HELP dreamforge_provenance_chain_valid Whether the SHA-256 + Ed25519 provenance ledger is valid (1=valid)",
    "# TYPE dreamforge_provenance_chain_valid gauge",
    `dreamforge_provenance_chain_valid ${o.auditChainValid ? 1 : 0}`,
  ];
  return `${lines.join("\n")}\n`;
}
