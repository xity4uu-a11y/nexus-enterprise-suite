import type { NexusLinkEngine } from "./engine";

export async function renderNexusLinkMetrics(engine: NexusLinkEngine): Promise<string> {
  const overview = await engine.getOverview();
  const pool = engine.getPoolStats();
  const lines = [
    "# HELP nexus_link_sessions_total Total headless browser sessions created",
    "# TYPE nexus_link_sessions_total gauge",
    `nexus_link_sessions_total ${overview.totalSessions}`,
    "# HELP nexus_link_sessions_active Active headless browser sessions",
    "# TYPE nexus_link_sessions_active gauge",
    `nexus_link_sessions_active ${overview.activeSessions}`,
    "# HELP nexus_link_pool_in_flight_actions Currently executing bounded concurrent actions",
    "# TYPE nexus_link_pool_in_flight_actions gauge",
    `nexus_link_pool_in_flight_actions ${pool.inFlightActions}`,
    "# HELP nexus_link_pool_queued_actions Actions waiting in bounded concurrency queue",
    "# TYPE nexus_link_pool_queued_actions gauge",
    `nexus_link_pool_queued_actions ${pool.queuedActions}`,
    "# HELP nexus_link_pool_peak_concurrent_actions Peak observed concurrent executions",
    "# TYPE nexus_link_pool_peak_concurrent_actions gauge",
    `nexus_link_pool_peak_concurrent_actions ${pool.peakConcurrentActions}`,
    "# HELP nexus_link_pool_reaped_sessions_total Idle sessions automatically reaped to reclaim memory",
    "# TYPE nexus_link_pool_reaped_sessions_total counter",
    `nexus_link_pool_reaped_sessions_total ${pool.totalReapedSessions}`,
    "# HELP nexus_link_heap_used_mb Process V8 heap memory currently used in MB",
    "# TYPE nexus_link_heap_used_mb gauge",
    `nexus_link_heap_used_mb ${pool.heapUsedMb}`,
    "# HELP nexus_link_actions_total Total page navigations and DOM actions executed",
    "# TYPE nexus_link_actions_total counter",
    `nexus_link_actions_total ${overview.totalActions}`,
    "# HELP nexus_link_receipts_total Total Ed25519 signed Page Execution Receipts issued",
    "# TYPE nexus_link_receipts_total counter",
    `nexus_link_receipts_total ${overview.totalReceipts}`,
    "# HELP nexus_link_security_blocks_total Total SSRF, domain-policy, or rate-limit blocks enforced",
    "# TYPE nexus_link_security_blocks_total counter",
    `nexus_link_security_blocks_total ${overview.totalSecurityBlocks}`,
    "# HELP nexus_link_audit_chain_valid Whether the SHA-256 + Ed25519 browser audit chain is valid (1=valid, 0=tampered)",
    "# TYPE nexus_link_audit_chain_valid gauge",
    `nexus_link_audit_chain_valid ${overview.auditChainValid ? 1 : 0}`,
    "# HELP nexus_link_audit_entries_total Total immutable browser audit entries",
    "# TYPE nexus_link_audit_entries_total gauge",
    `nexus_link_audit_entries_total ${overview.auditEntries}`,
  ];
  return `${lines.join("\n")}\n`;
}
