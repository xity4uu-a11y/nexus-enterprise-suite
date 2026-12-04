"use client";

import {
  Activity,
  AlertOctagon,
  ArrowUpRight,
  Check,
  Coins,
  Copy,
  Globe2,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  claimNodeRewards,
  fetchNodeStats,
  formatBondUsd,
  formatMicroUsdcAsUsd,
  formatMicroUsdcInt,
  NexusApiError,
  truncateMiddle,
  type NodeOperatorStats,
  type OperatorAuthSession,
} from "@/lib/api";
import { executeDemoClaim } from "@/lib/demo-sandbox";
import { StatCard } from "./StatCard";
import { Toast, type ToastMessage } from "./Toast";

interface DashboardProps {
  session: OperatorAuthSession;
  initialStats: NodeOperatorStats;
  onLogout: () => void;
}

export function Dashboard({ session, initialStats, onLogout }: DashboardProps) {
  const [stats, setStats] = useState<NodeOperatorStats>(initialStats);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [customWallet, setCustomWallet] = useState("");
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback((variant: ToastMessage["variant"], title: string, detail?: string) => {
    setToast({ id: `${Date.now()}`, variant, title, detail });
  }, []);

  const refreshStats = useCallback(
    async (silent = false) => {
      if (session.mode === "demo") {
        if (!silent) {
          setStats((prev) =>
            prev.status === "ACTIVE"
              ? {
                  ...prev,
                  heartbeatCount: prev.heartbeatCount + 1,
                  uptimeSeconds: prev.uptimeSeconds + 30,
                  accruedRewardsMicroUsdc: prev.accruedRewardsMicroUsdc + 199,
                  lifetimeRewardsMicroUsdc: prev.lifetimeRewardsMicroUsdc + 199,
                  uptimeRewardsMicroUsdc: prev.uptimeRewardsMicroUsdc + 199,
                }
              : prev
          );
          showToast("info", "Sandbox heartbeat synced (+199 micro-USDC uptime reward)");
        }
        return;
      }

      setIsRefreshing(true);
      try {
        const fresh = await fetchNodeStats({
          routerUrl: session.routerUrl,
          nodeDid: session.nodeDid,
          token: session.token,
        });
        setStats(fresh);
      } catch (err) {
        if (!silent) {
          showToast(
            "error",
            "Telemetry refresh failed",
            err instanceof Error ? err.message : "Could not reach nexus-router"
          );
        }
      } finally {
        setIsRefreshing(false);
      }
    },
    [session, showToast]
  );

  useEffect(() => {
    if (!autoRefresh || session.mode !== "live") return;
    const interval = setInterval(() => {
      void refreshStats(true);
    }, 10_000);
    return () => clearInterval(interval);
  }, [autoRefresh, session.mode, refreshStats]);

  async function handleCopy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(label);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      showToast("error", "Clipboard access blocked by browser");
    }
  }

  async function handleClaimRewards() {
    setIsClaiming(true);
    try {
      if (session.mode === "demo") {
        const { receipt, updatedStats } = await executeDemoClaim(stats);
        setStats(updatedStats);
        showToast(
          "success",
          `${formatMicroUsdcInt(receipt.netOperatorMicroUsdc)} claimed successfully!`,
          `TX: ${truncateMiddle(receipt.txHash, 18, 12)} · ${receipt.chain}`
        );
        return;
      }

      const idempotencyKey = `ui-claim:${session.nodeDid}:${Date.now()}`;
      const receipt = await claimNodeRewards({
        routerUrl: session.routerUrl,
        nodeDid: session.nodeDid,
        token: session.token,
        destinationWallet: customWallet.trim() || undefined,
        idempotencyKey,
      });

      setStats((prev) => ({
        ...prev,
        accruedRewardsMicroUsdc: 0,
        claimedRewardsMicroUsdc: prev.claimedRewardsMicroUsdc + receipt.netOperatorMicroUsdc,
        recentClaims: [receipt, ...prev.recentClaims].slice(0, 25),
      }));

      showToast(
        "success",
        `${formatMicroUsdcInt(receipt.netOperatorMicroUsdc)} claimed successfully!`,
        `TX: ${truncateMiddle(receipt.txHash, 18, 12)} -> ${truncateMiddle(receipt.recipientWallet, 10, 8)}`
      );

      void refreshStats(true);
    } catch (err) {
      if (err instanceof NexusApiError) {
        showToast("error", err.message, `Error Code: ${err.code} (HTTP ${err.status})`);
      } else {
        showToast("error", "USDC claim failed", err instanceof Error ? err.message : "Unknown error");
      }
    } finally {
      setIsClaiming(false);
    }
  }

  const isHealthy = stats.status === "ACTIVE";
  const isSlashed = stats.status === "SLASHED";
  const reputationAccent =
    stats.reputationScore >= 750 ? "emerald" : stats.reputationScore > 500 ? "cyan" : "rose";

  return (
    <div className="min-h-screen bg-[#f8f9fa] pb-16">
      {/* Google-Clean Top App Bar */}
      <header className="sticky top-0 z-30 border-b border-[#dadce0] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#1a73e8] text-sm font-bold text-white">
              N
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-[#202124]">Nexus Operator Console</span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                    session.mode === "live"
                      ? "bg-[#e6f4ea] text-[#137333]"
                      : "bg-[#fef7e0] text-[#b06000]"
                  }`}
                >
                  {session.mode === "live" ? "Live Router" : "Sandbox Preview"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleCopy("did", stats.nodeDid)}
                className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] text-[#5f6368] transition hover:text-[#1a73e8]"
              >
                <span>{truncateMiddle(stats.nodeDid, 24, 10)}</span>
                {copiedKey === "did" ? (
                  <Check className="h-3 w-3 text-[#137333]" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/feed"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#e8f0fe] px-3.5 py-1.5 text-xs font-medium text-[#1a73e8] transition hover:bg-[#d2e3fc]"
            >
              <Globe2 className="h-3.5 w-3.5" />
              Commons &amp; Marketplace
            </Link>

            <div className="hidden items-center gap-1.5 rounded-full border border-[#dadce0] bg-[#f8f9fa] px-3 py-1.5 text-xs text-[#3c4043] md:flex">
              <span>
                {stats.geo.region} · {stats.geo.city} ({stats.geo.country})
              </span>
            </div>

            {session.mode === "live" ? (
              <button
                type="button"
                onClick={() => setAutoRefresh((v) => !v)}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                  autoRefresh
                    ? "border-[#ceead6] bg-[#e6f4ea] text-[#137333]"
                    : "border-[#dadce0] bg-white text-[#5f6368]"
                }`}
              >
                Auto 10s: {autoRefresh ? "On" : "Off"}
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => void refreshStats(false)}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#dadce0] bg-white px-3 py-1.5 text-xs font-medium text-[#3c4043] transition hover:bg-[#f1f3f4]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin text-[#1a73e8]" : ""}`} />
              Refresh
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#fad2cf] bg-white px-3 py-1.5 text-xs font-medium text-[#d93025] transition hover:bg-[#fce8e6]"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 pt-6 sm:px-6 lg:px-8">
        {isSlashed ? (
          <div className="flex items-start gap-3 rounded-2xl border border-[#fad2cf] bg-[#fce8e6] p-5">
            <AlertOctagon className="mt-0.5 h-5 w-5 shrink-0 text-[#d93025]" />
            <div>
              <h2 className="text-sm font-semibold text-[#c5221f]">
                Node Slashed — Evicted from Routing &amp; USDC Payouts
              </h2>
              <p className="mt-1 text-xs text-[#a50e0e]">
                TrustChain Reputation dropped below 500 and {formatBondUsd(stats.slashedBondMicroUsd)} collateral was
                burned to the Protocol Slashing Treasury. Claims are permanently disabled for this DID.
              </p>
            </div>
          </div>
        ) : null}

        {/* Verified Session Strip */}
        <div className="nexus-card-subtle flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-xs text-[#5f6368]">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#137333]" />
            <span className="font-medium text-[#202124]">Ed25519 Session Verified</span>
            <span className="hidden text-[#dadce0] sm:inline">|</span>
            <span className="font-mono text-[11px]">Sig: {session.signaturePreview}</span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[11px] text-[#1a73e8]">
            <span>Network: {stats.usdcChain}</span>
            <span className="text-[#dadce0]">|</span>
            <span>Tasks Served: {stats.totalTasksServed.toLocaleString()}</span>
          </div>
        </div>

        {/* 4 Metric Cards */}
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="Live Uptime"
            value={`${stats.uptimePercent.toFixed(2)}%`}
            accent={isHealthy ? "emerald" : "rose"}
            icon={<Activity className="h-5 w-5" />}
            statusIndicator={{
              label: isHealthy ? "Online · Active Mesh" : `${stats.status} · Offline`,
              healthy: isHealthy,
            }}
            sublabel={`${stats.heartbeatCount.toLocaleString()} signed heartbeats · ${stats.avgLatencyMs}ms avg latency`}
          />

          <StatCard
            label="TrustChain Reputation"
            value={`${stats.reputationScore}`}
            accent={reputationAccent}
            icon={
              stats.reputationScore > 500 ? (
                <ShieldCheck className="h-5 w-5" />
              ) : (
                <ShieldAlert className="h-5 w-5" />
              )
            }
            progressBar={{
              value: stats.reputationScore,
              max: 1000,
              threshold: 500,
              thresholdLabel: "Min >500",
            }}
            sublabel={
              stats.reputationScore > 500
                ? "Eligible for geo-routing & 3-node zkTLS consensus"
                : "Below 500 threshold — excluded from routing"
            }
          />

          <StatCard
            label="Collateral Bond Locked"
            value={formatBondUsd(stats.collateralBondMicroUsd)}
            accent={stats.slashedBondMicroUsd > 0 ? "rose" : "amber"}
            icon={<Lock className="h-5 w-5" />}
            sublabel={
              stats.slashedBondMicroUsd > 0
                ? `Slashed & Burned: ${formatBondUsd(stats.slashedBondMicroUsd)}`
                : `Active Stake · Load ${stats.activeLoad}/${stats.maxConcurrency} slots`
            }
          />

          <StatCard
            label="Lifetime USDC Earned"
            value={formatMicroUsdcAsUsd(stats.lifetimeRewardsMicroUsdc)}
            accent="emerald"
            icon={<Coins className="h-5 w-5" />}
            sublabel={`Accrued: ${formatMicroUsdcInt(stats.accruedRewardsMicroUsdc)} · Claimed: ${formatMicroUsdcInt(stats.claimedRewardsMicroUsdc)}`}
          >
            <div className="grid grid-cols-2 gap-2 border-t border-[#e8eaed] pt-2.5 text-[11px]">
              <div>
                <span className="text-[#5f6368]">Executions</span>
                <p className="font-mono font-semibold text-[#137333]">
                  {formatMicroUsdcInt(stats.executionRewardsMicroUsdc)}
                </p>
              </div>
              <div>
                <span className="text-[#5f6368]">Uptime Bonus</span>
                <p className="font-mono font-semibold text-[#1a73e8]">
                  {formatMicroUsdcInt(stats.uptimeRewardsMicroUsdc)}
                </p>
              </div>
            </div>
          </StatCard>
        </section>

        {/* Clean USDC Claim Panel */}
        <section className="nexus-card rounded-3xl p-6 sm:p-7">
          <div className="grid items-center gap-6 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-7">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#e6f4ea] px-3 py-1 text-xs font-medium text-[#137333]">
                A2A Clear USDC Treasury · 0.50% Protocol Fee Already Deducted
              </div>

              <div className="flex flex-wrap items-baseline gap-3">
                <h2 className="font-mono text-3xl font-semibold text-[#202124] tabular-nums sm:text-4xl">
                  {formatMicroUsdcAsUsd(stats.accruedRewardsMicroUsdc)}
                </h2>
                <span className="font-mono text-sm font-medium text-[#137333]">
                  ({formatMicroUsdcInt(stats.accruedRewardsMicroUsdc)} available)
                </span>
              </div>

              <div className="grid gap-3 text-xs sm:grid-cols-3">
                <div className="rounded-xl border border-[#e8eaed] bg-[#f8f9fa] p-3">
                  <div className="text-[11px] text-[#5f6368]">Accrued (Pending)</div>
                  <div className="mt-0.5 font-mono font-semibold text-[#137333]">
                    {formatMicroUsdcAsUsd(stats.accruedRewardsMicroUsdc)}
                  </div>
                </div>
                <div className="rounded-xl border border-[#e8eaed] bg-[#f8f9fa] p-3">
                  <div className="text-[11px] text-[#5f6368]">Claimed (Settled)</div>
                  <div className="mt-0.5 font-mono font-semibold text-[#1a73e8]">
                    {formatMicroUsdcAsUsd(stats.claimedRewardsMicroUsdc)}
                  </div>
                </div>
                <div className="rounded-xl border border-[#e8eaed] bg-[#f8f9fa] p-3">
                  <div className="text-[11px] text-[#5f6368]">Treasury Split Paid</div>
                  <div className="mt-0.5 font-mono font-semibold text-[#202124]">
                    {formatMicroUsdcInt(stats.treasuryFeesGeneratedMicroUsdc)}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1 font-mono text-[11px] text-[#5f6368]">
                <Wallet className="h-3.5 w-3.5 text-[#1a73e8]" />
                <span>Payout Wallet:</span>
                <button
                  type="button"
                  onClick={() => handleCopy("wallet", stats.payoutWalletAddress)}
                  className="inline-flex items-center gap-1 font-medium text-[#202124] hover:text-[#1a73e8]"
                >
                  {truncateMiddle(stats.payoutWalletAddress, 12, 8)}
                  {copiedKey === "wallet" ? (
                    <Check className="h-3 w-3 text-[#137333]" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
                <span className="text-[#dadce0]">•</span>
                <span>USDC Token: {truncateMiddle(stats.usdcTokenAddress, 10, 6)}</span>
              </div>
            </div>

            <div className="space-y-3 lg:col-span-5">
              <div>
                <label htmlFor="dest-wallet" className="block text-xs font-medium text-[#5f6368]">
                  Optional EVM Override Wallet (defaults to your registered wallet)
                </label>
                <input
                  id="dest-wallet"
                  type="text"
                  value={customWallet}
                  onChange={(e) => setCustomWallet(e.target.value)}
                  placeholder={stats.payoutWalletAddress}
                  className="mt-1.5 w-full rounded-xl border border-[#dadce0] bg-white px-3.5 py-2.5 font-mono text-xs text-[#202124] placeholder-[#80868b] outline-none focus:border-[#1a73e8] focus:ring-2 focus:ring-[#1a73e8]/15"
                />
              </div>

              <button
                type="button"
                onClick={handleClaimRewards}
                disabled={isClaiming}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#1a73e8] px-6 py-3.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#1557b0] disabled:cursor-not-allowed disabled:bg-[#dadce0] disabled:text-[#80868b]"
              >
                {isClaiming ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Settling ERC-20 USDC Transfer...
                  </>
                ) : (
                  <>
                    <Coins className="h-4 w-4" />
                    Claim USDC Rewards
                    <ArrowUpRight className="h-4 w-4" />
                  </>
                )}
              </button>

              {session.mode === "demo" ? (
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      setStats((prev) => ({
                        ...prev,
                        status: "ACTIVE",
                        reputationScore: 912,
                        slashedBondMicroUsd: 0,
                        collateralBondMicroUsd: 5_000_000_000,
                        accruedRewardsMicroUsdc: prev.accruedRewardsMicroUsdc + 1_990,
                        lifetimeRewardsMicroUsdc: prev.lifetimeRewardsMicroUsdc + 1_990,
                        executionRewardsMicroUsdc: prev.executionRewardsMicroUsdc + 1_990,
                      }))
                    }
                    className="rounded-full border border-[#dadce0] bg-white px-3 py-1 text-[11px] font-medium text-[#137333] hover:bg-[#e6f4ea]"
                  >
                    + Simulate Execute (+1,990 micro-USDC)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setStats((prev) => ({
                        ...prev,
                        status: prev.status === "SLASHED" ? "ACTIVE" : "SLASHED",
                        reputationScore: prev.status === "SLASHED" ? 912 : 410,
                        slashedBondMicroUsd: prev.status === "SLASHED" ? 0 : 2_500_000_000,
                        collateralBondMicroUsd: prev.status === "SLASHED" ? 5_000_000_000 : 2_500_000_000,
                      }))
                    }
                    className="rounded-full border border-[#fad2cf] bg-white px-3 py-1 text-[11px] font-medium text-[#d93025] hover:bg-[#fce8e6]"
                  >
                    {isSlashed ? "Restore Active Status" : "Test Slashed State"}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </section>

        {/* Tables */}
        <section className="grid gap-6 lg:grid-cols-2">
          <div className="nexus-card rounded-2xl p-5">
            <h3 className="text-sm font-semibold text-[#202124]">Recent Reward Accruals</h3>
            <p className="mt-0.5 text-xs text-[#5f6368]">
              Verified zkTLS executions &amp; signed 30s uptime heartbeats
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#e8eaed] text-[11px] font-medium text-[#5f6368]">
                    <th className="pr-3 pb-2">Event</th>
                    <th className="pr-3 pb-2">Net Operator</th>
                    <th className="pr-3 pb-2">0.5% Fee</th>
                    <th className="pb-2">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f3f4] font-mono">
                  {stats.recentRewards.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center font-sans text-[#5f6368]">
                        No reward events recorded yet.
                      </td>
                    </tr>
                  ) : (
                    stats.recentRewards.slice(0, 8).map((r) => (
                      <tr key={r.rewardId} className="hover:bg-[#f8f9fa]">
                        <td className="py-2.5 pr-3">
                          <span
                            className={`rounded-full px-2.5 py-0.5 font-sans text-[11px] font-medium ${
                              r.reason === "EXECUTION_SUCCESS"
                                ? "bg-[#e6f4ea] text-[#137333]"
                                : "bg-[#e8f0fe] text-[#1a73e8]"
                            }`}
                          >
                            {r.reason === "EXECUTION_SUCCESS" ? "Execution" : "Uptime"}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 font-semibold text-[#137333]">
                          +{r.netOperatorMicroUsdc.toLocaleString()}
                        </td>
                        <td className="py-2.5 pr-3 text-[#5f6368]">{r.treasuryFeeMicroUsdc}</td>
                        <td className="py-2.5 text-[#5f6368]">
                          {new Date(r.rewardedAt).toLocaleTimeString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="nexus-card rounded-2xl p-5">
            <h3 className="text-sm font-semibold text-[#202124]">Settled USDC Claims</h3>
            <p className="mt-0.5 text-xs text-[#5f6368]">
              Idempotent ERC-20 <code className="text-[#1a73e8]">transfer(address,uint256)</code> settlement receipts
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#e8eaed] text-[11px] font-medium text-[#5f6368]">
                    <th className="pr-3 pb-2">Payout ID</th>
                    <th className="pr-3 pb-2">Amount</th>
                    <th className="pr-3 pb-2">Chain</th>
                    <th className="pb-2">TX Hash</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f3f4] font-mono">
                  {stats.recentClaims.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center font-sans text-[#5f6368]">
                        No settled USDC claims yet. Click &quot;Claim USDC Rewards&quot; above.
                      </td>
                    </tr>
                  ) : (
                    stats.recentClaims.slice(0, 8).map((c) => (
                      <tr key={c.payoutId} className="hover:bg-[#f8f9fa]">
                        <td className="py-2.5 pr-3 text-[#202124]">{c.payoutId}</td>
                        <td className="py-2.5 pr-3 font-semibold text-[#1a73e8]">
                          {formatMicroUsdcAsUsd(c.netOperatorMicroUsdc)}
                        </td>
                        <td className="py-2.5 pr-3 text-[#5f6368]">{c.chain}</td>
                        <td className="py-2.5 text-[#137333]">{truncateMiddle(c.txHash, 10, 6)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </main>

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
