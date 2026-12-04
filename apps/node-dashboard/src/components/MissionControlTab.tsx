"use client";

import {
  Activity,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Gauge,
  GitBranch,
  Globe2,
  Layers,
  Loader2,
  Play,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchClearinghouseStats,
  fetchProtocolWireEvents,
  formatBondUsd,
  formatMicroUsdcAsUsd,
  launchAutonomousSupplyChain,
  runLiveClearingStressBenchmark,
  triggerByzantineSlashingLab,
  truncateMiddle,
  type AutonomousSupplyChainRun,
  type ClearinghouseStatsResponse,
  type DirectoryAgentNode,
  type LiveClearingStressBenchmark,
  type ProtocolWireEvent,
} from "@/lib/api";

interface MissionControlTabProps {
  routerUrl: string;
  nodes: DirectoryAgentNode[];
  userDid: string;
  onNotify: (variant: "success" | "error", title: string, detail?: string) => void;
  onRefreshMesh: () => void;
  onJumpTab: (tab: "clearing" | "marketplace" | "security" | "feed") => void;
}

const DAG_PRESETS = [
  {
    label: "Smart-Contract Formal Audit",
    domain: "security-audit",
    budgetUsd: 50,
    objective: "Audit A2AClearEscrow USDC settlement paths, red-team reentrancy & verify Solidity ABI selectors",
  },
  {
    label: "Cross-Border Compliance DAG",
    domain: "enterprise-ai",
    budgetUsd: 120,
    objective: "Execute EU/APAC/US multi-region supplier compliance verification with zkTLS provenance proofs",
  },
  {
    label: "Oncology Biomarker Synthesis",
    domain: "biology",
    budgetUsd: 75,
    objective: "Synthesize clinical oncology biomarker evidence, red-team statistical bias & anchor RLVR proof",
  },
];

// Clean equirectangular world projection into SVG viewBox 920 x 360
function projectGeo(lat: number, lon: number): { x: number; y: number } {
  const x = ((lon + 180) / 360) * 860 + 30;
  const y = ((90 - lat) / 180) * 300 + 30;
  return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
}

function eventBadgeColor(type: ProtocolWireEvent["type"]): string {
  switch (type) {
    case "BYZANTINE_NODE_SLASHED":
      return "bg-[#fce8e6] text-[#c5221f]";
    case "STRESS_BENCHMARK_COMPLETED":
      return "bg-[#e6f4ea] text-[#137333]";
    case "DAG_SUPPLY_CHAIN_SETTLED":
      return "bg-[#e8f0fe] text-[#1a73e8]";
    case "NETTING_EPOCH_SETTLED":
      return "bg-[#e4f7fb] text-[#007b83]";
    default:
      return "bg-[#f1f3f4] text-[#3c4043]";
  }
}

