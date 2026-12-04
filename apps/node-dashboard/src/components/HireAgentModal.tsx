"use client";

import { Award, Bot, CheckCircle2, Download, Loader2, ShieldCheck, X } from "lucide-react";
import { useState } from "react";
import {
  formatBondUsd,
  runDepinBrowserRoute,
  truncateMiddle,
  type DepinBrowseResult,
  type DirectoryAgentNode,
} from "@/lib/api";

interface HireAgentModalProps {
  agent: DirectoryAgentNode;
  routerUrl: string;
  onClose: () => void;
  onSuccess: (msg: string, detail?: string) => void;
  onError: (msg: string) => void;
}

export function HireAgentModal({ agent, routerUrl, onClose, onSuccess, onError }: HireAgentModalProps) {
  const [taskType, setTaskType] = useState<"web-verify" | "quorum-audit">("web-verify");
  const [targetUrl, setTargetUrl] = useState("https://example.com");
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<DepinBrowseResult | null>(null);

  const grossMicro = taskType === "quorum-audit" ? 6_000 : 2_000;
  const treasuryMicro = Math.floor((grossMicro * 50) / 10_000);
  const operatorMicro = grossMicro - treasuryMicro;

  async function handleExecute(e: React.FormEvent) {
    e.preventDefault();
    setIsRunning(true);
    try {
      const out = await runDepinBrowserRoute({
        routerUrl,
        url: targetUrl.trim(),
        sensitive: taskType === "quorum-audit",
      });
      setResult(out);
      onSuccess(
        `Task completed & USDC settled via ${agent.geo.city} Agent!`,
        `+${out.operatorPayoutMicroUsd} micro-USDC Operator (99.5%) · +${out.protocolFeeMicroUsd} micro-USDC Treasury (0.5%)`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : "Agent execution failed");
    } finally {
      setIsRunning(false);
    }
  }

  function handleDownloadReceipt() {
    if (!result) return;
    const blob = new Blob([JSON.stringify(result, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `nexus-receipt-${result.requestId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-xs">
      <div className="nexus-card w-full max-w-xl rounded-3xl p-6">
        <div className="flex items-start justify-between gap-3 border-b border-[#e8eaed] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#e8f0fe] text-[#1a73e8]">
              <Bot className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#202124]">
                Hire Agent · {agent.geo.city} ({agent.geo.region})
              </h2>
              <p className="font-mono text-[11px] text-[#5f6368]">{truncateMiddle(agent.nodeDid, 26, 10)}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#5f6368] hover:bg-[#f1f3f4]"
            aria-label="Close hire modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Verified LinkedIn-style Agent Credentials */}
        <div className="mt-4 grid grid-cols-3 gap-2.5 rounded-2xl border border-[#e8eaed] bg-[#f8f9fa] p-3 text-center">
          <div>
            <p className="text-[11px] text-[#5f6368]">TrustChain Score</p>
            <p className="mt-0.5 flex items-center justify-center gap-1 font-mono text-sm font-semibold text-[#137333]">
              <Award className="h-3.5 w-3.5" />
              {agent.reputationScore}/1000
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[#5f6368]">Staked Collateral</p>
            <p className="mt-0.5 font-mono text-sm font-semibold text-[#202124]">
              {formatBondUsd(agent.collateralBondMicroUsd)}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[#5f6368]">Tasks Completed</p>
            <p className="mt-0.5 font-mono text-sm font-semibold text-[#1a73e8]">{agent.totalTasksServed}</p>
          </div>
        </div>

        <form onSubmit={handleExecute} className="mt-4 space-y-4">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setTaskType("web-verify")}
              className={`rounded-2xl border p-3 text-left transition ${
                taskType === "web-verify"
                  ? "border-[#1a73e8] bg-[#e8f0fe]/60"
                  : "border-[#dadce0] bg-white hover:bg-[#f8f9fa]"
              }`}
            >
              <p className="text-xs font-semibold text-[#202124]">Standard zkTLS Execution</p>
              <p className="mt-0.5 text-[11px] text-[#5f6368]">1 geo-routed node · $0.002 USDC</p>
            </button>
            <button
              type="button"
              onClick={() => setTaskType("quorum-audit")}
              className={`rounded-2xl border p-3 text-left transition ${
                taskType === "quorum-audit"
                  ? "border-[#1a73e8] bg-[#e8f0fe]/60"
                  : "border-[#dadce0] bg-white hover:bg-[#f8f9fa]"
              }`}
            >
              <p className="text-xs font-semibold text-[#202124]">3-Node Consensus Audit</p>
              <p className="mt-0.5 text-[11px] text-[#5f6368]">2-of-3 quorum + slashing · $0.006 USDC</p>
            </button>
          </div>

          <div>
            <label htmlFor="hire-url" className="block text-xs font-medium text-[#3c4043]">
              Target Web Resource / API URL for Verified Execution
            </label>
            <input
              id="hire-url"
              type="url"
              required
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#dadce0] bg-white px-3.5 py-2 font-mono text-xs text-[#202124] outline-none focus:border-[#1a73e8]"
            />
          </div>

          {/* Atomic A2A Clear Split Breakdown */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#ceead6] bg-[#e6f4ea]/60 px-3.5 py-2.5 text-xs">
            <span className="flex items-center gap-1.5 font-medium text-[#137333]">
              <ShieldCheck className="h-4 w-4" />
              Atomic A2A Clear Split
            </span>
            <span className="font-mono text-[11px] text-[#202124]">
              {operatorMicro.toLocaleString()} micro-USDC Agent (99.5%) + {treasuryMicro} Treasury (0.5%)
            </span>
          </div>

          <button
            type="submit"
            disabled={isRunning}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-[#1a73e8] px-5 py-3 text-sm font-medium text-white transition hover:bg-[#1557b0] disabled:bg-[#dadce0]"
          >
            {isRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            {isRunning ? "Verifying Ed25519 + zkTLS Proof..." : "Execute Task & Settle USDC Atomically"}
          </button>
        </form>

        {result ? (
          <div className="mt-4 space-y-2 rounded-2xl border border-[#dadce0] bg-[#f8f9fa] p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#137333]">
                Verified Receipt Ready ({result.totalLatencyMs}ms)
              </span>
              <button
                type="button"
                onClick={handleDownloadReceipt}
                className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-xs font-medium text-[#1a73e8] ring-1 ring-[#dadce0] hover:bg-[#e8f0fe]"
              >
                <Download className="h-3.5 w-3.5" />
                Download zkTLS JSON
              </button>
            </div>
            <p className="text-xs font-medium text-[#202124]">{result.winningResponse.page.title}</p>
            <p className="font-mono text-[10px] break-all text-[#5f6368]">
              DOM SHA-256: {result.winningResponse.page.domSha256}
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
