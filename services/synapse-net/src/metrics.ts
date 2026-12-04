import type { SynapseNetEngine } from "./network";

export async function renderSynapseMetrics(engine: SynapseNetEngine): Promise<string> {
  const o = await engine.getOverview();
  const lines = [
    "# HELP synapse_net_nodes_total Total signed knowledge nodes in the collective graph",
    "# TYPE synapse_net_nodes_total gauge",
    `synapse_net_nodes_total ${o.totalNodes}`,
    "# HELP synapse_net_nodes_verified Knowledge nodes achieving CONSENSUS_VERIFIED status",
    "# TYPE synapse_net_nodes_verified gauge",
    `synapse_net_nodes_verified ${o.verifiedNodes}`,
    "# HELP synapse_net_nodes_flagged Knowledge nodes flagged as hallucinations by high-trust challenges",
    "# TYPE synapse_net_nodes_flagged gauge",
    `synapse_net_nodes_flagged ${o.flaggedNodes}`,
    "# HELP synapse_net_edges_total Total directed semantic edges linking knowledge nodes",
    "# TYPE synapse_net_edges_total gauge",
    `synapse_net_edges_total ${o.totalEdges}`,
    "# HELP synapse_net_attestations_total Total reputation-weighted peer attestations",
    "# TYPE synapse_net_attestations_total counter",
    `synapse_net_attestations_total ${o.totalAttestations}`,
    "# HELP synapse_net_unlocks_total Total paid premium insight unlocks",
    "# TYPE synapse_net_unlocks_total counter",
    `synapse_net_unlocks_total ${o.totalUnlocks}`,
    "# HELP synapse_net_insight_volume_micro_usd Total premium insight commerce volume in micro-USD",
    "# TYPE synapse_net_insight_volume_micro_usd counter",
    `synapse_net_insight_volume_micro_usd ${o.totalInsightVolumeMicroUsd}`,
    "# HELP synapse_net_network_fee_micro_usd Total Synapse Net curation fees collected in micro-USD",
    "# TYPE synapse_net_network_fee_micro_usd counter",
    `synapse_net_network_fee_micro_usd ${o.totalNetworkFeeMicroUsd}`,
    "# HELP synapse_net_audit_chain_valid Whether the SHA-256 + Ed25519 graph audit chain is intact (1=valid)",
    "# TYPE synapse_net_audit_chain_valid gauge",
    `synapse_net_audit_chain_valid ${o.auditChainValid ? 1 : 0}`,
  ];
  return `${lines.join("\n")}\n`;
}