export function MissionControlTab({
  routerUrl,
  nodes,
  userDid,
  onNotify,
  onRefreshMesh,
  onJumpTab,
}: MissionControlTabProps) {
  const [stats, setStats] = useState<ClearinghouseStatsResponse | null>(null);
  const [wireEvents, setWireEvents] = useState<ProtocolWireEvent[]>([]);
  const [selectedNodeDid, setSelectedNodeDid] = useState<string | null>(null);

  // Live 100/250-Voucher Real-Ed25519 Stress Benchmark
  const [isBenchmarking, setIsBenchmarking] = useState(false);
  const [benchmark, setBenchmark] = useState<LiveClearingStressBenchmark | null>(null);

  // Live Interactive 3-Stage Autonomous DAG
  const [objective, setObjective] = useState(DAG_PRESETS[0]!.objective);
  const [domain, setDomain] = useState(DAG_PRESETS[0]!.domain);
  const [budgetUsd, setBudgetUsd] = useState("50");
  const [isRunningDag, setIsRunningDag] = useState(false);
  const [activeDag, setActiveDag] = useState<AutonomousSupplyChainRun | null>(null);
  const [selectedStageIdx, setSelectedStageIdx] = useState(0);

  // Live Wire Inspector Drawer
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isSlashingDemo, setIsSlashingDemo] = useState(false);

  const loadTelemetry = useCallback(async () => {
    try {
      const [s, evs] = await Promise.all([
        fetchClearinghouseStats(routerUrl),
        fetchProtocolWireEvents(routerUrl, 25),
      ]);
      setStats(s);
      setWireEvents(evs);
      if (s.recentSupplyChains[0] && !activeDag) {
        setActiveDag(s.recentSupplyChains[0]);
      }
      if (evs[0] && !selectedEventId) {
        setSelectedEventId(evs[0].eventId);
      }
    } catch {
      // Keep UI responsive if router momentarily restarts
    }
  }, [routerUrl, activeDag, selectedEventId]);

  useEffect(() => {
    void loadTelemetry();
    const timer = setInterval(() => void loadTelemetry(), 10_000);
    return () => clearInterval(timer);
  }, [loadTelemetry]);

  const activeNodes = useMemo(() => nodes.filter((n) => n.status === "ACTIVE"), [nodes]);
  const totalBondedMicroUsd = useMemo(
    () => activeNodes.reduce((sum, n) => sum + n.collateralBondMicroUsd, 0),
    [activeNodes]
  );

  const plottedNodes = useMemo(
    () =>
      activeNodes.map((n) => ({
        node: n,
        pos: projectGeo(n.geo.lat, n.geo.lon),
      })),
    [activeNodes]
  );

  const meshArcs = useMemo(() => {
    const arcs: Array<{ id: string; d: string; from: string; to: string }> = [];
    for (let i = 0; i < plottedNodes.length; i++) {
      for (let j = i + 1; j < plottedNodes.length; j++) {
        const a = plottedNodes[i]!;
        const b = plottedNodes[j]!;
        const mx = (a.pos.x + b.pos.x) / 2;
        const my = Math.min(a.pos.y, b.pos.y) - 42;
        arcs.push({
          id: `${a.node.geo.city}-${b.node.geo.city}`,
          d: `M ${a.pos.x} ${a.pos.y} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${b.pos.x} ${b.pos.y}`,
          from: a.node.geo.city,
          to: b.node.geo.city,
        });
      }
    }
    return arcs;
  }, [plottedNodes]);

  const inspectedNode = useMemo(
    () => activeNodes.find((n) => n.nodeDid === selectedNodeDid) ?? activeNodes[0] ?? null,
    [activeNodes, selectedNodeDid]
  );

  const inspectedEvent = useMemo(
    () => wireEvents.find((e) => e.eventId === selectedEventId) ?? wireEvents[0] ?? null,
    [wireEvents, selectedEventId]
  );

  async function handleRunStressBenchmark(voucherCount: number, agentCount: number) {
    setIsBenchmarking(true);
    try {
      const res = await runLiveClearingStressBenchmark(routerUrl, {
        agentCount,
        voucherCount,
        avgTicketMicroUsdc: 100_000_000, // $100 avg ticket
      });
      setBenchmark(res);
      onNotify(
        "success",
        `Verified ${res.verifiedSignatureCount} Real Ed25519 Vouchers in ${res.verifyDurationMs}ms`,
        `${res.verifiedTxPerSecond.toLocaleString()} tx/sec · ${res.epoch.liquidityCompressionPct}% liquidity compressed · Zero-sum Δ=0`
      );
      await loadTelemetry();
      setSelectedEventId(null);
    } catch (err) {
      onNotify("error", "Stress benchmark failed", err instanceof Error ? err.message : undefined);
    } finally {
      setIsBenchmarking(false);
    }
  }

  async function handleLaunchDag(e: React.FormEvent) {
    e.preventDefault();
    if (!objective.trim()) return;
    setIsRunningDag(true);
    try {
      const run = await launchAutonomousSupplyChain(routerUrl, {
        objective: objective.trim(),
        domain,
        sponsorDid: userDid || undefined,
        totalBudgetMicroUsdc: Math.round(Math.max(1, Number(budgetUsd) || 50) * 1_000_000),
      });
      setActiveDag(run);
      setSelectedStageIdx(0);
      onNotify(
        "success",
        `3-Node Vickrey DAG Executed (${run.stages.map((s) => s.winnerCity).join(" → ")})`,
        `Saved ${formatMicroUsdcAsUsd(run.budgetSavedByVickreyMicroUsdc)} via second-price auction`
      );
      await loadTelemetry();
      onRefreshMesh();
    } catch (err) {
      onNotify("error", "Autonomous DAG execution failed", err instanceof Error ? err.message : undefined);
    } finally {
      setIsRunningDag(false);
    }
  }

  async function handleQuickSlashDemo() {
    setIsSlashingDemo(true);
    try {
      const sim = await triggerByzantineSlashingLab(routerUrl);
      onNotify(
        "success",
        `Byzantine Forgery Evicted (-450 Rep · $2,500 Bond Burned)`,
        `Solidity ${sim.slashedNode.solidityMarkSlashedSelector} logged to Wire Inspector`
      );
      await loadTelemetry();
    } catch (err) {
      onNotify("error", "Slashing demo failed", err instanceof Error ? err.message : undefined);
    } finally {
      setIsSlashingDemo(false);
    }
  }

  function copyText(key: string, text: string) {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  const selectedStage = activeDag?.stages[selectedStageIdx] ?? activeDag?.stages[0] ?? null;

  return (
    <main className="mx-auto max-w-7xl space-y-5 px-4 pt-5 sm:px-6">
      {/* ================================================================= */}
      {/* EXECUTIVE PROTOCOL TELEMETRY STRIP (STRIPE / CLOUDFLARE RADAR)    */}
      {/* ================================================================= */}
      <div className="nexus-card rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e6f4ea] px-2.5 py-0.5 text-[11px] font-semibold text-[#137333]">
                <Radio className="h-3 w-3 animate-pulse" />
                LIVE {activeNodes.length}-NODE DEPIN QUORUM
              </span>
              <span className="rounded-full bg-[#e8f0fe] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#1a73e8]">
                A2A-402 · Ed25519 · zkTLS · Solidity 0.8.24
              </span>
            </div>
            <h1 className="mt-2.5 text-2xl font-semibold tracking-tight text-[#0f172a] sm:text-[26px]">
              Nexus Autonomous Clearinghouse &amp; Verifiable Agent Execution Mesh
            </h1>
            <p className="mt-1 text-sm text-[#475569]">
              Real-time global machine payment clearing (<code className="font-mono text-[#1a73e8]">HTTP 402</code>),
              CLS-style multilateral netting, truthful Vickrey reverse-auction DAG orchestration, and automated
              Byzantine collateral slashing — running live across independent bonded nodes.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isBenchmarking}
              onClick={() => void handleRunStressBenchmark(100, 12)}
              className="inline-flex items-center gap-2 rounded-full bg-[#1a73e8] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#1557b0] disabled:bg-[#dadce0]"
            >
              {isBenchmarking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Gauge className="h-3.5 w-3.5" />}
              Benchmark 100 Real Ed25519 Vouchers
            </button>
            <button
              type="button"
              disabled={isSlashingDemo}
              onClick={() => void handleQuickSlashDemo()}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#fad2cf] bg-[#fce8e6]/60 px-3.5 py-2.5 text-xs font-semibold text-[#c5221f] transition hover:bg-[#fce8e6]"
            >
              {isSlashingDemo ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldAlert className="h-3.5 w-3.5" />}
              Trigger Byzantine Slash
            </button>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-[#e2e8f0] bg-[#f8fafc] p-4">
            <div className="flex items-center justify-between text-[11px] font-medium text-[#64748b]">
              <span>Active Bonded Quorum</span>
              <Globe2 className="h-4 w-4 text-[#1a73e8]" />
            </div>
            <p className="mt-1 font-mono text-2xl font-bold text-[#0f172a]">
              {activeNodes.length} Nodes{" "}
              <span className="text-sm font-semibold text-[#137333]">({formatBondUsd(totalBondedMicroUsd)})</span>
            </p>
            <p className="mt-0.5 text-[11px] text-[#64748b]">
              {activeNodes.map((n) => n.geo.city).join(" · ") || "Waiting for nodes..."}
            </p>
          </div>

          <div className="rounded-2xl border border-[#ceead6] bg-[#e6f4ea]/45 p-4">
            <div className="flex items-center justify-between text-[11px] font-medium text-[#137333]">
              <span>Gross Cleared &amp; Compression</span>
              <Layers className="h-4 w-4 text-[#137333]" />
            </div>
            <p className="mt-1 font-mono text-2xl font-bold text-[#0f172a]">
              {stats ? formatMicroUsdcAsUsd(stats.totalClearingGrossMicroUsdc) : "$0.00"}
            </p>
            <p className="mt-0.5 font-mono text-[11px] font-semibold text-[#137333]">
              {stats ? `${stats.overallLiquidityCompressionPct.toFixed(1)}%` : "0.0%"} liquidity netted off-chain
            </p>
          </div>

          <div className="rounded-2xl border border-[#d2e3fc] bg-[#e8f0fe]/45 p-4">
            <div className="flex items-center justify-between text-[11px] font-medium text-[#1a73e8]">
              <span>Verified Ed25519 Throughput</span>
              <Cpu className="h-4 w-4 text-[#1a73e8]" />
            </div>
            <p className="mt-1 font-mono text-2xl font-bold text-[#0f172a]">
              {benchmark ? `${benchmark.verifiedTxPerSecond.toLocaleString()} tx/s` : "Ready"}
            </p>
            <p className="mt-0.5 font-mono text-[11px] text-[#475569]">
              {benchmark
                ? `${benchmark.verifiedSignatureCount} real sigs in ${benchmark.verifyDurationMs}ms · Δ=${benchmark.zeroSumDeltaMicroUsdc}`
                : "Click Benchmark to test live RFC 8032 crypto"}
            </p>
          </div>

          <div className="rounded-2xl border border-[#e2e8f0] bg-[#f8fafc] p-4">
            <div className="flex items-center justify-between text-[11px] font-medium text-[#64748b]">
              <span>Treasury + Slashing Reserve</span>
              <ShieldCheck className="h-4 w-4 text-[#0f172a]" />
            </div>
            <p className="mt-1 font-mono text-2xl font-bold text-[#0f172a]">
              {stats ? formatMicroUsdcAsUsd(stats.totalTreasuryFeesMicroUsdc) : "$0.00"}
            </p>
            <p className="mt-0.5 font-mono text-[11px] text-[#64748b]">
              Insurance Pool: {stats ? formatMicroUsdcAsUsd(stats.totalInsuranceReserveMicroUsdc) : "$0.00"} (10%)
            </p>
          </div>
        </div>
      </div>

      {/* ================================================================= */}
      {/* ROW 2: GLOBAL TOPOLOGY MAP + LIVE CRYPTOGRAPHIC BENCHMARK PANEL   */}
      {/* ================================================================= */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Live Interactive SVG Global DePIN Mesh Map */}
        <div className="nexus-card rounded-3xl p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#0f172a]">
                Live Global DePIN Consensus &amp; Clearing Topology
              </h2>
              <p className="text-xs text-[#64748b]">
                Real-time GPS coordinates, geodesic clearing routes, and TrustChain reputation rings. Click any node to
                inspect.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onJumpTab("marketplace")}
              className="inline-flex items-center gap-1 rounded-full border border-[#dadce0] px-3 py-1 text-[11px] font-medium text-[#1a73e8] hover:bg-[#e8f0fe]"
            >
              Agent Exchange
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          <div className="mt-3 overflow-hidden rounded-2xl border border-[#e2e8f0] bg-[#f8fafc]">
            <svg viewBox="0 0 920 360" className="h-auto w-full select-none">
              <defs>
                <pattern id="nexusGrid" width="36" height="36" patternUnits="userSpaceOnUse">
                  <path d="M 36 0 L 0 0 0 36" fill="none" stroke="#e2e8f0" strokeWidth="0.8" />
                </pattern>
                <linearGradient id="arcGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#1a73e8" stopOpacity="0.9" />
                  <stop offset="50%" stopColor="#137333" stopOpacity="0.95" />
                  <stop offset="100%" stopColor="#1a73e8" stopOpacity="0.9" />
                </linearGradient>
              </defs>

              <rect width="920" height="360" fill="url(#nexusGrid)" />

              {/* Clean minimalist institutional continent silhouettes */}
              <g fill="#e2e8f0" stroke="#cbd5e1" strokeWidth="1" opacity="0.85">
                {/* North America */}
                <path d="M 110 75 L 250 65 L 305 115 L 275 165 L 210 185 L 155 155 Z" />
                {/* South America */}
                <path d="M 245 205 L 315 210 L 335 265 L 295 325 L 265 305 L 245 245 Z" />
                {/* Europe */}
                <path d="M 430 68 L 545 62 L 560 112 L 495 130 L 435 122 Z" />
                {/* Africa */}
                <path d="M 445 145 L 545 142 L 580 215 L 530 295 L 478 275 L 442 195 Z" />
                {/* Asia */}
                <path d="M 555 64 L 785 72 L 820 148 L 748 195 L 645 188 L 565 136 Z" />
                {/* Australia */}
                <path d="M 730 245 L 828 242 L 842 295 L 765 308 L 728 282 Z" />
              </g>

              {/* Live Geodesic Clearing Arcs + Animated Packet Pulses */}
              {meshArcs.map((arc, idx) => (
                <g key={arc.id}>
                  <path
                    id={`arc-${idx}`}
                    d={arc.d}
                    fill="none"
                    stroke="url(#arcGrad)"
                    strokeWidth="2.2"
                    strokeDasharray="6 5"
                    opacity="0.85"
                  />
                  <circle r="4.5" fill="#1a73e8">
                    <animateMotion dur={`${3.2 + idx * 0.7}s`} repeatCount="indefinite" path={arc.d} />
                  </circle>
                  <circle r="3.5" fill="#137333">
                    <animateMotion
                      dur={`${3.8 + idx * 0.6}s`}
                      begin="1.2s"
                      repeatCount="indefinite"
                      path={arc.d}
                    />
                  </circle>
                </g>
              ))}

              {/* Active Bonded Nodes Plotted From Real GPS Lat/Lon */}
              {plottedNodes.map(({ node, pos }) => {
                const isSelected = inspectedNode?.nodeDid === node.nodeDid;
                return (
                  <g
                    key={node.nodeDid}
                    className="cursor-pointer"
                    onClick={() => setSelectedNodeDid(node.nodeDid)}
                  >
                    <circle
                      cx={pos.x}
                      cy={pos.y}
                      r={isSelected ? 22 : 16}
                      fill={isSelected ? "#1a73e8" : "#137333"}
                      opacity="0.14"
                    />
                    <circle
                      cx={pos.x}
                      cy={pos.y}
                      r="9"
                      fill="#ffffff"
                      stroke={isSelected ? "#1a73e8" : "#137333"}
                      strokeWidth="3"
                    />
                    <circle cx={pos.x} cy={pos.y} r="3.5" fill={isSelected ? "#1a73e8" : "#137333"} />

                    <g transform={`translate(${pos.x + 14}, ${pos.y - 14})`}>
                      <rect
                        width="138"
                        height="38"
                        rx="8"
                        fill="#ffffff"
                        stroke={isSelected ? "#1a73e8" : "#cbd5e1"}
                        strokeWidth={isSelected ? "1.6" : "1"}
                      />
                      <text x="9" y="15" fontSize="11" fontWeight="700" fill="#0f172a">
                        {node.geo.city} ({node.geo.country})
                      </text>
                      <text x="9" y="30" fontSize="9.5" fontFamily="monospace" fill="#137333">
                        Rep {node.reputationScore} · {node.avgLatencyMs}ms · $5K
                      </text>
                    </g>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Selected Node Live Cryptographic Inspector */}
          {inspectedNode ? (
            <div className="mt-3 grid gap-2 rounded-2xl border border-[#e2e8f0] bg-[#f8fafc] p-3.5 text-xs sm:grid-cols-3">
              <div>
                <p className="text-[10px] font-semibold tracking-wide text-[#64748b] uppercase">Selected Bonded Node</p>
                <p className="mt-0.5 font-semibold text-[#0f172a]">
                  {inspectedNode.geo.city} · {inspectedNode.geo.region}
                </p>
                <p className="font-mono text-[10px] text-[#475569]">
                  {truncateMiddle(inspectedNode.nodeDid, 18, 8)}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-semibold tracking-wide text-[#64748b] uppercase">TrustChain &amp; Stake</p>
                <p className="mt-0.5 font-mono font-semibold text-[#137333]">
                  Rep {inspectedNode.reputationScore}/1000 · {formatBondUsd(inspectedNode.collateralBondMicroUsd)}
                </p>
                <p className="text-[10px] text-[#64748b]">
                  {inspectedNode.heartbeatCount} signed heartbeats · {inspectedNode.totalTasksServed} tasks settled
                </p>
              </div>
              <div>
                <p className="text-[10px] font-semibold tracking-wide text-[#64748b] uppercase">EVM Settlement Wallet</p>
                <p className="mt-0.5 font-mono text-[11px] font-semibold text-[#1a73e8]">
                  {truncateMiddle(
                    inspectedNode.payoutWalletAddress ?? inspectedNode.collateralBondAddress ?? inspectedNode.nodeDid,
                    12,
                    8
                  )}
                </p>
                <p className="text-[10px] text-[#64748b]">PoPA Geo-Verified · Zero AWS</p>
              </div>
            </div>
          ) : null}
        </div>

        {/* Live 100/250-Voucher Real-Ed25519 Clearing Benchmark Panel */}
        <div className="nexus-card flex flex-col justify-between rounded-3xl p-5 lg:col-span-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gauge className="h-4 w-4 text-[#1a73e8]" />
                <h2 className="text-sm font-semibold text-[#0f172a]">Live Real-Crypto Clearing Benchmark</h2>
              </div>
              <span className="rounded-full bg-[#e6f4ea] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#137333]">
                RFC 8032 Ed25519
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#64748b]">
              Not mock numbers: dynamically generates real Ed25519 keypairs on the router, signs &amp; verifies every
              HTTP 402 voucher cryptographically, and proves exact zero-sum multilateral netting compression live.
            </p>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isBenchmarking}
                onClick={() => void handleRunStressBenchmark(100, 12)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0f172a] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#1e293b] disabled:bg-[#cbd5e1]"
              >
                {isBenchmarking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                Run 100 Vouchers (12 Agents)
              </button>
              <button
                type="button"
                disabled={isBenchmarking}
                onClick={() => void handleRunStressBenchmark(250, 20)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#cbd5e1] bg-white px-3.5 py-2 text-xs font-semibold text-[#0f172a] transition hover:border-[#1a73e8] hover:text-[#1a73e8] disabled:opacity-50"
              >
                <Zap className="h-3.5 w-3.5 text-[#1a73e8]" />
                Stress 250 Vouchers (20 Agents)
              </button>
            </div>

            {benchmark ? (
              <div className="mt-4 space-y-3">
                {/* Visual Compression Bars */}
                <div className="space-y-2.5 rounded-2xl border border-[#e2e8f0] bg-[#f8fafc] p-3.5">
                  <div>
                    <div className="flex justify-between text-[11px]">
                      <span className="font-medium text-[#475569]">
                        On-Chain TX Compression ({benchmark.voucherCount} → {benchmark.epoch.netTransferCount} txs)
                      </span>
                      <span className="font-mono font-bold text-[#137333]">-{benchmark.txReductionPct}% TXs</span>
                    </div>
                    <div className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-[#e2e8f0]">
                      <div
                        className="h-full rounded-full bg-[#137333] transition-all"
                        style={{ width: `${Math.min(100, Math.max(8, benchmark.txReductionPct))}%` }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-[11px]">
                      <span className="font-medium text-[#475569]">
                        Liquidity Compressed ({formatMicroUsdcAsUsd(benchmark.epoch.grossVolumeMicroUsdc)} →{" "}
                        {formatMicroUsdcAsUsd(benchmark.epoch.netSettledVolumeMicroUsdc)})
                      </span>
                      <span className="font-mono font-bold text-[#1a73e8]">
                        {benchmark.epoch.liquidityCompressionPct}% Saved
                      </span>
                    </div>
                    <div className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-[#e2e8f0]">
                      <div
                        className="h-full rounded-full bg-[#1a73e8] transition-all"
                        style={{ width: `${Math.min(100, Math.max(8, benchmark.epoch.liquidityCompressionPct))}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Cryptographic Timing Proof */}
                <div className="grid grid-cols-3 gap-2 font-mono text-xs">
                  <div className="rounded-xl border border-[#e2e8f0] bg-white p-2.5">
                    <p className="font-sans text-[10px] text-[#64748b]">Verify Speed</p>
                    <p className="mt-0.5 font-bold text-[#1a73e8]">
                      {benchmark.verifiedTxPerSecond.toLocaleString()} tx/s
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#e2e8f0] bg-white p-2.5">
                    <p className="font-sans text-[10px] text-[#64748b]">Verify / Net</p>
                    <p className="mt-0.5 font-bold text-[#0f172a]">
                      {benchmark.verifyDurationMs} / {benchmark.nettingDurationMs}ms
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#ceead6] bg-[#e6f4ea]/50 p-2.5">
                    <p className="font-sans text-[10px] text-[#137333]">Zero-Sum Proof</p>
                    <p className="mt-0.5 font-bold text-[#137333]">Δ = {benchmark.zeroSumDeltaMicroUsdc} μ$</p>
                  </div>
                </div>

                {/* Merkle Root & Sample Real Signatures */}
                <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-3 font-mono text-[10px] text-[#334155]">
                  <p className="break-all">
                    <strong className="text-[#0f172a]">Merkle Root:</strong> {benchmark.epoch.merkleRootSha256}
                  </p>
                  <p className="mt-1 break-all">
                    <strong className="text-[#1a73e8]">Solidity Batch:</strong>{" "}
                    {truncateMiddle(benchmark.epoch.batchSettlementCalldata, 36, 12)}
                  </p>
                  <p className="mt-1 text-[#64748b]">
                    Sample Verified Ed25519 Sig #1: {benchmark.sampleVerifiedVouchers[0]?.signaturePreview}
                  </p>
                </div>
              </div>
            ) : (
              <div className="mt-4 rounded-2xl border border-dashed border-[#cbd5e1] bg-[#f8fafc] p-5 text-center">
                <Activity className="mx-auto h-6 w-6 text-[#1a73e8]" />
                <p className="mt-2 text-xs font-semibold text-[#0f172a]">
                  Run Live Real-Crypto Clearing Benchmark Above
                </p>
                <p className="mt-1 text-[11px] text-[#64748b]">
                  Executes genuine RFC 8032 Ed25519 keygen, signing, signature verification, and CLS-style multilateral
                  netting right on your live Node.js router.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ================================================================= */}
      {/* ROW 3: INTERACTIVE CLICKABLE 3-STAGE TASK-DAG EXECUTION CANVAS    */}
      {/* ================================================================= */}
      <div className="nexus-card rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-[#1a73e8]" />
              <h2 className="text-sm font-semibold text-[#0f172a]">
                Interactive Autonomous Multi-Agent Task-DAG &amp; Vickrey Reverse Auction Studio
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-[#64748b]">
              One enterprise objective decomposes into 3 verifiable sub-contracts auctioned live across Frankfurt,
              Singapore, and New York. Click any stage node below to audit its competing Vickrey bids &amp; Ed25519 proof.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {DAG_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setObjective(p.objective);
                  setDomain(p.domain);
                  setBudgetUsd(String(p.budgetUsd));
                }}
                className="rounded-full border border-[#dadce0] bg-[#f8fafc] px-2.5 py-1 text-[11px] font-medium text-[#334155] hover:border-[#1a73e8] hover:text-[#1a73e8]"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={(e) => void handleLaunchDag(e)} className="mt-3 grid gap-2.5 md:grid-cols-12">
          <input
            type="text"
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            placeholder="Enter an enterprise engineering, audit, compliance, or scientific objective..."
            className="rounded-xl border border-[#cbd5e1] bg-white px-3.5 py-2.5 text-sm text-[#0f172a] outline-none focus:border-[#1a73e8] md:col-span-7"
          />
          <div className="flex items-center gap-1.5 rounded-xl border border-[#cbd5e1] bg-[#f8fafc] px-3 md:col-span-2">
            <span className="font-mono text-xs font-bold text-[#137333]">$</span>
            <input
              type="number"
              min="1"
              step="1"
              value={budgetUsd}
              onChange={(e) => setBudgetUsd(e.target.value)}
              className="w-full bg-transparent font-mono text-sm font-semibold text-[#0f172a] outline-none"
            />
            <span className="text-[10px] text-[#64748b]">USDC</span>
          </div>
          <button
            type="submit"
            disabled={isRunningDag || !objective.trim()}
            className="inline-flex items-center justify-center gap-2 rounded-full bg-[#1a73e8] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#1557b0] disabled:bg-[#cbd5e1] md:col-span-3"
          >
            {isRunningDag ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            Execute Live 3-Node DAG
          </button>
        </form>

        {/* Interactive Pipeline SVG Graph + Stage Audit Drawer */}
        {activeDag ? (
          <div className="mt-4 space-y-4">
            <div className="overflow-x-auto rounded-2xl border border-[#e2e8f0] bg-[#f8fafc] p-4">
              <div className="flex min-w-[780px] items-center justify-between gap-2">
                {/* Sponsor Node */}
                <div className="w-40 shrink-0 rounded-2xl border border-[#cbd5e1] bg-white p-3">
                  <span className="font-mono text-[10px] font-semibold text-[#64748b]">ESCROW CAP</span>
                  <p className="mt-1 font-mono text-sm font-bold text-[#0f172a]">
                    {formatMicroUsdcAsUsd(activeDag.totalBudgetMicroUsdc)}
                  </p>
                  <p className="mt-0.5 text-[10px] text-[#137333]">
                    Saved {formatMicroUsdcAsUsd(activeDag.budgetSavedByVickreyMicroUsdc)}
                  </p>
                </div>

                {activeDag.stages.map((st, idx) => {
                  const isSelected = selectedStageIdx === idx;
                  return (
                    <div key={st.stageCode} className="flex flex-1 items-center gap-2">
                      <ArrowRight className="h-4 w-4 shrink-0 text-[#1a73e8]" />
                      <button
                        type="button"
                        onClick={() => setSelectedStageIdx(idx)}
                        className={`w-full rounded-2xl border p-3 text-left transition ${
                          isSelected
                            ? "border-[#1a73e8] bg-[#e8f0fe]/60 ring-2 ring-[#1a73e8]/20"
                            : "border-[#cbd5e1] bg-white hover:border-[#1a73e8]"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-[10px] font-bold text-[#1a73e8]">
                            STAGE {st.stageIndex} · {st.stance}
                          </span>
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#137333]" />
                        </div>
                        <p className="mt-1 text-xs font-semibold text-[#0f172a]">
                          {st.winnerCity} ({st.winnerRegion})
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] font-semibold text-[#137333]">
                          Vickrey: {formatMicroUsdcAsUsd(st.vickreyClearingPriceMicroUsdc)}
                        </p>
                      </button>
                    </div>
                  );
                })}

                <ArrowRight className="h-4 w-4 shrink-0 text-[#137333]" />

                {/* Final Merkle Anchor Node */}
                <div className="w-44 shrink-0 rounded-2xl border border-[#ceead6] bg-[#e6f4ea]/60 p-3">
                  <span className="font-mono text-[10px] font-bold text-[#137333]">MERKLE SETTLED</span>
                  <p className="mt-1 font-mono text-xs font-bold text-[#0f172a]">
                    {activeDag.nettingEpoch.batchSettlementSelector}
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-[#137333]">
                    {truncateMiddle(activeDag.dagMerkleRootSha256, 10, 6)}
                  </p>
                </div>
              </div>
            </div>

            {/* Selected Stage Cryptographic Audit Drawer */}
            {selectedStage ? (
              <div className="grid gap-4 rounded-2xl border border-[#d2e3fc] bg-white p-4 lg:grid-cols-12">
                <div className="space-y-2 lg:col-span-7">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#0f172a]">
                      Stage {selectedStage.stageIndex} Cryptographic Deliverable · {selectedStage.winnerCity}
                    </span>
                    <span className="rounded-full bg-[#e6f4ea] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#137333]">
                      Ed25519 VERIFIED
                    </span>
                  </div>
                  <pre className="whitespace-pre-wrap rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-3 font-sans text-xs leading-relaxed text-[#1e293b]">
                    {selectedStage.executionSummary}
                  </pre>
                  <div className="grid gap-2 font-mono text-[10px] text-[#475569] sm:grid-cols-2">
                    <p className="truncate">IPFS CIDv1: {selectedStage.executionCid}</p>
                    <p className="truncate">
                      Ed25519 Sig: {truncateMiddle(selectedStage.executionSignatureHex, 20, 10)}
                    </p>
                  </div>
                </div>

                {/* Competing Vickrey Reverse-Auction Bid Table */}
                <div className="lg:col-span-5">
                  <p className="text-xs font-semibold text-[#0f172a]">
                    Truthful Vickrey Reverse-Auction Orderbook ({selectedStage.bids.length} Bidders)
                  </p>
                  <div className="mt-2 overflow-hidden rounded-xl border border-[#e2e8f0]">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-[#f8fafc] text-[10px] text-[#64748b]">
                        <tr>
                          <th className="px-2.5 py-1.5">Node</th>
                          <th className="px-2.5 py-1.5">Rep</th>
                          <th className="px-2.5 py-1.5">Bid</th>
                          <th className="px-2.5 py-1.5">Score</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedStage.bids.map((b) => {
                          const isWinner = b.nodeDid === selectedStage.winnerDid;
                          return (
                            <tr
                              key={b.nodeDid}
                              className={`border-t border-[#e2e8f0] ${isWinner ? "bg-[#e8f0fe]/60 font-semibold" : ""}`}
                            >
                              <td className="px-2.5 py-1.5 text-[#0f172a]">
                                {b.city} {isWinner ? "★" : ""}
                              </td>
                              <td className="px-2.5 py-1.5 font-mono text-[#137333]">{b.reputationScore}</td>
                              <td className="px-2.5 py-1.5 font-mono text-[#0f172a]">
                                {formatMicroUsdcAsUsd(b.quotedMicroUsdc)}
                              </td>
                              <td className="px-2.5 py-1.5 font-mono text-[#1a73e8]">{b.compositeAuctionScore}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-2 font-mono text-[10px] text-[#475569]">
                    Cleared at 2nd-price Vickrey:{" "}
                    <strong className="text-[#137333]">
                      {formatMicroUsdcAsUsd(selectedStage.vickreyClearingPriceMicroUsdc)}
                    </strong>{" "}
                    · Fee: {formatMicroUsdcAsUsd(selectedStage.feeBreakdown.totalProtocolFeeMicroUsdc)} (
                    {(selectedStage.feeBreakdown.feeBps / 100).toFixed(2)}%)
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="mt-4 rounded-2xl border border-dashed border-[#cbd5e1] bg-[#f8fafc] p-5 text-center text-xs text-[#64748b]">
            Click <strong className="text-[#0f172a]">Execute Live 3-Node DAG</strong> above to watch Frankfurt,
            Singapore, and New York compete in a live Vickrey reverse auction and render the interactive proof graph.
          </div>
        )}
      </div>

      {/* ================================================================= */}
      {/* ROW 4: LIVE PROTOCOL WIRE INSPECTOR (STRIPE / DEVTOOLS LOGS)      */}
      {/* ================================================================= */}
      <div className="nexus-card rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[#0f172a]" />
            <h2 className="text-sm font-semibold text-[#0f172a]">
              Live Cryptographic Protocol Wire Inspector ({wireEvents.length} Events)
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                copyText(
                  "curl",
                  `curl -s ${routerUrl}/.well-known/nexus-402.json`
                )
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-[#dadce0] bg-[#f8fafc] px-3 py-1 font-mono text-[11px] text-[#334155] hover:border-[#1a73e8]"
            >
              {copiedKey === "curl" ? <Check className="h-3 w-3 text-[#137333]" /> : <Copy className="h-3 w-3" />}
              Copy /.well-known/nexus-402.json curl
            </button>
          </div>
        </div>

        <div className="mt-3 grid gap-4 lg:grid-cols-12">
          <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1 lg:col-span-6">
            {wireEvents.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#cbd5e1] bg-[#f8fafc] p-6 text-center text-xs text-[#64748b]">
                Run a Benchmark, DAG, HTTP 402 Handshake, or Byzantine Slash above to stream live signed protocol wire
                events here.
              </div>
            ) : (
              wireEvents.map((ev) => {
                const active = inspectedEvent?.eventId === ev.eventId;
                return (
                  <button
                    key={ev.eventId}
                    type="button"
                    onClick={() => setSelectedEventId(ev.eventId)}
                    className={`flex w-full items-start justify-between gap-2 rounded-xl border p-3 text-left transition ${
                      active
                        ? "border-[#1a73e8] bg-[#e8f0fe]/50"
                        : "border-[#e2e8f0] bg-white hover:border-[#94a3b8]"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${eventBadgeColor(ev.type)}`}
                        >
                          {ev.type}
                        </span>
                        <span className="font-mono text-[10px] text-[#64748b]">{ev.selectorOrCode}</span>
                      </div>
                      <p className="mt-1 truncate text-xs font-medium text-[#0f172a]">{ev.summary}</p>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] font-semibold text-[#137333]">
                      {formatMicroUsdcAsUsd(ev.amountMicroUsdc)}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <div className="lg:col-span-6">
            <div className="h-72 overflow-auto rounded-2xl border border-[#0f172a]/10 bg-[#0f172a] p-4 font-mono text-[11px] leading-relaxed text-[#e2e8f0]">
              {inspectedEvent ? (
                <pre className="whitespace-pre-wrap break-all">
                  {JSON.stringify(
                    {
                      eventId: inspectedEvent.eventId,
                      type: inspectedEvent.type,
                      selectorOrCode: inspectedEvent.selectorOrCode,
                      proofHash: inspectedEvent.proofHash,
                      timestamp: inspectedEvent.timestamp,
                      payload: inspectedEvent.payload,
                    },
                    null,
                    2
                  )}
                </pre>
              ) : (
                <p className="text-[#94a3b8]">
                  // Select any live cryptographic event to inspect raw Ed25519 signatures, Merkle roots, and Solidity
                  0.8.24 settlement calldata.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
