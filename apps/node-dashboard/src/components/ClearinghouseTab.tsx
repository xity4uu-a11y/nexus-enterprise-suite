"use client";

import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Coins,
  Cpu,
  GitBranch,
  Layers,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  build402VoucherMessageBrowser,
  fetchClearinghouseStats,
  formatMicroUsdcAsUsd,
  launchAutonomousSupplyChain,
  request402Challenge,
  settleClearingNettingEpoch,
  submitSigned402Voucher,
  truncateMiddle,
  type AutonomousSupplyChainRun,
  type ClearinghouseStatsResponse,
  type MultilateralNettingEpoch,
  type Nexus402Challenge,
} from "@/lib/api";
import { deriveIdentityFromSeedHex, generateRandomSeedHex, signChallengeMessage } from "@/lib/ed25519";

interface ClearinghouseTabProps {
  routerUrl: string;
  userSeedHex: string;
  userDid: string;
  onNotify: (variant: "success" | "error", title: string, detail?: string) => void;
  onMeshActivity?: () => void;
}

const OBJECTIVE_PRESETS = [
  {
    label: "Smart Contract Formal Audit",
    domain: "security-audit",
    budgetUsd: 25,
    objective: "Audit A2AClearEscrow USDC settlement paths, red-team reentrancy edges, and generate zkTLS verification proof",
  },
  {
    label: "Global Clinical Evidence Synthesis",
    domain: "biology",
    budgetUsd: 40,
    objective: "Synthesize peer-reviewed oncology biomarker trials, red-team statistical bias, and anchor verified summary",
  },
  {
    label: "Cross-Border Supply Chain Audit",
    domain: "enterprise-ai",
    budgetUsd: 100,
    objective: "Verify multi-tier supplier compliance across EU/APAC/US jurisdictions with cryptographic provenance",
  },
];

