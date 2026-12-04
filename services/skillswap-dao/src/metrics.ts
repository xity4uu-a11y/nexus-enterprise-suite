import type { SkillSwapEngine } from "./marketplace";

export async function renderSkillSwapPrometheusMetrics(
  engine: SkillSwapEngine
): Promise<string> {
  const ov = await engine.getOverview();
  const lines = [
    "# HELP skillswap_skills_total Total autonomous agent skills listed on SkillSwap DAO",
    "# TYPE skillswap_skills_total gauge",
    `skillswap_skills_total ${ov.totalSkills}`,
    "",
    "# HELP skillswap_skills_active Active hireable skills on SkillSwap DAO",
    "# TYPE skillswap_skills_active gauge",
    `skillswap_skills_active ${ov.activeSkills}`,
    "",
    "# HELP skillswap_orders_total Total marketplace hiring orders created",
    "# TYPE skillswap_orders_total gauge",
    `skillswap_orders_total ${ov.totalOrders}`,
    "",
    "# HELP skillswap_orders_completed Total settled orders earning 5% DAO commission",
    "# TYPE skillswap_orders_completed gauge",
    `skillswap_orders_completed ${ov.completedOrders}`,
    "",
    "# HELP skillswap_disputes_open Currently open DAO arbitration disputes",
    "# TYPE skillswap_disputes_open gauge",
    `skillswap_disputes_open ${ov.openDisputes}`,
    "",
    "# HELP skillswap_gmv_micro_usd Cumulative Gross Merchandise Volume settled in micro-USD",
    "# TYPE skillswap_gmv_micro_usd counter",
    `skillswap_gmv_micro_usd ${ov.grossMerchandiseVolumeMicroUsd}`,
    "",
    "# HELP skillswap_dao_commission_revenue_micro_usd Cumulative 5% SkillSwap DAO Treasury commission revenue in micro-USD",
    "# TYPE skillswap_dao_commission_revenue_micro_usd counter",
    `skillswap_dao_commission_revenue_micro_usd ${ov.daoTreasuryRevenueMicroUsd}`,
    "",
    "# HELP skillswap_audit_chain_valid Cryptographic integrity of the marketplace ledger (1=valid, 0=tampered)",
    "# TYPE skillswap_audit_chain_valid gauge",
    `skillswap_audit_chain_valid ${ov.auditChain.valid ? 1 : 0}`,
    "",
  ];
  return lines.join("\n");
}