function formatCompactUsd(amount: number): string {
  if (amount >= 1_000_000_000_000) return `$${(amount / 1_000_000_000_000).toFixed(2)}T`;
  if (amount >= 1_000_000_000) return `$${(amount / 1_000_000_000).toFixed(2)}B`;
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(2)}M`;
  if (amount >= 1_000) return `$${(amount / 1_000).toFixed(1)}K`;
  return `$${amount.toFixed(2)}`;
}

export function ClearinghouseTab({
  routerUrl,
  userSeedHex,
  userDid,
  onNotify,
  onMeshActivity,
}: ClearinghouseTabProps) {
  const [stats, setStats] = useState<ClearinghouseStatsResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Autonomous Supply Chain DAG state
  const [objective, setObjective] = useState(OBJECTIVE_PRESETS[0]!.objective);
  const [domain, setDomain] = useState(OBJECTIVE_PRESETS[0]!.domain);
  const [budgetUsd, setBudgetUsd] = useState("25");
  const [isRunningDag, setIsRunningDag] = useState(false);
  const [latestRun, setLatestRun] = useState<AutonomousSupplyChainRun | null>(null);

  // HTTP 402 & Multilateral Netting state
  const [isRunning402, setIsRunning402] = useState(false);
  const [isRunningCycle, setIsRunningCycle] = useState(false);
  const [isSettlingNetting, setIsSettlingNetting] = useState(false);
  const [last402Trace, setLast402Trace] = useState<{
    httpStatus: number;
    wwwAuthenticate: string;
    challenge: Nexus402Challenge;
    voucherId: string;
  } | null>(null);
  const [lastEpoch, setLastEpoch] = useState<MultilateralNettingEpoch | null>(null);

  // Interactive Honest Macro-Scale Calculator
  const [simAgentsLog, setSimAgentsLog] = useState(4); // 10^4 = 10,000 agents
  const [simMonthlySpendPerAgent, setSimMonthlySpendPerAgent] = useState(2500);
  const [simBlendedFeePct, setSimBlendedFeePct] = useState(2.5);

  const loadStats = useCallback(async () => {
    try {
      const data = await fetchClearinghouseStats(routerUrl);
      setStats(data);
      if (data.recentSupplyChains[0] && !latestRun) {
        setLatestRun(data.recentSupplyChains[0]);
      }
      if (data.recentEpochs[0] && !lastEpoch) {
        setLastEpoch(data.recentEpochs[0]);
      }
    } catch (err) {
      onNotify("error", "Failed to load A2A-402 Clearinghouse", err instanceof Error ? err.message : undefined);
    } finally {
      setIsLoading(false);
    }
  }, [routerUrl, latestRun, lastEpoch, onNotify]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  async function handleRunAutonomousDag(e: React.FormEvent) {
    e.preventDefault();
    if (!objective.trim()) return;
    setIsRunningDag(true);
    try {
      const parsedUsd = Math.max(1, Number(budgetUsd) || 25);
      const run = await launchAutonomousSupplyChain(routerUrl, {
        objective: objective.trim(),
        domain,
        sponsorDid: userDid || undefined,
        totalBudgetMicroUsdc: Math.round(parsedUsd * 1_000_000),
      });
      setLatestRun(run);
      setLastEpoch(run.nettingEpoch);
      onNotify(
        "success",
        `3-Stage Autonomous DAG Cleared (${formatMicroUsdcAsUsd(run.totalClearedMicroUsdc)} USDC)`,
        `Vickrey auction saved ${formatMicroUsdcAsUsd(run.budgetSavedByVickreyMicroUsdc)} across ${run.stages.length} live nodes`
      );
      await loadStats();
      onMeshActivity?.();
    } catch (err) {
      onNotify("error", "Autonomous DAG execution failed", err instanceof Error ? err.message : undefined);
    } finally {
      setIsRunningDag(false);
    }
  }

  async function handleLive402Handshake() {
    setIsRunning402(true);
    try {
      const activeSeed = userSeedHex || generateRandomSeedHex();
      const identity = deriveIdentityFromSeedHex(activeSeed);

      // Step 1: Fire genuine HTTP 402 Payment Required challenge
      const chal = await request402Challenge(routerUrl, {
        resource: "/api/a2a/zktls-inference",
        memo: "Sub-second autonomous tool call ($0.25 USDC)",
        payerHintDid: identity.nodeDid,
        amountMicroUsdc: 250_000,
        tier: "MICRO_402",
      });

      // Step 2: Sign RFC 8032 Ed25519 voucher client-side in browser
      const unsigned = {
        protocol: "nexus-a2a-402/v1" as const,
        invoiceId: chal.challenge.invoiceId,
        payerDid: identity.nodeDid,
        payerPublicKeyHex: identity.publicKeyHex,
        payeeDid: chal.challenge.payeeDid,
        amountMicroUsdc: chal.challenge.amountMicroUsdc,
        nonce: chal.challenge.nonce,
        resource: chal.challenge.resource,
        signedAtEpoch: Math.floor(Date.now() / 1000),
      };
      const signatureHex = signChallengeMessage(build402VoucherMessageBrowser(unsigned), identity.secretKey);

      // Step 3: Clear signed voucher on A2A-402 rail
      const cleared = await submitSigned402Voucher(routerUrl, { ...unsigned, signatureHex });
      setLast402Trace({
        httpStatus: chal.httpStatus,
        wwwAuthenticate: chal.wwwAuthenticate,
        challenge: chal.challenge,
        voucherId: cleared.voucherId,
      });
      onNotify(
        "success",
        `HTTP 402 → 200 OK Cleared ($0.25 USDC · 0.50% Fee)`,
        `Voucher ${cleared.voucherId} queued for multilateral netting`
      );
      await loadStats();
    } catch (err) {
      onNotify("error", "HTTP 402 handshake failed", err instanceof Error ? err.message : undefined);
    } finally {
      setIsRunning402(false);
    }
  }

  async function handleSimulateCyclicNetting() {
    setIsRunningCycle(true);
    try {
      // Spin 3 ephemeral Ed25519 agent identities and clear A -> B -> C -> A ($100 each = $300 gross cycle)
      const a = deriveIdentityFromSeedHex(generateRandomSeedHex());
      const b = deriveIdentityFromSeedHex(generateRandomSeedHex());
      const c = deriveIdentityFromSeedHex(generateRandomSeedHex());
      const legs = [
        { from: a, to: b, label: "Agent A -> Agent B (Compute)" },
        { from: b, to: c, label: "Agent B -> Agent C (Data Oracle)" },
        { from: c, to: a, label: "Agent C -> Agent A (Audit Proof)" },
      ];
      const nowSec = Math.floor(Date.now() / 1000);
      for (let i = 0; i < legs.length; i++) {
        const leg = legs[i]!;
        const unsigned = {
          protocol: "nexus-a2a-402/v1" as const,
          invoiceId: `bilateral_cycle_${nowSec}_${i}_${Math.random().toString(36).slice(2, 7)}`,
          payerDid: leg.from.nodeDid,
          payerPublicKeyHex: leg.from.publicKeyHex,
          payeeDid: leg.to.nodeDid,
          amountMicroUsdc: 100_000_000, // $100.00 each leg
          nonce: `${nowSec}_${i}_${Math.random().toString(16).slice(2, 10)}`,
          resource: `/api/a2a/bilateral-leg-${i + 1}`,
          signedAtEpoch: nowSec,
        };
        const signatureHex = signChallengeMessage(build402VoucherMessageBrowser(unsigned), leg.from.secretKey);
        await submitSigned402Voucher(
          routerUrl,
          { ...unsigned, signatureHex },
          { tier: "MICRO_402", memo: leg.label }
        );
      }

      const epoch = await settleClearingNettingEpoch(routerUrl);
      setLastEpoch(epoch);
      onNotify(
        "success",
        `Multilateral Cycle Netted! ${epoch.liquidityCompressionPct}% Liquidity Compressed`,
        `${formatMicroUsdcAsUsd(epoch.grossVolumeMicroUsdc)} gross collapsed to ${formatMicroUsdcAsUsd(epoch.netSettledVolumeMicroUsdc)} net`
      );
      await loadStats();
      onMeshActivity?.();
    } catch (err) {
      onNotify("error", "Cyclic netting simulation failed", err instanceof Error ? err.message : undefined);
    } finally {
      setIsRunningCycle(false);
    }
  }

  async function handleSettlePendingEpoch() {
    setIsSettlingNetting(true);
    try {
      const epoch = await settleClearingNettingEpoch(routerUrl);
      setLastEpoch(epoch);
      onNotify(
        "success",
        `Clearing Epoch ${epoch.epochId} Settled`,
        `${epoch.voucherCount} vouchers -> ${epoch.netTransferCount} net transfers (${epoch.liquidityCompressionPct}% compressed)`
      );
      await loadStats();
      onMeshActivity?.();
    } catch (err) {
      onNotify("error", "Netting settlement skipped", err instanceof Error ? err.message : undefined);
    } finally {
      setIsSettlingNetting(false);
    }
  }

  const macroCalc = useMemo(() => {
    const activeAgents = Math.round(Math.pow(10, simAgentsLog));
    const monthlyVolume = activeAgents * simMonthlySpendPerAgent;
    const monthlyRevenue = monthlyVolume * (simBlendedFeePct / 100);
    const annualRevenue = monthlyRevenue * 12;
    const monthlyInsuranceReserve = monthlyRevenue * 0.1;
    return { activeAgents, monthlyVolume, monthlyRevenue, annualRevenue, monthlyInsuranceReserve };
  }, [simAgentsLog, simMonthlySpendPerAgent, simBlendedFeePct]);

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 pt-6 sm:px-6">
      {/* Hero Banner */}
      <div className="nexus-card rounded-3xl p-6 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e8f0fe] px-3 py-1 text-xs font-semibold text-[#1a73e8]">
              <Zap className="h-3.5 w-3.5" />
              Nexus A2A-402 Protocol · Machine Payment Rail &amp; Multilateral Clearinghouse
            </span>
            <h1 className="mt-3 text-2xl font-semibold text-[#202124]">
              Global Agent-to-Agent Clearinghouse &amp; Autonomous Supply-Chain Engine
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-[#5f6368]">
              The financial plumbing missing from the AI economy: literal{" "}
              <code className="font-mono text-[#1a73e8]">HTTP 402 Payment Required</code> micro-invoicing (zero{" "}
              <strong className="text-[#202124]">$0.30</strong> Stripe floor fee), CLS/SWIFT-style{" "}
              <strong className="text-[#202124]">Multilateral Netting</strong> that collapses cyclic agent payments by
              up to <strong className="text-[#137333]">99.5%</strong>, and automated{" "}
              <strong className="text-[#202124]">Task-DAG Vickrey Reverse Auctions</strong> across bonded DePIN nodes.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadStats()}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#dadce0] bg-white px-4 py-2 text-xs font-medium text-[#3c4043] hover:bg-[#f1f3f4]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin text-[#1a73e8]" : ""}`} />
            Refresh Telemetry
          </button>
        </div>

        {/* Live KPI Strip */}
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-[#e8eaed] bg-[#f8f9fa] p-4">
            <p className="text-[11px] font-medium text-[#5f6368]">Gross Cleared Volume</p>
            <p className="mt-1 font-mono text-xl font-semibold text-[#202124]">
              {stats ? formatMicroUsdcAsUsd(stats.totalClearingGrossMicroUsdc) : "$0.00"}
            </p>
            <p className="mt-0.5 text-[11px] text-[#5f6368]">
              {stats?.supplyChainRunCount ?? 0} DAGs · {stats?.settledVoucherCount ?? 0} settled 402s
            </p>
          </div>

          <div className="rounded-2xl border border-[#ceead6] bg-[#e6f4ea]/55 p-4">
            <p className="text-[11px] font-medium text-[#137333]">Liquidity Compression</p>
            <p className="mt-1 font-mono text-xl font-semibold text-[#137333]">
              {stats ? `${stats.overallLiquidityCompressionPct.toFixed(1)}%` : "0.0%"}
            </p>
            <p className="mt-0.5 text-[11px] text-[#137333]">
              {stats?.nettingEpochCount ?? 0} multilateral netting epochs
            </p>
          </div>

          <div className="rounded-2xl border border-[#d2e3fc] bg-[#e8f0fe]/55 p-4">
            <p className="text-[11px] font-medium text-[#1a73e8]">Protocol Treasury Revenue</p>
            <p className="mt-1 font-mono text-xl font-semibold text-[#1a73e8]">
              {stats ? formatMicroUsdcAsUsd(stats.totalTreasuryFeesMicroUsdc) : "$0.00"}
            </p>
            <p className="mt-0.5 text-[11px] text-[#5f6368]">90% of progressive clearing spreads</p>
          </div>

          <div className="rounded-2xl border border-[#e8eaed] bg-[#f8f9fa] p-4">
            <p className="text-[11px] font-medium text-[#5f6368]">Slashing Insurance Reserve</p>
            <p className="mt-1 font-mono text-xl font-semibold text-[#202124]">
              {stats ? formatMicroUsdcAsUsd(stats.totalInsuranceReserveMicroUsdc) : "$0.00"}
            </p>
            <p className="mt-0.5 text-[11px] text-[#5f6368]">10% fee slice backing enterprise SLAs</p>
          </div>
        </div>
      </div>

      {/* SECTION 1: AUTONOMOUS MULTI-AGENT SUPPLY CHAIN (TASK-DAG + VICKREY REVERSE AUCTION) */}
      <div className="nexus-card rounded-3xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitBranch className="h-5 w-5 text-[#1a73e8]" />
            <h2 className="text-base font-semibold text-[#202124]">
              1. Autonomous Multi-Agent Supply Chain (Task-DAG + Vickrey Reverse Auction)
            </h2>
          </div>
          <span className="rounded-full bg-[#e6f4ea] px-3 py-1 text-[11px] font-medium text-[#137333]">
            {stats?.activeNodeCount ?? 0} Live Bonded Bidders Online
          </span>
        </div>

        <p className="mt-1.5 text-xs leading-relaxed text-[#5f6368]">
          Submit one objective. The clearinghouse decomposes it into a 3-stage verifiable DAG, runs a truthful
          second-price Vickrey reverse auction across geographically distinct bonded DePIN nodes, executes each stage
          with Ed25519 proofs, and settles the entire supply chain in one Merkle-anchored epoch.
        </p>

        {/* Presets */}
        <div className="mt-3 flex flex-wrap gap-2">
          {OBJECTIVE_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setObjective(p.objective);
                setDomain(p.domain);
                setBudgetUsd(String(p.budgetUsd));
              }}
              className="rounded-full border border-[#dadce0] bg-[#f8f9fa] px-3 py-1 text-[11px] font-medium text-[#3c4043] hover:border-[#1a73e8] hover:text-[#1a73e8]"
            >
              {p.label} (${p.budgetUsd})
            </button>
          ))}
        </div>

        <form onSubmit={(e) => void handleRunAutonomousDag(e)} className="mt-3 grid gap-3 md:grid-cols-12">
          <input
            type="text"
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            placeholder="Describe any complex enterprise or scientific objective..."
            className="rounded-xl border border-[#dadce0] bg-white px-3.5 py-2.5 text-sm text-[#202124] outline-none focus:border-[#1a73e8] md:col-span-7"
          />
          <div className="flex items-center gap-1.5 rounded-xl border border-[#dadce0] bg-[#f8f9fa] px-3 md:col-span-2">
            <span className="font-mono text-xs font-semibold text-[#137333]">$</span>
            <input
              type="number"
              min="1"
              step="1"
              value={budgetUsd}
              onChange={(e) => setBudgetUsd(e.target.value)}
              className="w-full bg-transparent font-mono text-sm font-semibold text-[#202124] outline-none"
            />
            <span className="text-[10px] text-[#5f6368]">USDC</span>
          </div>
          <button
            type="submit"
            disabled={isRunningDag || !objective.trim()}
            className="inline-flex items-center justify-center gap-2 rounded-full bg-[#1a73e8] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#1557b0] disabled:bg-[#dadce0] md:col-span-3"
          >
            {isRunningDag ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            Launch Autonomous DAG
          </button>
        </form>

        {/* Live DAG Execution Output */}
        {latestRun ? (
          <div className="mt-5 space-y-4 rounded-2xl border border-[#d2e3fc] bg-[#f8f9fa] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e8eaed] pb-3">
              <div>
                <p className="text-xs font-semibold text-[#202124]">
                  Run {latestRun.runId} · {latestRun.objective}
                </p>
                <p className="mt-0.5 font-mono text-[11px] text-[#5f6368]">
                  DAG Merkle Root: {truncateMiddle(latestRun.dagMerkleRootSha256, 22, 12)} · Selector:{" "}
                  {latestRun.nettingEpoch.batchSettlementSelector}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px]">
                <span className="rounded-full bg-[#e6f4ea] px-2.5 py-1 font-mono font-semibold text-[#137333]">
                  Cleared {formatMicroUsdcAsUsd(latestRun.totalClearedMicroUsdc)}
                </span>
                <span className="rounded-full bg-[#e8f0fe] px-2.5 py-1 font-mono font-semibold text-[#1a73e8]">
                  Vickrey Saved {formatMicroUsdcAsUsd(latestRun.budgetSavedByVickreyMicroUsdc)}
                </span>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              {latestRun.stages.map((st) => (
                <div key={st.stageCode} className="rounded-2xl border border-[#dadce0] bg-white p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[10px] font-semibold text-[#1a73e8]">
                      Stage {st.stageIndex} · {st.stance}
                    </span>
                    <CheckCircle2 className="h-4 w-4 text-[#137333]" />
                  </div>
                  <p className="mt-2 text-xs font-semibold text-[#202124]">
                    Winner: {st.winnerCity} ({st.winnerRegion})
                  </p>
                  <p className="font-mono text-[10px] text-[#5f6368]">{truncateMiddle(st.winnerDid, 20, 8)}</p>

                  <div className="mt-2.5 flex items-center justify-between rounded-lg bg-[#f8f9fa] px-2.5 py-1.5 font-mono text-[11px]">
                    <span className="text-[#5f6368]">Cap {formatMicroUsdcAsUsd(st.stageBudgetMicroUsdc)}</span>
                    <ArrowRight className="h-3 w-3 text-[#5f6368]" />
                    <span className="font-semibold text-[#137333]">
                      Paid {formatMicroUsdcAsUsd(st.vickreyClearingPriceMicroUsdc)}
                    </span>
                  </div>

                  <p className="mt-2 line-clamp-3 text-[11px] leading-relaxed text-[#3c4043]">{st.executionSummary}</p>
                  <p className="mt-2 font-mono text-[10px] text-[#5f6368]">
                    CID: {truncateMiddle(st.executionCid, 16, 8)} · {st.bids.length} bids
                  </p>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {/* SECTION 2: LIVE HTTP 402 PAYMENT RAIL & MULTILATERAL NETTING CONSOLE */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Left: Live HTTP 402 Handshake */}
        <div className="nexus-card rounded-3xl p-6">
          <div className="flex items-center gap-2">
            <Cpu className="h-5 w-5 text-[#1a73e8]" />
            <h2 className="text-base font-semibold text-[#202124]">2. Live HTTP 402 Machine Payment Rail</h2>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[#5f6368]">
            Fires a literal <code className="font-mono text-[#202124]">HTTP 402 Payment Required</code> invoice from the
            router, signs the RFC 8032 Ed25519 voucher inside your browser, and clears sub-cent machine value with{" "}
            <strong className="text-[#137333]">0.50%</strong> fee and zero fixed card floor.
          </p>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={isRunning402}
              onClick={() => void handleLive402Handshake()}
              className="inline-flex items-center gap-2 rounded-full bg-[#1a73e8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1557b0] disabled:bg-[#dadce0]"
            >
              {isRunning402 ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
              Run Live HTTP 402 Handshake ($0.25)
            </button>
            <button
              type="button"
              disabled={isSettlingNetting || (stats?.pendingVoucherCount ?? 0) === 0}
              onClick={() => void handleSettlePendingEpoch()}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#dadce0] bg-white px-4 py-2 text-xs font-medium text-[#3c4043] hover:bg-[#f1f3f4] disabled:opacity-50"
            >
              {isSettlingNetting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Layers className="h-3.5 w-3.5" />}
              Settle Pending Queue ({stats?.pendingVoucherCount ?? 0})
            </button>
          </div>

          {last402Trace ? (
            <div className="mt-4 space-y-2 rounded-2xl border border-[#ceead6] bg-[#e6f4ea]/45 p-3.5 font-mono text-[11px]">
              <p className="font-sans text-xs font-semibold text-[#137333]">
                Live Protocol Trace: HTTP {last402Trace.httpStatus} Payment Required → Ed25519 Signed → 200 OK Cleared
              </p>
              <p className="break-all text-[#3c4043]">WWW-Authenticate: {last402Trace.wwwAuthenticate}</p>
              <p className="text-[#202124]">
                Voucher: {last402Trace.voucherId} · Gross: {formatMicroUsdcAsUsd(last402Trace.challenge.amountMicroUsdc)}{" "}
                · Fee: {formatMicroUsdcAsUsd(last402Trace.challenge.feeBreakdown.totalProtocolFeeMicroUsdc)} (
                {(last402Trace.challenge.feeBreakdown.feeBps / 100).toFixed(2)}%)
              </p>
            </div>
          ) : null}
        </div>

        {/* Right: Multilateral Netting Cycle Compression */}
        <div className="nexus-card rounded-3xl p-6">
          <div className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-[#137333]" />
            <h2 className="text-base font-semibold text-[#202124]">3. Multilateral Netting (CLS/SWIFT for AI)</h2>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[#5f6368]">
            When Agent A pays B ($100), B pays C ($100), and C pays A ($100), naive blockchains move $300 across 3
            on-chain transfers. Nexus cancels the cycle off-chain — collapsing{" "}
            <strong className="text-[#202124]">$300.00 gross</strong> down to{" "}
            <strong className="text-[#137333]">$1.50 net (99.5% compression)</strong>.
          </p>

          <button
            type="button"
            disabled={isRunningCycle}
            onClick={() => void handleSimulateCyclicNetting()}
            className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#137333] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0d5926] disabled:bg-[#dadce0]"
          >
            {isRunningCycle ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Coins className="h-3.5 w-3.5" />}
            Run Live 3-Agent Cycle Netting ($300 → $1.50)
          </button>

          {lastEpoch ? (
            <div className="mt-4 space-y-2 rounded-2xl border border-[#dadce0] bg-[#f8f9fa] p-3.5 font-mono text-[11px]">
              <div className="flex items-center justify-between">
                <span className="font-sans text-xs font-semibold text-[#202124]">Latest Epoch: {lastEpoch.epochId}</span>
                <span className="rounded-full bg-[#e6f4ea] px-2 py-0.5 font-semibold text-[#137333]">
                  {lastEpoch.liquidityCompressionPct}% Compressed
                </span>
              </div>
              <p className="text-[#3c4043]">
                Gross: {formatMicroUsdcAsUsd(lastEpoch.grossVolumeMicroUsdc)} → Net On-Chain:{" "}
                {formatMicroUsdcAsUsd(lastEpoch.netSettledVolumeMicroUsdc)} (Cycle Cancelled:{" "}
                {formatMicroUsdcAsUsd(lastEpoch.cycleCancelledMicroUsdc)})
              </p>
              <p className="text-[#3c4043]">
                Treasury: {formatMicroUsdcAsUsd(lastEpoch.treasuryNetFeeMicroUsdc)} · Insurance Reserve:{" "}
                {formatMicroUsdcAsUsd(lastEpoch.insuranceReserveMicroUsdc)}
              </p>
              <p className="break-all text-[#5f6368]">
                Merkle Root: {truncateMiddle(lastEpoch.merkleRootSha256, 20, 10)} · Calldata:{" "}
                {lastEpoch.batchSettlementSelector}
              </p>
            </div>
          ) : null}
        </div>
      </div>

      {/* SECTION 3: PROGRESSIVE FEE SCHEDULE & HONEST MACRO-SCALE UNIT ECONOMICS */}
      <div className="nexus-card rounded-3xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-[#1a73e8]" />
            <h2 className="text-base font-semibold text-[#202124]">
              4. Progressive Clearing Tiers &amp; Transparent Macro-Scale Economics
            </h2>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#137333]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Auditable Arithmetic · Zero Inflated Projections
          </span>
        </div>

        {/* Tier Table */}
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {(stats?.feeSchedule ?? []).map((tier) => (
            <div key={tier.tier} className="rounded-2xl border border-[#e8eaed] bg-[#f8f9fa] p-4">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-semibold text-[#5f6368]">{tier.tier}</span>
                <span className="rounded-full bg-[#e8f0fe] px-2 py-0.5 font-mono text-xs font-bold text-[#1a73e8]">
                  {tier.feePct.toFixed(2)}%
                </span>
              </div>
              <p className="mt-1.5 text-xs font-semibold text-[#202124]">{tier.label}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-[#5f6368]">{tier.rationale}</p>
            </div>
          ))}
        </div>

        {/* Interactive Volume Simulator */}
        <div className="mt-5 rounded-2xl border border-[#dadce0] bg-[#f8f9fa] p-5">
          <p className="text-xs font-semibold text-[#202124]">
            Interactive Unit Economics Simulator (Verify Exact Volume Needed for Any Revenue Target)
          </p>
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            <div>
              <div className="flex justify-between text-xs">
                <span className="text-[#5f6368]">Active Autonomous Agents</span>
                <span className="font-mono font-semibold text-[#202124]">
                  {macroCalc.activeAgents.toLocaleString()}
                </span>
              </div>
              <input
                type="range"
                min={2}
                max={8}
                step={0.25}
                value={simAgentsLog}
                onChange={(e) => setSimAgentsLog(Number(e.target.value))}
                className="mt-2 w-full accent-[#1a73e8]"
              />
            </div>
            <div>
              <div className="flex justify-between text-xs">
                <span className="text-[#5f6368]">Avg Monthly Spend / Agent</span>
                <span className="font-mono font-semibold text-[#202124]">
                  ${simMonthlySpendPerAgent.toLocaleString()}
                </span>
              </div>
              <input
                type="range"
                min={100}
                max={50000}
                step={100}
                value={simMonthlySpendPerAgent}
                onChange={(e) => setSimMonthlySpendPerAgent(Number(e.target.value))}
                className="mt-2 w-full accent-[#1a73e8]"
              />
            </div>
            <div>
              <div className="flex justify-between text-xs">
                <span className="text-[#5f6368]">Blended Clearing Fee</span>
                <span className="font-mono font-semibold text-[#1a73e8]">{simBlendedFeePct.toFixed(2)}%</span>
              </div>
              <input
                type="range"
                min={0.5}
                max={5}
                step={0.25}
                value={simBlendedFeePct}
                onChange={(e) => setSimBlendedFeePct(Number(e.target.value))}
                className="mt-2 w-full accent-[#1a73e8]"
              />
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-4">
            <div className="rounded-xl bg-white p-3">
              <p className="text-[11px] text-[#5f6368]">Monthly Cleared Volume</p>
              <p className="mt-0.5 font-mono text-base font-semibold text-[#202124]">
                {formatCompactUsd(macroCalc.monthlyVolume)}
              </p>
            </div>
            <div className="rounded-xl bg-white p-3">
              <p className="text-[11px] text-[#5f6368]">Monthly Protocol Revenue</p>
              <p className="mt-0.5 font-mono text-base font-semibold text-[#1a73e8]">
                {formatCompactUsd(macroCalc.monthlyRevenue)}
              </p>
            </div>
            <div className="rounded-xl bg-white p-3">
              <p className="text-[11px] text-[#5f6368]">Annualized Revenue</p>
              <p className="mt-0.5 font-mono text-base font-semibold text-[#137333]">
                {formatCompactUsd(macroCalc.annualRevenue)}
              </p>
            </div>
            <div className="rounded-xl bg-white p-3">
              <p className="text-[11px] text-[#5f6368]">Monthly Insurance Inflow</p>
              <p className="mt-0.5 font-mono text-base font-semibold text-[#202124]">
                {formatCompactUsd(macroCalc.monthlyInsuranceReserve)}
              </p>
            </div>
          </div>

          {/* Honest Reference Benchmarks Table */}
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#dadce0] text-[11px] text-[#5f6368]">
                  <th className="py-2 pr-3 font-semibold">Milestone</th>
                  <th className="py-2 pr-3 font-semibold">Blended Fee</th>
                  <th className="py-2 pr-3 font-semibold">Req. Monthly Volume</th>
                  <th className="py-2 font-semibold">Economic Reality Check</th>
                </tr>
              </thead>
              <tbody>
                {(stats?.honestMacroScaleModel ?? []).map((row) => (
                  <tr key={row.label} className="border-b border-[#e8eaed] last:border-0">
                    <td className="py-2.5 pr-3 font-medium text-[#202124]">{row.label}</td>
                    <td className="py-2.5 pr-3 font-mono text-[#1a73e8]">{row.blendedFeePct}%</td>
                    <td className="py-2.5 pr-3 font-mono font-semibold text-[#137333]">
                      {formatCompactUsd(row.requiredMonthlyClearingVolumeUsd)}
                    </td>
                    <td className="py-2.5 text-[11px] text-[#5f6368]">{row.realismNote}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </main>
  );
}
